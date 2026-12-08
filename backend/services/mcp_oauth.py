"""MCP OAuth 2.1 PKCE + Dynamic Client Registration flow for Canva MCP and OAuth servers."""
from dataclasses import dataclass, field
import threading
import time
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse
import uuid

import anyio
from mcp import ClientSession
from mcp.client.auth import OAuthClientProvider, TokenStorage
from mcp.client.sse import sse_client
from mcp.client.streamable_http import streamablehttp_client
from mcp.shared.auth import OAuthClientInformationFull, OAuthClientMetadata, OAuthToken
from pydantic import AnyUrl

import db

_FLOW_TTL_SECONDS = 600
_FLOW_LOCK = threading.Lock()
_FLOWS: dict[str, "OAuthFlowState"] = {}
_STATE_TO_FLOW: dict[str, str] = {}


@dataclass
class OAuthFlowState:
    flow_id: str
    connector_id: int
    created_at: float = field(default_factory=time.time)
    status: str = "starting"  # starting | awaiting_user | done | error
    auth_url: str = ""
    error: str = ""
    tools: list[dict] = field(default_factory=list)
    code: str = ""
    state: str = ""
    url_event: threading.Event = field(default_factory=threading.Event)
    cb_event: threading.Event = field(default_factory=threading.Event)
    done_event: threading.Event = field(default_factory=threading.Event)


class DbTokenStorage(TokenStorage):
    """Persists MCP OAuth tokens and DCR client registration inside SQLite."""

    def __init__(self, connector_id: int, redirect_uri: Optional[str] = None):
        self.connector_id = connector_id
        self.redirect_uri = redirect_uri

    async def get_tokens(self) -> Optional[OAuthToken]:
        raw = db.get_mcp_oauth_state(self.connector_id).get("tokens")
        if not isinstance(raw, dict) or not raw.get("access_token"):
            return None
        try:
            return OAuthToken.model_validate(raw)
        except Exception:
            return None

    async def set_tokens(self, tokens: OAuthToken) -> None:
        db.save_mcp_oauth_state(self.connector_id, tokens=tokens.model_dump(mode="json"))

    async def get_client_info(self) -> Optional[OAuthClientInformationFull]:
        state = db.get_mcp_oauth_state(self.connector_id)
        if self.redirect_uri and state.get("redirect_uri") and state.get("redirect_uri") != self.redirect_uri:
            return None
        raw = state.get("client_info")
        if not isinstance(raw, dict) or not raw.get("client_id"):
            return None
        if raw.get("token_endpoint_auth_method") not in (None, "none"):
            return None
        try:
            return OAuthClientInformationFull.model_validate(raw)
        except Exception:
            return None

    async def set_client_info(self, client_info: OAuthClientInformationFull) -> None:
        db.save_mcp_oauth_state(
            self.connector_id,
            client_info=client_info.model_dump(mode="json"),
            redirect_uri=self.redirect_uri,
        )


def _prune_old_flows() -> None:
    cutoff = time.time() - _FLOW_TTL_SECONDS
    with _FLOW_LOCK:
        stale = [fid for fid, f in _FLOWS.items() if f.created_at < cutoff]
        for fid in stale:
            flow = _FLOWS.pop(fid, None)
            if flow and flow.state:
                _STATE_TO_FLOW.pop(flow.state, None)


def build_oauth_provider(
    connector_id: int,
    server_url: str,
    redirect_uri: Optional[str] = None,
) -> OAuthClientProvider:
    """Create a non-interactive OAuthClientProvider using persisted tokens & refresh support."""
    state = db.get_mcp_oauth_state(connector_id)
    effective_redirect = redirect_uri or state.get("redirect_uri") or "http://127.0.0.1:8090/api/mcp/oauth/callback"

    async def _needs_reauth(_url: str) -> None:
        raise PermissionError("OAuth session not connected or expired. Open MCP Connectors and click Connect OAuth.")

    async def _no_callback() -> tuple[str, Optional[str]]:
        raise PermissionError("OAuth session not connected.")

    metadata = OAuthClientMetadata(
        redirect_uris=[AnyUrl(effective_redirect)],
        client_name="Chandra AI MCP",
        token_endpoint_auth_method="none",
    )
    return OAuthClientProvider(
        server_url=server_url,
        client_metadata=metadata,
        storage=DbTokenStorage(connector_id, redirect_uri=effective_redirect),
        redirect_handler=_needs_reauth,
        callback_handler=_no_callback,
        timeout=30.0,
    )


def _extract_tools(res: Any) -> list[dict]:
    tools: list[dict] = []
    for t in getattr(res, "tools", []) or []:
        schema = getattr(t, "inputSchema", None) or {"type": "object", "properties": {}}
        if not isinstance(schema, dict):
            schema = {"type": "object", "properties": {}}
        tools.append(
            {
                "name": str(t.name),
                "description": str(getattr(t, "description", "") or ""),
                "inputSchema": schema,
            }
        )
    return tools


