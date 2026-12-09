"""User accounts and per-user cloud quota helpers."""
from typing import List, Optional, Tuple

from backend.db.core import get_db


def get_or_create_user(username: str, email: str, role: str = "user", auth_provider: str = "authentik") -> dict:
    # Usernames/emails are case-insensitive: "Sujitha@x" and "sujitha@x" are the same person.
    username = (username or "").strip().lower()
    email = (email or "").strip().lower()
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ? ORDER BY id LIMIT 1",
            (username, email),
        ).fetchone()
        if row:
            if role and row["role"] != role:
                conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, row["id"]))
                return dict(conn.execute("SELECT * FROM users WHERE id = ?", (row["id"],)).fetchone())
            return dict(row)
        conn.execute(
            "INSERT INTO users (username, email, role, auth_provider) VALUES (?, ?, ?, ?)",
            (username, email, role, auth_provider),
        )
        return dict(conn.execute("SELECT * FROM users WHERE lower(username) = ? ORDER BY id LIMIT 1", (username,)).fetchone())


def get_user_by_username(username: str) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE lower(username) = lower(?) ORDER BY id LIMIT 1", ((username or "").strip(),)
        ).fetchone()
        return dict(row) if row else None


def update_user_role(user_id: int, role: str) -> None:
    with get_db() as conn:
        conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, user_id))


def get_user_by_id(user_id: int) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None


def get_all_users() -> List[dict]:
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT id, username, email, role, auth_provider,
                   allow_cloud, cloud_request_limit, cloud_token_limit,
                   cloud_requests_used, cloud_tokens_used, allowed_cloud_models,
                   created_at
            FROM users ORDER BY id DESC
            """
        )
        return [dict(r) for r in cur.fetchall()]


def update_user_cloud_limits(
    user_id: int,
    allow_cloud: bool,
    cloud_request_limit: int,
    cloud_token_limit: int,
    allowed_cloud_models: str = "*",
    reset_usage: bool = False,
) -> Optional[dict]:
    with get_db() as conn:
        if reset_usage:
            conn.execute(
                """
                UPDATE users
                SET allow_cloud = ?, cloud_request_limit = ?, cloud_token_limit = ?,
                    allowed_cloud_models = ?, cloud_requests_used = 0, cloud_tokens_used = 0
                WHERE id = ?
                """,
                (1 if allow_cloud else 0, cloud_request_limit, cloud_token_limit, allowed_cloud_models, user_id),
            )
        else:
            conn.execute(
                """
                UPDATE users
                SET allow_cloud = ?, cloud_request_limit = ?, cloud_token_limit = ?, allowed_cloud_models = ?
                WHERE id = ?
                """,
                (1 if allow_cloud else 0, cloud_request_limit, cloud_token_limit, allowed_cloud_models, user_id),
            )
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None


def check_user_cloud_access(user_id: int, model_id: str) -> Tuple[bool, str]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            return False, "User not found"
        u = dict(row)
        if not u.get("allow_cloud", 1):
            return False, f"Cloud model access is disabled for {u['username']}"
        allowed = (u.get("allowed_cloud_models") or "*").strip()
        if allowed != "*":
            allowed_set = {x.strip() for x in allowed.split(",") if x.strip()}
            if model_id not in allowed_set:
                return False, f"Model '{model_id}' is not enabled for {u['username']}"
        req_limit = int(u.get("cloud_request_limit") or 0)
        tok_limit = int(u.get("cloud_token_limit") or 0)
        if req_limit > 0 and int(u.get("cloud_requests_used") or 0) >= req_limit:
            return False, f"Cloud request limit reached ({req_limit}/{req_limit}) for {u['username']}"
        if tok_limit > 0 and int(u.get("cloud_tokens_used") or 0) >= tok_limit:
            return False, f"Cloud token limit reached ({tok_limit:,}) for {u['username']}"
        return True, ""


def increment_user_cloud_usage(user_id: int, tokens: int) -> None:
    with get_db() as conn:
        conn.execute(
            """
            UPDATE users
            SET cloud_requests_used = coalesce(cloud_requests_used, 0) + 1,
                cloud_tokens_used = coalesce(cloud_tokens_used, 0) + ?
            WHERE id = ?
            """,
            (max(0, int(tokens)), user_id),
        )
