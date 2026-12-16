"""User stats and extraction history endpoints (/api/stats, /api/extractions/*)."""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException

import db
from backend.deps import require_user

router = APIRouter(prefix="/api", tags=["extractions"])


@router.get("/stats")
def get_stats(user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return db.get_user_stats(user["id"])


@router.get("/extractions")
def get_extractions(limit: int = 50, offset: int = 0, source: Optional[str] = None, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    uid = user["id"] if (source == "api" or user.get("role") != "admin") else None
    return db.list_extractions(uid, limit=limit, offset=offset, source=source)


@router.get("/extractions/{ext_id}")
def get_extraction_by_id(ext_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    ext = db.get_extraction_by_id(ext_id)
    if not ext:
        raise HTTPException(status_code=404, detail="Extraction not found")
    if ext.get("user_id") and ext.get("user_id") != user["id"] and user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Forbidden")
    return ext


@router.delete("/extractions/{ext_id}")
def delete_extraction(ext_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    ext = db.get_extraction_by_id(ext_id)
    if not ext:
        raise HTTPException(status_code=404, detail="Extraction not found")
    if ext.get("user_id") and ext.get("user_id") != user["id"] and user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Forbidden")
    db.admin_delete_row("extractions", ext_id)
    return {"deleted": True, "id": ext_id}