def start_oauth_flow(
    connector_id: int,
    server_url: str,
    transport: str,
    redirect_uri: str,
    force_reauth: bool = False,
) -> dict:
    """Launch background MCP OAuth handshake and return {flow_id, auth_url} or {already_connected, tools}."""
    _prune_old_flows()
    if force_reauth:
        db.clear_mcp_oauth_state(connector_id)

    flow_id = uuid.uuid4().hex
    flow = OAuthFlowState(flow_id=flow_id, connector_id=connector_id)
    with _FLOW_LOCK:
        _FLOWS[flow_id] = flow

    async def _redirect_handler(auth_url: str) -> None:
        parsed = urlparse(auth_url)
        state_val = (parse_qs(parsed.query).get("state") or [""])[0]
        flow.auth_url = auth_url
        flow.state = state_val
        flow.status = "awaiting_user"
        if state_val:
            with _FLOW_LOCK:
                _STATE_TO_FLOW[state_val] = flow_id
        flow.url_event.set()

    async def _callback_handler() -> tuple[str, Optional[str]]:
        deadline = time.time() + 300
        while not flow.cb_event.is_set():
            if time.time() > deadline:
                raise TimeoutError("Timed out waiting for OAuth login callback.")
            await anyio.sleep(0.05)
        if flow.error:
            raise ValueError(flow.error)
        return flow.code, flow.state

    metadata = OAuthClientMetadata(
        redirect_uris=[AnyUrl(redirect_uri)],
        client_name="Chandra AI MCP",
        token_endpoint_auth_method="none",
    )
    provider = OAuthClientProvider(
        server_url=server_url,
        client_metadata=metadata,
        storage=DbTokenStorage(connector_id, redirect_uri=redirect_uri),
        redirect_handler=_redirect_handler,
        callback_handler=_callback_handler,
        timeout=300.0,
    )

    async def _worker():
        mode = (transport or "streamable_http").strip().lower()

        async def _connect_and_list():
            if mode == "sse":
                async with sse_client(url=server_url, auth=provider, timeout=20, sse_read_timeout=120) as (r, w):
                    async with ClientSession(r, w) as s:
                        await s.initialize()
                        return _extract_tools(await s.list_tools())
            try:
                async with streamablehttp_client(url=server_url, auth=provider, timeout=25, sse_read_timeout=120) as (r, w, _):
                    async with ClientSession(r, w) as s:
                        await s.initialize()
                        return _extract_tools(await s.list_tools())
            except Exception:
                if mode == "auto":
                    async with sse_client(url=server_url, auth=provider, timeout=20, sse_read_timeout=120) as (r, w):
                        async with ClientSession(r, w) as s:
                            await s.initialize()
                            return _extract_tools(await s.list_tools())
                raise

        try:
            tools = await _connect_and_list()
            flow.tools = tools
            flow.status = "done"
            db.update_mcp_connector_discovery(connector_id, cached_tools=tools, last_error="")
        except Exception as exc:
            cur: BaseException = exc
            while isinstance(cur, BaseExceptionGroup) and cur.exceptions:
                cur = cur.exceptions[0]
            flow.error = str(cur) or exc.__class__.__name__
            flow.status = "error"
            db.update_mcp_connector_discovery(connector_id, cached_tools=None, last_error=flow.error)
        finally:
            flow.url_event.set()
            flow.done_event.set()

    threading.Thread(target=lambda: anyio.run(_worker), daemon=True).start()

    if not flow.url_event.wait(timeout=20):
        raise TimeoutError("Timed out starting MCP OAuth handshake with server.")
    if flow.status == "error":
        raise RuntimeError(flow.error or "Failed to start MCP OAuth flow.")
    if flow.status == "done" and not flow.auth_url:
        return {"flow_id": flow_id, "already_connected": True, "tools": flow.tools}
    return {"flow_id": flow_id, "already_connected": False, "auth_url": flow.auth_url, "redirect_uri": redirect_uri}


def submit_oauth_callback(code: str, state: str, error: str = "") -> dict:
    """Deliver browser OAuth redirect parameters to the waiting MCP flow and await token exchange."""
    with _FLOW_LOCK:
        flow_id = _STATE_TO_FLOW.get(state or "")
        flow = _FLOWS.get(flow_id) if flow_id else None
    if not flow:
        return {"ok": False, "error": "OAuth session expired or invalid state. Please retry from MCP Connectors."}

    if error:
        flow.error = f"Authorization rejected: {error}"
    elif not code:
        flow.error = "Missing authorization code from OAuth provider."
    else:
        flow.code = code
        flow.state = state
    flow.cb_event.set()

    flow.done_event.wait(timeout=25)
    if flow.status == "done":
        return {"ok": True, "connector_id": flow.connector_id, "tools_count": len(flow.tools)}
    return {"ok": False, "connector_id": flow.connector_id, "error": flow.error or "Token exchange timed out."}


def get_oauth_flow_status(flow_id: str) -> dict:
    with _FLOW_LOCK:
        flow = _FLOWS.get(flow_id)
    if not flow:
        return {"status": "unknown"}
    return {
        "status": flow.status,
        "connector_id": flow.connector_id,
        "tools": flow.tools if flow.status == "done" else [],
        "error": flow.error,
    }
