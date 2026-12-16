"""Fee Request multi-subagent orchestrator:
Invokes Bill Receipt, Bank Passbook, and Bonafide skills as parallel subagents
on Zoho Creator report OCR_Active_Scholar_Fee_Request_Signup_Report and stores
all extracted results in SQLite (fee_request_extractions).
"""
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
from backend.services.home_visit_sync import _zoho_base, _zoho_headers
from backend.services.image_prep import expand_upload_paths
from backend.services.llm_client import run_direct_vision
from backend.services.zoho_files import download_creator_file

FEE_APP = "iatc-scholarship"
FEE_REPORT = "OCR_Active_Scholar_Fee_Request_Signup_Report"


def _skill_ref(name: str, fallback_id: int) -> str:
    s = get_skilled_model_by_name(name)
    return f"skill:{s['id']}" if s else f"skill:{fallback_id}"


def _download_workdrive_external(url: str, dest_dir: Path) -> Optional[tuple[str, bytes]]:
    """Resolve a Zoho WorkDrive link (external share or internal /file/<id>) to downloadable file bytes."""
    clean = (url or "").strip()
    if not clean:
        return None
    file_m = re.search(r"/file/([A-Za-z0-9_-]+)", clean)
    if file_m:
        fid = file_m.group(1)
        try:
            from backend.services.college_workdrive import _workdrive_access_token

            token = _workdrive_access_token()
            api_dl = f"https://www.zohoapis.com/workdrive/api/v1/download/{fid}"
            with httpx.Client(follow_redirects=True, timeout=60) as client:
                dr = client.get(api_dl, headers={"Authorization": f"Zoho-oauthtoken {token}"})
                dr.raise_for_status()
                dct = (dr.headers.get("content-type") or "").lower()
                if "text/html" not in dct and dr.content:
                    cd = dr.headers.get("content-disposition") or ""
                    fn_match = re.search(r'filename="?([^";]+)"?', cd)
                    ext = ".pdf" if "pdf" in dct else (".png" if "png" in dct else ".jpg")
                    fname = fn_match.group(1) if fn_match else f"bank_passbook{ext}"
                    return fname, dr.content
        except Exception:
            pass
    with httpx.Client(follow_redirects=True, timeout=45) as client:
        r = client.get(clean)
        r.raise_for_status()
        ct = (r.headers.get("content-type") or "").lower()
        if "text/html" not in ct:
            ext = ".pdf" if "pdf" in ct else ".jpg"
            return f"bank_passbook{ext}", r.content

        cli = re.search(r"cli-msg=([A-Za-z0-9_=-]+)", r.text)
        dl = re.search(r"https://files[^\s\"'<>\\]+/public/workdrive-external/download/[A-Za-z0-9]+", r.text)
        th = re.search(r"https://previewengine\.zohoexternal\.com/thumbnail/WD/[^\s\"'<>\\]+", r.text)

        candidates = []
        if dl and cli:
            candidates.append(f"{dl.group(0)}?x-cli-msg={cli.group(1)}")
        if dl:
            candidates.append(dl.group(0))
        if th:
            candidates.append(th.group(0).replace("&amp;", "&"))

        last_err: Exception | None = None
        for dl_url in candidates:
            try:
                dr = client.get(dl_url, headers={"Referer": clean})
                dr.raise_for_status()
                dct = (dr.headers.get("content-type") or "").lower()
                if "text/html" in dct or not dr.content:
                    continue
                cd = dr.headers.get("content-disposition") or ""
                fn_match = re.search(r'filename="?([^";]+)"?', cd)
                ext = ".pdf" if "pdf" in dct else (".png" if "png" in dct else ".jpg")
                fname = fn_match.group(1) if fn_match else f"bank_passbook{ext}"
                return fname, dr.content
            except Exception as err:
                last_err = err
        raise RuntimeError(str(last_err or "Could not locate downloadable file URL in WorkDrive page"))


