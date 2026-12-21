"""Push extracted College Model (6-page interview) records to 5 Zoho Creator Forms/Reports."""

from __future__ import annotations

import json
import os
import re
from typing import Any, Optional
from urllib.parse import quote

import httpx

from backend.db.core import get_db
from backend.services.zoho_files import _access_token

COLLEGE_SECTIONS = [
    ("student_interview", "Student_interview", "OCR_View_Student_Interview_Report", "Student Interview"),
    ("parent_interview", "Parent_Interview", "OCR_View_All_Parent_Interview_Report", "Parent Interview"),
    ("family_background", "Family_Background_Check", "OCR_View_All_Family_Background_Report", "Family Background"),
    ("volunteer_feedback", "Volunteer_Rating", "OCR_View_All_Volunteer_Ratings_Report", "Volunteer Ratings"),
    ("final_interview", "Final_interview", "OCR_View_All_Final_Interview_Report", "Final Interview"),
]

_ASSET_CHOICES = [
    "Washing Machine",
    "LED TV",
    "OLD CRT TV",
    "Fridge",
    "AC",
    "Car",
    "Smartphone",
    "Seperate Wifi (Not Hotspot)",
    "None of the Above",
    "Others",
]


def _zoho_base() -> tuple[str, str, str]:
    base = (os.getenv("ZOHO_BASE_URL") or "https://www.zohoapis.com").rstrip("/")
    owner = os.getenv("ZOHO_ACCOUNT_OWNER", "teameverest").strip()
    app = os.getenv("ZOHO_APP_LINK_NAME", "iatc-selection-one-app").strip()
    return base, owner, app


def _headers() -> dict[str, str]:
    return {"Authorization": f"Zoho-oauthtoken {_access_token()}", "Content-Type": "application/json"}


def _split_name(full_name: Any) -> dict[str, str]:
    s = re.sub(r"\s+", " ", str(full_name or "").strip())
    if not s:
        return {"first_name": "—", "last_name": ""}
    parts = s.split(" ", 1)
    return {"first_name": parts[0], "last_name": parts[1] if len(parts) > 1 else ""}


def _to_num_str(val: Any, default: str = "0") -> str:
    s = str(val or "").replace(",", "").strip()
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return default
    num = float(m.group(0))
    low = s.lower()
    if "crore" in low and num < 1_000:
        num *= 10_000_000
    elif ("lakh" in low or "lac" in low) and num < 1_000:
        num *= 100_000
    elif re.search(r"\d\s*k\b", low) and num < 10_000:
        num *= 1_000
    return str(int(round(num)))


def _yes_no(val: Any, default: str = "No") -> str:
    low = str(val or "").strip().lower()
    if low in ("yes", "y", "true", "1"):
        return "Yes"
    if low in ("no", "n", "false", "0"):
        return "No"
    return default


def _match_choice(val: Any, choices: list[str], default: str) -> str:
    raw = str(val or "").strip()
    if not raw:
        return default
    low = raw.lower()
    for c in choices:
        if c.lower() == low:
            return c
    for c in choices:
        if low in c.lower() or c.lower() in low:
            return c
    return default


def _str_or(val: Any, default: Optional[str] = "—") -> Optional[str]:
    s = str(val or "").strip()
    return s if s else default


def _match_education(val: Any, default: str = "Didn't go to School") -> str:
    low = str(val or "").strip().lower()
    if not low or low in ("-", "—", "na", "n/a", "nil", "none", "no", "illiterate", "uneducated", "not studied") or "didn't" in low or "did not" in low or "no school" in low:
        return "Didn't go to School"
    if any(k in low for k in ("12", "puc", "pu ", "hsc", "+2", "plus 2", "plus two")):
        return "12th"
    if "11" in low:
        return "11th"
    if any(k in low for k in ("10", "sslc", "matric")):
        return "10th"
    if any(k in low for k in ("diploma", "iti", "polytechnic")):
        return "Diploma"
    if any(k in low for k in ("pg", "post grad", "master", "m.e", "m.tech", "m.sc", "m.com", "m.a", "mba", "mca")):
        return "PG"
    if any(k in low for k in ("ug", "undergrad", "b.e", "b.tech", "b.sc", "b.com", "b.a", "bba", "bca", "mbbs", "degree", "graduate", "college")):
        return "UG"
    if any(k in low for k in ("1", "2", "3", "4", "5", "6", "7", "8", "9", "primary", "middle", "std")):
        return "1 to 9th Std"
    return default


