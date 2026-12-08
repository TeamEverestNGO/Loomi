"""Authentication endpoints (/api/auth/*)."""
import time

from fastapi import APIRouter, Depends, HTTPException, Response

import db
from backend.deps import get_current_user
from backend.schemas import LoginRequest, SyncRequest
from backend.services.authentik import authenticate_with_authentik, resolve_user_role

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _issue_session(response: Response, user: dict, provider: str) -> dict:
    """Attach the 30-day session cookie and return the standard login payload."""
    cookie_val = f"{user['id']}:{int(time.time())}"
    response.set_cookie(
        key="chandra_session",
        value=cookie_val,
        max_age=30 * 86400,
        httponly=False,
        samesite="lax",
    )
    return {
        "ok": True,
        "username": user["username"],
        "role": user["role"],
        "provider": provider,
        "user": user,
    }


def _try_local_admin_fallback(username: str, password: str, response: Response) -> dict | None:
    if username == "admin" and password == "teameverest@123":
        user = db.get_or_create_user(
            "admin", "admin@teameverest.ngo", role="admin", auth_provider="local_fallback"
        )
        return _issue_session(response, user, "local_fallback")
    return None


@router.get("/me")
def auth_me(user_and_key=Depends(get_current_user)):
    user, key = user_and_key
    if not user:
        return {"authenticated": False, "user": None}
    return {
        "authenticated": True,
        "user": user,
        "api_key_used": key["name"] if key else None,
        "stats": db.get_user_stats(user["id"]),
    }


@router.post("/login")
def auth_login(req: LoginRequest, response: Response):
    username = (req.username or "").strip()
    password = (req.password or "").strip()
    if not username or not password:
        raise HTTPException(status_code=400, detail="Username and password are required")

    try:
        ok, authenticated_username, err_msg = authenticate_with_authentik(username, password)
        if not ok:
            fallback = _try_local_admin_fallback(username, password, response)
            if fallback:
                return fallback
            raise HTTPException(status_code=401, detail=err_msg or "Invalid username or password")

        user_role = resolve_user_role(authenticated_username)
        if user_role == "unauthorized":
            raise HTTPException(
                status_code=403,
                detail="Access Denied. You do not have permission to access the Chandra OCR portal.",
            )

        user_email = (
            authenticated_username
            if "@" in authenticated_username
            else f"{authenticated_username}@teameverest.ngo"
        )
        user = db.get_or_create_user(
            authenticated_username,
            user_email,
            role=user_role,
            auth_provider="authentik",
        )
        db.update_user_role(user["id"], user_role)
        user["role"] = user_role
        return _issue_session(response, user, "authentik")
    except HTTPException:
        raise
    except Exception as err:
        print(f"[Auth Endpoint Error]: {err}")
        fallback = _try_local_admin_fallback(username, password, response)
        if fallback:
            return fallback
        raise HTTPException(status_code=500, detail="Failed to communicate with Authentik server")


@router.post("/sync")
def auth_sync(req: SyncRequest):
    username = (req.username or "").strip()
    if not username:
        raise HTTPException(status_code=400, detail="Username is required")
    role = resolve_user_role(username)
    user = db.get_user_by_username(username)
    if user:
        db.update_user_role(user["id"], role)
    return {"ok": True, "username": username, "role": role}


@router.post("/logout")
def auth_logout(response: Response):
    response.delete_cookie("chandra_session")
    return {"ok": True}
