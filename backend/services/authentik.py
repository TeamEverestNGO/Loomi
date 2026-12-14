"""Authentik authentication flow and group-to-role resolution."""
import urllib.parse
from typing import Optional, Tuple

import requests

from backend.config import AUTHENTIK_API_TOKEN, AUTHENTIK_FLOW, AUTHENTIK_URL

_BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)"


def _auth_headers(content_type: bool = False) -> dict:
    headers = {
        "Authorization": f"Bearer {AUTHENTIK_API_TOKEN}",
        "User-Agent": _BROWSER_UA,
    }
    if content_type:
        headers["Content-Type"] = "application/json"
    return headers


def _extract_group_names(user_obj: dict, headers: dict) -> list[str]:
    """Resolve Authentik group names from groups_obj or the groups catalog."""
    if isinstance(user_obj.get("groups_obj"), list) and user_obj["groups_obj"]:
        return [
            str(g.get("name") if isinstance(g, dict) else g)
            for g in user_obj["groups_obj"]
            if (g.get("name") if isinstance(g, dict) else g)
        ]

    if isinstance(user_obj.get("groups"), list) and user_obj["groups"]:
        try:
            cat_res = requests.get(
                f"{AUTHENTIK_URL}/api/v3/core/groups/?page_size=500",
                headers=headers,
                timeout=4,
            )
            if cat_res.status_code == 200:
                cat_map = {
                    g["pk"]: g["name"]
                    for g in cat_res.json().get("results", [])
                    if "pk" in g and "name" in g
                }
                return [cat_map.get(g, str(g)) for g in user_obj["groups"]]
        except Exception as err:
            print(f"[Group Catalog Warning]: Could not fetch groups catalog from Authentik: {err}")

    return []


def resolve_user_role(username: str) -> str:
    """Map an Authentik username/email to an application role (admin, tech, cst, unauthorized)."""
    clean_user = (username or "").lower().strip()

    if clean_user in ("admin", "team_everest"):
        return "admin"
    if clean_user.startswith("tech_"):
        return "tech"
    if clean_user.startswith("cst_"):
        return "cst"

    try:
        url = f"{AUTHENTIK_URL}/api/v3/core/users/?search={urllib.parse.quote(username)}"
        headers = _auth_headers()
        res = requests.get(url, headers=headers, timeout=5)
        if res.status_code == 200:
            results = res.json().get("results", [])
            if results:
                user_obj = next(
                    (
                        u
                        for u in results
                        if (u.get("username") or "").lower() == clean_user
                        or (u.get("email") or "").lower() == clean_user
                        or (u.get("username") or "").lower() == clean_user.split("@")[0]
                    ),
                    results[0],
                )
                resolved_names = _extract_group_names(user_obj, headers)
                clean_groups = [g.lower().strip() for g in resolved_names]

                has_admin = (
                    any(g in ("admin", "administrators", "iatc admin", "superusers") or "admin" in g for g in clean_groups)
                    or bool(user_obj.get("is_superuser"))
                )
                has_tech = any(g in ("technology", "tech", "tech team") for g in clean_groups)
                has_cst = any(
                    g in (
                        "cst",
                        "cst team",
                        "communication & story telling",
                        "communication and story telling",
                        "communication & storytelling",
                        "communication and storytelling",
                    )
                    or ("communication" in g and "story" in g)
                    for g in clean_groups
                )
                has_fundraising = any(
                    g in ("fundraising", "fundraiser", "fundraising team", "finance", "finance team", "employee")
                    or "fundrais" in g
                    for g in clean_groups
                )

                if has_admin:
                    role = "admin"
                elif has_tech:
                    role = "tech"
                elif has_cst:
                    role = "cst"
                elif has_fundraising:
                    role = "fundraising"
                else:
                    role = "unauthorized"

                print(f"[Role Debug] username={username} groups={resolved_names} final_role={role}")
                return role
    except Exception as err:
        print(f"[Role Resolution Warning]: Could not fetch groups from Authentik: {err}")

    print(f"[Role Debug] username={username} groups=[] final_role=unauthorized")
    return "unauthorized"


def authenticate_with_authentik(username: str, password: str) -> Tuple[bool, Optional[str], Optional[str]]:
    """
    Execute Authentik identification + password flow.
    Returns (success, authenticated_username, error_message).
    """
    flow_url = f"{AUTHENTIK_URL}/api/v3/flows/executor/{AUTHENTIK_FLOW}/"
    session = requests.Session()
    session.headers.update(_auth_headers(content_type=True))

    session.post(
        flow_url,
        json={"component": "ak-stage-identification", "uid_field": username},
        timeout=8,
    )
    pass_res = session.post(
        flow_url,
        json={"component": "ak-stage-password", "password": password},
        timeout=8,
    )

    pass_data = pass_res.json() if pass_res.content else {}
    resp_errors = pass_data.get("response_errors", {}) if isinstance(pass_data, dict) else {}
    has_pw_err = resp_errors.get("password")
    has_non_field_err = resp_errors.get("non_field_errors")

    if has_pw_err or has_non_field_err or pass_res.status_code in (400, 401):
        err_msg = "Authentication failed"
        if has_pw_err:
            err_msg = has_pw_err[0].get("string", "Invalid password")
        elif has_non_field_err:
            err_msg = has_non_field_err[0].get("string", "Authentication failed")
        return False, None, err_msg

    authenticated_username = pass_data.get("pending_user") or username
    return True, authenticated_username, None
