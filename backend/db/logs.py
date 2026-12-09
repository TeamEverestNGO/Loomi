"""Process and error logging helpers for SQLite."""
from typing import List, Optional

from backend.db.core import get_db


def log_error(
    source: str,
    error_message: str,
    *,
    user_id: Optional[int] = None,
    level: str = "error",
    endpoint: str = "",
    filename: str = "",
    model: str = "",
    status_code: int = 500,
    details: str = "",
    took_seconds: float = 0.0,
) -> Optional[int]:
    """Persist a failed process or extraction error to error_logs without raising."""
    try:
        msg = str(error_message or "Unknown error").strip()[:2000]
        det = str(details or "").strip()[:8000]
        with get_db() as conn:
            cur = conn.execute(
                """
                INSERT INTO error_logs
                    (user_id, level, source, endpoint, filename, model, status_code, error_message, details, took_seconds)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    (level or "error")[:20],
                    (source or "backend")[:80],
                    (endpoint or "")[:200],
                    (filename or "")[:255],
                    (model or "")[:120],
                    int(status_code or 500),
                    msg,
                    det,
                    round(float(took_seconds or 0.0), 3),
                ),
            )
            return cur.lastrowid
    except Exception as exc:
        print(f"[error_logs] failed to persist log: {exc}", flush=True)
        return None


def get_admin_error_logs(limit: int = 250) -> List[dict]:
    """Return recent error_logs joined with username for the admin panel."""
    with get_db() as conn:
        cur = conn.execute(
            """
            SELECT l.id, l.user_id, coalesce(u.username, '') AS username,
                   l.level, l.source, l.endpoint, l.filename, l.model,
                   l.status_code, l.error_message, l.details, l.took_seconds, l.created_at
            FROM error_logs l
            LEFT JOIN users u ON l.user_id = u.id
            ORDER BY l.id DESC
            LIMIT ?
            """,
            (max(1, min(int(limit or 250), 1000)),),
        )
        return [dict(r) for r in cur.fetchall()]
