"""MCP OAuth 2.1 PKCE + Dynamic Client Registration flow for Canva MCP and OAuth servers."""
import contextlib
from dataclasses import dataclass, field
import os
import tempfile
import threading
import time
from typing import Any, Optional
from urllib.parse import parse_qs, urljoin, urlparse
import uuid

import anyio
import httpx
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
    """Persists MCP OAuth tokens and DCR client registration inside SQLite.

    With every token we also save what is needed to renew it later: when it expires, which client it belongs
    to and where to refresh it. The MCP SDK keeps those only in memory, so without this a new connection sends
    an expired token, gets a 401 and asks for a new login instead of using the refresh token.
    """

    def __init__(self, connector_id: int, redirect_uri: Optional[str] = None, interactive: bool = False, fresh_login: bool = False):
        self.connector_id = connector_id
        self.redirect_uri = redirect_uri
        self.interactive = interactive
        self.fresh_login = fresh_login  # ignore the saved login, but keep it until the new one succeeds
        self.provider: Any = None

    async def get_tokens(self) -> Optional[OAuthToken]:
        if self.fresh_login:
            return None
        raw = db.get_mcp_oauth_state(self.connector_id).get("tokens")
        if not isinstance(raw, dict) or not raw.get("access_token"):
            return None
        try:
            return OAuthToken.model_validate(raw)
        except Exception:
            return None

    async def set_tokens(self, tokens: OAuthToken) -> None:
        data = tokens.model_dump(mode="json")
        ctx = getattr(self.provider, "context", None)
        client = getattr(ctx, "client_info", None)
        meta = getattr(ctx, "oauth_metadata", None)
        prm = getattr(ctx, "protected_resource_metadata", None)
        data["client"] = client.model_dump(mode="json") if client else db.get_mcp_oauth_state(self.connector_id).get("client_info")
        if meta is not None and getattr(meta, "token_endpoint", None):
            data["token_endpoint"] = str(meta.token_endpoint)
            data["resource"] = ctx.get_resource_url() if prm is not None else ""
        _stamp(data)
        db.save_mcp_oauth_state(self.connector_id, tokens=data)
        self.fresh_login = False

    async def get_client_info(self) -> Optional[OAuthClientInformationFull]:
        if self.fresh_login:
            return None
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
        if not self.interactive:
            return  # a background call must never replace the registration that the saved tokens belong to
        state = db.get_mcp_oauth_state(self.connector_id)
        tokens = state.get("tokens")
        if isinstance(tokens, dict) and tokens and not tokens.get("client") and state.get("client_info"):
            tokens["client"] = state["client_info"]  # older login: keep its own client, in case this one is abandoned
            db.save_mcp_oauth_state(self.connector_id, tokens=tokens)
        db.save_mcp_oauth_state(
            self.connector_id,
            client_info=client_info.model_dump(mode="json"),
            redirect_uri=self.redirect_uri,
        )


# ---------------------------------------------------------------- renewing saved logins

_REFRESH_GUARD = threading.Lock()
_REFRESH_LOCKS: dict[int, threading.Lock] = {}


def _stamp(data: dict) -> None:
    try:
        lifetime = int(data.get("expires_in") or 0)
    except (TypeError, ValueError):
        lifetime = 0
    data["obtained_at"] = int(time.time())
    data["expires_at"] = int(time.time()) + lifetime if lifetime > 0 else 0
    data.pop("refresh_rejected", None)


