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
    return d


def list_skilled_models(user_id: int) -> List[dict]:
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT s.id, s.user_id, u.username, s.name, s.base_model,
                   s.system_prompt, s.knowledge_base, s.web_search_default,
                   s.mcp_connector_ids, s.created_at
            FROM skilled_models s
            LEFT JOIN users u ON s.user_id = u.id
            WHERE s.user_id = ? OR s.user_id IS NULL
            ORDER BY s.id DESC
            """,
            (user_id,),
        )
        return [_hydrate_skill(dict(r)) for r in cur.fetchall()]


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
) -> dict:
    clean_mcp = json.dumps([int(x) for x in (mcp_connector_ids or []) if str(x).isdigit()])
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO skilled_models (user_id, name, base_model, system_prompt, knowledge_base, web_search_default, mcp_connector_ids)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, name, base_model, system_prompt, knowledge_base, 1 if web_search_default else 0, clean_mcp),
        )
        row = conn.execute("SELECT * FROM skilled_models WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _hydrate_skill(dict(row))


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
) -> Optional[dict]:
    clean_mcp = json.dumps([int(x) for x in (mcp_connector_ids or []) if str(x).isdigit()])
    with get_db() as conn:
        if is_admin:
            cur = conn.execute(
                """
                UPDATE skilled_models
                SET name = ?, base_model = ?, system_prompt = ?, knowledge_base = ?, web_search_default = ?, mcp_connector_ids = ?
                WHERE id = ?
                """,
                (name, base_model, system_prompt, knowledge_base, 1 if web_search_default else 0, clean_mcp, skill_id),
            )
        else:
            cur = conn.execute(
                """
                UPDATE skilled_models
                SET name = ?, base_model = ?, system_prompt = ?, knowledge_base = ?, web_search_default = ?, mcp_connector_ids = ?
                WHERE id = ? AND (user_id = ? OR user_id IS NULL)
                """,
                (name, base_model, system_prompt, knowledge_base, 1 if web_search_default else 0, clean_mcp, skill_id, user_id),
            )
        if cur.rowcount == 0:
            return None
        row = conn.execute("SELECT * FROM skilled_models WHERE id = ?", (skill_id,)).fetchone()
        return _hydrate_skill(dict(row))


def delete_skilled_model(skill_id: int, user_id: int, is_admin: bool = False) -> bool:
    with get_db() as conn:
        if is_admin:
            cur = conn.execute("DELETE FROM skilled_models WHERE id = ?", (skill_id,))
        else:
            cur = conn.execute("DELETE FROM skilled_models WHERE id = ? AND (user_id = ? OR user_id IS NULL)", (skill_id, user_id))
        return cur.rowcount > 0
