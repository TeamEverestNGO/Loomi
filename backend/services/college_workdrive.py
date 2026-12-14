"""College Model: Zoho WorkDrive folder reader, PDF downloader, and 6-page Interview extractor."""
import json
import os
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
from backend.services.image_prep import expand_upload_paths
from backend.services.llm_client import call_ollama_vision_batch, resolve_prompt_target, run_direct_vision

DEFAULT_WORKDRIVE_FOLDER_URL = (
    "https://workdrive.teameverest.ngo/folder/pmev9f7b783699da243bb8014767bc6a212c0?layout=list"
)
DOWNLOAD_DIR = Path(os.getenv("COLLEGE_DOWNLOAD_DIR", "data/college_workdrive"))
_FOLDER_ID_RE = re.compile(r"/(?:folder|external)/([A-Za-z0-9_-]+)")
_CLI_MSG_RE = re.compile(r"cli-msg[\"']?\s*[:=]\s*[\"']([^\"']+)[\"']")
_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.I)

_wd_lock = threading.Lock()
_wd_token: dict[str, Any] = {"value": None, "exp": 0.0}


def parse_workdrive_folder(url: str) -> tuple[str, bool]:
    raw = (url or DEFAULT_WORKDRIVE_FOLDER_URL).strip()
    m = _FOLDER_ID_RE.search(raw)
    folder_id = m.group(1) if m else raw.split("?")[0].rstrip("/").split("/")[-1]
    is_external = "/external/" in raw
    return folder_id, is_external


def _workdrive_access_token() -> str:
    import time
    with _wd_lock:
        if _wd_token["value"] and time.time() < _wd_token["exp"] - 60:
            return _wd_token["value"]
        accounts_url = os.getenv("ZOHO_ACCOUNTS_URL", "https://accounts.zoho.com").rstrip("/")
        refresh_token = (
            os.getenv("WORKDRIVE_REFRESH_TOKEN")
            or os.getenv("ZOHO_WORKDRIVE_REFRESH_TOKEN")
            or os.getenv("ZOHO_REFRESH_TOKEN", "")
        )
        client_id = (
            os.getenv("WORKDRIVE_CLIENT_ID")
            or os.getenv("ZOHO_WORKDRIVE_CLIENT_ID")
            or os.getenv("ZOHO_CLIENT_ID", "")
        )
        client_secret = (
            os.getenv("WORKDRIVE_CLIENT_SECRET")
            or os.getenv("ZOHO_WORKDRIVE_CLIENT_SECRET")
            or os.getenv("ZOHO_CLIENT_SECRET", "")
        )
        if not (refresh_token and client_id and client_secret):
            raise RuntimeError("Missing Zoho WorkDrive OAuth credentials in .env")
        r = httpx.post(
            f"{accounts_url}/oauth/v2/token",
            data={
                "grant_type": "refresh_token",
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": refresh_token,
            },
            timeout=20,
        )
        r.raise_for_status()
        data = r.json()
        if "access_token" not in data:
            raise RuntimeError(f"WorkDrive token refresh failed: {data}")
        _wd_token["value"] = data["access_token"]
        _wd_token["exp"] = time.time() + int(data.get("expires_in", 3600))
        return _wd_token["value"]


