"""Custom skilled models with knowledge base endpoints (/api/skills/*)."""
from fastapi import APIRouter, Depends, HTTPException

import db
from backend.deps import require_user
from backend.schemas import SkillRequest

router = APIRouter(prefix="/api/skills", tags=["skills"])


@router.get("")
def list_skills(user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return db.list_skilled_models(user["id"], user_email=user.get("email") or "")


@router.post("")
def create_skill(req: SkillRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    name = (req.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Model name is required")
    return db.create_skilled_model(
        user_id=user["id"],
        name=name,
        base_model=(req.base_model or "").strip() or "qwen3.6:35b",
        system_prompt=(req.system_prompt or "").strip(),
        knowledge_base=(req.knowledge_base or "").strip(),
        web_search_default=bool(req.web_search_default),
        mcp_connector_ids=list(req.mcp_connector_ids or []),
        is_shared=bool(req.is_shared),
        shared_with=list(req.shared_with or []),
    )


@router.put("/{skill_id}")
def update_skill(skill_id: int, req: SkillRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    name = (req.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Model name is required")
    updated = db.update_skilled_model(
        skill_id=skill_id,
        user_id=user["id"],
        is_admin=user.get("role") == "admin",
        name=name,
        base_model=(req.base_model or "").strip() or "qwen3.6:35b",
        system_prompt=(req.system_prompt or "").strip(),
        knowledge_base=(req.knowledge_base or "").strip(),
        web_search_default=bool(req.web_search_default),
        mcp_connector_ids=list(req.mcp_connector_ids or []),
        is_shared=bool(req.is_shared),
        shared_with=list(req.shared_with or []),
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Skilled model not found or access denied")
    return updated


@router.delete("/{skill_id}")
def delete_skill(skill_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    ok = db.delete_skilled_model(skill_id, user["id"], is_admin=user.get("role") == "admin")
    if not ok:
        raise HTTPException(status_code=404, detail="Skilled model not found or access denied")
    return {"ok": True}
