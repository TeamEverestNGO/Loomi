"""Cloud model configuration registry."""
from typing import List, Optional

from backend.db.core import get_db


def list_cloud_models(enabled_only: bool = False) -> List[dict]:
    with get_db() as conn:
        q = "SELECT id, label, provider, endpoint_url, api_key, enabled, created_at FROM cloud_models"
        if enabled_only:
            q += " WHERE enabled = 1"
        q += " ORDER BY id ASC"
        return [dict(r) for r in conn.execute(q).fetchall()]


def get_cloud_model(model_id: str) -> Optional[dict]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM cloud_models WHERE id = ?", (model_id,)).fetchone()
        return dict(row) if row else None


def upsert_cloud_model(
    model_id: str,
    label: str,
    provider: str = "ollama-cloud",
    endpoint_url: str = "",
    api_key: str = "",
    enabled: bool = True,
) -> dict:
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO cloud_models (id, label, provider, endpoint_url, api_key, enabled)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                label = excluded.label,
                provider = excluded.provider,
                endpoint_url = excluded.endpoint_url,
                api_key = CASE WHEN excluded.api_key != '' THEN excluded.api_key ELSE cloud_models.api_key END,
                enabled = excluded.enabled
            """,
            (model_id, label, provider, endpoint_url, api_key, 1 if enabled else 0),
        )
        return dict(conn.execute("SELECT * FROM cloud_models WHERE id = ?", (model_id,)).fetchone())


def delete_cloud_model(model_id: str) -> bool:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM cloud_models WHERE id = ?", (model_id,))
        return cur.rowcount > 0
