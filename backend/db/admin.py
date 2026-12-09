"""Admin summary and table-maintenance operations."""
from typing import Optional

from backend.db.core import get_db

_ADMIN_TABLES = {
    "extractions": "extractions",
    "keys": "api_keys",
    "api_keys": "api_keys",
    "users": "users",
    "error_logs": "error_logs",
}


def get_db_summary() -> dict:
    with get_db() as conn:
        u_count = conn.execute("SELECT count(*) FROM users").fetchone()[0]
        k_count = conn.execute("SELECT count(*) FROM api_keys WHERE is_active = 1").fetchone()[0]
        e_count, total_tokens = conn.execute("SELECT count(*), coalesce(sum(total_tokens), 0) FROM extractions").fetchone()
        err_count = conn.execute("SELECT count(*) FROM error_logs").fetchone()[0]
        return {
            "users_count": u_count,
            "api_keys_count": k_count,
            "extractions_count": e_count,
            "total_tokens": total_tokens,
            "error_logs_count": err_count,
        }


def admin_delete_row(table: str, row_id: int) -> bool:
    """Delete a single row by ID from an allowlisted admin table."""
    tbl = _ADMIN_TABLES.get(table)
    if not tbl:
        raise ValueError(f"Unsupported table: {table}")
    with get_db() as conn:
        cur = conn.execute(f"DELETE FROM {tbl} WHERE id = ?", (row_id,))
        return cur.rowcount > 0


def admin_clear_table(table: str, exclude_user_id: Optional[int] = None) -> int:
    """Delete all rows from an allowlisted admin table (optionally excluding the current user)."""
    tbl = _ADMIN_TABLES.get(table)
    if not tbl:
        raise ValueError(f"Unsupported table: {table}")
    with get_db() as conn:
        if tbl == "users" and exclude_user_id is not None:
            cur = conn.execute("DELETE FROM users WHERE id != ?", (exclude_user_id,))
        else:
            cur = conn.execute(f"DELETE FROM {tbl}")
        return cur.rowcount
