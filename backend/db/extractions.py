"""Extractions, follow-up chat messages, and user/admin usage stats."""
import json
from typing import List, Optional

from backend.db.core import get_db


def record_extraction(
    user_id: Optional[int],
    api_key_id: Optional[int],
    filename: str,
    model: str,
    method: str,
    prompt_tokens: int,
    completion_tokens: int,
    took_seconds: float,
    text: str,
    prompt: str = "",
    meta: Optional[dict] = None,
) -> int:
    total_tokens = prompt_tokens + completion_tokens
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO extractions
            (user_id, api_key_id, filename, model, method, prompt_tokens, completion_tokens, total_tokens, took_seconds, text, prompt, meta_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, api_key_id, filename, model, method, prompt_tokens, completion_tokens, total_tokens, took_seconds, text, prompt, json.dumps(meta) if meta else None),
        )
        ext_id = cur.lastrowid

        if api_key_id:
            conn.execute(
                """
                UPDATE api_keys
                SET request_count = request_count + 1,
                    token_count = token_count + ?,
                    last_used_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (total_tokens, api_key_id),
            )
        return ext_id


def list_extractions(user_id: Optional[int] = None, limit: int = 50, offset: int = 0) -> List[dict]:
    with get_db() as conn:
        if user_id:
            cur = conn.execute(
                """
                SELECT e.id, e.user_id, e.api_key_id, k.name as api_key_name,
                       e.filename, e.model, e.method, e.prompt_tokens,
                       e.completion_tokens, e.total_tokens, e.took_seconds, e.text,
                       e.created_at, substr(e.text, 1, 150) as preview
                FROM extractions e
                LEFT JOIN api_keys k ON e.api_key_id = k.id
                WHERE e.user_id = ?
                ORDER BY e.id DESC
                LIMIT ? OFFSET ?
                """,
                (user_id, limit, offset),
            )
        else:
            cur = conn.execute(
                """
                SELECT e.id, e.user_id, e.api_key_id, k.name as api_key_name,
                       e.filename, e.model, e.method, e.prompt_tokens,
                       e.completion_tokens, e.total_tokens, e.took_seconds, e.text,
                       e.created_at, substr(e.text, 1, 150) as preview
                FROM extractions e
                LEFT JOIN api_keys k ON e.api_key_id = k.id
                ORDER BY e.id DESC
                LIMIT ? OFFSET ?
                """,
                (limit, offset),
            )
        return [dict(r) for r in cur.fetchall()]


def get_extraction_by_id(ext_id: int) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT e.id, e.user_id, u.username, e.api_key_id, k.name as api_key_name,
                   e.filename, e.model, e.method,
                   e.prompt_tokens, e.completion_tokens, e.total_tokens, e.took_seconds,
                   e.text, e.prompt, e.meta_json, e.created_at
            FROM extractions e
            LEFT JOIN users u ON e.user_id = u.id
            LEFT JOIN api_keys k ON e.api_key_id = k.id
            WHERE e.id = ?
            """,
            (ext_id,),
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        try:
            d["meta"] = json.loads(d.pop("meta_json") or "{}")
        except Exception:
            d["meta"] = {}
        d["messages"] = get_chat_messages(ext_id)
        return d


def merge_extraction_meta(ext_id: int, patch: dict) -> None:
    """Shallow-merge keys into an extraction's meta_json, appending any new attachment metadata."""
    if not patch:
        return
    with get_db() as conn:
        row = conn.execute("SELECT meta_json FROM extractions WHERE id = ?", (ext_id,)).fetchone()
        if not row:
            return
        try:
            meta = json.loads(row["meta_json"] or "{}")
        except Exception:
            meta = {}
        if isinstance(patch.get("attachments"), list) and isinstance(meta.get("attachments"), list):
            prev = list(meta["attachments"])
            meta.update(patch)
            meta["attachments"] = prev + list(patch["attachments"])
        else:
            meta.update(patch)
        conn.execute("UPDATE extractions SET meta_json = ? WHERE id = ?", (json.dumps(meta), ext_id))


def add_chat_message(
    extraction_id: int,
    role: str,
    text: str,
    model: str = "",
    sources: Optional[List[dict]] = None,
    tokens: int = 0,
    took: float = 0.0,
) -> int:
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO chat_messages (extraction_id, role, text, model, sources_json, tokens, took)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (extraction_id, role, text, model, json.dumps(sources or []), tokens, took),
        )
        return cur.lastrowid


def get_chat_messages(extraction_id: int) -> List[dict]:
    with get_db() as conn:
        cur = conn.execute(
            "SELECT id, role, text, model, sources_json, tokens, took, created_at FROM chat_messages WHERE extraction_id = ? ORDER BY id ASC",
            (extraction_id,),
        )
        out = []
        for r in cur.fetchall():
            d = dict(r)
            try:
                d["sources"] = json.loads(d.pop("sources_json") or "[]")
            except Exception:
                d["sources"] = []
            out.append(d)
        return out


def get_user_stats(user_id: int) -> dict:
    with get_db() as conn:
        ext_count, total_tokens = conn.execute(
            "SELECT count(*), coalesce(sum(total_tokens), 0) FROM extractions WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        active_keys = conn.execute(
            "SELECT count(*) FROM api_keys WHERE user_id = ? AND is_active = 1",
            (user_id,),
        ).fetchone()[0]
        return {
            "extractions_count": ext_count,
            "total_tokens": total_tokens,
            "active_api_keys": active_keys,
        }


def get_admin_extractions(limit: int = 250) -> List[dict]:
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT e.id, e.user_id, coalesce(u.username, 'external/anonymous') as username,
                   e.filename, e.model, e.method, e.prompt_tokens, e.completion_tokens,
                   e.total_tokens, e.took_seconds, e.text, e.created_at
            FROM extractions e
            LEFT JOIN users u ON e.user_id = u.id
            ORDER BY e.id DESC
            LIMIT ?
            """,
            (limit,),
        )
        return [dict(r) for r in cur.fetchall()]
