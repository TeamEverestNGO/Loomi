"""Admin database explorer endpoints (/api/admin/*)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import db
from backend.deps import require_admin
from backend.schemas import CloudModelRequest, UserCloudLimitRequest
from backend.services import schema_admin

router = APIRouter(prefix="/api/admin", tags=["admin"])
_ALLOWED_TABLES = {"extractions", "keys", "api_keys", "users", "error_logs"}


class SqlRequest(BaseModel):
    sql: str


class InsertRowRequest(BaseModel):
    values: dict = {}


@router.get("/tables/{table}/rows")
def get_table_rows(
    table: str,
    limit: int = 100,
    offset: int = 0,
    search: str = "",
    sort_col: str = "",
    sort_dir: str = "desc",
    user_and_key=Depends(require_admin),
):
    """Fetch paginated rows from any table/view in chandra.db."""
    try:
        return schema_admin.list_table_rows(table, limit=limit, offset=offset, search=search, sort_col=sort_col, sort_dir=sort_dir)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.post("/tables/{table}/rows")
def insert_table_row(table: str, req: InsertRowRequest, user_and_key=Depends(require_admin)):
    """Insert a row into any table (admin only, takes automatic backup)."""
    try:
        return schema_admin.insert_table_row(table, req.values)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=400, detail=f"Insert error: {err}")


@router.patch("/tables/{table}/rows/{row_id}")
def update_generic_table_row(table: str, row_id: int, req: InsertRowRequest, user_and_key=Depends(require_admin)):
    """Update columns on a single row by id/rowid (admin only)."""
    try:
        return schema_admin.update_table_row(table, row_id, req.values)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=400, detail=f"Update error: {err}")


@router.delete("/tables/{table}/rows/{row_id}")
def delete_generic_table_row(table: str, row_id: int, user_and_key=Depends(require_admin)):
    """Delete a row by id/rowid from any table (admin only, takes automatic backup)."""
    user, _ = user_and_key
    if table == "users" and row_id == user["id"]:
        raise HTTPException(status_code=400, detail="Cannot delete your own active admin account")
    try:
        ok = schema_admin.delete_table_row(table, row_id)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    if not ok:
        raise HTTPException(status_code=404, detail="Row not found")
    return {"ok": True}


@router.get("/schema")
def get_schema(user_and_key=Depends(require_admin)):
    """Every table and view with columns, indexes, foreign keys and row counts."""
    return schema_admin.describe_schema()


@router.post("/sql")
def run_admin_sql(req: SqlRequest, user_and_key=Depends(require_admin)):
    """Run one SQL statement (admin only). Writes take an automatic backup first."""
    user, _ = user_and_key
    try:
        res = schema_admin.run_sql(req.sql or "")
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:  # sqlite errors: show the message to the admin
        raise HTTPException(status_code=400, detail=f"SQL error: {err}")
    print(f"[admin-sql] user={user.get('username')} kind={res['kind']} backup={res.get('backup')} sql={req.sql.strip()[:200]!r}", flush=True)
    return res


@router.get("/database")
def get_admin_database(user_and_key=Depends(require_admin)):
    """Return full database tables and aggregate stats for admin users."""
    return {
        "ok": True,
        "summary": db.get_db_summary(),
        "extractions": db.get_admin_extractions(limit=250),
        "api_keys": db.get_all_api_keys(),
        "users": db.get_all_users(),
        "cloud_models": db.list_cloud_models(),
        "error_logs": db.get_admin_error_logs(limit=250),
    }


@router.post("/cloud-models")
def save_cloud_model(req: CloudModelRequest, user_and_key=Depends(require_admin)):
    """Add or update an Ollama Cloud or OpenAI-compatible cloud model."""
    mid = (req.id or "").strip()
    if not mid:
        raise HTTPException(status_code=400, detail="Model ID is required")
    return db.upsert_cloud_model(
        model_id=mid,
        label=(req.label or "").strip() or mid,
        provider=(req.provider or "ollama-cloud").strip(),
        endpoint_url=(req.endpoint_url or "").strip(),
        api_key=(req.api_key or "").strip(),
        enabled=bool(req.enabled),
    )


@router.delete("/cloud-models/{model_id:path}")
def remove_cloud_model(model_id: str, user_and_key=Depends(require_admin)):
    """Delete a cloud model."""
    if not db.delete_cloud_model(model_id):
        raise HTTPException(status_code=404, detail="Cloud model not found")
    return {"ok": True}


@router.put("/users/{user_id}/limits")
def set_user_cloud_limits(user_id: int, req: UserCloudLimitRequest, user_and_key=Depends(require_admin)):
    """Update per-user cloud model access and request/token quotas."""
    updated = db.update_user_cloud_limits(
        user_id=user_id,
        allow_cloud=req.allow_cloud,
        cloud_request_limit=max(0, req.cloud_request_limit),
        cloud_token_limit=max(0, req.cloud_token_limit),
        allowed_cloud_models=(req.allowed_cloud_models or "*").strip() or "*",
        reset_usage=req.reset_usage,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="User not found")
    return updated


@router.delete("/database/{table}/{row_id}")
def delete_database_row(table: str, row_id: int, user_and_key=Depends(require_admin)):
    """Delete a single record from extractions, api_keys, or users (admin only)."""
    if table not in _ALLOWED_TABLES:
        raise HTTPException(status_code=400, detail="Invalid table name")
    user, _ = user_and_key
    if table == "users" and row_id == user["id"]:
        raise HTTPException(status_code=400, detail="Cannot delete your own active admin account")
    deleted = db.admin_delete_row(table, row_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Record not found")
    return {"ok": True, "deleted": 1}


@router.delete("/database/{table}")
def clear_database_table(table: str, user_and_key=Depends(require_admin)):
    """Clear all records from extractions, api_keys, or users (admin only)."""
    if table not in _ALLOWED_TABLES:
        raise HTTPException(status_code=400, detail="Invalid table name")
    user, _ = user_and_key
    count = db.admin_clear_table(
        table,
        exclude_user_id=user["id"] if table == "users" else None,
    )
    return {"ok": True, "deleted": count}