def _list_and_download_external(folder_url: str, folder_id: str, dest_dir: Path) -> list[dict[str, Any]]:
    headers = {"User-Agent": "Mozilla/5.0"}
    r = httpx.get(folder_url, headers=headers, follow_redirects=True, timeout=20)
    if "accounts.zoho" in str(r.url):
        raise RuntimeError("External link requires login.")
    cli_m = _CLI_MSG_RE.search(r.text)
    cli_msg = cli_m.group(1) if cli_m else ""
    api_url = f"https://workdrive.teameverest.ngo/public/api/v1/files/{folder_id}/files"
    resp = httpx.get(api_url, headers={**headers, "Referer": str(r.url)}, timeout=20)
    resp.raise_for_status()
    items = resp.json().get("data") or []
    downloaded = []
    for item in items:
        attrs = item.get("attributes") or {}
        name = attrs.get("name") or f"{item.get('id', 'file')}.pdf"
        if not name.lower().endswith(".pdf"):
            continue
        fid = item.get("id")
        dl_url = f"https://files-accl.zohoexternal.com/public/workdrive-external/download/{fid}"
        if cli_msg:
            dl_url += f"?x-cli-msg={cli_msg}"
        out_path = dest_dir / re.sub(r"[^A-Za-z0-9._-]", "_", name)
        with httpx.stream("GET", dl_url, headers={**headers, "Referer": str(r.url)}, follow_redirects=True, timeout=60) as dr:
            dr.raise_for_status()
            with open(out_path, "wb") as f:
                for chunk in dr.iter_bytes():
                    f.write(chunk)
        downloaded.append({"file_id": fid, "file_name": name, "path": out_path})
    return downloaded


def _list_oauth_pdfs(folder_id: str) -> list[dict[str, Any]]:
    token = _workdrive_access_token()
    headers = {"Authorization": f"Zoho-oauthtoken {token}"}
    api_base = os.getenv("WORKDRIVE_API_URL", "https://www.zohoapis.com/workdrive/api/v1").rstrip("/")
    pdfs: list[dict[str, Any]] = []
    next_url: Optional[str] = f"{api_base}/files/{folder_id}/files"
    while next_url:
        resp = httpx.get(next_url, headers=headers, timeout=30)
        if resp.status_code >= 400:
            body = resp.text
            if "F7007" in body or "Invalid OAuth scope" in body:
                raise RuntimeError(
                    "Zoho OAuth token lacks WorkDrive.files.READ scope (F7007). "
                    "Add WorkDrive.files.READ to WORKDRIVE_REFRESH_TOKEN in .env, "
                    "use a WorkDrive External Share Link, or upload PDFs directly."
                )
            resp.raise_for_status()
        payload = resp.json()
        items = payload.get("data") or []
        for item in items:
            attrs = item.get("attributes") or {}
            name = attrs.get("name") or f"{item.get('id', 'file')}.pdf"
            if not name.lower().endswith(".pdf"):
                continue
            fid = item.get("id")
            dl_url = f"https://www.zohoapis.com/workdrive/api/v1/download/{fid}"
            pdfs.append({"file_id": fid, "file_name": name, "dl_url": dl_url})
        next_url = (payload.get("links") or {}).get("next")
    return pdfs


def _download_oauth_pdf(fid: str, name: str, dest_dir: Path, dl_url: str = "") -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    out_path = dest_dir / re.sub(r"[^A-Za-z0-9._-]", "_", name)
    if out_path.exists() and out_path.stat().st_size > 0:
        return out_path
    token = _workdrive_access_token()
    headers = {"Authorization": f"Zoho-oauthtoken {token}"}
    url = f"https://www.zohoapis.com/workdrive/api/v1/download/{fid}"
    with httpx.stream("GET", url, headers=headers, follow_redirects=True, timeout=90) as dr:
        dr.raise_for_status()
        with open(out_path, "wb") as f:
            for chunk in dr.iter_bytes():
                f.write(chunk)
    return out_path


def _list_and_download_oauth(folder_id: str, dest_dir: Path) -> list[dict[str, Any]]:
    pdfs = _list_oauth_pdfs(folder_id)
    downloaded = []
    for item in pdfs:
        out_path = _download_oauth_pdf(item["file_id"], item["file_name"], dest_dir, item.get("dl_url", ""))
        downloaded.append({"file_id": item["file_id"], "file_name": item["file_name"], "path": out_path})
    return downloaded


def download_workdrive_folder_pdfs(folder_url: str = DEFAULT_WORKDRIVE_FOLDER_URL) -> list[dict[str, Any]]:
    folder_id, is_external = parse_workdrive_folder(folder_url)
    dest_dir = DOWNLOAD_DIR / folder_id
    dest_dir.mkdir(parents=True, exist_ok=True)
    if is_external:
        return _list_and_download_external(folder_url, folder_id, dest_dir)
    return _list_and_download_oauth(folder_id, dest_dir)