def _run_skill_on_items(skill_name: str, fallback_id: int, items: list[tuple[str, bytes]], prompt: str) -> str:
    if not items:
        return ""
    with tempfile.TemporaryDirectory() as tmp_dir:
        paths, errs = expand_upload_paths(items, Path(tmp_dir))
        if not paths:
            raise RuntimeError("; ".join(errs) or "Could not prepare attachment pages")
        res = run_direct_vision(paths, prompt, text_model=_skill_ref(skill_name, fallback_id))
        if not res:
            raise RuntimeError(f"{skill_name} subagent returned no output")
        return res[0]


def _extract_link_url(val: Any) -> str:
    if isinstance(val, dict):
        return str(val.get("url") or val.get("value") or "").strip()
    return str(val or "").strip()


def _extract_file_list(val: Any) -> list[str]:
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    s = str(val or "").strip()
    if s.startswith("[") and s.endswith("]"):
        try:
            parsed = json.loads(s.replace("'", '"'))
            if isinstance(parsed, list):
                return [str(x).strip() for x in parsed if str(x).strip()]
        except Exception:
            pass
    return [s] if s else []


def upsert_fee_request(zoho_record_id: str, fields: dict) -> None:
    cols = {
        "user_id": fields.get("user_id"),
        "scholar_id": str(fields.get("scholar_id") or ""),
        "scholar_name": str(fields.get("scholar_name") or ""),
        "email": str(fields.get("email") or ""),
        "course_name": str(fields.get("course_name") or ""),
        "college_name": str(fields.get("college_name") or ""),
        "fees_year": str(fields.get("fees_year") or ""),
        "fees_sem": str(fields.get("fees_sem") or ""),
        "bill_files_json": json.dumps(fields.get("bill_files") or []),
        "bank_link": str(fields.get("bank_link") or ""),
        "bonafide_file": str(fields.get("bonafide_file") or ""),
        "bill_status": str(fields.get("bill_status") or "pending"),
        "bill_markdown": str(fields.get("bill_markdown") or ""),
        "bank_status": str(fields.get("bank_status") or "pending"),
        "bank_markdown": str(fields.get("bank_markdown") or ""),
        "bonafide_status": str(fields.get("bonafide_status") or "pending"),
        "bonafide_markdown": str(fields.get("bonafide_markdown") or ""),
        "status": str(fields.get("status") or "queued"),
        "error_message": str(fields.get("error_message") or ""),
    }
    names = ["zoho_record_id", *cols.keys()]
    marks = ", ".join("?" for _ in names)
    updates = ", ".join(
        "user_id = COALESCE(excluded.user_id, fee_request_extractions.user_id)" if k == "user_id" else f"{k} = excluded.{k}"
        for k in cols
    ) + ", updated_at = CURRENT_TIMESTAMP"
    with get_db() as conn:
        conn.execute(
            f"INSERT INTO fee_request_extractions ({', '.join(names)}) VALUES ({marks}) "
            f"ON CONFLICT(zoho_record_id) DO UPDATE SET {updates}",
            [zoho_record_id, *cols.values()],
        )


def _fetch_zoho_fee_record(zoho_record_id: str) -> dict:
    base, owner, _ = _zoho_base()
    url = f"{base}/creator/v2.1/data/{owner}/{FEE_APP}/report/{FEE_REPORT}/{zoho_record_id}"
    r = httpx.get(url, headers=_zoho_headers(), timeout=25)
    r.raise_for_status()
    return r.json().get("data") or {}