@contextlib.contextmanager
def _refresh_lock(connector_id: int):
    """One refresh at a time per connector, across threads and server processes: refresh tokens are single use."""
    with _REFRESH_GUARD:
        lock = _REFRESH_LOCKS.setdefault(connector_id, threading.Lock())
    with lock:
        try:
            import fcntl
        except ImportError:  # Windows: threads only
            yield
            return
        path = os.path.join(tempfile.gettempdir(), f"loomi_mcp_oauth_{os.getuid()}_{connector_id}.lock")
        with open(path, "w") as fh:
            fcntl.flock(fh, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(fh, fcntl.LOCK_UN)


def _needs_refresh(tokens: dict) -> bool:
    if "expires_at" not in tokens:
        return True  # saved by an older version: its age is unknown
    if not tokens["expires_at"]:
        return False
    lifetime = max(0, tokens["expires_at"] - int(tokens.get("obtained_at") or 0))
    return time.time() > tokens["expires_at"] - min(900, lifetime / 4)  # up to 15 minutes early


def _discover_token_endpoint(http: httpx.Client, server_url: str) -> tuple[str, str]:
    """Return (token endpoint, resource) from the server's public OAuth metadata."""
    def get(url: str) -> dict:
        res = http.get(url, headers={"Accept": "application/json"})
        if res.status_code >= 500 or res.status_code == 429:
            res.raise_for_status()
        try:
            data = res.json() if res.status_code == 200 else {}
        except ValueError:
            data = {}
        return data if isinstance(data, dict) else {}

    parts = urlparse(server_url)
    root = f"{parts.scheme}://{parts.netloc}"
    issuer, resource = root, ""
    for url in dict.fromkeys([f"{root}/.well-known/oauth-protected-resource{parts.path.rstrip('/')}", f"{root}/.well-known/oauth-protected-resource"]):
        prm = get(url)
        if prm.get("authorization_servers"):
            issuer, resource = str(prm["authorization_servers"][0]), str(prm.get("resource") or "")
            break
    iss = urlparse(issuer)
    base, path = f"{iss.scheme}://{iss.netloc}", iss.path.rstrip("/")
    for url in dict.fromkeys([
        f"{base}/.well-known/oauth-authorization-server{path}",
        f"{base}/.well-known/openid-configuration{path}",
        f"{base}{path}/.well-known/openid-configuration",
    ]):
        endpoint = str(get(url).get("token_endpoint") or "")
        if endpoint:
            return endpoint, resource
    return urljoin(base, "/token"), resource


def ensure_fresh_token(connector_id: int, server_url: str, rejected_token: str = "") -> bool:
    """Renew the saved login when it is about to expire, or when the server just rejected `rejected_token`.

    Returns True when a different access token is available than the one rejected (or the current one is fine).
    A network problem never deletes the saved login.
    """
    def current() -> dict:
        raw = db.get_mcp_oauth_state(connector_id).get("tokens")
        return raw if isinstance(raw, dict) else {}

    def settled(tokens: dict) -> Optional[bool]:
        if not tokens.get("access_token"):
            return False
        if rejected_token and tokens["access_token"] != rejected_token:
            return True  # someone else renewed it meanwhile
        if not rejected_token and not _needs_refresh(tokens):
            return True
        if not tokens.get("refresh_token") or tokens.get("refresh_rejected"):
            return False
        return None

    done = settled(current())
    if done is not None:
        return done
    with _refresh_lock(connector_id):
        tokens = current()  # re-read: another thread may have renewed it while we waited
        done = settled(tokens)
        if done is not None:
            return done
        client = tokens.get("client") or db.get_mcp_oauth_state(connector_id).get("client_info") or {}
        try:
            with httpx.Client(timeout=30, follow_redirects=False) as http:
                endpoint, resource = tokens.get("token_endpoint") or "", tokens.get("resource") or ""
                if not endpoint:
                    endpoint, resource = _discover_token_endpoint(http, server_url)
                form = {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client.get("client_id") or ""}
                if resource:
                    form["resource"] = resource
                res = http.post(endpoint, data=form, headers={"Accept": "application/json"})
            body = res.json() if res.content else {}
        except (httpx.HTTPError, ValueError) as err:
            print(f"[mcp-oauth] connector {connector_id}: could not reach the login server, keeping the saved login ({err})", flush=True)
            return False
        if res.status_code == 200 and isinstance(body, dict) and body.get("access_token"):
            renewed = {**tokens, **{k: v for k, v in body.items() if v is not None}}  # keeps refresh_token if none is returned
            renewed.update(client=client, token_endpoint=endpoint, resource=resource)
            if "expires_in" not in body:
                renewed["expires_in"] = tokens.get("expires_in")
            _stamp(renewed)
            db.save_mcp_oauth_state(connector_id, tokens=renewed)
            print(f"[mcp-oauth] connector {connector_id}: login renewed, valid for {renewed.get('expires_in')}s", flush=True)
            return True
        reason = str((body.get("error") if isinstance(body, dict) else "") or f"HTTP {res.status_code}")
        print(f"[mcp-oauth] connector {connector_id}: refresh refused ({reason})", flush=True)
        if reason in ("invalid_grant", "invalid_client", "unauthorized_client"):
            tokens["refresh_rejected"] = reason  # do not keep sending a dead refresh token
            db.save_mcp_oauth_state(connector_id, tokens=tokens)
        return False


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
    ensure_fresh_token(connector_id, server_url)
    state = db.get_mcp_oauth_state(connector_id)
    effective_redirect = redirect_uri or state.get("redirect_uri") or "http://127.0.0.1:8090/api/mcp/oauth/callback"

    async def _needs_reauth(_url: str) -> None:
        raise PermissionError("OAuth session not connected or expired. Open MCP Connectors and click Connect OAuth.")

    async def _no_callback() -> tuple[str, Optional[str]]:
        raise PermissionError("OAuth session not connected.")

    metadata = OAuthClientMetadata(
        redirect_uris=[AnyUrl(effective_redirect)],
        client_name="Loomi MCP",
        token_endpoint_auth_method="none",
    )
    provider = OAuthClientProvider(
        server_url=server_url,
        client_metadata=metadata,
        storage=DbTokenStorage(connector_id, redirect_uri=effective_redirect),
        redirect_handler=_needs_reauth,
        callback_handler=_no_callback,
        timeout=30.0,
    )
    provider.loomi_connector_id = connector_id
    provider.loomi_access_token = str((state.get("tokens") or {}).get("access_token") or "")
    return provider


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
        client_name="Loomi MCP",
        token_endpoint_auth_method="none",
    )
    # The saved login is replaced only when the new one succeeds, so closing the popup no longer disconnects it.
    storage = DbTokenStorage(connector_id, redirect_uri=redirect_uri, interactive=True, fresh_login=force_reauth)
    if not force_reauth:
        ensure_fresh_token(connector_id, server_url)
    provider = OAuthClientProvider(
        server_url=server_url,
        client_metadata=metadata,
        storage=storage,
        redirect_handler=_redirect_handler,
        callback_handler=_callback_handler,
        timeout=300.0,
    )
    storage.provider = provider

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