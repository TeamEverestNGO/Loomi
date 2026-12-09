"""Home Visit Questionnaire extraction (via 'Home visit' skill) + SQLite storage + Zoho Creator sync."""
import json
import os
import re
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote

import httpx

import db
from backend.db.core import get_db
from backend.services.image_prep import expand_upload_paths
from backend.services.llm_client import apply_user_prompt, run_direct_vision
from backend.services.zoho_files import _access_token, download_creator_file

_JSON_PROMPT = """Convert the extracted Home Visit Questionnaire Markdown below into a single valid JSON object with EXACTLY these keys (return ONLY JSON, no markdown fences, no commentary):
{
  "student_full_name": "",
  "gender": "",
  "family_status": "",
  "volunteer_name": "",
  "co_volunteer_name": "",
  "date_of_visit": "",
  "photo_kept_at_home": "",
  "govt_id_verified": [],
  "govt_id_other_text": "",
  "house_ownership": "",
  "rent_amount": "",
  "type_of_home": "",
  "type_of_ceiling": "",
  "num_bedrooms": "",
  "bedroom_type": "",
  "bathroom_type": "",
  "kitchen_type": "",
  "assets_at_home": [],
  "electricity_bill": "",
  "has_other_assets": "",
  "has_other_income": "",
  "income_type": "",
  "has_loans": "",
  "college_fee": "",
  "fee_management_plan": "",
  "fee_without_scholarship": "",
  "has_health_issues": "",
  "health_issues": "",
  "study_3_years_commitment": "",
  "can_attend_training_15km": "",
  "parent_ready_skill_classes": "",
  "other_scholarships_details": "",
  "volunteer_opinion": "",
  "recommend_student": "",
  "additional_comments": "",
  "relationship_details": [{"year_of_death_separation": "", "reason": ""}],
  "family_members": [{"name": "", "age": "", "education": "", "occupation": "", "annual_income": ""}],
  "other_assets": [{"property_description": "", "owner_name": "", "approximate_value": ""}],
  "other_income_sources": [{"source_of_income": "", "amount": ""}],
  "loan_details": [{"sr_no": "", "loan_purpose": "", "loan_amount_taken": "", "pending_loan_amount": ""}]
}
Rules:
- Only include checked [x] options for radio/checkbox fields; for multi-select (govt_id_verified, assets_at_home), return arrays of checked option names.
- Omit empty/dash-only placeholder rows from subform arrays (return [] if none).
- Keep numbers/currency verbatim (e.g. "5k", "14K", "1,00,000").
- If a field is missing or blank, use "" (or [] for arrays)."""


def _clean_opt(val: Any) -> Optional[str]:
    s = str(val or "").strip()
    return None if not s or s.lower() in ("unclear", "n/a", "none", "—", "-") else s


def _to_numeric_string(val: Any) -> Optional[str]:
    s = str(val or "").strip()
    if not s or s.lower() in ("unclear", "n/a", "none", "—", "-"):
        return None
    m = re.match(r"^([\d,.]+)\s*[kK]$", s)
    if m:
        num = float(m.group(1).replace(",", "")) * 1000
        return str(int(num)) if num.is_integer() else str(num)
    digits = re.sub(r"[^\d.]", "", s)
    return digits or None


