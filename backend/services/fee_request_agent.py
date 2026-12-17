"""Fee Request multi-subagent orchestrator:
Invokes Bill Receipt, Bank Passbook, and Bonafide skills as parallel subagents
on Zoho Creator report OCR_Active_Scholar_Fee_Request_Signup_Report and stores
all extracted results in SQLite (fee_request_extractions).
"""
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
from backend.services.home_visit_sync import _zoho_base, _zoho_headers
from backend.services.image_prep import expand_upload_paths
from backend.services.llm_client import run_direct_vision
from backend.services.zoho_files import download_creator_file

FEE_APP = "iatc-scholarship"
FEE_REPORT = "OCR_Active_Scholar_Fee_Request_Signup_Report"
FEE_EXTRACTION_REPORT = "OCR_Extraction_From_Report"
FEE_EXTRACTION_FORM = os.getenv("ZOHO_FEE_EXTRACTION_FORM", "OCR_Extraction_From")

_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.I)

_VERIFICATION_RULES = (
    "Follow this exact 2-step verification flow:\n"
    "1. DOCUMENT RELEVANCE CHECK: If the uploaded image is missing, unreadable, or irrelevant to the required document type, "
    "set status to \"Invalid Image\".\n"
    "2. EXTRACTION & CHECKLIST VERIFICATION: If relevant, extract all required fields and verify them against the image "
    "and student context. If all required details are accurately extracted and match the image, set status to the section's "
    "Extracted status; if relevant but any value is incomplete, unclear, mismatched, or needs manual review, set status to \"Need to Review\".\n"
    "Return ONLY valid JSON (no markdown fences or extra text)."
)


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


def _parse_json_obj(raw: str) -> dict[str, Any]:
    txt = (raw or "").strip()
    m = _JSON_FENCE_RE.search(txt)
    if m:
        txt = m.group(1).strip()
    start, end = txt.find("{"), txt.rfind("}")
    if start != -1 and end > start:
        try:
            obj = json.loads(txt[start : end + 1])
            if isinstance(obj, dict):
                return obj
        except Exception:
            pass
    return {}


def _normalize_doc_status(section: str, raw_status: Any) -> str:
    expected_ok = {"bank": "Extracted Bank", "bill": "Extracted Bill", "bonafide": "Extracted Bonafide"}[section]
    s = str(raw_status or "").strip().lower()
    if "invalid" in s or "reject" in s or "irrelevant" in s:
        return "Invalid Image"
    if "review" in s or "mismatch" in s or "incomplete" in s:
        return "Need to Review"
    if "extract" in s or "approv" in s or "valid" in s:
        return expected_ok
    return "Need to Review"


def _rollup_ai_softcopy_status(doc_statuses: list[str]) -> str:
    active = [s for s in doc_statuses if s and s != "Skipped"]
    if not active:
        return ""
    if any(s == "Invalid Image" for s in active):
        return "AI Soft Copy Rejected"
    if any(s == "Need to Review" for s in active):
        return "AI Need Review"
    return "AI Soft Copy Approved"