def _parse_json_response(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    m = _JSON_FENCE_RE.search(text)
    if m:
        text = m.group(1).strip()
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {"data": parsed}
    except Exception:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(text[start : end + 1])
                return parsed if isinstance(parsed, dict) else {"data": parsed}
            except Exception:
                pass
    return {}


def _parse_all_json_objects(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    if not text:
        return {}
    # Strip markdown code fences if present while keeping all blocks
    cleaned = _JSON_FENCE_RE.sub(lambda m: "\n" + m.group(1).strip() + "\n", text)
    decoder = json.JSONDecoder()
    merged: dict[str, Any] = {}
    idx = 0
    n = len(cleaned)
    while idx < n:
        pos = cleaned.find("{", idx)
        if pos == -1:
            break
        try:
            obj, end = decoder.raw_decode(cleaned, pos)
            if isinstance(obj, dict):
                _deep_merge(merged, obj)
            idx = end
        except Exception:
            idx = pos + 1
    return merged


def _deep_merge(dst: dict[str, Any], src: dict[str, Any]) -> dict[str, Any]:
    for k, v in src.items():
        if v is None or v == "" or v == []:
            continue
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            _deep_merge(dst[k], v)
        else:
            dst[k] = v
    return dst


_PAGE_PROMPTS = [
    (
        "Extract ONLY Page 1 (Student Interview) as valid JSON:\n"
        '{"token_number":str|null,"applicant_id":str|null,"student_name":str|null,"interviewer_name":str|null,'
        '"student_interview":{"career_goals":str|null,"strengths":str|null,"weaknesses":str|null,'
        '"extracurricular_activities":str|null,"won_prizes_in_school":str|null,'
        '"part_time_job_past_3_years":"Yes"|"No"|null,"part_time_jobs_count":str|null,'
        '"job_role":str|null,"job_salary":str|null,"total_duration_months":str|null,'
        '"attend_training_15km_sunday":"Yes"|"No"|"May be"|"Not Sure"|null}}'
    ),
    (
        "Extract ONLY Page 2 (Family Background, 2A Family Details, 2B Sibling Data) as valid JSON:\n"
        '{"family_background":{"family_type":str|null,"who_joined_interview":str|null,"who_joined_others":str|null,'
        '"death_or_separation_details":[{"family_member":str|null,"year_of_death_separation":str|null,"reason":str|null}],'
        '"family_members_in_house":[{"family_member":str|null,"name":str|null,"age":str|null,"education":str|null,"occupation":str|null,"monthly_income":str|null}],'
        '"sibling_data":[{"family_member":str|null,"name":str|null,"age":str|null,"education":str|null,"school_or_college":str|null,"fees":str|null,"occupation":str|null,"monthly_income":str|null}]}}'
    ),
    (
        "Extract ONLY Page 3 (2C Income Details & College Fees) as valid JSON:\n"
        '{"income_details":{"has_other_income":str|null,"other_income_amount":str|null,"own_other_assets_or_properties":str|null,'
        '"other_assets_details":str|null,"debt_amount":str|null,"debt_amount_in_words":str|null,"plus_2_school_fees":str|null,'
        '"have_joined_college":str|null,"college_name_and_city":str|null,"course_name":str|null,'
        '"college_fees_per_semester":str|null,"college_fees_per_year":str|null,"planning_to_join_details":str|null,'
        '"how_pay_college_fees":str|null,"has_health_issues":str|null,"health_issues_details":str|null,"student_phone_model":str|null}}'
    ),
    (
        "Extract ONLY Page 4 (2D Family Background Check, Housing, Assets, Loans, 2-Wheeler) as valid JSON:\n"
        '{"family_background_check":{"total_family_members_living":str|null,"house":str|null,"rent_or_lease_amount":str|null,'
        '"type_of_house":str|null,"type_of_ceiling":str|null,"bathroom":str|null,"kitchen_type":str|null,'
        '"assets":[str],"assets_others":str|null,"last_electricity_bill":str|null,'
        '"grandparents_parents_student_assets":str|null,"grandparents_parents_student_assets_details":str|null,'
        '"other_source_of_income":str|null,"other_source_of_income_details":str|null,"has_loans":str|null,'
        '"loan_details":[{"sr_no":str|null,"loan_purpose":str|null,"loan_amount_taken":str|null,"pending_loan_amount":str|null}],'
        '"has_2_wheeler":str|null,"num_two_wheelers":str|null,"two_wheeler_names":str|null}}'
    ),
    (
        "Extract ONLY Page 5 (Volunteer Feedback) as valid JSON:\n"
        '{"volunteer_feedback":{"first_impression_student":str|null,"clarity_rating":str|null,"confidence_level":str|null,'
        '"hard_work_needed":str|null,"personal_motivation":str|null,"social_skill":str|null,'
        '"regularly_attend_training":str|null,"first_impression_family":str|null,"recommend_student":str|null,"comments":str|null}}'
    ),
    (
        "Extract ONLY Page 6 (Final Interview & Student Skill Set) as valid JSON:\n"
        '{"final_interview":{"first_impression_student":str|null,"first_impression_family":str|null,'
        '"confidence_level":str|null,"financial_need_comments":str|null,"regularly_attend_training":str|null,'
        '"hard_work_needed":str|null,"will_recommend":str|null,"skill_training_and_other_comments":str|null}}'
    ),
]


def _extract_pages_parallel(image_paths: list[tuple[str, Path]], skill: dict[str, Any]) -> str:
    chosen = resolve_prompt_target(skill["base_model"] or "qwen3.6:35b", False, None)["chosen"]
    sys_prompt = "You are an expert OCR specialist for Team Everest College Model forms. Return ONLY valid JSON, no markdown or extra text."
    use_per_page = len(image_paths) == 6

    def _one(idx_item: tuple[int, tuple[str, Path]]) -> tuple[int, str]:
        idx, (page_name, img_path) = idx_item
        prompt = _PAGE_PROMPTS[idx] if use_per_page else skill["system_prompt"]
        res = call_ollama_vision_batch([img_path], sys_prompt, f"Source image: {page_name}\n{prompt}", chosen)
        return idx, (res[0] if res else "")

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = sorted(pool.map(_one, enumerate(image_paths)), key=lambda x: x[0])
    return "\n\n---\n\n".join(txt for _, txt in results if txt)


def extract_college_pdf(
    pdf_path: Path,
    *,
    user_id: Optional[int] = None,
    workdrive_folder_id: str = "",
    workdrive_file_id: str = "",
    file_name: Optional[str] = None,
    existing_row_id: Optional[int] = None,
) -> dict[str, Any]:
    """Extract a 6-page College Model PDF using the College Model skill and store in college_extractions."""
    fname = file_name or pdf_path.name
    skill = get_skilled_model_by_name("College Model")
    if not skill:
        raise RuntimeError("Global 'College Model' skill not found in skilled_models.")

    with get_db() as conn:
        if existing_row_id:
            row_id = existing_row_id
            conn.execute(
                "UPDATE college_extractions SET file_path = ?, status = 'extracting', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (str(pdf_path), row_id),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO college_extractions (
                    user_id, workdrive_folder_id, workdrive_file_id, file_name, file_path, status
                ) VALUES (?, ?, ?, ?, ?, 'extracting')
                """,
                (user_id, workdrive_folder_id, workdrive_file_id, fname, str(pdf_path)),
            )
            row_id = cur.lastrowid

    try:
        with tempfile.TemporaryDirectory() as td:
            image_paths, errs = expand_upload_paths([(fname, pdf_path.read_bytes())], Path(td))
            if not image_paths:
                raise RuntimeError("; ".join(errs) or f"Could not render pages from {fname}")

            raw_output = _extract_pages_parallel(image_paths, skill)
            if not raw_output:
                vis = run_direct_vision(
                    image_paths,
                    skill["system_prompt"],
                    text_model=skill["base_model"] or "qwen3.6:35b",
                )
                raw_output = vis[0] if isinstance(vis, (list, tuple)) and vis else (vis if isinstance(vis, str) else "")
        parsed = _parse_all_json_objects(raw_output)
        if not parsed:
            raise RuntimeError("Model returned non-JSON output for College Model extraction.")

        applicant_id = str(parsed.get("applicant_id") or "").strip()
        if not applicant_id:
            stem = Path(fname).stem
            if "TEMP-" in stem.upper():
                applicant_id = stem
        token_number = str(parsed.get("token_number") or "").strip()
        student_name = str(parsed.get("student_name") or "").strip()
        interviewer_name = str(parsed.get("interviewer_name") or "").strip()
        fb = parsed.get("family_background") or {}
        inc = parsed.get("income_details") or {}
        fin = parsed.get("final_interview") or {}
        vf = parsed.get("volunteer_feedback") or {}

        family_type = str(fb.get("family_type") or "").strip()
        college_name = str(inc.get("college_name_and_city") or inc.get("planning_to_join_details") or "").strip()
        course_name = str(inc.get("course_name") or "").strip()
        recommend_student = str(fin.get("will_recommend") or vf.get("recommend_student") or "").strip()

        with get_db() as conn:
            conn.execute(
                """
                UPDATE college_extractions
                SET applicant_id = ?, token_number = ?, student_name = ?, interviewer_name = ?,
                    family_type = ?, college_name = ?, course_name = ?, recommend_student = ?,
                    raw_markdown = ?, extracted_json = ?, status = 'done', error_message = '',
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (
                    applicant_id,
                    token_number,
                    student_name,
                    interviewer_name,
                    family_type,
                    college_name,
                    course_name,
                    recommend_student,
                    raw_output,
                    json.dumps(parsed, ensure_ascii=False),
                    row_id,
                ),
            )
            row = dict(conn.execute("SELECT * FROM college_extractions WHERE id = ?", (row_id,)).fetchone())
        return row
    except Exception as exc:
        err = str(exc)
        with get_db() as conn:
            conn.execute(
                "UPDATE college_extractions SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (err, row_id),
            )
        db.log_error("college_model", err, details=f"row_id={row_id} file={fname}")
        raise


def _run_college_queue(jobs: list[dict[str, Any]], folder_id: str, user_id: Optional[int]) -> None:
    dest_dir = DOWNLOAD_DIR / folder_id

    def _process_one(job: dict[str, Any]) -> None:
        row_id = job["row_id"]
        try:
            pdf_path = job.get("path")
            if not pdf_path:
                pdf_path = _download_oauth_pdf(job["file_id"], job["file_name"], dest_dir, job.get("dl_url", ""))
            extract_college_pdf(
                Path(pdf_path),
                user_id=user_id,
                workdrive_folder_id=folder_id,
                workdrive_file_id=str(job.get("file_id") or ""),
                file_name=job["file_name"],
                existing_row_id=row_id,
            )
        except Exception as exc:
            err = str(exc)
            with get_db() as conn:
                conn.execute(
                    "UPDATE college_extractions SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (err, row_id),
                )
            db.log_error("college_model", err, details=f"row_id={row_id} file={job.get('file_name')}")

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(_process_one, jobs))


