"""SQLite persistence for AI Dots, shared Spaces/Pages, Dot memory, and HITL approvals."""
import json
from typing import List, Optional

from backend.db.core import get_db


def _hydrate_dot(row: Optional[dict]) -> Optional[dict]:
    if not row:
        return None
    d = dict(row)
    raw = d.get("mcp_connector_ids") or "[]"
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
        d["mcp_connector_ids"] = [int(x) for x in parsed if str(x).isdigit()] if isinstance(parsed, list) else []
    except Exception:
        d["mcp_connector_ids"] = []
    d["web_search_default"] = bool(d.get("web_search_default"))
    d["require_approval"] = bool(d.get("require_approval", 1))
    return d


def _hydrate_message(row: dict) -> dict:
    d = dict(row)
    for src_col, dst_col, default in (
        ("sources_json", "sources", []),
        ("steps_json", "steps", []),
        ("pending_approval_json", "pending_approval", None),
    ):
        raw = d.pop(src_col, None)
        if not raw:
            d[dst_col] = default
            continue
        try:
            d[dst_col] = json.loads(raw)
        except Exception:
            d[dst_col] = default
    return d


def list_dots(user_id: int) -> List[dict]:
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT d.*,
                   (SELECT count(*) FROM dot_spaces s WHERE s.dot_id = d.id AND (s.user_id = ? OR s.user_id IS NULL)) AS space_count
            FROM dots d
            WHERE d.user_id = ? OR d.user_id IS NULL
            ORDER BY (d.user_id IS NULL) ASC, d.id DESC
            """,
            (user_id, user_id),
        )
        return [_hydrate_dot(dict(r)) for r in cur.fetchall()]


def get_dot(dot_id: int, user_id: Optional[int] = None) -> Optional[dict]:
    with get_db() as conn:
        if user_id is None:
            row = conn.execute("SELECT * FROM dots WHERE id = ?", (dot_id,)).fetchone()
        else:
            row = conn.execute(
                "SELECT * FROM dots WHERE id = ? AND (user_id = ? OR user_id IS NULL)",
                (dot_id, user_id),
            ).fetchone()
        return _hydrate_dot(dict(row) if row else None)


def create_dot(
    user_id: int,
    name: str,
    role_title: str = "",
    avatar_emoji: str = "✨",
    color: str = "espresso",
    description: str = "",
    base_model: str = "qwen3.6:35b",
    system_prompt: str = "",
    memory_notes: str = "",
    web_search_default: bool = False,
    mcp_connector_ids: Optional[list[int]] = None,
    require_approval: bool = True,
    skill_id: Optional[int] = None,
) -> dict:
    clean_mcp = json.dumps([int(x) for x in (mcp_connector_ids or []) if str(x).isdigit()])
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO dots (
                user_id, name, role_title, avatar_emoji, color, description,
                base_model, system_prompt, memory_notes, web_search_default,
                mcp_connector_ids, require_approval, skill_id
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                name,
                role_title,
                avatar_emoji or "✨",
                color or "espresso",
                description,
                base_model or "qwen3.6:35b",
                system_prompt,
                memory_notes,
                1 if web_search_default else 0,
                clean_mcp,
                1 if require_approval else 0,
                skill_id,
            ),
        )
        row = conn.execute("SELECT * FROM dots WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _hydrate_dot(dict(row))


def update_dot(
    dot_id: int,
    user_id: int,
    is_admin: bool,
    name: str,
    role_title: str = "",
    avatar_emoji: str = "✨",
    color: str = "espresso",
    description: str = "",
    base_model: str = "qwen3.6:35b",
    system_prompt: str = "",
    memory_notes: str = "",
    web_search_default: bool = False,
    mcp_connector_ids: Optional[list[int]] = None,
    require_approval: bool = True,
    skill_id: Optional[int] = None,
) -> Optional[dict]:
    clean_mcp = json.dumps([int(x) for x in (mcp_connector_ids or []) if str(x).isdigit()])
    with get_db() as conn:
        params = (
            name,
            role_title,
            avatar_emoji or "✨",
            color or "espresso",
            description,
            base_model or "qwen3.6:35b",
            system_prompt,
            memory_notes,
            1 if web_search_default else 0,
            clean_mcp,
            1 if require_approval else 0,
            skill_id,
            dot_id,
        )
        if is_admin:
            cur = conn.execute(
                """
                UPDATE dots
                SET name = ?, role_title = ?, avatar_emoji = ?, color = ?, description = ?,
                    base_model = ?, system_prompt = ?, memory_notes = ?, web_search_default = ?,
                    mcp_connector_ids = ?, require_approval = ?, skill_id = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                params,
            )
        else:
            cur = conn.execute(
                """
                UPDATE dots
                SET name = ?, role_title = ?, avatar_emoji = ?, color = ?, description = ?,
                    base_model = ?, system_prompt = ?, memory_notes = ?, web_search_default = ?,
                    mcp_connector_ids = ?, require_approval = ?, skill_id = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND user_id = ?
                """,
                params + (user_id,),
            )
        if cur.rowcount == 0:
            return None
        row = conn.execute("SELECT * FROM dots WHERE id = ?", (dot_id,)).fetchone()
        return _hydrate_dot(dict(row))