def run_fee_request_agent(zoho_record_id: str, raw_record: Optional[dict] = None, user_id: Optional[int] = None) -> None:
    """Orchestrator agent: runs Bill Receipt, Bank Passbook, and Bonafide subagents in parallel."""
    try:
        rec = raw_record or _fetch_zoho_fee_record(zoho_record_id)
        scholar_id = str(rec.get("Actual_Scholar_ID") or rec.get("Scholarship_ID") or "").strip()
        scholar_name = str(rec.get("Actual_Scholar_Name") or (rec.get("Name") or {}).get("zc_display_value") or "").strip()
        email = str(rec.get("Email_ID") or "").strip()
        course_name = str(rec.get("Course_Name") or "").strip()
        college_name = str(rec.get("College_Name") or "").strip()
        fees_year = str(rec.get("Fees_Requested_for_Year") or "").strip()
        fees_sem = str(rec.get("Fees_Requested_for_Sem") or "").strip()

        bill_paths = _extract_file_list(rec.get("Original_Paid_Bill_or_Online_Bill"))
        bank_link = _extract_link_url(rec.get("Soft_Copy_Bank_Passbook_Link"))
        bonafide_path = str(rec.get("Bonafide_Attachment") or "").strip()

        state = {
            "user_id": user_id,
            "scholar_id": scholar_id,
            "scholar_name": scholar_name,
            "email": email,
            "course_name": course_name,
            "college_name": college_name,
            "fees_year": fees_year,
            "fees_sem": fees_sem,
            "bill_files": bill_paths,
            "bank_link": bank_link,
            "bonafide_file": bonafide_path,
            "bill_status": "running" if bill_paths else "skipped",
            "bank_status": "running" if bank_link else "skipped",
            "bonafide_status": "running" if bonafide_path else "skipped",
            "status": "running",
            "error_message": "",
        }
        upsert_fee_request(zoho_record_id, state)

        def _bill_subagent() -> tuple[str, str]:
            if not bill_paths:
                return "skipped", ""
            items = []
            for p in bill_paths:
                local = download_creator_file(p)
                items.append((local.name, local.read_bytes()))
            md = _run_skill_on_items(
                "Bill Receipt", 6, items,
                f"Extract all bill receipt line items, amounts, dates, and totals for Scholar {scholar_name} ({scholar_id}).",
            )
            return "done", md

        def _bank_subagent() -> tuple[str, str]:
            if not bank_link:
                return "skipped", ""
            with tempfile.TemporaryDirectory() as td:
                got = _download_workdrive_external(bank_link, Path(td))
                if not got:
                    return "skipped", ""
                md = _run_skill_on_items(
                    "Bank Passbook", 5, [got],
                    f"Extract bank account holder, account number, IFSC, bank name, and branch for Scholar {scholar_name} ({scholar_id}).",
                )
                return "done", md

        def _bonafide_subagent() -> tuple[str, str]:
            if not bonafide_path:
                return "skipped", ""
            local = download_creator_file(bonafide_path)
            md = _run_skill_on_items(
                "Bonafide", 10, [(local.name, local.read_bytes())],
                f"Extract all Bonafide certificate fields and fee structure for Scholar {scholar_name} ({scholar_id}).",
            )
            return "done", md

        errors: list[str] = []
        with ThreadPoolExecutor(max_workers=3) as pool:
            f_bill = pool.submit(_bill_subagent)
            f_bank = pool.submit(_bank_subagent)
            f_bona = pool.submit(_bonafide_subagent)

            for key, fut in (("bill", f_bill), ("bank", f_bank), ("bonafide", f_bona)):
                try:
                    st, md = fut.result()
                    state[f"{key}_status"] = st
                    state[f"{key}_markdown"] = md
                except Exception as sub_err:
                    state[f"{key}_status"] = "error"
                    errors.append(f"{key}: {sub_err}")

        statuses = [state["bill_status"], state["bank_status"], state["bonafide_status"]]
        if all(s in ("done", "skipped") for s in statuses) and any(s == "done" for s in statuses):
            state["status"] = "completed"
        elif any(s == "done" for s in statuses):
            state["status"] = "partial"
        elif all(s == "skipped" for s in statuses):
            state["status"] = "completed"
        else:
            state["status"] = "error"
        state["error_message"] = "; ".join(errors)
        upsert_fee_request(zoho_record_id, state)
        print(f"[fee_request_agent] record={zoho_record_id} status={state['status']}", flush=True)
    except Exception as exc:
        import traceback
        upsert_fee_request(zoho_record_id, {"user_id": user_id, "status": "error", "error_message": str(exc)})
        db.log_error(
            "fee_request_agent",
            str(exc),
            user_id=user_id,
            endpoint="/api/zoho/fee-request",
            model="Fee Request Agent",
            status_code=500,
            details=traceback.format_exc(),
        )


