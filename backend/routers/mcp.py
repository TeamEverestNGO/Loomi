"""MCP connector CRUD and live tool discovery endpoints (/api/mcp/*)."""
from html import escape
from typing import Optional
from urllib.parse import parse_qs, urlparse
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse

import db
from backend.deps import require_user
from backend.schemas import McpConnectorRequest, McpOAuthCompleteRequest, McpTestRequest
from backend.services.mcp_client import discover_mcp_tools
from backend.services.mcp_oauth import get_oauth_flow_status, start_oauth_flow, submit_oauth_callback

router = APIRouter(prefix="/api/mcp", tags=["mcp"])

_MASK_TOKEN = "••••••••"


def _validate_url(url: str) -> str:
    clean = (url or "").strip()
    if not clean.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Connector URL must start with http:// or https://")
    return clean


def _merge_test_headers(req: McpTestRequest, user: dict) -> tuple[str, str, dict[str, str], Optional[str]]:
    url = (req.url or "").strip()
    transport = (req.transport or "streamable_http").strip() or "streamable_http"
    headers = dict(req.headers or {})
    auth_mode = req.auth_mode
    if req.connector_id:
        saved = db.get_mcp_connector(req.connector_id, include_secrets=True)
        if not saved:
            raise HTTPException(status_code=404, detail="MCP connector not found")
        is_admin = user.get("role") == "admin"
        if not is_admin and saved.get("user_id") not in (None, user["id"]):
            raise HTTPException(status_code=403, detail="Access denied")
        if not url:
            url = saved.get("url") or ""
        if not req.transport:
            transport = saved.get("transport") or "streamable_http"
        if not auth_mode or auth_mode == "none":
            auth_mode = saved.get("auth_mode") or "none"
        old_headers = saved.get("headers") or {}
        if not headers:
            headers = old_headers
        else:
            headers = {
                k: (old_headers[k] if (_MASK_TOKEN in str(v) and k in old_headers) else str(v))
                for k, v in headers.items()
                if str(k).strip() and str(v or "").strip()
            }
    return _validate_url(url), transport, headers, auth_mode


