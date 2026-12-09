"""API key generation, verification, renaming, revocation, and listing."""
import hashlib
import secrets
from typing import List, Optional, Tuple

from backend.db.core import get_db


def hash_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def create_api_key(user_id: int, name: str) -> Tuple[str, dict]:
    raw_token = secrets.token_urlsafe(32)
    raw_key = f"sk-loomi-{raw_token}"
    h = hash_key(raw_key)
    prefix = f"sk-loomi-...{raw_token[-6:]}"

    with get_db() as conn:
        conn.execute(
            "INSERT INTO api_keys (user_id, name, key_hash, key_prefix) VALUES (?, ?, ?, ?)",
            (user_id, name.strip() or "Default Key", h, prefix),
        )
        row = dict(conn.execute("SELECT * FROM api_keys WHERE key_hash = ?", (h,)).fetchone())
    return raw_key, row


def verify_api_key(raw_key: str) -> Optional[Tuple[dict, dict]]:
    if not raw_key or not raw_key.startswith(("sk-loomi-", "sk-chandra-")):
        return None
    h = hash_key(raw_key)
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT k.*, u.username, u.email, u.role
            FROM api_keys k
            JOIN users u ON k.user_id = u.id
            WHERE k.key_hash = ? AND k.is_active = 1
            """,
            (h,),
        ).fetchone()
        if not row:
            return None
        data = dict(row)
        user_data = {
            "id": data["user_id"],
            "username": data["username"],
            "email": data["email"],
            "role": data["role"],
        }
        key_data = {
            "id": data["id"],
            "user_id": data["user_id"],
            "name": data["name"],
            "key_prefix": data["key_prefix"],
            "token_count": data["token_count"],
            "request_count": data["request_count"],
        }
        return key_data, user_data


def list_api_keys(user_id: int) -> List[dict]:
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT id, name, key_prefix, token_count, request_count, is_active, created_at, last_used_at
            FROM api_keys
            WHERE user_id = ?
            ORDER BY id DESC
            """,
            (user_id,),
        )
        return [dict(r) for r in cur.fetchall()]


def rename_api_key(user_id: int, key_id: int, name: str) -> Optional[dict]:
    clean = (name or "").strip()[:60]
    if not clean:
        return None
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE api_keys SET name = ? WHERE id = ? AND user_id = ?",
            (clean, key_id, user_id),
        )
        if cur.rowcount == 0:
            return None
        row = conn.execute(
            """
            SELECT id, name, key_prefix, token_count, request_count, is_active, created_at, last_used_at
            FROM api_keys
            WHERE id = ?
            """,
            (key_id,),
        ).fetchone()
        return dict(row) if row else None


def revoke_api_key(user_id: int, key_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute("UPDATE api_keys SET is_active = 0 WHERE id = ? AND user_id = ?", (key_id, user_id))
        return cur.rowcount > 0


def delete_api_key(user_id: int, key_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM api_keys WHERE id = ? AND user_id = ?", (key_id, user_id))
        return cur.rowcount > 0


def get_all_api_keys() -> List[dict]:
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT k.id, k.user_id, u.username, k.name, k.key_prefix, k.token_count,
                   k.request_count, k.is_active, k.created_at, k.last_used_at
            FROM api_keys k
            LEFT JOIN users u ON k.user_id = u.id
            ORDER BY k.id DESC
            """
        )
        return [dict(r) for r in cur.fetchall()]
