"""Dynamic Zoho Extractions registry, sample extractor, and generic multi-subagent runner."""
import json
import re
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Optional

import httpx

import db
from backend.db.core import get_db
from backend.db.skills import get_skilled_model_by_name
from backend.services.fee_request_agent import (
    _download_workdrive_external,
    _extract_file_list,
    _extract_link_url,
    list_fee_request_dashboard,
    run_fee_request_agent,
    sync_new_fee_requests,
)
from backend.services.home_visit_sync import (
    _zoho_base,
    _zoho_headers,
    list_home_visit_dashboard,
    run_home_visit_job,
    upsert_home_visit_record,
)
from backend.services.image_prep import expand_upload_paths
from backend.services.llm_client import apply_user_prompt, run_direct_vision
from backend.services.zoho_files import download_creator_file

_IDENT_RE = re.compile(r"[^a-z0-9_]+")


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9-]+", "-", (text or "").strip().lower()).strip("-")
    return s or "custom-pipeline"


def _table_for_slug(slug: str) -> str:
    if slug == "home-visit":
        return "home_visit_extractions"
    if slug == "fee-request":
        return "fee_request_extractions"
    if slug == "college-model":
        return "college_extractions"
    safe = _IDENT_RE.sub("_", slug.replace("-", "_")).strip("_") or "custom"
    return f"pipeline_{safe}_extractions"


