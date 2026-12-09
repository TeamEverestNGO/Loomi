"""FastAPI authentication and authorization dependencies."""
from typing import Optional, Tuple

from fastapi import Cookie, Depends, Header, HTTPException, Request

import db
from backend.services.authentik import resolve_user_role


def get_current_user(
    request: Request,
    authorization: Optional[str] = Header(None),
    x_api_key: Optional[str] = Header(None, alias="X-API-Key"),
    x_authentik_username: Optional[str] = Header(None, alias="X-authentik-username"),
    x_authentik_email: Optional[str] = Header(None, alias="X-authentik-email"),
    remote_user: Optional[str] = Header(None, alias="Remote-User"),
    chandra_session: Optional[str] = Cookie(None),
) -> Tuple[Optional[dict], Optional[dict]]:
    """
    Resolve (user_dict, api_key_dict) from:
    1. Authorization: Bearer sk-loomi-... (or sk-chandra-...) or X-API-Key
    2. Authentik Reverse Proxy Headers
    3. Browser Session Cookie (chandra_session)
    """
    api_key_str = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        if token.startswith(("sk-loomi-", "sk-chandra-")):
            api_key_str = token
    elif x_api_key and x_api_key.startswith(("sk-loomi-", "sk-chandra-")):
        api_key_str = x_api_key

    if api_key_str:
        verified = db.verify_api_key(api_key_str)
        if verified:
            key_data, user_data = verified
            return user_data, key_data
        raise HTTPException(status_code=401, detail="Invalid or revoked API Key")

    username = x_authentik_username or remote_user
    if username:
        user = db.get_user_by_username(username)
        if not user:
            role = resolve_user_role(username)
            if role != "unauthorized":
                user = db.get_or_create_user(
                    username,
                    x_authentik_email or f"{username}@teameverest.ngo",
                    role=role,
                    auth_provider="authentik",
                )
        if user:
            return user, None

    if chandra_session:
        try:
            user_id = int(chandra_session.split(":")[0])
            user = db.get_user_by_id(user_id)
            if user:
                return user, None
        except Exception:
            pass

    return None, None


def require_user(user_and_key=Depends(get_current_user)) -> Tuple[dict, Optional[dict]]:
    """Require an authenticated user or API key."""
    user, key = user_and_key
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user, key


def require_admin(user_and_key=Depends(require_user)) -> Tuple[dict, Optional[dict]]:
    """Require an authenticated user with the admin role."""
    user, key = user_and_key
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Access denied: Admin role required")
    return user, key