def sync_college_workdrive(
    folder_url: str = DEFAULT_WORKDRIVE_FOLDER_URL,
    *,
    user_id: Optional[int] = None,
) -> dict[str, Any]:
    folder_id, is_external = parse_workdrive_folder(folder_url)
    dest_dir = DOWNLOAD_DIR / folder_id
    if is_external:
        files = _list_and_download_external(folder_url, folder_id, dest_dir)
    else:
        files = _list_oauth_pdfs(folder_id)

    with get_db() as conn:
        done_ids = {
            r["workdrive_file_id"]
            for r in conn.execute(
                "SELECT workdrive_file_id FROM college_extractions WHERE workdrive_file_id != '' AND status = 'done'"
            ).fetchall()
        }
        pending_map = {
            r["workdrive_file_id"]: r["id"]
            for r in conn.execute(
                "SELECT id, workdrive_file_id FROM college_extractions WHERE workdrive_file_id != '' AND status IN ('queued', 'extracting')"
            ).fetchall()
        }
        jobs = []
        skipped = 0
        for item in files:
            fid = str(item.get("file_id") or "")
            if fid and fid in done_ids:
                skipped += 1
                continue
            if fid and fid in pending_map:
                jobs.append({**item, "row_id": pending_map[fid]})
                continue
            cur = conn.execute(
                """
                INSERT INTO college_extractions (
                    user_id, workdrive_folder_id, workdrive_file_id, file_name, status
                ) VALUES (?, ?, ?, ?, 'queued')
                """,
                (user_id, folder_id, fid, item["file_name"]),
            )
            jobs.append({**item, "row_id": cur.lastrowid})

    if jobs:
        threading.Thread(
            target=_run_college_queue,
            args=(jobs, folder_id, user_id),
            daemon=True,
        ).start()

    return {
        "folder_id": folder_id,
        "found": len(files),
        "processed": len(jobs),
        "skipped": skipped,
        "errors": [],
    }