def append_dot_memory(dot_id: int, user_id: int, is_admin: bool, note: str, replace: bool = False) -> Optional[dict]:
    note = (note or "").strip()
    if not note and not replace:
        return get_dot(dot_id, None if is_admin else user_id)
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dots WHERE id = ?", (dot_id,)).fetchone()
        if not row:
            return None
        if not is_admin and row["user_id"] not in (None, user_id):
            return None
        prev = (row["memory_notes"] or "").strip()
        if replace:
            new_mem = note
        else:
            bullet = note if note.startswith(("-", "*")) else f"- {note}"
            new_mem = f"{prev}\n{bullet}".strip() if prev else bullet
        conn.execute(
            "UPDATE dots SET memory_notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (new_mem, dot_id),
        )
        updated = conn.execute("SELECT * FROM dots WHERE id = ?", (dot_id,)).fetchone()
        return _hydrate_dot(dict(updated))


def delete_dot(dot_id: int, user_id: int, is_admin: bool = False) -> bool:
    with get_db() as conn:
        if is_admin:
            cur = conn.execute("DELETE FROM dots WHERE id = ?", (dot_id,))
        else:
            cur = conn.execute("DELETE FROM dots WHERE id = ? AND user_id = ?", (dot_id, user_id))
        return cur.rowcount > 0


# ─── Spaces / Pages ───────────────────────────────────────────────────────


def list_dot_spaces(user_id: int, dot_id: Optional[int] = None) -> List[dict]:
    with get_db() as conn:
        sql = """
            SELECT s.*, d.name AS dot_name, d.avatar_emoji AS dot_emoji, d.color AS dot_color,
                   (SELECT count(*) FROM dot_space_messages m WHERE m.space_id = s.id) AS message_count
            FROM dot_spaces s
            LEFT JOIN dots d ON s.dot_id = d.id
            WHERE (s.user_id = ? OR s.user_id IS NULL)
        """
        args: list = [user_id]
        if dot_id is not None:
            sql += " AND s.dot_id = ?"
            args.append(dot_id)
        sql += " ORDER BY s.updated_at DESC, s.id DESC"
        return [dict(r) for r in conn.execute(sql, tuple(args)).fetchall()]


def create_dot_space(
    user_id: int,
    title: str = "Untitled Page",
    dot_id: Optional[int] = None,
    icon: str = "📄",
    content: str = "",
) -> dict:
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO dot_spaces (user_id, dot_id, title, icon, content, revision)
            VALUES (?, ?, ?, ?, ?, 1)
            """,
            (user_id, dot_id, title.strip() or "Untitled Page", icon or "📄", content or ""),
        )
        row = conn.execute(
            """
            SELECT s.*, d.name AS dot_name, d.avatar_emoji AS dot_emoji, d.color AS dot_color
            FROM dot_spaces s
            LEFT JOIN dots d ON s.dot_id = d.id
            WHERE s.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)


