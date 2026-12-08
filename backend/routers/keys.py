"""API key management endpoints (/api/keys/*)."""
from fastapi import APIRouter, Depends, HTTPException

import db
from backend.deps import require_user
from backend.schemas import CreateKeyRequest, UpdateKeyRequest

router = APIRouter(prefix="/api/keys", tags=["keys"])


@router.get("")
def list_keys(user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return db.list_api_keys(user["id"])


@router.post("")
def create_key(req: CreateKeyRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    raw_key, info = db.create_api_key(user["id"], req.name)
    return {
        "ok": True,
        "api_key": raw_key,
        "info": info,
    }


@router.patch("/{key_id}")
@router.put("/{key_id}")
def rename_key(key_id: int, req: UpdateKeyRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    clean = (req.name or "").strip()
    if not clean:
        raise HTTPException(status_code=400, detail="Key name is required")
    updated = db.rename_api_key(user["id"], key_id, clean)
    if not updated:
        raise HTTPException(status_code=404, detail="API key not found")
    return {"ok": True, "info": updated}


@router.delete("/{key_id}")
def delete_key(key_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return {"ok": db.delete_api_key(user["id"], key_id)}