_resume_lock = threading.Lock()
_resume_started = False


def resume_pending_college_jobs() -> int:
    """Resume any queued/extracting College Model rows left over from a server restart."""
    global _resume_started
    with _resume_lock:
        if _resume_started:
            return 0
        _resume_started = True
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, user_id, workdrive_folder_id, workdrive_file_id, file_name, file_path "
            "FROM college_extractions WHERE status IN ('queued', 'extracting') ORDER BY id ASC"
        ).fetchall()
        if not rows:
            return 0
        conn.execute(
            "UPDATE college_extractions SET status = 'queued', updated_at = CURRENT_TIMESTAMP "
            "WHERE status = 'extracting'"
        )
    by_folder: dict[tuple[str, Optional[int]], list[dict[str, Any]]] = {}
    for r in rows:
        fid = r["workdrive_folder_id"] or parse_workdrive_folder(DEFAULT_WORKDRIVE_FOLDER_URL)[0]
        key = (fid, r["user_id"])
        by_folder.setdefault(key, []).append({
            "row_id": r["id"],
            "file_id": r["workdrive_file_id"],
            "file_name": r["file_name"],
            "path": r["file_path"] if r["file_path"] and Path(r["file_path"]).exists() else None,
        })
    for (folder_id, uid), jobs in by_folder.items():
        threading.Thread(
            target=_run_college_queue,
            args=(jobs, folder_id, uid),
            daemon=True,
        ).start()
    return len(rows)


def list_college_dashboard(user_id: Optional[int] = None) -> dict[str, Any]:
    with get_db() as conn:
        if user_id is not None:
            rows = conn.execute(
                "SELECT * FROM college_extractions WHERE user_id = ? OR user_id IS NULL ORDER BY id DESC LIMIT 200",
                (user_id,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM college_extractions ORDER BY id DESC LIMIT 200").fetchall()
    items = []
    for r in rows:
        d = dict(r)
        try:
            d["extracted_data"] = json.loads(d.get("extracted_json") or "{}")
        except Exception:
            d["extracted_data"] = {}
        items.append(d)
    total = len(items)
    succeeded = sum(1 for r in items if r.get("status") == "done")
    in_progress = sum(1 for r in items if r.get("status") in ("queued", "extracting"))
    failed = sum(1 for r in items if r.get("status") == "failed")
    return {
        "kpis": {
            "total": total,
            "succeeded": succeeded,
            "in_progress": in_progress,
            "failed": failed,
        },
        "records": items,
    }