def _parse_date_mmddyyyy(val: Any) -> Optional[str]:
    s = str(val or "").strip().rstrip(".")
    if not s:
        return None
    for fmt in ("%d/%m/%y", "%d/%m/%Y", "%d-%m-%y", "%d-%m-%Y", "%Y-%m-%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(s, fmt).strftime("%m/%d/%Y")
        except ValueError:
            continue
    return s


def _map_ceiling(val: Any) -> Optional[str]:
    s = str(val or "").strip().lower()
    if not s or s == "unclear":
        return None
    if "kurai" in s or "roof" in s:
        return "Roof (Kurai)"
    if "tile" in s:
        return "Tiled"
    if "asbestos" in s or "sheet" in s:
        return "Asbestos / Sheet"
    if "concrete" in s:
        return "Concrete"
    return str(val).strip()


def _normalize_assets(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    out = []
    for raw in items:
        s = str(raw or "").strip()
        low = s.lower()
        if low in ("separate wifi", "separate wi-fi", "wifi", "wi-fi"):
            out.append("Separate Wi-Fi")
        elif low in ("tv", "led tv"):
            out.append("LED TV")
        elif s:
            out.append(s)
    return list(dict.fromkeys(out))


def _split_name(full_name: str) -> dict:
    parts = [p for p in str(full_name or "").strip().split() if p]
    if not parts:
        return {"first_name": "", "last_name": ""}
    if len(parts) == 1:
        return {"first_name": parts[0], "last_name": ""}
    return {"first_name": parts[0], "last_name": " ".join(parts[1:])}


def _parse_json_response(raw: str) -> dict:
    txt = (raw or "").strip()
    m = re.search(r"\{.*\}", txt, flags=re.S)
    if m:
        txt = m.group(0)
    try:
        data = json.loads(txt)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def upsert_home_visit_record(applicant_id: str, fields: dict) -> None:
    cols = {
        "user_id": fields.get("user_id"),
        "display_applicant_id": str(fields.get("display_applicant_id") or ""),
        "zoho_source_record_id": str(fields.get("zoho_source_record_id") or ""),
        "zoho_record_id": str(fields.get("zoho_record_id") or ""),
        "student_full_name": str(fields.get("student_full_name") or ""),
        "gender": str(fields.get("gender") or ""),
        "family_status": str(fields.get("family_status") or ""),
        "volunteer_name": str(fields.get("volunteer_name") or ""),
        "co_volunteer_name": str(fields.get("co_volunteer_name") or ""),
        "date_of_visit": str(fields.get("date_of_visit") or ""),
        "photo_kept_at_home": str(fields.get("photo_kept_at_home") or ""),
        "govt_id_verified_json": json.dumps(fields.get("govt_id_verified") or []),
        "govt_id_other_text": str(fields.get("govt_id_other_text") or ""),
        "house_ownership": str(fields.get("house_ownership") or ""),
        "rent_amount": str(fields.get("rent_amount") or ""),
        "type_of_home": str(fields.get("type_of_home") or ""),
        "type_of_ceiling": str(fields.get("type_of_ceiling") or ""),
        "num_bedrooms": str(fields.get("num_bedrooms") or ""),
        "bedroom_type": str(fields.get("bedroom_type") or ""),
        "bathroom_type": str(fields.get("bathroom_type") or ""),
        "kitchen_type": str(fields.get("kitchen_type") or ""),
        "assets_at_home_json": json.dumps(fields.get("assets_at_home") or []),
        "electricity_bill": str(fields.get("electricity_bill") or ""),
        "has_other_assets": str(fields.get("has_other_assets") or ""),
        "has_other_income": str(fields.get("has_other_income") or ""),
        "income_type": str(fields.get("income_type") or ""),
        "has_loans": str(fields.get("has_loans") or ""),
        "college_fee": str(fields.get("college_fee") or ""),
        "fee_management_plan": str(fields.get("fee_management_plan") or ""),
        "fee_without_scholarship": str(fields.get("fee_without_scholarship") or ""),
        "has_health_issues": str(fields.get("has_health_issues") or ""),
        "health_issues": str(fields.get("health_issues") or ""),
        "study_3_years_commitment": str(fields.get("study_3_years_commitment") or ""),
        "can_attend_training_15km": str(fields.get("can_attend_training_15km") or ""),
        "parent_ready_skill_classes": str(fields.get("parent_ready_skill_classes") or ""),
        "other_scholarships_details": str(fields.get("other_scholarships_details") or ""),
        "volunteer_opinion": str(fields.get("volunteer_opinion") or ""),
        "recommend_student": str(fields.get("recommend_student") or ""),
        "additional_comments": str(fields.get("additional_comments") or ""),
        "relationship_details_json": json.dumps(fields.get("relationship_details") or []),
        "family_members_json": json.dumps(fields.get("family_members") or []),
        "other_assets_json": json.dumps(fields.get("other_assets") or []),
        "other_income_sources_json": json.dumps(fields.get("other_income_sources") or []),
        "loan_details_json": json.dumps(fields.get("loan_details") or []),
        "full_markdown": str(fields.get("full_markdown") or ""),
        "status": str(fields.get("status") or "processing"),
        "sync_error": str(fields.get("sync_error") or ""),
    }
    names = ["applicant_id", *cols.keys()]
    marks = ", ".join("?" for _ in names)
    updates = ", ".join(
        "user_id = COALESCE(excluded.user_id, home_visit_extractions.user_id)" if k == "user_id" else f"{k} = excluded.{k}"
        for k in cols
    ) + ", updated_at = CURRENT_TIMESTAMP"
    with get_db() as conn:
        conn.execute(
            f"INSERT INTO home_visit_extractions ({', '.join(names)}) VALUES ({marks}) "
            f"ON CONFLICT(applicant_id) DO UPDATE SET {updates}",
            [applicant_id, *cols.values()],
        )


def _zoho_headers() -> dict:
    return {"Authorization": f"Zoho-oauthtoken {_access_token()}", "Content-Type": "application/json"}


def _zoho_base() -> tuple[str, str, str]:
    base = (os.getenv("ZOHO_BASE_URL") or "https://www.zohoapis.com").rstrip("/")
    owner = os.getenv("ZOHO_ACCOUNT_OWNER", "teameverest").strip()
    app = os.getenv("ZOHO_APP_LINK_NAME", "iatc-selection-one-app").strip()
    return base, owner, app


def _resolve_main_record_id(applicant_id: str) -> tuple[str, str]:
    """Return (18_digit_lookup_id, display_applicant_id) from Student_Signup_Report."""
    base, owner, app = _zoho_base()
    s = str(applicant_id or "").strip()
    if s.isdigit() and len(s) >= 15:
        url = f"{base}/creator/v2.1/data/{owner}/{app}/report/Student_Signup_Report/{s}"
        try:
            r = httpx.get(url, headers=_zoho_headers(), timeout=20)
            if r.status_code == 200:
                data = r.json().get("data") or {}
                disp = str(data.get("Applicant_ID") or "")
                return s, disp
        except Exception:
            pass
        return s, ""
    crit = quote(f'Applicant_ID == "{s}"')
    url = f"{base}/creator/v2.1/data/{owner}/{app}/report/Student_Signup_Report?criteria={crit}"
    try:
        r = httpx.get(url, headers=_zoho_headers(), timeout=20)
        if r.status_code == 200:
            data = r.json().get("data") or []
            if data and data[0].get("ID"):
                return str(data[0]["ID"]), s
    except Exception:
        pass
    return s, s


def _map_to_zoho_payload(applicant_id: str, lookup_id: str, d: dict) -> dict:
    payload = {
        "Application_ID": lookup_id or applicant_id,
        "Student_Full_Name": _clean_opt(d.get("student_full_name")),
        "Gender": _clean_opt(d.get("gender")),
        "Family_Status": _clean_opt(d.get("family_status")),
        "Volunteer_Name": _clean_opt(d.get("volunteer_name")),
        "Co_Volunteer_Name": _clean_opt(d.get("co_volunteer_name")),
        "Date_of_Visit": _parse_date_mmddyyyy(d.get("date_of_visit")),
        "Is_Father_Mother_photograph_kept_at_home": _clean_opt(d.get("photo_kept_at_home")),
        "Government_ID_Verified_Ration_Card_Aadhaar_Driving_Licence_Voter_ID": d.get("govt_id_verified") or [],
        "House_Ownership": _clean_opt(d.get("house_ownership")),
        "If_rented_what_is_the_rent_amount": _to_numeric_string(d.get("rent_amount")),
        "Type_of_Home": _clean_opt(d.get("type_of_home")),
        "Type_of_Ceiling": _map_ceiling(d.get("type_of_ceiling")),
        "Number_of_Bedrooms": _to_numeric_string(d.get("num_bedrooms")),
        "Type_of_Bedroom": _clean_opt(d.get("bedroom_type")),
        "Bathroom": _clean_opt(d.get("bathroom_type")),
        "Kitchen_Type": _clean_opt(d.get("kitchen_type")),
        "Assets_at_Home_tick_all_that_apply": _normalize_assets(d.get("assets_at_home")),
        "Amount_of_Last_Electricity_Bill": _to_numeric_string(d.get("electricity_bill")),
        "Do_you_own_any_other_assets_or_properties_in_the_name_of_grandparents_parent_or_student": _clean_opt(d.get("has_other_assets")),
        "Apart_from_your_job_is_there_any_other_source_of_income": _clean_opt(d.get("has_other_income")),
        "Income_Type": _clean_opt(d.get("income_type")),
        "Do_you_have_any_loans": _clean_opt(d.get("has_loans")),
        "If_you_choose_any_college_how_much_is_the_college_fee": _clean_opt(d.get("college_fee")),
        "If_the_college_fee_is_higher_how_will_you_manage_it": _clean_opt(d.get("fee_management_plan")),
        "If_you_do_not_receive_this_scholarship_how_will_you_pay_the_fees": _clean_opt(d.get("fee_without_scholarship")),
        "Does_the_student_have_any_health_issues": _clean_opt(d.get("has_health_issues")),
        "If_yes_list_the_health_issues": _clean_opt(d.get("health_issues")),
        "Will_you_study_college_for_three_years_without_any_obstacle": _clean_opt(d.get("study_3_years_commitment")),
        "If_we_have_a_training_program_within_15_km_from_your_home_can_you_come1": _clean_opt(d.get("can_attend_training_15km")),
        "Are_you_ready_to_send_your_son_daughter_to_weekly_skill_development_classes_on_Sundays1": _clean_opt(d.get("parent_ready_skill_classes")),
        "Has_the_student_received_or_Applied_for_any_other_scholarships_for_their_UG_degree": _clean_opt(d.get("other_scholarships_details")),
        "What_is_your_opinion_about_the_student_their_family_members_and_their_living_condition": _clean_opt(d.get("volunteer_opinion")),
        "Will_you_recommend_this_student_for_this_scholarship": _clean_opt(d.get("recommend_student")),
        "Any_other_comments_that_you_want_to_share": _clean_opt(d.get("additional_comments")),
        "Family_Background_Relationship": [
            {
                "Year_of_Death_Separation": str(r.get("year_of_death_separation") or ""),
                "Reason_for_Death_Separation": str(r.get("reason") or ""),
            }
            for r in (d.get("relationship_details") or [])
            if any(str(v or "").strip() for v in r.values())
        ],
        "Family_Members": [
            {
                "Name": _split_name(r.get("name") or ""),
                "Age": _to_numeric_string(r.get("age")) or "",
                "Education": str(r.get("education") or ""),
                "Occupation": str(r.get("occupation") or ""),
                "Annual_Income": _to_numeric_string(r.get("annual_income")) or str(r.get("annual_income") or ""),
            }
            for r in (d.get("family_members") or [])
            if str(r.get("name") or "").strip()
        ],
        "If_yes_list_their_properties_share": [
            {
                "Property_Description": str(r.get("property_description") or ""),
                "Owner_Name": str(r.get("owner_name") or ""),
                "Approximate_Value": str(r.get("approximate_value") or ""),
            }
            for r in (d.get("other_assets") or [])
            if any(str(v or "").strip() for v in r.values())
        ],
        "If_yes_list_other_sources_of_income": [
            {
                "Source_of_Income": str(r.get("source_of_income") or ""),
                "Amount": _to_numeric_string(r.get("amount")) or str(r.get("amount") or ""),
            }
            for r in (d.get("other_income_sources") or [])
            if any(str(v or "").strip() for v in r.values())
        ],
        "If_yes_share_the_Loan_Purpose_Amount_Taken_and_Pending_Loan_Amount": [
            {
                "Sr_No": str(r.get("sr_no") or ""),
                "Loan_Purpose": str(r.get("loan_purpose") or ""),
                "Loan_Amount_Taken": _to_numeric_string(r.get("loan_amount_taken")) or str(r.get("loan_amount_taken") or ""),
                "Pending_Loan_Amount": _to_numeric_string(r.get("pending_loan_amount")) or str(r.get("pending_loan_amount") or ""),
            }
            for r in (d.get("loan_details") or [])
            if any(str(v or "").strip() for v in r.values())
        ],
    }
    return {k: v for k, v in payload.items() if v is not None and v != []}


def push_home_visit_to_zoho(applicant_id: str, d: dict, zoho_source_record_id: str = "") -> tuple[str, str]:
    base, owner, app = _zoho_base()
    headers = _zoho_headers()
    lookup_id, display_id = _resolve_main_record_id(applicant_id)
    if display_id:
        d["display_applicant_id"] = display_id
    payload = _map_to_zoho_payload(applicant_id, lookup_id, d)

    # Always insert a new record in Home_Visit_Questionnaire (never PATCH existing).
    post_url = f"{base}/creator/v2.1/data/{owner}/{app}/form/Home_Visit_Questionnaire"
    res = httpx.post(post_url, headers=headers, json={"data": payload}, timeout=30)
    res.raise_for_status()
    body = res.json()
    target_id = str((body.get("data") or {}).get("ID") or "")

    if zoho_source_record_id:
        try:
            mark_url = f"{base}/creator/v2.1/data/{owner}/{app}/report/Volunteer_Home_Visited_Form_Report/{zoho_source_record_id}"
            httpx.patch(mark_url, headers=headers, json={"data": {"OCR_Status": "updated"}}, timeout=15)
        except Exception:
            pass
    return target_id, display_id


def run_home_visit_job(
    *,
    applicant_id: str,
    zoho_source_record_id: str = "",
    zoho_report: str = "Volunteer_Home_Visited_Form_Report",
    zoho_field: str = "Upload_Home_Visit_Form",
    zoho_filename: str = "",
    raw_pdf_bytes: Optional[bytes] = None,
    student_name: str = "",
    user_id: Optional[int] = None,
) -> None:
    """Background worker: download PDF from Zoho, extract with Home visit skill, save to DB, push to Zoho."""
    try:
        upsert_home_visit_record(applicant_id, {
            "user_id": user_id,
            "zoho_source_record_id": zoho_source_record_id,
            "student_full_name": student_name,
            "status": "processing",
            "sync_error": "",
        })
        if raw_pdf_bytes is None:
            _, owner, app = _zoho_base()
            clean_name = zoho_filename.strip()
            if clean_name.startswith("[") and clean_name.endswith("]"):
                clean_name = clean_name[1:-1].strip().strip('"').strip("'")
            rel = f"/api/v2/{owner}/{app}/report/{zoho_report}/{zoho_source_record_id}/{zoho_field}/download?filepath={quote(clean_name)}"
            local = download_creator_file(rel)
            raw_pdf_bytes = local.read_bytes()
            fname = local.name
        else:
            fname = zoho_filename or f"{applicant_id}.pdf"

        from backend.db.skills import get_skilled_model_by_name
        hv_skill = get_skilled_model_by_name("Home visit")
        skill_id = f"skill:{hv_skill['id']}" if hv_skill else "skill:9"

        with tempfile.TemporaryDirectory() as tmp_dir:
            paths, errs = expand_upload_paths([(fname, raw_pdf_bytes)], Path(tmp_dir))
            if not paths:
                raise RuntimeError("; ".join(errs) or "Could not render PDF pages")
            vis = run_direct_vision(
                paths,
                f"Extract all visible fields, checkboxes, and tables for Applicant ID {applicant_id}.",
                text_model=skill_id,
            )
            if not vis:
                raise RuntimeError("Home visit vision extraction returned no output")
            markdown = vis[0]

        json_raw, _, _, _, _ = apply_user_prompt(markdown, _JSON_PROMPT, text_model="qwen3.6:35b")
        parsed = _parse_json_response(json_raw)
        parsed["full_markdown"] = markdown
        parsed["user_id"] = user_id
        parsed["zoho_source_record_id"] = zoho_source_record_id
        if not parsed.get("student_full_name") and student_name:
            parsed["student_full_name"] = student_name
        parsed["status"] = "extracted"
        upsert_home_visit_record(applicant_id, parsed)

        zoho_id, display_id = push_home_visit_to_zoho(applicant_id, parsed, zoho_source_record_id=zoho_source_record_id)
        parsed["zoho_record_id"] = zoho_id
        if display_id:
            parsed["display_applicant_id"] = display_id
        parsed["status"] = "synced"
        upsert_home_visit_record(applicant_id, parsed)
        print(f"[home_visit_sync] Synced applicant_id={applicant_id} -> zoho_record_id={zoho_id}", flush=True)
    except Exception as exc:
        import traceback
        print(f"[home_visit_sync] FAILED applicant_id={applicant_id}: {exc}", flush=True)
        upsert_home_visit_record(applicant_id, {
            "user_id": user_id,
            "zoho_source_record_id": zoho_source_record_id,
            "student_full_name": student_name,
            "status": "error",
            "sync_error": str(exc),
        })
        db.log_error(
            "home_visit_sync",
            str(exc),
            user_id=user_id,
            endpoint="/api/zoho/home-visit",
            filename=zoho_filename,
            model="Home visit",
            status_code=500,
            details=traceback.format_exc(),
        )


_JSON_COLS = (
    ("govt_id_verified_json", "govt_id_verified"),
    ("assets_at_home_json", "assets_at_home"),
    ("relationship_details_json", "relationship_details"),
    ("family_members_json", "family_members"),
    ("other_assets_json", "other_assets"),
    ("other_income_sources_json", "other_income_sources"),
    ("loan_details_json", "loan_details"),
)


def _hydrate_hv_row(row: dict) -> dict:
    d = dict(row)
    for src, dst in _JSON_COLS:
        try:
            d[dst] = json.loads(d.get(src) or "[]")
        except Exception:
            d[dst] = []
    _, owner, app = _zoho_base()
    base_ui = f"https://creatorapp.zoho.com/{owner}/{app}"
    rec_id = d.get("zoho_record_id") or ""
    src_id = d.get("zoho_source_record_id") or ""
    app_lookup = d.get("applicant_id") or ""
    d["zoho_urls"] = {
        "target_report": f"{base_ui}/#Report:Home_Visit_Questionnaire_Report" + (f"?ID={rec_id}" if rec_id else ""),
        "source_report": f"{base_ui}/#Report:Volunteer_Home_Visited_Form_Report" + (f"?ID={src_id}" if src_id else ""),
        "student_signup": f"{base_ui}/#Report:Student_Signup_Report" + (f"?ID={app_lookup}" if app_lookup.isdigit() else ""),
    }
    return d


def list_home_visit_dashboard(limit: int = 500, user_id: Optional[int] = None) -> dict:
    where = "WHERE user_id = ?" if user_id is not None else ""
    args: tuple = (user_id,) if user_id is not None else ()
    with get_db() as conn:
        rows = [
            _hydrate_hv_row(dict(r))
            for r in conn.execute(
                f"SELECT * FROM home_visit_extractions {where} ORDER BY updated_at DESC, id DESC LIMIT ?",
                (*args, max(1, min(int(limit or 500), 2000))),
            ).fetchall()
        ]
        counts = {"total": 0, "synced": 0, "processing": 0, "queued": 0, "extracted": 0, "error": 0}
        for r in conn.execute(f"SELECT status, count(*) AS c FROM home_visit_extractions {where} GROUP BY status", args).fetchall():
            st = str(r["status"] or "queued").lower()
            c = int(r["c"] or 0)
            counts["total"] += c
            counts[st] = counts.get(st, 0) + c
        total = counts["total"]
        counts["in_progress"] = counts["queued"] + counts["processing"] + counts["extracted"]
        counts["success_rate"] = round((counts["synced"] / total) * 100, 1) if total else 0.0
    return {"ok": True, "stats": counts, "records": rows}


def resync_home_visit_record(applicant_id: str, user_id: Optional[int] = None) -> dict:
    with get_db() as conn:
        if user_id is not None:
            row = conn.execute("SELECT * FROM home_visit_extractions WHERE applicant_id = ? AND user_id = ?", (applicant_id, user_id)).fetchone()
        else:
            row = conn.execute("SELECT * FROM home_visit_extractions WHERE applicant_id = ?", (applicant_id,)).fetchone()
    if not row:
        raise ValueError(f"Record '{applicant_id}' not found")
    d = _hydrate_hv_row(dict(row))
    try:
        zoho_id, display_id = push_home_visit_to_zoho(applicant_id, d, zoho_source_record_id=d.get("zoho_source_record_id") or "")
        d["zoho_record_id"] = zoho_id
        if display_id:
            d["display_applicant_id"] = display_id
        d["status"] = "synced"
        d["sync_error"] = ""
        upsert_home_visit_record(applicant_id, d)
        return {"ok": True, "status": "synced", "zoho_record_id": zoho_id, "display_applicant_id": display_id}
    except Exception as exc:
        d["status"] = "error"
        d["sync_error"] = str(exc)
        upsert_home_visit_record(applicant_id, d)
        raise


def delete_home_visit_record(applicant_id: str, user_id: Optional[int] = None) -> bool:
    with get_db() as conn:
        if user_id is not None:
            cur = conn.execute("DELETE FROM home_visit_extractions WHERE applicant_id = ? AND user_id = ?", (applicant_id, user_id))
        else:
            cur = conn.execute("DELETE FROM home_visit_extractions WHERE applicant_id = ?", (applicant_id,))
        return cur.rowcount > 0