def _combined_status_text(bank_st: str, bill_st: str, bonafide_st: str) -> str:
    parts = [
        f"Bank: {bank_st or 'Skipped'}",
        f"Bill: {bill_st or 'Skipped'}",
        f"Bonafide: {bonafide_st or 'Skipped'}",
    ]
    return " | ".join(parts)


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
        "bank_json": json.dumps(fields.get("bank_json") or {}, ensure_ascii=False) if isinstance(fields.get("bank_json"), dict) else str(fields.get("bank_json") or "{}"),
        "bill_json": json.dumps(fields.get("bill_json") or {}, ensure_ascii=False) if isinstance(fields.get("bill_json"), dict) else str(fields.get("bill_json") or "{}"),
        "bonafide_json": json.dumps(fields.get("bonafide_json") or {}, ensure_ascii=False) if isinstance(fields.get("bonafide_json"), dict) else str(fields.get("bonafide_json") or "{}"),
        "bank_doc_status": str(fields.get("bank_doc_status") or ""),
        "bill_doc_status": str(fields.get("bill_doc_status") or ""),
        "bonafide_doc_status": str(fields.get("bonafide_doc_status") or ""),
        "ai_softcopy_status": str(fields.get("ai_softcopy_status") or ""),
        "zoho_target_record_id": str(fields.get("zoho_target_record_id") or ""),
        "zoho_push_status": str(fields.get("zoho_push_status") or ""),
        "zoho_push_error": str(fields.get("zoho_push_error") or ""),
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

        def _bill_subagent() -> tuple[str, str, dict[str, Any], str]:
            if not bill_paths:
                return "skipped", "", {}, "Skipped"
            items = []
            for p in bill_paths:
                local = download_creator_file(p)
                items.append((local.name, local.read_bytes()))
            prompt = (
                f"Scholar context: {scholar_name} ({scholar_id}), College: {college_name or 'N/A'}, "
                f"Course: {course_name or 'N/A'}, Year: {fees_year or 'N/A'}, Sem: {fees_sem or 'N/A'}.\n"
                "Required document type: Fee / Payment Bill or Receipt.\n"
                "HANDWRITING & ACCURACY RULES:\n"
                "- AMOUNT CROSS-CHECK: Always verify the numeric TOTAL / Amount against the handwritten 'Rupees ... only' words at the bottom of the receipt (e.g. 'five thousand two hundred only' = 5200, NEVER 52000). Do not misread '/-' or table border lines as an extra '0'.\n"
                "- DATE RULE: Read ONLY the handwritten date next to the printed 'Date' label inside the receipt (e.g. '22/11/25'). NEVER use vertical/rotated phone camera timestamps or watermarks along the photo margin/edges.\n"
                "- Read handwritten initials and full student name carefully letter-by-letter (do not drop trailing letters).\n"
                "- Distinguish Roman numerals carefully: 'I year' / '1 year' is I Year, NOT II Year.\n"
                "- Capture Reg. No. (note: the last digit may cross into the 'Rs.' column border, e.g. '110825106002'), college address, amount in words, and all ticked/filled fee line items in fee_items.\n"
                f"{_VERIFICATION_RULES}\n"
                'Schema: {"status":"Extracted Bill"|"Need to Review"|"Invalid Image","reason":str,'
                '"amount_in_words":str,"total_amount":number,"bill_amounts":[number],'
                '"Bills_ID":str,"Bill_Belongs_sem":str,"Bill_Belongs_Course":str,"Bill_Belongs_colleg_name":str,'
                '"Bill_Belongs_Date_of_Payment":str,"student_name":str,"year":str,"reg_no":str,'
                '"college_address":str,"fee_type":str,"fee_items":[{"particular":str,"amount":number}],"markdown":str}'
            )
            raw = _run_skill_on_items("Bill Receipt", 6, items, prompt)
            parsed = _parse_json_obj(raw)
            doc_st = _normalize_doc_status("bill", parsed.get("status")) if parsed else "Need to Review"
            md = str(parsed.get("markdown") or raw or "").strip()
            return "done", md, parsed, doc_st

        def _bank_subagent() -> tuple[str, str, dict[str, Any], str]:
            if not bank_link:
                return "skipped", "", {}, "Skipped"
            with tempfile.TemporaryDirectory() as td:
                got = _download_workdrive_external(bank_link, Path(td))
                if not got:
                    return "skipped", "", {}, "Skipped"
                prompt = (
                    f"Scholar context: {scholar_name} ({scholar_id}).\n"
                    "Required document type: Bank Passbook, Statement, or Account Details page.\n"
                    f"{_VERIFICATION_RULES}\n"
                    'Schema: {"status":"Extracted Bank"|"Need to Review"|"Invalid Image","reason":str,'
                    '"Bank_Name":str,"Branch_Name":str,"IFSC_Code":str,"Account_No":str,"Holder_Name":str,"markdown":str}'
                )
                raw = _run_skill_on_items("Bank Passbook", 5, [got], prompt)
                parsed = _parse_json_obj(raw)
                doc_st = _normalize_doc_status("bank", parsed.get("status")) if parsed else "Need to Review"
                md = str(parsed.get("markdown") or raw or "").strip()
                return "done", md, parsed, doc_st

        def _bonafide_subagent() -> tuple[str, str, dict[str, Any], str]:
            if not bonafide_path:
                return "skipped", "", {}, "Skipped"
            local = download_creator_file(bonafide_path)
            prompt = (
                f"Scholar context: {scholar_name} ({scholar_id}), College: {college_name or 'N/A'}, Course: {course_name or 'N/A'}.\n"
                "Required document type: College/School Bonafide Certificate (and any attached Fee Structure).\n"
                f"{_VERIFICATION_RULES}\n"
                'Schema: {"status":"Extracted Bonafide"|"Need to Review"|"Invalid Image","reason":str,'
                '"Bonafide_Details":str,"markdown":str}'
            )
            raw = _run_skill_on_items("Bonafide", 10, [(local.name, local.read_bytes())], prompt)
            parsed = _parse_json_obj(raw)
            doc_st = _normalize_doc_status("bonafide", parsed.get("status")) if parsed else "Need to Review"
            md = str(parsed.get("markdown") or parsed.get("Bonafide_Details") or raw or "").strip()
            return "done", md, parsed, doc_st

        errors: list[str] = []
        with ThreadPoolExecutor(max_workers=3) as pool:
            f_bill = pool.submit(_bill_subagent)
            f_bank = pool.submit(_bank_subagent)
            f_bona = pool.submit(_bonafide_subagent)

            for key, fut in (("bill", f_bill), ("bank", f_bank), ("bonafide", f_bona)):
                try:
                    st, md, parsed, doc_st = fut.result()
                    state[f"{key}_status"] = st
                    state[f"{key}_markdown"] = md
                    state[f"{key}_json"] = parsed
                    state[f"{key}_doc_status"] = doc_st
                except Exception as sub_err:
                    state[f"{key}_status"] = "error"
                    state[f"{key}_doc_status"] = "Need to Review"
                    errors.append(f"{key}: {sub_err}")

        state["ai_softcopy_status"] = _rollup_ai_softcopy_status([
            state.get("bank_doc_status", ""),
            state.get("bill_doc_status", ""),
            state.get("bonafide_doc_status", ""),
        ])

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
        try:
            push_fee_request_to_zoho(zoho_record_id)
        except Exception as zerr:
            db.log_error("fee_request_zoho", str(zerr), user_id=user_id, details=f"zoho_record_id={zoho_record_id}")
        print(f"[fee_request_agent] record={zoho_record_id} status={state['status']} ai={state['ai_softcopy_status']}", flush=True)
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
    where = "WHERE (user_id = ? OR user_id IS NULL)" if user_id is not None else ""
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
            for jkey in ("bank_json", "bill_json", "bonafide_json"):
                try:
                    d[jkey] = json.loads(d.get(jkey) or "{}")
                except Exception:
                    d[jkey] = {}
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