@router.get("")
def list_connectors(user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return db.list_mcp_connectors(user["id"], include_secrets=False)


@router.post("")
def create_connector(req: McpConnectorRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    name = (req.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Connector name is required")
    url = _validate_url(req.url)
    return db.create_mcp_connector(
        user_id=user["id"],
        name=name,
        provider=(req.provider or "custom").strip() or "custom",
        transport=(req.transport or "streamable_http").strip() or "streamable_http",
        url=url,
        auth_mode=(req.auth_mode or "none").strip() or "none",
        headers=req.headers,
        allowed_tools=list(req.allowed_tools or []),
        enabled=bool(req.enabled),
    )


@router.put("/{connector_id}")
def update_connector(connector_id: int, req: McpConnectorRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    name = (req.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Connector name is required")
    url = _validate_url(req.url)
    updated = db.update_mcp_connector(
        connector_id=connector_id,
        user_id=user["id"],
        is_admin=user.get("role") == "admin",
        name=name,
        provider=(req.provider or "custom").strip() or "custom",
        transport=(req.transport or "streamable_http").strip() or "streamable_http",
        url=url,
        auth_mode=(req.auth_mode or "none").strip() or "none",
        headers=req.headers,
        allowed_tools=list(req.allowed_tools or []),
        enabled=bool(req.enabled),
    )
    if not updated:
        raise HTTPException(status_code=404, detail="MCP connector not found or access denied")
    return updated


@router.delete("/{connector_id}")
def delete_connector(connector_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    ok = db.delete_mcp_connector(connector_id, user["id"], is_admin=user.get("role") == "admin")
    if not ok:
        raise HTTPException(status_code=404, detail="MCP connector not found or access denied")
    return {"ok": True}


@router.post("/test")
def test_connector(req: McpTestRequest, user_and_key=Depends(require_user)):
    """Test an MCP URL/token (or existing connector_id) and return discovered tools."""
    user, _ = user_and_key
    url, transport, headers, auth_mode = _merge_test_headers(req, user)
    try:
        tools = discover_mcp_tools(
            url,
            transport=transport,
            headers=headers,
            connector_id=req.connector_id,
            auth_mode=auth_mode,
        )
        if req.connector_id:
            db.update_mcp_connector_discovery(req.connector_id, cached_tools=tools, last_error="")
        return {"ok": True, "tools": tools}
    except Exception as e:
        err = str(e)
        if req.connector_id:
            db.update_mcp_connector_discovery(req.connector_id, cached_tools=None, last_error=err)
        raise HTTPException(status_code=502, detail=f"MCP connection failed: {err}")


@router.post("/{connector_id}/discover")
def discover_saved_connector(connector_id: int, user_and_key=Depends(require_user)):
    """Refresh and persist tool schemas for a saved MCP connector."""
    user, _ = user_and_key
    saved = db.get_mcp_connector(connector_id, include_secrets=True)
    if not saved:
        raise HTTPException(status_code=404, detail="MCP connector not found")
    is_admin = user.get("role") == "admin"
    if not is_admin and saved.get("user_id") not in (None, user["id"]):
        raise HTTPException(status_code=403, detail="Access denied")
    try:
        tools = discover_mcp_tools(
            saved["url"],
            transport=saved.get("transport") or "streamable_http",
            headers=saved.get("headers") or {},
            connector_id=connector_id,
            auth_mode=saved.get("auth_mode"),
        )
        updated = db.update_mcp_connector_discovery(connector_id, cached_tools=tools, last_error="")
        return {"ok": True, "connector": updated, "tools": tools}
    except Exception as e:
        err = str(e)
        db.update_mcp_connector_discovery(connector_id, cached_tools=None, last_error=err)
        raise HTTPException(status_code=502, detail=f"MCP discovery failed: {err}")


@router.post("/{connector_id}/oauth/start")
def start_connector_oauth(
    connector_id: int,
    request: Request,
    force: bool = False,
    user_and_key=Depends(require_user),
):
    """Begin MCP OAuth 2.1 PKCE login flow for Canva MCP or other OAuth MCP servers."""
    user, _ = user_and_key
    saved = db.get_mcp_connector(connector_id, include_secrets=True)
    if not saved:
        raise HTTPException(status_code=404, detail="MCP connector not found")
    is_admin = user.get("role") == "admin"
    if not is_admin and saved.get("user_id") not in (None, user["id"]):
        raise HTTPException(status_code=403, detail="Access denied")

    origin_url = (request.headers.get("origin") or request.headers.get("referer") or "").strip()
    origin_parsed = urlparse(origin_url) if origin_url else None
    raw_proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip().lower()
    raw_host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc).split(",")[0].strip()
    if origin_parsed and origin_parsed.scheme in ("http", "https") and origin_parsed.netloc:
        origin_host = origin_parsed.hostname or ""
        if origin_parsed.scheme == "https" or (raw_proto != "https" and origin_host.lower() not in ("localhost", "127.0.0.1", "[::1]")):
            raw_proto = origin_parsed.scheme
            raw_host = origin_parsed.netloc
    hostname, _, port = raw_host.partition(":")
    is_local_host = hostname.lower() in ("localhost", "127.0.0.1", "[::1]")
    # Providers like Canva reject plain HTTP on LAN IPs (192.168.x.x); fall back to localhost loopback URI.
    needs_manual_callback = raw_proto == "http" and not is_local_host
    if needs_manual_callback:
        callback_url = f"http://localhost{f':{port}' if port else ''}/api/mcp/oauth/callback"
    else:
        callback_url = f"{raw_proto}://{raw_host}/api/mcp/oauth/callback"

    try:
        res = start_oauth_flow(
            connector_id=connector_id,
            server_url=saved["url"],
            transport=saved.get("transport") or "streamable_http",
            redirect_uri=callback_url,
            force_reauth=force,
        )
        res["needs_manual_callback"] = needs_manual_callback
        return res
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Could not start OAuth: {e}")


@router.post("/oauth/complete")
def complete_connector_oauth(req: McpOAuthCompleteRequest, user_and_key=Depends(require_user)):
    """Complete OAuth by accepting a pasted localhost redirect URL (used when accessing UI via HTTP LAN IP)."""
    raw = (req.callback_url or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Paste the redirected URL containing ?code=...&state=...")
    query_str = urlparse(raw).query if "://" in raw else raw.lstrip("?")
    params = parse_qs(query_str)
    code = (params.get("code") or [""])[0]
    state = (params.get("state") or [""])[0]
    err = (params.get("error") or [""])[0]
    res = submit_oauth_callback(code=code, state=state, error=err)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=res.get("error") or "Could not complete OAuth login.")
    return res


@router.get("/oauth/status")
def connector_oauth_status(flow_id: str, user_and_key=Depends(require_user)):
    return get_oauth_flow_status(flow_id)


@router.get("/oauth/callback", response_class=HTMLResponse)
def mcp_oauth_callback(code: str = "", state: str = "", error: str = ""):
    """OAuth 2.1 redirect target opened by the authorization popup."""
    res = submit_oauth_callback(code=code, state=state, error=error)
    ok = bool(res.get("ok"))
    msg = (
        f"Connected! Discovered {res.get('tools_count', 0)} tools. You can close this window."
        if ok
        else (res.get("error") or "OAuth login failed.")
    )
    payload = {
        "type": "chandra:mcp-oauth",
        "ok": ok,
        "connectorId": res.get("connector_id"),
        "toolsCount": res.get("tools_count", 0),
        "error": res.get("error", ""),
    }
    import json as _json
    html = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>Chandra MCP OAuth</title>
<style>body{{font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f7f3ee;color:#1f1812;padding:24px;}}
.card{{max-width:420px;background:#fff;border:1px solid #e7ddd2;border-radius:16px;padding:24px;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,.08)}}
h2{{margin:0 0 8px;font-size:18px}}p{{margin:0;font-size:13px;color:#625549;line-height:1.5}}</style></head>
<body><div class="card"><h2>{'Connected to MCP Server' if ok else 'Connection Error'}</h2><p>{escape(msg)}</p></div>
<script>
try {{ if (window.opener) window.opener.postMessage({_json.dumps(payload)}, '*'); }} catch (e) {{}}
{'setTimeout(function(){ window.close(); }, 900);' if ok else ''}
</script></body></html>"""
    return HTMLResponse(content=html, status_code=200 if ok else 400)