def get_dot_space(space_id: int, user_id: int) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT s.*, d.name AS dot_name, d.avatar_emoji AS dot_emoji, d.color AS dot_color
            FROM dot_spaces s
            LEFT JOIN dots d ON s.dot_id = d.id
            WHERE s.id = ? AND (s.user_id = ? OR s.user_id IS NULL)
            """,
            (space_id, user_id),
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        msgs = conn.execute(
            "SELECT * FROM dot_space_messages WHERE space_id = ? ORDER BY id ASC",
            (space_id,),
        ).fetchall()
        d["messages"] = [_hydrate_message(dict(m)) for m in msgs]
        return d


def update_dot_space(
    space_id: int,
    user_id: int,
    title: Optional[str] = None,
    content: Optional[str] = None,
    dot_id: Optional[int] = None,
    icon: Optional[str] = None,
    clear_dot: bool = False,
) -> Optional[dict]:
    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM dot_spaces WHERE id = ? AND (user_id = ? OR user_id IS NULL)",
            (space_id, user_id),
        ).fetchone()
        if not existing:
            return None
        new_title = title.strip() if title is not None and title.strip() else existing["title"]
        new_content = existing["content"] if content is None else content
        new_icon = (icon or existing["icon"]) if icon is not None else existing["icon"]
        new_dot = None if clear_dot else (dot_id if dot_id is not None else existing["dot_id"])
        rev = int(existing["revision"] or 1) + (1 if content is not None and content != existing["content"] else 0)
        conn.execute(
            """
            UPDATE dot_spaces
            SET title = ?, content = ?, dot_id = ?, icon = ?, revision = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (new_title, new_content, new_dot, new_icon, rev, space_id),
        )
        row = conn.execute(
            """
            SELECT s.*, d.name AS dot_name, d.avatar_emoji AS dot_emoji, d.color AS dot_color
            FROM dot_spaces s
            LEFT JOIN dots d ON s.dot_id = d.id
            WHERE s.id = ?
            """,
            (space_id,),
        ).fetchone()
        return dict(row)


def delete_dot_space(space_id: int, user_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM dot_spaces WHERE id = ? AND user_id = ?",
            (space_id, user_id),
        )
        return cur.rowcount > 0


# ─── Space Messages & HITL Approvals ──────────────────────────────────────


def add_dot_space_message(
    space_id: int,
    role: str,
    text: str,
    dot_id: Optional[int] = None,
    sources: Optional[list[dict]] = None,
    steps: Optional[list] = None,
    pending_approval: Optional[dict] = None,
    tokens: int = 0,
    took: float = 0.0,
) -> dict:
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO dot_space_messages
                (space_id, dot_id, role, text, sources_json, steps_json, pending_approval_json, tokens, took)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                space_id,
                dot_id,
                role,
                text or "",
                json.dumps(sources or []),
                json.dumps(steps or []),
                json.dumps(pending_approval) if pending_approval else None,
                tokens,
                took,
            ),
        )
        conn.execute("UPDATE dot_spaces SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (space_id,))
        row = conn.execute("SELECT * FROM dot_space_messages WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _hydrate_message(dict(row))


def get_dot_space_message(message_id: int) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dot_space_messages WHERE id = ?", (message_id,)).fetchone()
        return _hydrate_message(dict(row)) if row else None


def update_dot_space_message(
    message_id: int,
    text: Optional[str] = None,
    sources: Optional[list[dict]] = None,
    steps: Optional[list] = None,
    pending_approval: Optional[dict] = None,
    tokens: Optional[int] = None,
    took: Optional[float] = None,
) -> Optional[dict]:
    with get_db() as conn:
        existing = conn.execute("SELECT * FROM dot_space_messages WHERE id = ?", (message_id,)).fetchone()
        if not existing:
            return None
        new_text = existing["text"] if text is None else text
        new_src = existing["sources_json"] if sources is None else json.dumps(sources)
        new_steps = existing["steps_json"] if steps is None else json.dumps(steps)
        new_pa = existing["pending_approval_json"] if pending_approval is None else json.dumps(pending_approval)
        new_tok = existing["tokens"] if tokens is None else tokens
        new_took = existing["took"] if took is None else took
        conn.execute(
            """
            UPDATE dot_space_messages
            SET text = ?, sources_json = ?, steps_json = ?, pending_approval_json = ?, tokens = ?, took = ?
            WHERE id = ?
            """,
            (new_text, new_src, new_steps, new_pa, new_tok, new_took, message_id),
        )
        row = conn.execute("SELECT * FROM dot_space_messages WHERE id = ?", (message_id,)).fetchone()
        return _hydrate_message(dict(row))
