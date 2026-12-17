"""Custom skilled models and knowledge base storage."""
import json
from typing import List, Optional

from backend.db.core import get_db


def _hydrate_skill(row: Optional[dict]) -> Optional[dict]:
    if not row:
        return None
    d = dict(row)
    raw = d.get("mcp_connector_ids") or "[]"
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
        d["mcp_connector_ids"] = [int(x) for x in parsed if str(x).isdigit()] if isinstance(parsed, list) else []
    except Exception:
        d["mcp_connector_ids"] = []
    raw_sw = d.get("shared_with") or "[]"
    try:
        sw = json.loads(raw_sw) if isinstance(raw_sw, str) else raw_sw
        d["shared_with"] = [str(x).strip().lower() for x in sw if str(x).strip()] if isinstance(sw, list) else []
    except Exception:
        d["shared_with"] = []
    d["is_shared"] = bool(d.get("is_shared"))
    return d


def _clean_shared_with(shared_with: Optional[list[str]]) -> str:
    seen: list[str] = []
    for item in (shared_with or []):
        em = str(item or "").strip().lower()
        if em and em not in seen:
            seen.append(em)
    return json.dumps(seen)


def list_skilled_models(user_id: int, user_email: str = "") -> List[dict]:
    clean_email = (user_email or "").strip().lower()
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT s.id, s.user_id, u.username, u.email AS owner_email, s.name, s.base_model,
                   s.system_prompt, s.knowledge_base, s.web_search_default,
                   s.mcp_connector_ids, s.is_shared, s.shared_with, s.created_at
            FROM skilled_models s
            LEFT JOIN users u ON s.user_id = u.id
            ORDER BY s.id DESC
            """,
        )
        out = []
        for r in cur.fetchall():
            d = _hydrate_skill(dict(r))
            is_owner = d.get("user_id") == user_id or d.get("user_id") is None
            can_see = is_owner or d.get("is_shared") or (clean_email and clean_email in d.get("shared_with", []))
            if not can_see:
                continue
            d["is_owner"] = is_owner
            out.append(d)
        return out


def get_skilled_model(skill_id: int) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM skilled_models WHERE id = ?", (skill_id,)).fetchone()
        return _hydrate_skill(dict(row) if row else None)


def get_skilled_model_by_name(name: str) -> Optional[dict]:
    clean = (name or "").strip().lower()
    if not clean:
        return None
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM skilled_models WHERE lower(name) = ? ORDER BY id DESC LIMIT 1",
            (clean,),
        ).fetchone()
        return _hydrate_skill(dict(row) if row else None)


def create_skilled_model(
    user_id: int,
    name: str,
    base_model: str,
    system_prompt: str,
    knowledge_base: str,
    web_search_default: bool = False,
    mcp_connector_ids: Optional[list[int]] = None,
    is_shared: bool = False,
    shared_with: Optional[list[str]] = None,
) -> dict:
    clean_mcp = json.dumps([int(x) for x in (mcp_connector_ids or []) if str(x).isdigit()])
    clean_sw = _clean_shared_with(shared_with)
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO skilled_models (user_id, name, base_model, system_prompt, knowledge_base, web_search_default, mcp_connector_ids, is_shared, shared_with)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, name, base_model, system_prompt, knowledge_base, 1 if web_search_default else 0, clean_mcp, 1 if is_shared else 0, clean_sw),
        )
        row = conn.execute("SELECT * FROM skilled_models WHERE id = ?", (cur.lastrowid,)).fetchone()
        res = _hydrate_skill(dict(row))
        res["is_owner"] = True
        return res


def update_skilled_model(
    skill_id: int,
    user_id: int,
    is_admin: bool,
    name: str,
    base_model: str,
    system_prompt: str,
    knowledge_base: str,
    web_search_default: bool = False,
    mcp_connector_ids: Optional[list[int]] = None,
    is_shared: bool = False,
    shared_with: Optional[list[str]] = None,
) -> Optional[dict]:
    clean_mcp = json.dumps([int(x) for x in (mcp_connector_ids or []) if str(x).isdigit()])
    clean_sw = _clean_shared_with(shared_with)
    with get_db() as conn:
        if is_admin:
            cur = conn.execute(
                """
                UPDATE skilled_models
                SET name = ?, base_model = ?, system_prompt = ?, knowledge_base = ?, web_search_default = ?, mcp_connector_ids = ?, is_shared = ?, shared_with = ?
                WHERE id = ?
                """,
                (name, base_model, system_prompt, knowledge_base, 1 if web_search_default else 0, clean_mcp, 1 if is_shared else 0, clean_sw, skill_id),
            )
        else:
            cur = conn.execute(
                """
                UPDATE skilled_models
                SET name = ?, base_model = ?, system_prompt = ?, knowledge_base = ?, web_search_default = ?, mcp_connector_ids = ?, is_shared = ?, shared_with = ?
                WHERE id = ? AND (user_id = ? OR user_id IS NULL)
                """,
                (name, base_model, system_prompt, knowledge_base, 1 if web_search_default else 0, clean_mcp, 1 if is_shared else 0, clean_sw, skill_id, user_id),
            )
        if cur.rowcount == 0:
            return None
        row = conn.execute("SELECT * FROM skilled_models WHERE id = ?", (skill_id,)).fetchone()
        res = _hydrate_skill(dict(row))
        res["is_owner"] = True
        return res


def delete_skilled_model(skill_id: int, user_id: int, is_admin: bool = False) -> bool:
    with get_db() as conn:
        if is_admin:
            cur = conn.execute("DELETE FROM skilled_models WHERE id = ?", (skill_id,))
        else:
            cur = conn.execute("DELETE FROM skilled_models WHERE id = ? AND (user_id = ? OR user_id IS NULL)", (skill_id, user_id))
        return cur.rowcount > 0