def _ensure_custom_table(table_name: str) -> None:
    if table_name in ("home_visit_extractions", "fee_request_extractions", "college_extractions"):
        return
    with get_db() as conn:
        conn.execute(f"""
            CREATE TABLE IF NOT EXISTS "{table_name}" (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                zoho_record_id TEXT UNIQUE NOT NULL,
                display_id TEXT DEFAULT '',
                title TEXT DEFAULT '',
                results_json TEXT DEFAULT '{{}}',
                combined_markdown TEXT DEFAULT '',
                status TEXT DEFAULT 'queued',
                error_message TEXT DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)


_HOME_VISIT_FIELD_MAPPINGS = [
    {"extracted_field": "applicant_id", "zoho_field": "Application_ID", "kind": "lookup"},
    {"extracted_field": "student_full_name", "zoho_field": "Student_Full_Name", "kind": "text"},
    {"extracted_field": "gender", "zoho_field": "Gender", "kind": "text"},
    {"extracted_field": "family_status", "zoho_field": "Family_Status", "kind": "text"},
    {"extracted_field": "volunteer_name", "zoho_field": "Volunteer_Name", "kind": "text"},
    {"extracted_field": "co_volunteer_name", "zoho_field": "Co_Volunteer_Name", "kind": "text"},
    {"extracted_field": "date_of_visit", "zoho_field": "Date_of_Visit", "kind": "date"},
    {"extracted_field": "photo_kept_at_home", "zoho_field": "Is_Father_Mother_photograph_kept_at_home", "kind": "text"},
    {"extracted_field": "govt_id_verified", "zoho_field": "Government_ID_Verified_Ration_Card_Aadhaar_Driving_Licence_Voter_ID", "kind": "list"},
    {"extracted_field": "house_ownership", "zoho_field": "House_Ownership", "kind": "text"},
    {"extracted_field": "rent_amount", "zoho_field": "If_rented_what_is_the_rent_amount", "kind": "number"},
    {"extracted_field": "type_of_home", "zoho_field": "Type_of_Home", "kind": "text"},
    {"extracted_field": "type_of_ceiling", "zoho_field": "Type_of_Ceiling", "kind": "text"},
    {"extracted_field": "num_bedrooms", "zoho_field": "Number_of_Bedrooms", "kind": "number"},
    {"extracted_field": "bedroom_type", "zoho_field": "Type_of_Bedroom", "kind": "text"},
    {"extracted_field": "bathroom_type", "zoho_field": "Bathroom", "kind": "text"},
    {"extracted_field": "kitchen_type", "zoho_field": "Kitchen_Type", "kind": "text"},
    {"extracted_field": "assets_at_home", "zoho_field": "Assets_at_Home_tick_all_that_apply", "kind": "list"},
    {"extracted_field": "electricity_bill", "zoho_field": "Amount_of_Last_Electricity_Bill", "kind": "number"},
    {"extracted_field": "has_other_assets", "zoho_field": "Do_you_own_any_other_assets_or_properties_in_the_name_of_grandparents_parent_or_student", "kind": "text"},
    {"extracted_field": "has_other_income", "zoho_field": "Apart_from_your_job_is_there_any_other_source_of_income", "kind": "text"},
    {"extracted_field": "income_type", "zoho_field": "Income_Type", "kind": "text"},
    {"extracted_field": "has_loans", "zoho_field": "Do_you_have_any_loans", "kind": "text"},
    {"extracted_field": "college_fee", "zoho_field": "If_you_choose_any_college_how_much_is_the_college_fee", "kind": "text"},
    {"extracted_field": "fee_management_plan", "zoho_field": "If_the_college_fee_is_higher_how_will_you_manage_it", "kind": "text"},
    {"extracted_field": "fee_without_scholarship", "zoho_field": "If_you_do_not_receive_this_scholarship_how_will_you_pay_the_fees", "kind": "text"},
    {"extracted_field": "has_health_issues", "zoho_field": "Does_the_student_have_any_health_issues", "kind": "text"},
    {"extracted_field": "health_issues", "zoho_field": "If_yes_list_the_health_issues", "kind": "text"},
    {"extracted_field": "study_3_years_commitment", "zoho_field": "Will_you_study_college_for_three_years_without_any_obstacle", "kind": "text"},
    {"extracted_field": "can_attend_training_15km", "zoho_field": "If_we_have_a_training_program_within_15_km_from_your_home_can_you_come1", "kind": "text"},
    {"extracted_field": "parent_ready_skill_classes", "zoho_field": "Are_you_ready_to_send_your_son_daughter_to_weekly_skill_development_classes_on_Sundays1", "kind": "text"},
    {"extracted_field": "other_scholarships_details", "zoho_field": "Has_the_student_received_or_Applied_for_any_other_scholarships_for_their_UG_degree", "kind": "text"},
    {"extracted_field": "volunteer_opinion", "zoho_field": "What_is_your_opinion_about_the_student_their_family_members_and_their_living_condition", "kind": "text"},
    {"extracted_field": "recommend_student", "zoho_field": "Will_you_recommend_this_student_for_this_scholarship", "kind": "text"},
    {"extracted_field": "additional_comments", "zoho_field": "Any_other_comments_that_you_want_to_share", "kind": "text"},
    {"extracted_field": "relationship_details", "zoho_field": "Family_Background_Relationship", "kind": "subform"},
    {"extracted_field": "family_members", "zoho_field": "Family_Members", "kind": "subform"},
    {"extracted_field": "other_assets", "zoho_field": "If_yes_list_their_properties_share", "kind": "subform"},
    {"extracted_field": "other_income_sources", "zoho_field": "If_yes_list_other_sources_of_income", "kind": "subform"},
    {"extracted_field": "loan_details", "zoho_field": "If_yes_share_the_Loan_Purpose_Amount_Taken_and_Pending_Loan_Amount", "kind": "subform"},
]


def ensure_default_pipelines() -> None:
    """Seed Home Visit (Skill) and Fee Request (Agent) into zoho_pipelines if missing."""
    hv_skill = get_skilled_model_by_name("Home visit")
    bill_skill = get_skilled_model_by_name("Bill Receipt")
    bank_skill = get_skilled_model_by_name("Bank Passbook")
    bona_skill = get_skilled_model_by_name("Bonafide")
    college_skill = get_skilled_model_by_name("College Model")

    defaults = [
        {
            "slug": "home-visit",
            "name": "Home Visit",
            "kind": "skill",
            "description": "Extract all 8 sections, checkboxes, and 5 subform tables from the Team Everest Home Visit Questionnaire PDF and sync to Home_Visit_Questionnaire.",
            "zoho_app": "iatc-selection-one-app",
            "source_report": "Volunteer_Home_Visited_Form_Report",
            "target_form": "Home_Visit_Questionnaire",
            "target_report": "Home_Visit_Questionnaire_Report",
            "storage_table": "home_visit_extractions",
            "push_to_zoho": 1,
            "schema": {"field_mappings": _HOME_VISIT_FIELD_MAPPINGS},
            "steps": [
                {
                    "label": "Home Visit Form",
                    "zoho_field": "Upload_Home_Visit_Form",
                    "field_type": "creator_file_list",
                    "skill_id": hv_skill["id"] if hv_skill else 9,
                    "skill_name": "Home visit",
                    "prompt": "Extract all visible fields, checkboxes, and tables from this Home Visit Questionnaire accurately.",
                }
            ],
        },
        {
            "slug": "fee-request",
            "name": "Fee Request",
            "kind": "agent",
            "description": "Run Bill Receipt, Bank Passbook, and Bonafide subagents in parallel on each Fee Request record and store extracted outputs in Loomi DB.",
            "zoho_app": "iatc-scholarship",
            "source_report": "OCR_Active_Scholar_Fee_Request_Signup_Report",
            "target_form": "",
            "target_report": "",
            "storage_table": "fee_request_extractions",
            "push_to_zoho": 0,
            "steps": [
                {
                    "label": "Bill Receipt",
                    "zoho_field": "Original_Paid_Bill_or_Online_Bill",
                    "field_type": "creator_file_list",
                    "skill_id": bill_skill["id"] if bill_skill else 6,
                    "skill_name": "Bill Receipt",
                    "prompt": "Extract all bill receipt line items, amounts, dates, and totals.",
                },
                {
                    "label": "Bank Passbook",
                    "zoho_field": "Soft_Copy_Bank_Passbook_Link",
                    "field_type": "workdrive_link",
                    "skill_id": bank_skill["id"] if bank_skill else 5,
                    "skill_name": "Bank Passbook",
                    "prompt": "Extract bank account holder, account number, IFSC, bank name, and branch.",
                },
                {
                    "label": "Bonafide",
                    "zoho_field": "Bonafide_Attachment",
                    "field_type": "creator_file",
                    "skill_id": bona_skill["id"] if bona_skill else 10,
                    "skill_name": "Bonafide",
                    "prompt": "Extract all Bonafide certificate fields and fee structure.",
                },
            ],
        },
        {
            "slug": "college-model",
            "name": "College Model",
            "kind": "skill",
            "description": "Read PDFs from Zoho WorkDrive folder, extract all 6 pages of TEAM EVEREST - INPERSON INTERVIEW using College Model skill, store in Loomi DB, and push to 5 Zoho Creator reports.",
            "zoho_app": "iatc-selection-one-app",
            "source_report": "https://workdrive.teameverest.ngo/folder/8vaxica96ba92fb484f57bf1dbece04424bf6",
            "target_form": "Student_interview",
            "target_report": "OCR_View_Student_Interview_Report",
            "storage_table": "college_extractions",
            "push_to_zoho": 1,
            "schema": {
                "field_mappings": [
                    {"extracted_field": "applicant_id", "zoho_field": "Applicant_ID", "kind": "text"},
                    {"extracted_field": "token_number", "zoho_field": "Token_Number", "kind": "text"},
                    {"extracted_field": "student_name", "zoho_field": "Student_Name", "kind": "text"},
                    {"extracted_field": "interviewer_name", "zoho_field": "Interviewer_Name", "kind": "text"},
                    {"extracted_field": "student_interview.career_goals", "zoho_field": "What_are_your_career_goals", "kind": "text"},
                    {"extracted_field": "student_interview.strengths", "zoho_field": "What_are_your_strengths", "kind": "text"},
                    {"extracted_field": "student_interview.weaknesses", "zoho_field": "What_are_your_weaknesses", "kind": "text"},
                    {"extracted_field": "family_background.family_type", "zoho_field": "Family_Type", "kind": "text"},
                    {"extracted_field": "family_background.who_joined_interview", "zoho_field": "Who_joined_the_Interview", "kind": "text"},
                    {"extracted_field": "income_details.plus_2_school_fees", "zoho_field": "Plus_2_School_Fees", "kind": "text"},
                    {"extracted_field": "income_details.college_fees_per_year", "zoho_field": "College_fees_per_Year_Mention_amount", "kind": "text"},
                    {"extracted_field": "family_background_check.house", "zoho_field": "House", "kind": "text"},
                    {"extracted_field": "family_background_check.rent_or_lease_amount", "zoho_field": "If_rented_what_is_the_rent_amount", "kind": "text"},
                    {"extracted_field": "volunteer_feedback.recommend_student", "zoho_field": "Will_you_recommend_the_student_for_this_scholarship_Take_this_decision_based_on_their_personal_mot", "kind": "text"},
                    {"extracted_field": "final_interview.will_recommend", "zoho_field": "Will_you_recommend_the_student_for_this_scholarship_Take_this_decision_based_on_their_personal_mot", "kind": "text"},
                ]
            },
            "steps": [
                {
                    "label": "College Interview PDF",
                    "zoho_field": "WorkDrive_Folder_PDF",
                    "field_type": "workdrive_link",
                    "skill_id": college_skill["id"] if college_skill else 11,
                    "skill_name": "College Model",
                    "prompt": "Extract all 6 pages of TEAM EVEREST - INPERSON INTERVIEW into structured JSON.",
                }
            ],
        },
    ]

    with get_db() as conn:
        for p in defaults:
            row = conn.execute("SELECT id, schema_json FROM zoho_pipelines WHERE slug = ?", (p["slug"],)).fetchone()
            schema_str = json.dumps(p.get("schema") or {})
            if not row:
                conn.execute(
                    """
                    INSERT INTO zoho_pipelines
                        (user_id, slug, name, kind, description, zoho_app, source_report, target_form, target_report, storage_table, steps_json, schema_json, push_to_zoho)
                    VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        p["slug"], p["name"], p["kind"], p["description"],
                        p["zoho_app"], p["source_report"], p["target_form"], p["target_report"],
                        p["storage_table"], json.dumps(p["steps"]), schema_str, p["push_to_zoho"],
                    ),
                )
            elif p.get("schema") and (not row["schema_json"] or row["schema_json"] == "{}"):
                conn.execute("UPDATE zoho_pipelines SET schema_json = ? WHERE id = ?", (schema_str, row["id"]))