def sync_new_fee_requests(user_id: Optional[int] = None) -> dict:
    """Poll OCR_Active_Scholar_Fee_Request_Signup_Report and launch the 3-subagent pipeline for any new records."""
    base, owner, _ = _zoho_base()
    url = f"{base}/creator/v2.1/data/{owner}/{FEE_APP}/report/{FEE_REPORT}?max_records=200"
    r = httpx.get(url, headers=_zoho_headers(), timeout=25)
    r.raise_for_status()
    rows = r.json().get("data") or []

    with get_db() as conn:
        existing = {row[0] for row in conn.execute("SELECT zoho_record_id FROM fee_request_extractions").fetchall()}

    queued = []
    for rec in rows:
        rid = str(rec.get("ID") or "").strip()
        if not rid or rid in existing:
            continue
        upsert_fee_request(rid, {
            "user_id": user_id,
            "scholar_id": str(rec.get("Actual_Scholar_ID") or rec.get("Scholarship_ID") or ""),
            "scholar_name": str(rec.get("Actual_Scholar_Name") or ""),
            "email": str(rec.get("Email_ID") or ""),
            "course_name": str(rec.get("Course_Name") or ""),
            "college_name": str(rec.get("College_Name") or ""),
            "fees_year": str(rec.get("Fees_Requested_for_Year") or ""),
            "fees_sem": str(rec.get("Fees_Requested_for_Sem") or ""),
            "bill_files": _extract_file_list(rec.get("Original_Paid_Bill_or_Online_Bill")),
            "bank_link": _extract_link_url(rec.get("Soft_Copy_Bank_Passbook_Link")),
            "bonafide_file": str(rec.get("Bonafide_Attachment") or ""),
            "status": "queued",
        })
        queued.append(rid)
        threading.Thread(target=run_fee_request_agent, args=(rid, rec, user_id), daemon=True).start()

    return {"ok": True, "checked": len(rows), "queued_count": len(queued), "queued_ids": queued}


def list_fee_request_dashboard(limit: int = 500, user_id: Optional[int] = None) -> dict:
    where = "WHERE user_id = ?" if user_id is not None else ""
    args: tuple = (user_id,) if user_id is not None else ()
    with get_db() as conn:
        rows = []
        for r in conn.execute(
            f"SELECT * FROM fee_request_extractions {where} ORDER BY updated_at DESC, id DESC LIMIT ?",
            (*args, max(1, min(int(limit or 500), 2000))),
        ).fetchall():
            d = dict(r)
            try:
                d["bill_files"] = json.loads(d.get("bill_files_json") or "[]")
            except Exception:
                d["bill_files"] = []
            rows.append(d)

        counts = {"total": 0, "completed": 0, "partial": 0, "running": 0, "queued": 0, "error": 0}
        for r in conn.execute(f"SELECT status, count(*) AS c FROM fee_request_extractions {where} GROUP BY status", args).fetchall():
            st = str(r["status"] or "queued").lower()
            c = int(r["c"] or 0)
            counts["total"] += c
            counts[st] = counts.get(st, 0) + c
        counts["in_progress"] = counts["queued"] + counts["running"]
        counts["success_rate"] = round((counts["completed"] / counts["total"]) * 100, 1) if counts["total"] else 0.0
    return {"ok": True, "stats": counts, "records": rows}


def delete_fee_request_record(zoho_record_id: str, user_id: Optional[int] = None) -> bool:
    with get_db() as conn:
        if user_id is not None:
            cur = conn.execute("DELETE FROM fee_request_extractions WHERE zoho_record_id = ? AND user_id = ?", (zoho_record_id, user_id))
        else:
            cur = conn.execute("DELETE FROM fee_request_extractions WHERE zoho_record_id = ?", (zoho_record_id,))
        return cur.rowcount > 0