def _match_sibling_member(val: Any) -> str:
    low = str(val or "").strip().lower()
    if "sister" in low:
        return "Younger Sister" if "young" in low else "Elder Sister"
    if "brother" in low:
        return "Younger Brother" if "young" in low else "Elder Brother"
    return "Elder Brother"


def _match_family_detail_member(val: Any, *, allow_others: bool = True) -> Optional[str]:
    low = str(val or "").strip().lower()
    if "father" in low and "grand" not in low:
        return "Father"
    if "mother" in low and "grand" not in low:
        return "Mother"
    if "grandfather" in low or "grand father" in low:
        return "Grandfather"
    if "grandmother" in low or "grand mother" in low:
        return "Grandmother"
    if not allow_others:
        return None
    if "uncle" in low:
        return "Uncle"
    if "aunt" in low:
        return "Aunt"
    if "guardian" in low:
        return "Guardian"
    return "Others"


def _real_death_rows(rows: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    empty = {"", "-", "—", "na", "n/a", "nil", "none"}
    for row in (rows or []):
        if not isinstance(row, dict):
            continue
        yr = str(row.get("year_of_death_separation") or "").strip().lower()
        rs = str(row.get("reason") or "").strip().lower()
        if yr in empty and rs in empty:
            continue
        out.append(row)
    return out


def _map_assets(assets: Any) -> list[str]:
    if not isinstance(assets, list) or not assets:
        return ["None of the Above"]
    out: list[str] = []
    for a in assets:
        m = _match_choice(a, _ASSET_CHOICES, "")
        if m and m not in out:
            out.append(m)
    return out or ["None of the Above"]


def normalize_applicant_id(raw: Any) -> str:
    """Ensure short numeric Applicant IDs like '15704' become 'TEMP-2026-15704' and strip spaces around hyphens."""
    s = re.sub(r"\s*-\s*", "-", str(raw or "").strip()).upper()
    if not s:
        return ""
    m_dup = re.match(r"^TEMP-2026-2026(\d+)$", s, re.I)
    if m_dup:
        return f"TEMP-2026-{m_dup.group(1)}"
    if re.match(r"^\d{4}-\d{4,}$", s):
        return f"TEMP-{s}"
    if s.isdigit() and len(s) < 15:
        return f"TEMP-2026-{s}"
    return s


def resolve_college_applicant_lookup_id(applicant_id: str) -> str:
    """Resolve 18-digit Applicant_ID from Volunteer_Home_Visited_Form_Report, then Student_Signup_Report."""
    s = normalize_applicant_id(applicant_id)
    if not s:
        return ""
    if s.isdigit() and len(s) >= 15:
        return s
    base, owner, app = _zoho_base()
    hdrs = _headers()

    for report in ("Volunteer_Home_Visited_Form_Report", "Student_Signup_Report"):
        for field in ("Applicant_ID.Applicant_ID", "Applicant_ID"):
            crit = quote(f'{field} == "{s}"')
            url = f"{base}/creator/v2.1/data/{owner}/{app}/report/{report}?criteria={crit}"
            try:
                r = httpx.get(url, headers=hdrs, timeout=20)
                if r.status_code == 200:
                    rows = r.json().get("data") or []
                    if rows:
                        row0 = rows[0]
                        app_obj = row0.get("Applicant_ID")
                        if isinstance(app_obj, dict) and app_obj.get("ID"):
                            return str(app_obj["ID"])
                        if row0.get("ID") and report == "Student_Signup_Report":
                            return str(row0["ID"])
            except Exception:
                pass
    return s


def _map_student_interview(d: dict[str, Any], lookup_id: str) -> dict[str, Any]:
    si = d.get("student_interview") or {}
    fb = d.get("family_background") or {}
    vf = d.get("volunteer_feedback") or {}
    sname = _split_name(d.get("student_name"))
    deaths = _real_death_rows(fb.get("death_or_separation_details"))
    inc = d.get("income_details") or {}

    payload: dict[str, Any] = {
        "Applicant_ID": lookup_id,
        "Token_Number": _str_or(d.get("token_number"), None),
        "Student_Name": sname,
        "College_Name": _str_or(d.get("college_name") or inc.get("college_name_and_city"), None),
        "Course_Name": _str_or(d.get("course_name") or inc.get("course_name"), None),
        "Interviewer_Name": _split_name(d.get("interviewer_name")),
        "What_are_your_career_goals": _str_or(si.get("career_goals")),
        "What_are_your_strengths": _str_or(si.get("strengths")),
        "What_are_your_weaknesses": _str_or(si.get("weaknesses")),
        "What_are_the_extracurricular_activities_Sports_Competitions_etc_you_participated_Mention_No_if_None": _str_or(
            si.get("extracurricular_activities"), "No"
        ),
        "Have_you_won_any_prizes_in_school_Mention_No_if_None": _match_choice(
            si.get("won_prizes_in_school"), ["Yes", "No"], "No"
        ),
        "Did_you_go_to_any_part_time_job_in_the_past_3_years": _yes_no(si.get("part_time_job_past_3_years"), "No"),
        "How_many_part_time_jobs_have_you_done": _to_num_str(si.get("part_time_jobs_count"), "0"),
        "What_job_you_did": _str_or(si.get("job_role")),
        "What_was_your_salary": _to_num_str(si.get("job_salary"), "0"),
        "What_is_the_total_duration_of_all_your_part_time_jobs_put_together_In_Month": _to_num_str(
            si.get("total_duration_months"), "0"
        ),
        "If_the_training_program_happens_10_Kms_from_your_home_will_you_attend_it_on_a_Sunday": _match_choice(
            si.get("attend_training_15km_sunday"), ["Yes", "No", "Maybe", "Not Sure"], "Yes"
        ),
        "Family_Type": (
            "Single parented"
            if any(k in str(fb.get("family_type") or "").lower() for k in ("divor", "separat", "seperat", "single"))
            else _match_choice(
                fb.get("family_type"),
                ["Having both parents", "Single parented", "Parentless"],
                "Having both parents",
            )
        ),
        "First_Impression_of_the_Student": _match_choice(
            vf.get("first_impression_student"),
            ["Financially Poor family", "Middle Class family", "Rich Family"],
            "Financially Poor family",
        ),
        "Rate_the_Clarity_of_the_student": _match_choice(
            vf.get("clarity_rating"), ["Very high", "High", "Normal", "Less", "No Clarity"], "Normal"
        ),
        "Confidence_level_of_the_Student": _match_choice(
            vf.get("confidence_level"), ["Very High", "High", "Medium", "Low", "Very Low"], "Medium"
        ),
        "How_hard_the_student_need_to_work_during_their_college_days_to_get_a_good_job": _match_choice(
            vf.get("hard_work_needed"),
            ["Even with just 10% efforts, this student can get a job. Looks skillful & confident.", "Normal", "Medium", "Hard", "Very Hard because they have less confidence or skills"],
            "Normal",
        ),
        "Rate_the_Personal_Motivation_of_the_student": _match_choice(
            vf.get("personal_motivation"), ["High", "Medium", "Low", "Not able to rate"], "Medium"
        ),
        "Rate_the_Social_Skill_of_the_student": _match_choice(
            vf.get("social_skill"), ["Silent", "Normal", "Speaks well", "Talkative", "Don't know"], "Normal"
        ),
        "Do_you_think_the_student_will_regularly_attend_Team_Everest_training_programs": _match_choice(
            vf.get("regularly_attend_training"),
            ["Surely attend", "Will attend", "Might attend (50/50)", "Very less possibility", "Will not attend", "Not able to tell"],
            "Will attend",
        ),
        "Will_you_recommend_the_student_for_this_scholarship": _match_choice(
            vf.get("recommend_student"), ["Yes", "No", "Not Sure"], "Not Sure"
        ),
        "Comments": _str_or(vf.get("comments")),
    }
    if deaths:
        payload["Family_Background"] = [
            {
                "Applicant_ID": lookup_id,
                "Student_Name": sname,
                "Family_Member": _match_family_detail_member(row.get("family_member")),
                "Year_of_Death_Separation": _to_num_str(row.get("year_of_death_separation"), "0"),
                "Reason_for_Death_Separation": _str_or(row.get("reason")),
            }
            for row in deaths
        ]
    elif payload["Family_Type"] != "Having both parents":
        payload["Family_Background"] = [
            {
                "Applicant_ID": lookup_id,
                "Student_Name": sname,
                "Family_Member": "Father",
                "Year_of_Death_Separation": "0",
                "Reason_for_Death_Separation": "—",
            }
        ]
    return payload


def _map_parent_interview(d: dict[str, Any], lookup_id: str) -> dict[str, Any]:
    fb = d.get("family_background") or {}
    inc = d.get("income_details") or {}
    vf = d.get("volunteer_feedback") or {}
    fin = d.get("final_interview") or {}
    sname = _split_name(d.get("student_name"))

    attendee = _match_choice(fb.get("who_joined_interview"), ["Father", "Mother", "Sibling", "Others"], "Mother")
    attendee_others = _str_or(fb.get("who_joined_others"), None)
    if attendee == "Others" and not attendee_others:
        attendee_others = "Uncle"

    plus2 = _to_num_str(inc.get("plus_2_school_fees"), "0")
    payload: dict[str, Any] = {
        "Applicant_ID": lookup_id,
        "Student_Name": sname,
        "Family_Type": (
            "Single parented"
            if any(k in str(fb.get("family_type") or "").lower() for k in ("divor", "separat", "seperat", "single"))
            else _match_choice(
                fb.get("family_type"),
                ["Having both parents", "Single parented", "Parentless"],
                "Having both parents",
            )
        ),
        "Who_joined_the_Interview": attendee,
        "If_Others_Please_Mention_Here": attendee_others,
        "Apart_from_your_job_is_there_any_source_of_income_to_you": _yes_no(inc.get("has_other_income"), "No"),
        "If_yes_How_much_is_the_income": (
            _to_num_str(inc.get("other_income_amount"), "0")
            if _yes_no(inc.get("has_other_income"), "No") == "Yes"
            else "0"
        ),
        "Do_you_own_any_other_assets_or_properties": _yes_no(inc.get("own_other_assets_or_properties"), "No"),
        "If_yes_Mention_the_assets_or_property": (
            _str_or(
                inc.get("other_assets_details"),
                "Property / Assets" if _yes_no(inc.get("own_other_assets_or_properties"), "No") == "Yes" else None,
            )
        ),
        "How_much_debt_you_have": _to_num_str(inc.get("debt_amount"), "0"),
        "Debt_Amount_in_Words": _str_or(inc.get("debt_amount_in_words"), "Zero"),
        "Plus_2_School_Fees": plus2,
        "If_more_than_10K_ask_How_did_you_paid_your_Plus_2_School_Fees": "Free / Government School" if plus2 == "0" else "Parents Paid",
        "Have_you_Joined_College": _yes_no(inc.get("have_joined_college"), "No"),
        "College_Name": _str_or(inc.get("college_name_and_city") or d.get("college_name"), "—"),
        "Course_Name": _str_or(inc.get("course_name") or d.get("course_name"), "—"),
        "College_fees_per_Semester_Mention_amount": _to_num_str(inc.get("college_fees_per_semester"), "0"),
        "College_fees_per_Year_Mention_amount": _to_num_str(inc.get("college_fees_per_year"), "0"),
        "If_yet_to_join_college_which_college_course_and_city_are_they_planning_to_Join": _str_or(
            inc.get("planning_to_join_details"), None
        ),
        "How_did_you_pay_the_college_fees_and_how_will_you_pay_in_future": _str_or(
            inc.get("how_pay_college_fees"), "Savings"
        ),
        "Is_there_any_health_issues_student_has": _yes_no(inc.get("has_health_issues"), "No"),
        "If_yes_Mention_the_health_issues_the_student_has": (
            _str_or(inc.get("health_issues_details"), "Yes" if _yes_no(inc.get("has_health_issues"), "No") == "Yes" else None)
        ),
        "First_Impression_of_the_Family": _match_choice(
            vf.get("first_impression_family"),
            ["Financially Poor family", "Middle Class family", "Rich Family", "Not Sure"],
            "Not Sure",
        ),
        "Financial_Need_Comments": _str_or(fin.get("financial_need_comments")),
    }
    raw_fam = [r for r in (fb.get("family_members_in_house") or []) if isinstance(r, dict)]
    fam_rows = [
        r for r in raw_fam
        if _match_family_detail_member(r.get("family_member"), allow_others=False)
    ]
    if not fam_rows and raw_fam:
        fam_rows = raw_fam[:2]
    if fam_rows:
        payload["Family_Details"] = [
            {
                "Applicant_ID": lookup_id,
                "Student_Name": sname,
                "Family_Member": (
                    _match_family_detail_member(r.get("family_member"), allow_others=False)
                    or ("Father" if i == 0 else "Mother")
                ),
                "Name": _str_or(r.get("name")),
                "Age": _to_num_str(r.get("age"), "0"),
                "Education": _match_education(r.get("education")),
                "Occupation": _str_or(r.get("occupation")),
                "Monthly_Income": _to_num_str(r.get("monthly_income"), "0"),
            }
            for i, r in enumerate(fam_rows)
        ]
    sib_rows = fb.get("sibling_data") or []
    if sib_rows:
        payload["Siblings_Data"] = [
            {
                "Applicant_ID": lookup_id,
                "Student_Name": sname,
                "Family_Member": _match_sibling_member(r.get("family_member")),
                "Name": _str_or(r.get("name")),
                "Age": _to_num_str(r.get("age"), "0"),
                "Education": _match_education(r.get("education")),
                "School_college": _str_or(r.get("school_or_college")),
                "Fees": _to_num_str(r.get("fees"), "0"),
                "Occupation": _str_or(r.get("occupation")),
                "Monthly_Income": _to_num_str(r.get("monthly_income"), "0"),
            }
            for r in sib_rows
            if isinstance(r, dict)
        ]
    return payload


def _map_family_background(d: dict[str, Any], lookup_id: str) -> dict[str, Any]:
    fbc = d.get("family_background_check") or {}
    fb = d.get("family_background") or {}
    sname = _split_name(d.get("student_name"))

    payload: dict[str, Any] = {
        "Applicant_ID": lookup_id,
        "Student_Name": sname,
        "Total_number_of_family_members_living_in_the_house": _to_num_str(fbc.get("total_family_members_living"), "1"),
        "House": _match_choice(
            fbc.get("house"), ["Own", "Rented", "Lease", "With Relatives", "Others"], "Others"
        ),
        "If_rented_what_is_the_rent_amount": _to_num_str(fbc.get("rent_or_lease_amount"), "0"),
        "Type_of_House": _match_choice(
            fbc.get("type_of_house"), ["Individual House", "Apartment", "Line House", "Housing Board", "Others"], "Others"
        ),
        "Type_of_ceiling": _match_choice(
            fbc.get("type_of_ceiling"), ["Tiled", "Asbestos or Sheet", "Concrete", "Hut (Kurai or Oolai Veedu)"], "Asbestos or Sheet"
        ),
        "Bathroom": _match_choice(fbc.get("bathroom"), ["Separate", "Common for Apartment"], "Common for Apartment"),
        "Kitchen_Type_Separate_Kitchen_Hall_with_Kitchen": _match_choice(
            fbc.get("kitchen_type"), ["Separate Kitchen", "Hall with Kitchen"], "Hall with Kitchen"
        ),
        "Do_they_have_Tick_what_they_have": _map_assets(fbc.get("assets")),
        "What_was_the_amount_of_the_last_Electricity_Bill": _to_num_str(fbc.get("last_electricity_bill"), "0"),
        "Do_you_own_any_other_assets_or_properties_in_the_name_of_grandparents_parent_or_student": _yes_no(
            fbc.get("grandparents_parents_student_assets"), "No"
        ),
        "If_yes_list_their_properties_share": _str_or(fbc.get("grandparents_parents_student_assets_details"), None),
        "Apart_from_your_job_is_there_any_other_source_of_income": _yes_no(fbc.get("other_source_of_income"), "No"),
        "If_yes_list_other_source_of_income_along_with_the_amount": _str_or(
            fbc.get("other_source_of_income_details"), None
        ),
        "Do_you_have_any_loans": _yes_no(fbc.get("has_loans"), "No"),
        "Do_you_have_a_2_Wheeler": _yes_no(fbc.get("has_2_wheeler"), "No"),
        "Number_of_Two_wheelers": (
            "1" if (_yes_no(fbc.get("has_2_wheeler"), "No") == "Yes" and _to_num_str(fbc.get("num_two_wheelers"), "0") == "0")
            else _to_num_str(fbc.get("num_two_wheelers"), "0")
        ),
        "Wheeler_Name_Make_List_all": (
            _str_or(fbc.get("two_wheeler_names"), "2 Wheeler" if _yes_no(fbc.get("has_2_wheeler"), "No") == "Yes" else None)
        ),
        "Number_of_Bed_Rooms_in_House_Excluding_Hall": "0",
        "Type_of_Bedroom": "Separate Bedroom",
    }
    deaths = _real_death_rows(fb.get("death_or_separation_details"))
    if deaths:
        payload["Family_Background"] = [
            {
                "Applicant_ID": lookup_id,
                "Student_Name": sname,
                "Family_Member": _match_family_detail_member(r.get("family_member")),
                "Year_of_Death_Separation": _to_num_str(r.get("year_of_death_separation"), "0"),
                "Reason_for_Death_Separation": _str_or(r.get("reason")),
            }
            for r in deaths
        ]
    loans = fbc.get("loan_details") or []
    if loans:
        payload["If_yes_share_the_Loan_Purpose_Amount_Taken_and_Pending_Loan_Amount"] = [
            {
                "Sr_No": _str_or(r.get("sr_no"), str(i + 1)),
                "Loan_Purpose": _str_or(r.get("loan_purpose")),
                "Loan_Amount_Taken": _to_num_str(r.get("loan_amount_taken"), "0"),
                "Pending_Loan_Amount": _to_num_str(r.get("pending_loan_amount"), "0"),
            }
            for i, r in enumerate(loans)
            if isinstance(r, dict)
        ]
    return payload


def _map_volunteer_feedback(d: dict[str, Any], lookup_id: str) -> dict[str, Any]:
    vf = d.get("volunteer_feedback") or {}
    return {
        "Applicant_ID": lookup_id,
        "Student_Name": _split_name(d.get("student_name")),
        "First_Impression_of_the_Student": _match_choice(
            vf.get("first_impression_student"),
            ["Financially Poor family", "Middle Class family", "Rich Family"],
            "Financially Poor family",
        ),
        "Rate_the_Clarity_of_the_student": _match_choice(
            vf.get("clarity_rating"), ["Very high", "High", "Normal", "Less", "No Clarity"], "Normal"
        ),
        "Confidence_level_of_the_Student": _match_choice(
            vf.get("confidence_level"), ["Very High", "High", "Medium", "Low", "Very Low"], "Medium"
        ),
        "How_hard_the_student_need_to_work_during_their_college_days_to_get_a_good_job": _match_choice(
            vf.get("hard_work_needed"),
            ["Even with just 10% efforts, this student can get a job. Looks skillful & confident.", "Normal", "Medium", "Hard", "Very Hard because they have less confidence or skills"],
            "Normal",
        ),
        "Rate_the_Personal_Motivation_of_the_student": _match_choice(
            vf.get("personal_motivation"), ["High", "Medium", "Low", "Not able to rate"], "Medium"
        ),
        "Rate_the_Social_Skill_of_the_student": _match_choice(
            vf.get("social_skill"), ["Silent", "Normal", "Speaks well", "Talkative", "Don't know"], "Normal"
        ),
        "Do_you_think_the_student_will_regularly_attend_Team_Everest_training_programs": _match_choice(
            vf.get("regularly_attend_training"),
            ["Surely attend", "Will attend", "Might attend (50/50)", "Very less possibility", "Will not attend", "Not able to tell"],
            "Will attend",
        ),
        "First_Impression_of_the_Family": _match_choice(
            vf.get("first_impression_family"),
            ["Financially Poor family", "Middle Class family", "Rich Family", "Not Sure"],
            "Not Sure",
        ),
        "Will_you_recommend_the_student_for_this_scholarship_Take_this_decision_based_on_their_personal_mot": _match_choice(
            vf.get("recommend_student"), ["Yes", "No", "Not Sure"], "Not Sure"
        ),
        "Comments": _str_or(vf.get("comments")),
    }


def _map_final_interview(d: dict[str, Any], lookup_id: str) -> dict[str, Any]:
    fin = d.get("final_interview") or {}
    return {
        "Applicant_ID": lookup_id,
        "Student_Name": _split_name(d.get("student_name")),
        "First_Impression_of_the_Student": _match_choice(
            fin.get("first_impression_student"),
            ["Financially Poor family", "Middle Class family", "Rich Family"],
            "Financially Poor family",
        ),
        "First_Impression_of_the_Family": _match_choice(
            fin.get("first_impression_family"),
            ["Financially Poor family", "Middle Class family", "Rich Family", "Did not come"],
            "Financially Poor family",
        ),
        "Confidence_level_of_the_Student": _match_choice(
            fin.get("confidence_level"), ["Very High", "High", "Medium", "Low", "Very Low"], "Medium"
        ),
        "Financial_Need_Comments": _str_or(fin.get("financial_need_comments")),
        "Do_you_think_the_student_will_regularly_attend_Team_Everest_training_programs": _match_choice(
            fin.get("regularly_attend_training"),
            ["Will not attend", "Very less possibility", "Might attend (50/50)", "Will attend", "Surely attend", "Not able to tell"],
            "Will attend",
        ),
        "How_hard_do_the_student_need_to_work_during_their_college_days_to_get_a_good_job": _match_choice(
            fin.get("hard_work_needed"),
            ["Even with just 10% efforts, this student can get a job. Looks skillful & confident.", "Normal", "Medium", "Hard", "Very Hard because they have less confidence or skills"],
            "Normal",
        ),
        "Will_you_recommend_the_student_for_this_scholarship_Take_this_decision_based_on_their_personal_mot": _match_choice(
            fin.get("will_recommend"), ["Yes", "No", "Not Sure"], "Not Sure"
        ),
        "Student_Skill_Training_Comments_Other_Comments": _str_or(fin.get("skill_training_and_other_comments")),
        "Interview_Panel_No": "Panel - 1",
        "Street_Address_Include_House_No": "—",
        "Address_Line_2": "—",
        "Current_City": "Madurai",
        "Current_Area_Name": "—",
        "Pincode": "625001",
    }


_MAPPERS = {
    "student_interview": _map_student_interview,
    "parent_interview": _map_parent_interview,
    "family_background": _map_family_background,
    "volunteer_feedback": _map_volunteer_feedback,
    "final_interview": _map_final_interview,
}


def _find_existing_section_record(report: str, applicant_id: str) -> str:
    if not applicant_id:
        return ""
    base, owner, app = _zoho_base()
    crit = quote(f'Applicant_ID.Applicant_ID == "{applicant_id}"')
    url = f"{base}/creator/v2.1/data/{owner}/{app}/report/{report}?criteria={crit}"
    try:
        r = httpx.get(url, headers=_headers(), timeout=20)
        if r.status_code == 200:
            rows = r.json().get("data") or []
            if rows and rows[0].get("ID"):
                return str(rows[0]["ID"])
    except Exception:
        pass
    return ""


def _resolve_dotted(obj: dict[str, Any], path: str) -> Any:
    cur: Any = obj
    for part in (path or "").split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def _apply_dynamic_mappings(extracted: dict[str, Any], section_key: str, payload: dict[str, Any], mappings: list[dict]) -> None:
    for fm in mappings:
        ext_f = str(fm.get("extracted_field") or "").strip()
        zoho_f = str(fm.get("zoho_field") or "").strip()
        if not ext_f or not zoho_f:
            continue
        # Apply if it belongs to this section prefix or is a top-level field (for student_interview/parent_interview)
        if "." in ext_f:
            prefix = ext_f.split(".", 1)[0]
            if prefix != section_key and not (prefix == "income_details" and section_key == "parent_interview") and not (prefix == "family_background_check" and section_key == "family_background"):
                continue
        elif section_key not in ("student_interview", "parent_interview"):
            continue
        val = _resolve_dotted(extracted, ext_f)
        if val is not None and str(val).strip() != "" and zoho_f not in payload:
            payload[zoho_f] = val


def push_college_to_zoho(row_id: int, *, force: bool = False) -> dict[str, Any]:
    """Push a college_extractions row to all 5 Zoho Creator Forms/Reports once and save zoho_sync_status."""
    with get_db() as conn:
        row = conn.execute("SELECT * FROM college_extractions WHERE id = ?", (row_id,)).fetchone()
        pipe_row = conn.execute("SELECT push_to_zoho, schema_json FROM zoho_pipelines WHERE slug = 'college-model'").fetchone()
    if not row:
        raise ValueError(f"College extraction #{row_id} not found")

    if pipe_row and pipe_row["push_to_zoho"] == 0:
        return {"ok": True, "skipped": True, "reason": "push_to_zoho is disabled in pipeline settings", "zoho_sync_status": {}}
    dynamic_mappings: list[dict] = []
    if pipe_row and pipe_row["schema_json"]:
        try:
            dynamic_mappings = (json.loads(pipe_row["schema_json"]) or {}).get("field_mappings") or []
        except Exception:
            dynamic_mappings = []

    rec = dict(row)
    extracted = json.loads(rec.get("extracted_json") or "{}")
    if not extracted:
        raise ValueError("Extraction has no JSON data to push to Zoho")

    applicant_id = normalize_applicant_id(rec.get("applicant_id") or extracted.get("applicant_id"))
    if not applicant_id:
        raise ValueError("Applicant ID is missing; cannot push to Zoho Creator")

    try:
        sync_status: dict[str, Any] = json.loads(rec.get("zoho_sync_status") or "{}")
    except Exception:
        sync_status = {}

    lookup_id = resolve_college_applicant_lookup_id(applicant_id)
    base, owner, app = _zoho_base()
    hdrs = _headers()

    for key, form, report, label in COLLEGE_SECTIONS:
        prev = sync_status.get(key) or {}
        if not force and prev.get("status") == "done" and str(prev.get("recordId") or "").strip():
            continue
        mapper = _MAPPERS[key]
        payload = mapper(extracted, lookup_id)
        if dynamic_mappings:
            _apply_dynamic_mappings(extracted, key, payload, dynamic_mappings)
        try:
            existing_id = str((sync_status.get(key) or {}).get("recordId") or "").strip()
            if not existing_id:
                existing_id = _find_existing_section_record(report, applicant_id)

            if existing_id:
                url = f"{base}/creator/v2.1/data/{owner}/{app}/report/{report}/{existing_id}"
                r = httpx.patch(url, headers=hdrs, json={"data": {**payload, "OCR_Status": "updated"}}, timeout=30)
                if r.status_code >= 400:
                    raise RuntimeError(f"PATCH {report}/{existing_id} -> {r.status_code}: {r.text[:220]}")
                body = r.json()
                if body.get("code") not in (None, 3000):
                    raise RuntimeError(f"PATCH {report}/{existing_id} -> code {body.get('code')}: {json.dumps(body.get('error') or body)[:220]}")
                rec_id = existing_id
            else:
                url = f"{base}/creator/v2.1/data/{owner}/{app}/form/{form}"
                r = httpx.post(url, headers=hdrs, json={"data": {**payload, "OCR_Status": "updated"}}, timeout=30)
                if r.status_code >= 400:
                    raise RuntimeError(f"POST {form} -> {r.status_code}: {r.text[:220]}")
                body = r.json()
                if body.get("code") not in (None, 3000):
                    raise RuntimeError(f"POST {form} -> code {body.get('code')}: {json.dumps(body.get('error') or body)[:220]}")
                rec_id = str((body.get("data") or {}).get("ID") or "")
                if not rec_id:
                    rec_id = _find_existing_section_record(report, applicant_id)
                if not rec_id:
                    raise RuntimeError(f"POST {form} returned no record ID: {r.text[:220]}")

            sync_status[key] = {"status": "done", "recordId": rec_id, "report": report, "label": label}
        except Exception as exc:
            sync_status[key] = {"status": "error", "error": str(exc)[:300], "report": report, "label": label}

    with get_db() as conn:
        conn.execute(
            "UPDATE college_extractions SET zoho_sync_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (json.dumps(sync_status, ensure_ascii=False), row_id),
        )
    return {"ok": True, "applicant_id": applicant_id, "lookup_id": lookup_id, "zoho_sync_status": sync_status}