def _build_zoho_fee_payload(rec: dict[str, Any]) -> dict[str, Any]:
    bank = rec.get("bank_json") if isinstance(rec.get("bank_json"), dict) else json.loads(rec.get("bank_json") or "{}")
    bill = rec.get("bill_json") if isinstance(rec.get("bill_json"), dict) else json.loads(rec.get("bill_json") or "{}")
    bona = rec.get("bonafide_json") if isinstance(rec.get("bonafide_json"), dict) else json.loads(rec.get("bonafide_json") or "{}")

    payload: dict[str, Any] = {}
    for k in ("Bank_Name", "Branch_Name", "IFSC_Code", "Account_No", "Holder_Name"):
        v = str(bank.get(k) or "").strip()
        if v:
            payload[k] = v

    for k in ("Bills_ID", "Bill_Belongs_sem", "Bill_Belongs_Course", "Bill_Belongs_colleg_name", "Bill_Belongs_Date_of_Payment"):
        v = str(bill.get(k) or "").strip()
        if v:
            payload[k] = v

    amounts = bill.get("bill_amounts") if isinstance(bill.get("bill_amounts"), list) else []
    for idx in range(1, 11):
        val = bill.get(f"Bill{idx}_Amount")
        if val is None and idx - 1 < len(amounts):
            val = amounts[idx - 1]
        if val is not None and str(val).strip() != "":
            payload[f"Bill{idx}_Amount"] = str(val).strip()

    raw_bona = bona.get("Bonafide_Details")
    if isinstance(raw_bona, dict):
        bonafide_details = "\n".join(f"{k}: {v}" for k, v in raw_bona.items() if v is not None and str(v).strip())
    elif isinstance(raw_bona, list):
        bonafide_details = "\n".join(str(x) for x in raw_bona if x is not None and str(x).strip())
    else:
        bonafide_details = str(raw_bona or rec.get("bonafide_markdown") or "").strip()
    if bonafide_details:
        payload["Bonafide_Details"] = bonafide_details[:5000]

    status_text = _combined_status_text(
        str(rec.get("bank_doc_status") or ""),
        str(rec.get("bill_doc_status") or ""),
        str(rec.get("bonafide_doc_status") or ""),
    )
    if status_text:
        payload["Status"] = status_text
    if rec.get("ai_softcopy_status"):
        payload["Ai_softcopy_status"] = str(rec["ai_softcopy_status"])
    return payload