def _hydrate_pipeline(row: dict) -> dict:
    d = dict(row)
    for src, dst, fallback in (("steps_json", "steps", []), ("schema_json", "schema", {})):
        try:
            d[dst] = json.loads(d.get(src) or json.dumps(fallback))
        except Exception:
            d[dst] = fallback
    return d


def list_pipelines(user_id: Optional[int] = None) -> list[dict]:
    ensure_default_pipelines()
    with get_db() as conn:
        if user_id is not None:
            rows = conn.execute(
                "SELECT * FROM zoho_pipelines WHERE user_id IS NULL OR user_id = ? ORDER BY id ASC",
                (user_id,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM zoho_pipelines ORDER BY id ASC").fetchall()
        return [_hydrate_pipeline(dict(r)) for r in rows]


def get_pipeline(slug: str) -> Optional[dict]:
    ensure_default_pipelines()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM zoho_pipelines WHERE slug = ?", (slug,)).fetchone()
        return _hydrate_pipeline(dict(row)) if row else None


def save_pipeline(user_id: Optional[int], data: dict, existing_slug: Optional[str] = None) -> dict:
    ensure_default_pipelines()
    name = (data.get("name") or "").strip()
    if not name:
        raise ValueError("Name is required")
    kind = "agent" if str(data.get("kind") or "").lower() == "agent" else "skill"
    slug = existing_slug or _slugify(data.get("slug") or name)
    storage_table = _table_for_slug(slug)
    _ensure_custom_table(storage_table)

    steps = data.get("steps") if isinstance(data.get("steps"), list) else []
    schema = data.get("schema") if isinstance(data.get("schema"), dict) else {}

    with get_db() as conn:
        cur = conn.execute("SELECT id, user_id FROM zoho_pipelines WHERE slug = ?", (slug,)).fetchone()
        if cur:
            conn.execute(
                """
                UPDATE zoho_pipelines
                SET name = ?, kind = ?, description = ?, zoho_app = ?, source_report = ?,
                    target_form = ?, target_report = ?, steps_json = ?, schema_json = ?,
                    sample_markdown = ?, push_to_zoho = ?, updated_at = CURRENT_TIMESTAMP
                WHERE slug = ?
                """,
                (
                    name, kind, str(data.get("description") or ""),
                    str(data.get("zoho_app") or "iatc-selection-one-app"),
                    str(data.get("source_report") or ""),
                    str(data.get("target_form") or ""),
                    str(data.get("target_report") or ""),
                    json.dumps(steps), json.dumps(schema),
                    str(data.get("sample_markdown") or ""),
                    1 if data.get("push_to_zoho") else 0,
                    slug,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO zoho_pipelines
                    (user_id, slug, name, kind, description, zoho_app, source_report, target_form, target_report, storage_table, steps_json, schema_json, sample_markdown, push_to_zoho)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id, slug, name, kind, str(data.get("description") or ""),
                    str(data.get("zoho_app") or "iatc-selection-one-app"),
                    str(data.get("source_report") or ""),
                    str(data.get("target_form") or ""),
                    str(data.get("target_report") or ""),
                    storage_table, json.dumps(steps), json.dumps(schema),
                    str(data.get("sample_markdown") or ""),
                    1 if data.get("push_to_zoho") else 0,
                ),
            )
    return get_pipeline(slug)


def delete_pipeline(slug: str, user_id: Optional[int] = None) -> bool:
    if slug in ("home-visit", "fee-request"):
        raise ValueError("Built-in Home Visit and Fee Request pipelines cannot be deleted (you can edit their prompts & reports).")
    with get_db() as conn:
        cur = conn.execute("DELETE FROM zoho_pipelines WHERE slug = ? AND (user_id = ? OR user_id IS NULL)", (slug, user_id))
        return cur.rowcount > 0


def run_sample_extraction(file_bytes: bytes, filename: str, description: str, skill_id: Optional[int] = None) -> dict:
    """Run a sample extraction on an uploaded PDF/image using a skill or custom description prompt."""
    prompt = (description or "").strip() or "Extract all key fields, tables, and values clearly in Markdown."
    text_model = f"skill:{skill_id}" if skill_id else "qwen3.6:35b"
    with tempfile.TemporaryDirectory() as tmp_dir:
        paths, errs = expand_upload_paths([(filename or "sample.pdf", file_bytes)], Path(tmp_dir))
        if not paths:
            raise ValueError("; ".join(errs) or "Could not read uploaded sample file")
        vis = run_direct_vision(paths, prompt, text_model=text_model)
        if not vis:
            raise RuntimeError("Vision model returned no output for sample file")
        markdown = vis[0]

    schema_prompt = (
        "Extract a clean flat JSON object of the key fields and values from this document "
        "(e.g. {\"student_name\": \"...\", \"amount\": \"...\"}). Return ONLY valid JSON."
    )
    raw_json, _, _, _, _ = apply_user_prompt(markdown, schema_prompt, text_model="qwen3.6:35b")
    m = re.search(r"\{.*\}", raw_json or "", flags=re.S)
    parsed = {}
    if m:
        try:
            obj = json.loads(m.group(0))
            if isinstance(obj, dict):
                parsed = obj
        except Exception:
            pass
    return {"ok": True, "sample_markdown": markdown, "sample_json": parsed}


def _upsert_custom_row(table_name: str, zoho_record_id: str, fields: dict) -> None:
    _ensure_custom_table(table_name)
    cols = {
        "user_id": fields.get("user_id"),
        "display_id": str(fields.get("display_id") or ""),
        "title": str(fields.get("title") or ""),
        "results_json": json.dumps(fields.get("results") or {}),
        "combined_markdown": str(fields.get("combined_markdown") or ""),
        "status": str(fields.get("status") or "queued"),
        "error_message": str(fields.get("error_message") or ""),
    }
    names = ["zoho_record_id", *cols.keys()]
    marks = ", ".join("?" for _ in names)
    updates = ", ".join(
        f'user_id = COALESCE(excluded.user_id, "{table_name}".user_id)' if k == "user_id" else f"{k} = excluded.{k}"
        for k in cols
    ) + ", updated_at = CURRENT_TIMESTAMP"
    with get_db() as conn:
        conn.execute(
            f'INSERT INTO "{table_name}" ({", ".join(names)}) VALUES ({marks}) '
            f'ON CONFLICT(zoho_record_id) DO UPDATE SET {updates}',
            [zoho_record_id, *cols.values()],
        )


def run_custom_pipeline_record(slug: str, zoho_record_id: str, raw_record: Optional[dict] = None, user_id: Optional[int] = None) -> None:
    pipe = get_pipeline(slug)
    if not pipe:
        return
    if slug == "fee-request":
        run_fee_request_agent(zoho_record_id, raw_record=raw_record, user_id=user_id)
        return
    if slug == "home-visit":
        rec = raw_record or {}
        files = _extract_file_list(rec.get("Upload_Home_Visit_Form"))
        if files:
            run_home_visit_job(
                applicant_id=str(rec.get("Applicant_ID") or zoho_record_id),
                zoho_source_record_id=zoho_record_id,
                zoho_report=pipe["source_report"] or "Volunteer_Home_Visited_Form_Report",
                zoho_field="Upload_Home_Visit_Form",
                zoho_filename=files[0],
                student_name=str(rec.get("Student_Name") or ""),
                user_id=user_id,
            )
        return

    table = pipe["storage_table"]
    try:
        base, owner, _ = _zoho_base()
        if raw_record is None:
            url = f"{base}/creator/v2.1/data/{owner}/{pipe['zoho_app']}/report/{pipe['source_report']}/{zoho_record_id}"
            r = httpx.get(url, headers=_zoho_headers(), timeout=25)
            r.raise_for_status()
            raw_record = r.json().get("data") or {}

        title = str(
            raw_record.get("Student_Name")
            or raw_record.get("Actual_Scholar_Name")
            or raw_record.get("Student_Full_Name")
            or raw_record.get("Name")
            or zoho_record_id
        )
        display_id = str(
            raw_record.get("Applicant_ID")
            or raw_record.get("Actual_Scholar_ID")
            or raw_record.get("Scholarship_ID")
            or zoho_record_id
        )
        if isinstance(raw_record.get("Name"), dict):
            title = str(raw_record["Name"].get("zc_display_value") or title)

        _upsert_custom_row(table, zoho_record_id, {
            "user_id": user_id,
            "display_id": display_id,
            "title": title,
            "status": "running",
        })

        steps = pipe.get("steps") or []
        results: dict[str, dict] = {}
        errors: list[str] = []

        def _exec_step(step: dict) -> tuple[str, dict]:
            fld = str(step.get("zoho_field") or "").strip()
            lbl = str(step.get("label") or fld or "Step")
            ftype = str(step.get("field_type") or "creator_file")
            sid = step.get("skill_id")
            prompt = str(step.get("prompt") or pipe.get("description") or "Extract all fields clearly in Markdown.")
            text_model = f"skill:{sid}" if sid else "qwen3.6:35b"

            raw_val = raw_record.get(fld)
            items: list[tuple[str, bytes]] = []
            if ftype == "workdrive_link":
                link = _extract_link_url(raw_val)
                if link:
                    with tempfile.TemporaryDirectory() as td:
                        got = _download_workdrive_external(link, Path(td))
                        if got:
                            items.append(got)
            else:
                for p in _extract_file_list(raw_val):
                    if p.startswith("/"):
                        local = download_creator_file(p)
                        items.append((local.name, local.read_bytes()))

            if not items:
                return lbl, {"status": "skipped", "markdown": ""}
            with tempfile.TemporaryDirectory() as td:
                paths, errs = expand_upload_paths(items, Path(td))
                if not paths:
                    raise RuntimeError("; ".join(errs) or "Could not prepare file")
                vis = run_direct_vision(paths, prompt, text_model=text_model)
                if not vis:
                    raise RuntimeError("No vision output")
                return lbl, {"status": "done", "markdown": vis[0]}

        with ThreadPoolExecutor(max_workers=max(1, min(3, len(steps)))) as pool:
            futs = [(s, pool.submit(_exec_step, s)) for s in steps]
            for s, fut in futs:
                lbl = str(s.get("label") or s.get("zoho_field") or "Step")
                try:
                    k, res_obj = fut.result()
                    results[k] = res_obj
                except Exception as err:
                    results[lbl] = {"status": "error", "markdown": ""}
                    errors.append(f"{lbl}: {err}")

        combined = "\n\n---\n\n".join(
            f"## {k}\n\n{v['markdown']}" for k, v in results.items() if v.get("markdown")
        )
        statuses = [v["status"] for v in results.values()]
        overall = "completed" if all(s in ("done", "skipped") for s in statuses) else ("partial" if any(s == "done" for s in statuses) else "error")

        _upsert_custom_row(table, zoho_record_id, {
            "user_id": user_id,
            "display_id": display_id,
            "title": title,
            "results": results,
            "combined_markdown": combined,
            "status": overall,
            "error_message": "; ".join(errors),
        })
    except Exception as exc:
        _upsert_custom_row(table, zoho_record_id, {"user_id": user_id, "status": "error", "error_message": str(exc)})


def sync_pipeline_records(slug: str, user_id: Optional[int] = None) -> dict:
    if slug == "fee-request":
        return sync_new_fee_requests(user_id=user_id)
    if slug == "college-model":
        from backend.services.college_workdrive import DEFAULT_WORKDRIVE_FOLDER_URL, sync_college_workdrive
        pipe = get_pipeline(slug) or {}
        return sync_college_workdrive(
            folder_url=pipe.get("source_report") or DEFAULT_WORKDRIVE_FOLDER_URL,
            user_id=user_id,
        )
    pipe = get_pipeline(slug)
    if not pipe:
        raise ValueError(f"Pipeline '{slug}' not found")
    if not pipe.get("source_report"):
        raise ValueError("Source report is not configured for this pipeline")

    base, owner, _ = _zoho_base()
    url = f"{base}/creator/v2.1/data/{owner}/{pipe['zoho_app']}/report/{pipe['source_report']}?max_records=200"
    r = httpx.get(url, headers=_zoho_headers(), timeout=25)
    r.raise_for_status()
    rows = r.json().get("data") or []

    table = pipe["storage_table"]
    _ensure_custom_table(table)
    key_col = "zoho_source_record_id" if slug == "home-visit" else "zoho_record_id"
    with get_db() as conn:
        existing = {row[0] for row in conn.execute(f'SELECT "{key_col}" FROM "{table}"').fetchall()}

    queued = []
    for rec in rows:
        rid = str(rec.get("ID") or "").strip()
        if not rid or rid in existing:
            continue
        queued.append(rid)
        threading.Thread(target=run_custom_pipeline_record, args=(slug, rid, rec, user_id), daemon=True).start()
    return {"ok": True, "checked": len(rows), "queued_count": len(queued), "queued_ids": queued}


def list_pipeline_dashboard(slug: str, user_id: Optional[int] = None, limit: int = 500) -> dict:
    if slug == "home-visit":
        return list_home_visit_dashboard(limit=limit, user_id=user_id)
    if slug == "fee-request":
        return list_fee_request_dashboard(limit=limit, user_id=user_id)
    if slug == "college-model":
        from backend.services.college_workdrive import list_college_dashboard
        return list_college_dashboard(user_id=user_id)
    pipe = get_pipeline(slug)
    if not pipe:
        raise ValueError(f"Pipeline '{slug}' not found")
    table = pipe["storage_table"]
    _ensure_custom_table(table)
    where = "WHERE user_id = ?" if user_id is not None else ""
    args: tuple = (user_id,) if user_id is not None else ()
    with get_db() as conn:
        rows = []
        for r in conn.execute(f'SELECT * FROM "{table}" {where} ORDER BY updated_at DESC, id DESC LIMIT ?', (*args, limit)).fetchall():
            d = dict(r)
            try:
                d["results"] = json.loads(d.get("results_json") or "{}")
            except Exception:
                d["results"] = {}
            rows.append(d)
        counts = {"total": 0, "completed": 0, "partial": 0, "running": 0, "queued": 0, "error": 0}
        for r in conn.execute(f'SELECT status, count(*) AS c FROM "{table}" {where} GROUP BY status', args).fetchall():
            st = str(r["status"] or "queued").lower()
            c = int(r["c"] or 0)
            counts["total"] += c
            counts[st] = counts.get(st, 0) + c
        counts["in_progress"] = counts["queued"] + counts["running"]
        counts["success_rate"] = round((counts["completed"] / counts["total"]) * 100, 1) if counts["total"] else 0.0
    return {"ok": True, "stats": counts, "records": rows}
