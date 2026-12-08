"""MCP connector storage for Zoho MCP, Notion MCP, and custom Streamable HTTP / SSE servers."""
import json
from typing import Any, Optional

from backend.db.core import get_db

_MASK_TOKEN = "••••••••"


def _loads_json(raw: Optional[str], fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        val = json.loads(raw)
        return val if isinstance(val, type(fallback)) else fallback
    except Exception:
        return fallback


def _mask_headers(headers: dict[str, str]) -> dict[str, str]:
    """Return headers with sensitive token values masked for API responses."""
    out: dict[str, str] = {}
    for k, v in (headers or {}).items():
        val = str(v or "")
        if len(val) <= 8:
            out[k] = _MASK_TOKEN if val else ""
        else:
            out[k] = f"{val[:4]}{_MASK_TOKEN}{val[-4:]}"
    return out


def _serialize_connector(row: Optional[dict], include_secrets: bool = False) -> Optional[dict]:
    if not row:
        return None
    d = dict(row)
    headers = _loads_json(d.pop("headers_json", "{}"), {})
    oauth_raw = _loads_json(d.pop("oauth_json", "{}"), {})
    allowed_tools = _loads_json(d.pop("allowed_tools_json", "[]"), [])
    cached_tools = _loads_json(d.pop("cached_tools_json", "[]"), [])
    tokens = oauth_raw.get("tokens") if isinstance(oauth_raw, dict) else None
    d["enabled"] = bool(d.get("enabled", 1))
    d["auth_mode"] = d.get("auth_mode") or ("oauth" if tokens else "bearer" if headers else "none")
    d["oauth_connected"] = bool(isinstance(tokens, dict) and tokens.get("access_token"))
    d["oauth_scope"] = (tokens.get("scope") or "") if isinstance(tokens, dict) else ""
    d["has_auth"] = bool(headers) or d["oauth_connected"]
    d["headers"] = headers if include_secrets else _mask_headers(headers)
    if include_secrets:
        d["oauth_state"] = oauth_raw if isinstance(oauth_raw, dict) else {}
    d["allowed_tools"] = [str(t) for t in allowed_tools if t]
    d["cached_tools"] = cached_tools
    return d


def list_mcp_connectors(user_id: int, include_secrets: bool = False) -> list[dict]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT m.*, u.username
            FROM mcp_connectors m
            LEFT JOIN users u ON m.user_id = u.id
            WHERE m.user_id = ? OR m.user_id IS NULL
            ORDER BY m.id DESC
            """,
            (user_id,),
        ).fetchall()
        return [_serialize_connector(dict(r), include_secrets=include_secrets) for r in rows]


def get_mcp_connector(connector_id: int, include_secrets: bool = True) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM mcp_connectors WHERE id = ?", (connector_id,)).fetchone()
        return _serialize_connector(dict(row) if row else None, include_secrets=include_secrets)


def get_mcp_connectors_by_ids(connector_ids: list[int], user_id: Optional[int], is_admin: bool = False) -> list[dict]:
    """Return enabled connectors matching connector_ids that the user is allowed to invoke."""
    clean_ids = [int(i) for i in connector_ids if str(i).isdigit()]
    if not clean_ids:
        return []
    placeholders = ",".join("?" for _ in clean_ids)
    with get_db() as conn:
        rows = conn.execute(
            f"SELECT * FROM mcp_connectors WHERE id IN ({placeholders}) AND enabled = 1",
            clean_ids,
        ).fetchall()
    out: list[dict] = []
    for r in rows:
        item = _serialize_connector(dict(r), include_secrets=True)
        if not item:
            continue
        owner = item.get("user_id")
        if owner is None or is_admin or (user_id is not None and owner == user_id):
            out.append(item)
    return out


def create_mcp_connector(
    user_id: Optional[int],
    name: str,
    provider: str,
    transport: str,
    url: str,
    auth_mode: str = "none",
    headers: Optional[dict[str, str]] = None,
    allowed_tools: Optional[list[str]] = None,
    cached_tools: Optional[list[dict]] = None,
    enabled: bool = True,
) -> dict:
    clean_headers = {str(k).strip(): str(v).strip() for k, v in (headers or {}).items() if str(k).strip() and str(v).strip()}
    clean_allowed = [str(t).strip() for t in (allowed_tools or []) if str(t).strip()]
    mode = (auth_mode or ("bearer" if clean_headers else "none")).strip().lower()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO mcp_connectors (
                user_id, name, provider, transport, url, auth_mode, headers_json,
                allowed_tools_json, cached_tools_json, enabled
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                name,
                provider or "custom",
                transport or "streamable_http",
                url,
                mode,
                json.dumps(clean_headers),
                json.dumps(clean_allowed),
                json.dumps(cached_tools or []),
                1 if enabled else 0,
            ),
        )
        row = conn.execute("SELECT * FROM mcp_connectors WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _serialize_connector(dict(row), include_secrets=False)


def update_mcp_connector(
    connector_id: int,
    user_id: int,
    is_admin: bool,
    name: str,
    provider: str,
    transport: str,
    url: str,
    auth_mode: Optional[str] = None,
    headers: Optional[dict[str, str]] = None,
    allowed_tools: Optional[list[str]] = None,
    enabled: bool = True,
) -> Optional[dict]:
    existing = get_mcp_connector(connector_id, include_secrets=True)
    if not existing:
        return None
    if not is_admin and existing.get("user_id") != user_id:
        return None

    old_headers = existing.get("headers") or {}
    if headers is None:
        merged_headers = old_headers
    else:
        merged_headers: dict[str, str] = {}
        for k, v in headers.items():
            key = str(k).strip()
            val = str(v or "").strip()
            if not key or not val:
                continue
            # Keep existing secret if UI sent back masked placeholder unchanged.
            merged_headers[key] = old_headers[key] if (_MASK_TOKEN in val and key in old_headers) else val

    clean_allowed = [str(t).strip() for t in (allowed_tools or []) if str(t).strip()]
    mode = (auth_mode or existing.get("auth_mode") or "none").strip().lower()
    with get_db() as conn:
        conn.execute(
            """
            UPDATE mcp_connectors
            SET name = ?, provider = ?, transport = ?, url = ?, auth_mode = ?, headers_json = ?,
                allowed_tools_json = ?, enabled = ?
            WHERE id = ?
            """,
            (
                name,
                provider or "custom",
                transport or "streamable_http",
                url,
                mode,
                json.dumps(merged_headers),
                json.dumps(clean_allowed),
                1 if enabled else 0,
                connector_id,
            ),
        )
        row = conn.execute("SELECT * FROM mcp_connectors WHERE id = ?", (connector_id,)).fetchone()
        return _serialize_connector(dict(row), include_secrets=False)


def get_mcp_oauth_state(connector_id: int) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT oauth_json FROM mcp_connectors WHERE id = ?", (connector_id,)).fetchone()
        return _loads_json(row["oauth_json"] if row else "{}", {})


def save_mcp_oauth_state(
    connector_id: int,
    tokens: Optional[dict] = None,
    client_info: Optional[dict] = None,
    redirect_uri: Optional[str] = None,
) -> None:
    state = get_mcp_oauth_state(connector_id)
    if tokens is not None:
        state["tokens"] = tokens
    if client_info is not None:
        state["client_info"] = client_info
    if redirect_uri is not None:
        state["redirect_uri"] = redirect_uri
    with get_db() as conn:
        conn.execute("UPDATE mcp_connectors SET oauth_json = ?, auth_mode = 'oauth' WHERE id = ?", (json.dumps(state), connector_id))


def clear_mcp_oauth_state(connector_id: int) -> None:
    with get_db() as conn:
        conn.execute("UPDATE mcp_connectors SET oauth_json = '{}' WHERE id = ?", (connector_id,))


def update_mcp_connector_discovery(
    connector_id: int,
    cached_tools: Optional[list[dict]] = None,
    last_error: str = "",
) -> Optional[dict]:
    with get_db() as conn:
        if cached_tools is not None:
            conn.execute(
                """
                UPDATE mcp_connectors
                SET cached_tools_json = ?, last_error = ?, last_tested_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (json.dumps(cached_tools), last_error, connector_id),
            )
        else:
            conn.execute(
                "UPDATE mcp_connectors SET last_error = ?, last_tested_at = CURRENT_TIMESTAMP WHERE id = ?",
                (last_error, connector_id),
            )
        row = conn.execute("SELECT * FROM mcp_connectors WHERE id = ?", (connector_id,)).fetchone()
        return _serialize_connector(dict(row) if row else None, include_secrets=False)


def delete_mcp_connector(connector_id: int, user_id: int, is_admin: bool = False) -> bool:
    with get_db() as conn:
        if is_admin:
            cur = conn.execute("DELETE FROM mcp_connectors WHERE id = ?", (connector_id,))
        else:
            cur = conn.execute("DELETE FROM mcp_connectors WHERE id = ? AND user_id = ?", (connector_id, user_id))
        return cur.rowcount > 0