def push_fee_request_to_zoho(zoho_record_id: str, *, force: bool = False) -> dict[str, Any]:
    """Push extracted Bank, Bill, Bonafide, Status, and Ai_softcopy_status to Zoho Creator OCR_Extraction_From_Report once."""
    with get_db() as conn:
        row = conn.execute("SELECT * FROM fee_request_extractions WHERE zoho_record_id = ?", (zoho_record_id,)).fetchone()
    if not row:
        raise ValueError(f"Fee Request {zoho_record_id} not found")
    rec = dict(row)
    if not force and rec.get("zoho_push_status") == "done" and str(rec.get("zoho_target_record_id") or "").strip():
        return {"ok": True, "skipped": True, "zoho_target_record_id": rec["zoho_target_record_id"]}

    payload = _build_zoho_fee_payload(rec)
    base, owner, _ = _zoho_base()
    hdrs = _zoho_headers()

    target_id = str(rec.get("zoho_target_record_id") or "").strip()
    if not target_id:
        scholar_id = str(rec.get("scholar_id") or "").strip()
        for crit in ([f'ID=={zoho_record_id}'] + ([f'Scholar_ID=="{scholar_id}"'] if scholar_id else [])):
            try:
                sr = httpx.get(
                    f"{base}/creator/v2.1/data/{owner}/{FEE_APP}/report/{FEE_EXTRACTION_REPORT}",
                    headers=hdrs,
                    params={"criteria": crit},
                    timeout=25,
                )
                if sr.status_code == 200:
                    data = sr.json().get("data") or []
                    if data and data[0].get("ID"):
                        target_id = str(data[0]["ID"])
                        break
            except Exception:
                pass

    try:
        if target_id:
            r = httpx.patch(
                f"{base}/creator/v2.1/data/{owner}/{FEE_APP}/report/{FEE_EXTRACTION_REPORT}/{target_id}",
                headers=hdrs,
                json={"data": payload},
                timeout=30,
            )
            if r.status_code >= 400:
                raise RuntimeError(f"PATCH {FEE_EXTRACTION_REPORT}/{target_id} -> {r.status_code}: {r.text[:240]}")
        else:
            create_payload = dict(payload)
            if rec.get("scholar_id"):
                create_payload.setdefault("Scholar_ID", rec["scholar_id"])
            r = httpx.post(
                f"{base}/creator/v2.1/data/{owner}/{FEE_APP}/form/{FEE_EXTRACTION_FORM}",
                headers=hdrs,
                json={"data": create_payload},
                timeout=30,
            )
            if r.status_code >= 400:
                raise RuntimeError(f"POST {FEE_EXTRACTION_FORM} -> {r.status_code}: {r.text[:240]}")
            target_id = str((r.json().get("data") or {}).get("ID") or "")

        with get_db() as conn:
            conn.execute(
                "UPDATE fee_request_extractions SET zoho_target_record_id = ?, zoho_push_status = 'done', zoho_push_error = '', updated_at = CURRENT_TIMESTAMP WHERE zoho_record_id = ?",
                (target_id, zoho_record_id),
            )
        return {"ok": True, "zoho_target_record_id": target_id}
    except Exception as exc:
        err = str(exc)[:400]
        with get_db() as conn:
            conn.execute(
                "UPDATE fee_request_extractions SET zoho_push_status = 'error', zoho_push_error = ?, updated_at = CURRENT_TIMESTAMP WHERE zoho_record_id = ?",
                (err, zoho_record_id),
            )
        raise
