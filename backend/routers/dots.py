"""Dots & Spaces workspace REST endpoints (/api/dots/*)."""
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

import db
from backend.deps import require_user
from backend.schemas import (
    DotApprovalRequest,
    DotMemoryRequest,
    DotRequest,
    DotSpaceChatRequest,
    DotSpaceRequest,
)
from backend.services.dot_runtime import resolve_dot_approval, run_dot_space_chat
from backend.services.progress import finish_progress

router = APIRouter(prefix="/api/dots", tags=["dots"])


@router.get("")
def list_dots(user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return db.list_dots(user["id"])


@router.post("")
def create_dot(req: DotRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    name = (req.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Dot name is required")
    return db.create_dot(
        user_id=user["id"],
        name=name,
        role_title=(req.role_title or "").strip(),
        avatar_emoji=(req.avatar_emoji or "✨").strip(),
        color=(req.color or "espresso").strip(),
        description=(req.description or "").strip(),
        base_model=(req.base_model or "").strip() or "qwen3.6:35b",
        system_prompt=(req.system_prompt or "").strip(),
        memory_notes=(req.memory_notes or "").strip(),
        web_search_default=bool(req.web_search_default),
        mcp_connector_ids=list(req.mcp_connector_ids or []),
        require_approval=bool(req.require_approval),
        skill_id=req.skill_id,
    )


@router.put("/{dot_id}")
def update_dot(dot_id: int, req: DotRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    name = (req.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Dot name is required")
    updated = db.update_dot(
        dot_id=dot_id,
        user_id=user["id"],
        is_admin=user.get("role") == "admin",
        name=name,
        role_title=(req.role_title or "").strip(),
        avatar_emoji=(req.avatar_emoji or "✨").strip(),
        color=(req.color or "espresso").strip(),
        description=(req.description or "").strip(),
        base_model=(req.base_model or "").strip() or "qwen3.6:35b",
        system_prompt=(req.system_prompt or "").strip(),
        memory_notes=(req.memory_notes or "").strip(),
        web_search_default=bool(req.web_search_default),
        mcp_connector_ids=list(req.mcp_connector_ids or []),
        require_approval=bool(req.require_approval),
        skill_id=req.skill_id,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Dot not found or access denied")
    return updated


@router.post("/{dot_id}/memory")
def update_dot_memory(dot_id: int, req: DotMemoryRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    updated = db.append_dot_memory(
        dot_id=dot_id,
        user_id=user["id"],
        is_admin=user.get("role") == "admin",
        note=req.note or "",
        replace=bool(req.replace),
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Dot not found or access denied")
    return updated


@router.delete("/{dot_id}")
def delete_dot(dot_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    ok = db.delete_dot(dot_id, user["id"], is_admin=user.get("role") == "admin")
    if not ok:
        raise HTTPException(status_code=404, detail="Dot not found or access denied")
    return {"ok": True}


# ─── Spaces / Pages ───────────────────────────────────────────────────────


@router.get("/spaces")
def list_spaces(dot_id: Optional[int] = None, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return db.list_dot_spaces(user["id"], dot_id=dot_id)


@router.post("/spaces")
def create_space(req: DotSpaceRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return db.create_dot_space(
        user_id=user["id"],
        title=(req.title or "Untitled Page").strip(),
        dot_id=req.dot_id,
        icon=(req.icon or "📄").strip(),
        content=req.content or "",
    )


@router.get("/spaces/{space_id}")
def get_space(space_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    space = db.get_dot_space(space_id, user["id"])
    if not space:
        raise HTTPException(status_code=404, detail="Space not found")
    return space


@router.put("/spaces/{space_id}")
def update_space(space_id: int, req: DotSpaceRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    updated = db.update_dot_space(
        space_id=space_id,
        user_id=user["id"],
        title=req.title,
        content=req.content,
        dot_id=req.dot_id,
        icon=req.icon,
        clear_dot=bool(req.clear_dot),
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Space not found or access denied")
    return updated


@router.delete("/spaces/{space_id}")
def delete_space(space_id: int, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    ok = db.delete_dot_space(space_id, user["id"])
    if not ok:
        raise HTTPException(status_code=404, detail="Space not found or access denied")
    return {"ok": True}


@router.post("/spaces/{space_id}/chat")
def chat_in_space(space_id: int, req: DotSpaceChatRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    pid = (req.progress_id or "").strip() or f"dot-{uuid.uuid4().hex[:10]}"
    try:
        return run_dot_space_chat(
            space_id=space_id,
            message=req.message,
            user=user,
            dot_id=req.dot_id,
            web_search=req.web_search,
            mcp_ids=req.mcp_ids,
            progress_id=pid,
        )
    finally:
        finish_progress(pid)


@router.post("/spaces/{space_id}/approve")
def approve_space_action(space_id: int, req: DotApprovalRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return resolve_dot_approval(
        space_id=space_id,
        message_id=req.message_id,
        approved=bool(req.approved),
        user=user,
    )
