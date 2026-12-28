"""Deterministic Team Everest certificate pipeline for Canva.

Why this exists
---------------
The old flow let the chat model drive Canva for up to 12 tool rounds: it searched designs,
guessed a template (and picked blank 1920x1080 copies), called resize-design (free-tier quota),
and polled jobs itself. Each round was a full model call plus a fresh MCP connection.

This module replaces that loop for certificate requests:

  1. ONE small model call turns the chat message into a JSON spec (names, event, dates, theme).
     Constrained JSON output (Ollama `format` / OpenAI `response_format`), temperature 0.
  2. Python validates the spec, applies TE wording rules and asks once for anything missing.
  3. Python runs a fixed Canva sequence on ONE MCP connection:
        copy-design (template from the registry, never search) -> read-design (open transaction)
        -> edit-design keep_open (all edits in one call) -> read-design thumbnail = preview
  4. On "yes": edit-design commit -> export-design; extra names run in parallel.

Look: every new certificate is a NEW design made only from parts of approved Team Everest designs: the person,
text layout, signature and footer of one (chosen from the event name) on the background and decorations of
another (see VOLUNTEER_POOL and SCENES). No image is ever generated, and the originals are only copied.
If two designs cannot be combined, the approved design is used as it is and the reply says so.
CERT_MIX_DESIGNS=0 switches the combining off. Pages added to one shared design (Target Canva Design ID) are not combined.

Before anything is committed, check_draft() verifies wording and layout. An automatic
finalize="commit" request is NOT committed when that check fails.

Templates live in certificate_templates.json (see certificate_templates.example.json), not in prompts.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import threading
import time
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

import requests

from backend.config import OLLAMA_PROMPT_MODEL, OLLAMA_URL
from backend.services import picture_service
from backend.services.mcp_client import mcp_session
from backend.services.progress import emit_progress, update_last_progress

PIPELINE_ENABLED = os.getenv("CERT_PIPELINE", "1") != "0"
SPEC_MODEL = os.getenv("CERT_SPEC_MODEL", "").strip()  # small fast local model for the JSON step, e.g. qwen3:8b
TEMPLATES_FILE = Path(os.getenv("CERT_TEMPLATES_FILE", "certificate_templates.json"))
JOB_DB = Path(os.getenv("CERT_JOB_DB", "data/cert_jobs.sqlite3"))
BATCH_WORKERS = max(1, int(os.getenv("CERT_BATCH_WORKERS", "3")))
EXPORT_FORMAT = os.getenv("CERT_EXPORT_FORMAT", "png").lower()
USE_AUTOFILL = os.getenv("CERT_USE_AUTOFILL", "1") != "0"
# When a Target Canva Design ID is sent, which certificates get a page from the approved template for their type:
#   auto    - all, when the request says "Name Box Supported: yes" (TE-Certificate places ${Name} from the returned
#             "Name box"); otherwise student certificates only (default)
#   all / student / none - fixed choice; "none" always duplicates page 1 of the target design
TARGET_TEMPLATES = os.getenv("CERT_TARGET_TEMPLATES", "auto").strip().lower()
MIX_DESIGNS = os.getenv("CERT_MIX_DESIGNS", "1") != "0"  # new design = person + text of one approved design on the scene of another
QA_MODEL = os.getenv("CERT_QA_MODEL", "").strip()  # optional Ollama vision model that looks at the preview

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

# Approved Team Everest designs. Nothing here is generated. The design is chosen from the EVENT NAME:
#   match   - words in the event title (or requested theme) that this artwork suits. The design that matches the most
#             words is used; designs that match equally take turns.
#   general - neutral enough for any event; used only when no design matches the event name.
# To add a design: copy a line, put its Canva id, page number and the words from the event names it is for.
# Any page size works. To pin ONE design for a type instead, set e.g. "volunteer:event": {"design_id": "D..."}
# in certificate_templates.json.
_USE_LATER = "DAGeOLtP5Ck"  # "Vol Certificate - Use later"
_GIRLS = ["girl", "women", "woman", "she", "female", "ladies", "job readiness"]
_SCHOOL = ["bala", "school", "learning", "classroom", "painting", "kid", "children", "autistic"]
VOLUNTEER_POOL: list[dict] = [
    # girls and women
    {"id": _USE_LATER, "page": 61, "match": _GIRLS},                                   # pink, young woman
    {"id": _USE_LATER, "page": 62, "match": _GIRLS},                                   # pink, young woman in pink
    {"id": "DAHcXIJrbAo", "page": 1, "match": [*_GIRLS, "mock interview"]},            # She Builds
    {"id": "DAHM6Zws-ys", "page": 1, "match": ["unstoppable she", "unstoppable"]},     # girl with the Unstoppable She card
    # schools and children
    {"id": "DAHTk09ZvVQ", "page": 1, "match": _SCHOOL},                                # crayons and stickers
    {"id": _USE_LATER, "page": 3, "general": True, "match": [*_SCHOOL, "word", "puzzle"]},
    {"id": "DAHcpfShzd4", "page": 1, "match": [*_SCHOOL, "corporate"]},                # schoolgirl in uniform
    # kits, lamps, festivals
    {"id": "DAHPiwZAgB4", "page": 1, "match": ["kit", "stationery", "school supplies"]},
    {"id": "DAHPcETLR2c", "page": 1, "match": ["kit", "stationery", "school bag"]},
    {"id": "DAHLaE7lFIg", "page": 1, "match": ["solar", "lamp", "lantern"]},           # girl holding a solar lamp
    {"id": "DAHHevHvH8I", "page": 1, "match": ["christmas", "santa", "xmas", "wish", "winter"]},  # girl with a snowman card
    {"id": "DAHSvJh780o", "page": 1, "match": ["christmas", "santa", "xmas", "wish", "gift card", "greeting card", "festive", "new year"]},
    {"id": "DAHZwBL9Xug", "page": 1, "match": ["diwali", "diya", "deepavali", "gift packing", "gift distribution"]},
    # cleaning, nature, recycling
    {"id": "DAHLsfW3-E8", "page": 1, "match": ["lake", "river", "pond", "cleanup", "clean up", "cleaning"]},
    {"id": "DAHYhru7RVc", "page": 1, "match": ["trek", "plog", "plogging", "hike", "cleanup", "clean up", "cleaning"]},
    {"id": "DAHTMM0lhes", "page": 1, "match": ["beach", "coastal", "ocean", "cleanup", "clean up"]},
    {"id": "DAHYboOxw84", "page": 1, "match": ["beach", "coastal", "ocean", "cleanup", "clean up"]},
    {"id": _USE_LATER, "page": 4, "match": ["beach", "coastal", "ocean", "cleanup", "clean up"]},
    {"id": "DAHT2LIaBS0", "page": 1, "match": ["beach", "coastal", "ocean", "cleanup", "clean up"]},
    {"id": "DAHbdCW5vKE", "page": 1, "match": ["tree plantation", "plantation", "sapling", "tree planting"]},
    {"id": _USE_LATER, "page": 6, "match": ["upcycle", "bottle", "plant", "planter", "garden"]},
    {"id": "DAHYbabJRAQ", "page": 1, "match": ["compost", "composting"]},
    {"id": "DAHdCkXoNTY", "page": 1, "match": ["recycling", "recycle", "waste", "upcycle"]},
    {"id": "DAHc1FgPKwA", "page": 1, "match": ["recycling", "recycle", "waste"]},
    {"id": "DAHXICDeNIE", "page": 1, "match": ["bird", "animal", "nature"]},
    {"id": _USE_LATER, "page": 2, "match": ["bird"]},
    {"id": "DAHTeAT1Vj4", "page": 1, "match": ["old age", "elderly", "elder", "senior"]},
    {"id": _USE_LATER, "page": 5, "match": ["old age", "elderly", "elder", "senior"]},
    # things people make
    {"id": "DAHeC5g6eBk", "page": 1, "match": ["cloth", "sewing", "stitch", "tailor", "fabric", "textile"]},
    {"id": "DAHdy4mbmAw", "page": 1, "match": ["cloth", "sewing", "stitch", "tailor", "fabric", "textile"]},
    {"id": "DAHZ87MtEdM", "page": 1, "match": ["paper", "craft", "origami"]},
    {"id": "DAHeVjC2FvQ", "page": 2, "match": ["calendar", "diary", "planner"]},
    {"id": "DAHeVjC2FvQ", "page": 3, "match": ["calendar", "diary", "planner"]},
    {"id": "DAHXIrOCsvQ", "page": 1, "match": ["notebook"]},
    {"id": "DAHTMPB389I", "page": 1, "match": ["bookmark"]},
    {"id": "DAHUsLolpMs", "page": 1, "match": ["game", "board"]},
    {"id": "DAHcdGza-10", "page": 1, "match": ["popsicle", "science puzzle"]},
    {"id": _USE_LATER, "page": 7, "match": ["tangram"]},
    {"id": _USE_LATER, "page": 9, "match": ["kaleidoscope"]},
    {"id": "DAHbKnEp3qw", "page": 1, "match": ["toy", "teddy", "doll"]},
    # skills, science, AI
    {"id": "DAHYhbsJ50o", "page": 1, "match": ["ai", "flashcard", "digital"]},   # AI question cards
    {"id": _USE_LATER, "page": 8, "general": True, "match": ["ai", "digital", "idea", "innovation", "coding", "bridge"]},
    {"id": "DAHalfdi9S0", "page": 1, "match": ["stem", "science", "space", "trivia", "quiz"]},
    {"id": "DAHcqBhXko0", "page": 1, "general": True, "match": ["logical", "critical", "analytical", "thinking", "puzzle"]},
    {"id": "DAHZwv0qCN0", "page": 1, "general": True, "match": ["analytical", "thinking", "leadership"]},
    {"id": "DAHXmSDVveA", "page": 1, "general": True, "match": ["word", "reading", "language", "english", "story", "book"]},
    {"id": _USE_LATER, "page": 10, "general": True, "match": ["graduation", "career", "leadership", "college", "change the future"]},
    {"id": _USE_LATER, "page": 1, "general": True, "match": ["interview", "scholarship"]},
    {"id": "DAHeEMgZBXg", "page": 1, "general": True, "match": ["interview", "resume", "mentor", "mentoring"]},
    {"id": "DAHdCDZ-sp0", "page": 1, "general": True, "match": ["interview", "college", "career"]},
    {"id": "DAHSoMPEY94", "page": 1, "general": True, "match": ["inauguration", "scholarship"]},
    {"id": "DAHZeWUlHD8", "page": 1, "general": True, "match": ["helper", "appreciate", "care", "kindness", "donation"]},
    {"id": "DAHME9X6no0", "page": 1, "general": True, "match": []},
]
STUDENT_POOL: list[dict] = [
    {"id": "DAHZYW7MfuE", "page": 1, "general": True, "match": [*_GIRLS, "bridge"]},
    {"id": "DAHcX3EUxpc", "page": 1, "match": [*_GIRLS, "mock interview"]},            # She Builds
    {"id": "DAHdONLRMwE", "page": 3, "general": True, "match": _GIRLS},
    {"id": "DAHdONLRMwE", "page": 2, "general": True, "match": _GIRLS},
    {"id": "DAHZ2wZyjXc", "page": 1, "general": True, "match": ["ai", "analytical", "digital", "coding"]},
    {"id": "DAHdrWIG9Vc", "page": 1, "general": True, "match": ["ai", "digital", "critical", "thinking", "logical"]},
    {"id": "DAHVocC9OXo", "page": 1, "general": True, "match": ["communication", "english"]},
    {"id": "DAHdONLRMwE", "page": 1, "general": True, "match": []},
    {"id": "DAHVoAFFhfk", "page": 1, "general": True, "match": ["communication"]},
    {"id": "DAHa27RNquA", "page": 1, "general": True, "match": ["analytical"]},
    {"id": "DAHZeOLiphM", "page": 1, "general": True, "match": ["leadership"]},
]
# Scenes: approved designs whose background and small decorations may be placed behind the person of ANOTHER design.
#   "any"   - neutral, fits every event
#   "topic" - used only when the design's own words (in the pool above) are in the event name
SCENES: dict[str, str] = {
    f"{_USE_LATER}:3": "any",      # cream paper, puzzle pieces, scissors
    f"{_USE_LATER}:8": "any",      # light bulb and idea art
    "DAHcqBhXko0:1": "any",        # lilac, purple and yellow cubes
    # not DAHcXIJrbAo: its white texture is a grey picture made see-through, which Canva does not copy, so it turns dark grey
    "DAHYhbsJ50o:1": "any",        # yellow paper
    "DAHSvJh780o:1": "any",        # cream with blue shapes
    "DAHTk09ZvVQ:1": "topic",      # crayons and stickers
    "DAHcpfShzd4:1": "topic",      # school
    "DAHalfdi9S0:1": "topic",      # science
    "DAHZwBL9Xug:1": "topic",      # Diwali
    "DAHLsfW3-E8:1": "topic",      # lake
    "DAHYhru7RVc:1": "topic",      # outdoors
    "DAHT2LIaBS0:1": "topic",      # beach
    f"{_USE_LATER}:4": "topic",    # beach
}
# Who is on each design, so "change the girl to a child" finds the right person. Add new designs here too.
WHO: dict[str, set[str]] = {
    f"{_USE_LATER}:3": {"child", "girl"}, "DAHTk09ZvVQ:1": {"child", "girl"}, "DAHcqBhXko0:1": {"child", "girl"},
    "DAHSvJh780o:1": {"child", "girl"}, "DAHcpfShzd4:1": {"child", "girl"}, "DAHHevHvH8I:1": {"child", "girl"},
    "DAHPiwZAgB4:1": {"child", "girl"}, "DAHLaE7lFIg:1": {"child", "girl"}, "DAHM6Zws-ys:1": {"child", "girl"},
    "DAHalfdi9S0:1": {"child", "boy"},
    f"{_USE_LATER}:8": {"woman"}, "DAHYhbsJ50o:1": {"woman"}, f"{_USE_LATER}:61": {"woman"}, f"{_USE_LATER}:62": {"woman"},
    f"{_USE_LATER}:10": {"woman"}, "DAHcXIJrbAo:1": {"woman"}, "DAHLsfW3-E8:1": {"woman"},
    "DAHYhru7RVc:1": {"man"},
    "DAHdONLRMwE:1": {"man"}, "DAHdONLRMwE:2": {"woman"}, "DAHdONLRMwE:3": {"woman"},
}
# These people hold something for one kind of event (a lamp, a kit, a snowman, bags): only for an event that fits.
WITH_PROP = {"DAHHevHvH8I:1", "DAHPiwZAgB4:1", "DAHLaE7lFIg:1", "DAHM6Zws-ys:1", "DAHLsfW3-E8:1", "DAHYhru7RVc:1"}
# No website and Vision line, and Canva's tool cannot add them in the right font: only when nothing else fits.
NO_FOOTER = {"DAHHevHvH8I:1", "DAHLaE7lFIg:1"}
# What the approved designs with their own background show. The text model reads this to judge if one suits an event.
# Describe the DESIGN here, never the events: a new kind of event needs no change.
SHOWS = {
    f"{_USE_LATER}:3": "little girl with a thank-you card; cream paper with puzzle pieces, scissors, coloured paper and a rainbow",
    f"{_USE_LATER}:8": "young woman with a thank-you card; light bulb and idea drawings",
    "DAHcqBhXko0:1": "girl with a puzzle-shaped card; purple and yellow puzzle cubes",
    "DAHYhbsJ50o:1": "young woman with a thank-you card; question cards about artificial intelligence",
    # not DAHSvJh780o: its background has no theme of its own, so it never suits a themed event completely
    "DAHTk09ZvVQ:1": "girl with a drawing; crayons, sun, apple, star and teddy stickers",
    "DAHcpfShzd4:1": "schoolgirl in uniform with a thank-you card; bright school or office room",
    "DAHalfdi9S0:1": "boy with a thank-you card; green science drawings: planet, atom, light bulb, books",
    "DAHZwBL9Xug:1": "Diwali festival art with lamps and gifts",
    "DAHLsfW3-E8:1": "young woman volunteer with waste bags at a lake clean-up",
    "DAHYhru7RVc:1": "young man on a trek collecting litter outdoors",
    "DAHT2LIaBS0:1": "beach clean-up by the sea",
    f"{_USE_LATER}:4": "beach clean-up by the sea",
}
# The person is known to be a separate picture, so any background can go behind.
SEPARATE = {f"{_USE_LATER}:3", f"{_USE_LATER}:8", f"{_USE_LATER}:61", "DAHTk09ZvVQ:1", "DAHcqBhXko0:1", "DAHcXIJrbAo:1", "DAHYhbsJ50o:1"}
# Background colours a reviewer can ask for. Light tones, because the text on the certificate is black.
BACK_COLOURS = {
    "purple": "#D9C2F5", "violet": "#D9C2F5", "lavender": "#E6DAFA", "lilac": "#E6DAFA", "pink": "#FBD0E0", "rose": "#FBD0E0", "red": "#F7BDBD",
    "orange": "#FFD5AB", "peach": "#FFDCC8", "gold": "#F6DF9B", "yellow": "#FCEFA6", "green": "#CBEBC5", "teal": "#BDE6E0", "turquoise": "#BDE6E0",
    "sky blue": "#CFE8FB", "blue": "#C5DDF8", "brown": "#E5D0BC", "beige": "#F3E8D6", "cream": "#FBF3DF", "white": "#FFFFFF", "grey": "#E3E3E3", "gray": "#E3E3E3",
}
# Approved designs that already have a background in this colour, used when Canva refuses a plain colour.
COLOUR_SCENES = {"purple": "DAHcqBhXko0:1", "violet": "DAHcqBhXko0:1", "lavender": "DAHcqBhXko0:1", "lilac": "DAHcqBhXko0:1", "green": "DAHalfdi9S0:1"}
# Used on new certificates only when a person has already been on every picture background, so designs do not repeat.
SPARE_COLOURS = ["lavender", "sky blue", "peach", "teal", "cream", "pink"]
_SIZE = {"width": 1200, "height": 816}
DEFAULT_TEMPLATES: dict[str, dict] = {
    **{f"volunteer:{w}": {"design_id": "DAHZwv0qCN0", "pool": VOLUNTEER_POOL, **_SIZE} for w in ("event", "program", "activity", "*")},
    **{f"student:{w}": {"design_id": "DAHZeOLiphM", "pool": STUDENT_POOL, **_SIZE} for w in ("program", "*")},
}

ACCENTS = {  # theme keyword -> title colour (all readable on light backgrounds)
    ("green", "earth", "plant", "tree", "leaf", "leaves", "nature", "eco", "compost", "garden", "plog"): "#2E7D32",
    ("ocean", "sea", "water", "blue", "beach", "river", "sky"): "#1565C0",
    ("diwali", "festival", "orange", "lamp", "solar", "sun", "gold", "light"): "#E65100",
    ("pink", "women", "girl", "girls", "she", "care", "rose"): "#AD1457",
    ("science", "stem", "tech", "ai", "coding", "purple", "space", "robot"): "#5E35B1",
    ("red", "heart", "blood", "health"): "#C62828",
    ("teal", "mint", "wellness", "yoga"): "#00796B",
}
SEEDED_ACCENTS = ["#1B5E20", "#0D47A1", "#4A148C", "#BF360C", "#006064", "#880E4F", "#33691E", "#283593"]


class CanvaError(RuntimeError):
    pass


# ======================================================================= data

@dataclass
class CertSpec:
    cert_type: str = ""          # volunteer | student
    names: list[str] = field(default_factory=list)
    event_title: str = ""        # "7718 - Cloth Bag Making (Kyndryl India) - P - Virtual"
    event_id: str = ""
    work_name: str = ""          # Cloth Bag Making
    organiser: str = ""
    mode: str = ""               # virtual | in_person
    word: str = ""               # program | event | activity
    start_date: str = ""         # ISO yyyy-mm-dd
    end_date: str = ""
    theme: str = ""              # free text visual request
    variant: int = 0             # background page the user picked (1-based), 0 = automatic
    output_format: str = ""      # png | pdf
    target_design_id: str = ""   # existing Canva design ID to append a page into (instead of copy-design)
    target_folder_id: str = ""   # Canva folder ID to move newly created designs into
    look_id: str = ""            # "design:page" chosen for this certificate; fixed once chosen
    avoid_look: str = ""         # the reviewer did not want this design again
    scene_id: str = ""           # "design:page" whose background and decorations are behind the person
    who: list[str] = field(default_factory=list)  # person a reviewer asked for, most important first: ["child", "girl"]
    back_colour: str = ""        # background colour a reviewer asked for, e.g. "purple"
    keep_scene: str = ""         # only the person changes: keep this background
    keep_look: str = ""          # the reviewer wants only another background: keep this person
    vision: str = ""             # Vision wording a reviewer asked for; empty = the standard line
    fonts: dict = field(default_factory=dict)  # text part -> font name a reviewer asked for
    program: str = ""            # program name and type from the Volunteering Menu; helps to choose the design, never printed
    about: str = ""              # program description from the Volunteering Menu; same use
    about_note: str = ""         # what was read from the description, shown in the reply
    topic: str = ""              # words that describe the event when its name matches no design
    pictures: dict = field(default_factory=dict)  # pictures made for this event or approved earlier: {"person": {...}, "back": {...}}
    reads_name_box: bool = False  # the caller places the recipient name from the returned "Name box"

    @classmethod
    def from_dict(cls, d: Optional[dict]) -> "CertSpec":
        d = d or {}
        known = {k: d[k] for k in cls.__dataclass_fields__ if k in d and d[k] is not None}
        spec = cls(**known)
        spec.names = [str(n) for n in (spec.names or []) if str(n).strip()]
        try:
            spec.variant = int(spec.variant or 0)
        except Exception:
            spec.variant = 0
        return spec


@dataclass
class CertResult:
    text: str
    sources: list[dict] = field(default_factory=list)
    in_tok: int = 0
    out_tok: int = 0
    status: str = ""             # needs_info | preview | done | cancelled | error | idle
    approval: Optional[dict] = None
    preview_url: str = ""
    design_url: str = ""
    name_box: dict = field(default_factory=dict)  # where an overlay must draw the recipient name (px on the page)
    changed: list = field(default_factory=list)  # a change request: what was changed, and what was not
    cannot: list = field(default_factory=list)


@dataclass
class El:
    locator_id: str
    text: str = ""
    kind: str = ""
    width: float = 0.0
    height: float = 0.0
    left: float = 0.0
    top: float = 0.0
    page_id: str = ""
    font_size: float = 0.0
    color: str = ""
    font_ref: str = ""
    runs: list[str] = field(default_factory=list)  # the text in pieces of one style each


# ======================================================================= templates

_tpl_lock = threading.Lock()
_tpl_cache: dict[str, Any] = {"mtime": None, "data": None}


def load_templates() -> dict[str, dict]:
    with _tpl_lock:
        try:
            mtime = TEMPLATES_FILE.stat().st_mtime
        except OSError:
            return dict(DEFAULT_TEMPLATES)
        if _tpl_cache["mtime"] != mtime:
            try:
                raw = json.loads(TEMPLATES_FILE.read_text("utf-8"))
                data = {k: v for k, v in raw.items() if not k.startswith("_") and isinstance(v, dict)}
                _tpl_cache.update(mtime=mtime, data={**DEFAULT_TEMPLATES, **data})
            except Exception as err:
                print(f"[cert] could not read {TEMPLATES_FILE}: {err}", flush=True)
                return dict(DEFAULT_TEMPLATES)
        return dict(_tpl_cache["data"])


def look_key(item: dict) -> str:
    return f"{item['id']}:{item['page']}"


def matched_words(item: dict, text: str) -> set[str]:
    """Which of the design's words are in this text ("lamp" also finds "Lamps")."""
    found = (re.search(rf"\b{re.escape(w)}(?:s|es)?\b", text, re.I) for w in item.get("match") or [])
    return {m.group(0).lower() for m in found if m}


def event_words(spec: CertSpec) -> str:
    """The part of the event title that says what the event is: no ID, partner company or city."""
    title = re.sub(r"\([^)]*\).*$", "", spec.event_title or "")
    return f"{spec.work_name} | {title}"


def all_words(spec: CertSpec) -> str:
    """Everything known about the event: its name, the program's name and the topics read from the program description."""
    return f"{event_words(spec)} | {spec.program} | {spec.topic}"


def fit(item: dict, spec: CertSpec) -> tuple[int, int, int]:
    """How well a design suits the event. The event name counts first, then the program's name, then its description."""
    return tuple(len(matched_words(item, t)) for t in (event_words(spec), spec.program, spec.topic))


def rank_looks(pool: list[dict], spec: CertSpec, used: dict[str, float]) -> list[dict]:
    """Best design for this event first: a requested theme, then the event and its program, then a neutral design.

    A design that fits the event always wins over one that does not, even when it was used a moment ago.
    Designs that fit equally well take turns, least recently used first.
    """
    def best(items: list[dict], text: str) -> list[dict]:
        scored = [(len(matched_words(i, text)), i) for i in items]
        return [i for n, i in sorted((x for x in scored if x[0]), key=lambda x: (-x[0], used.get(look_key(x[1]), 0.0)))]

    def fitting() -> list[dict]:
        scored = [(fit(i, spec), i) for i in pool]
        return [i for f, i in sorted((x for x in scored if any(x[0])), key=lambda x: (*(-n for n in x[0]), look_key(x[1]) in NO_FOOTER, used.get(look_key(x[1]), 0.0)))]

    general = sorted((i for i in pool if i.get("general")), key=lambda i: used.get(look_key(i), 0.0))
    out: list[dict] = []
    for item in [*(best(pool, spec.theme) if spec.theme else []), *fitting(), *general]:
        if item not in out:
            out.append(item)
    return out


TOPIC_SYSTEM = """You choose the artwork for a volunteering certificate from the event name and, when given, what the program is about. Return JSON only.
From this list, pick up to 3 words that clearly describe what the event is about: {words}
Return an empty list when none of them clearly fits. Never pick a word only because it is close or general."""


def find_topic(cfg: dict, spec: CertSpec) -> tuple[str, int, int]:
    """Let the small model turn the program description into words our designs have. Read for every event that has one;
    without a description the model is asked only when no design matches the event name or the program's name."""
    pool = STUDENT_POOL if spec.cert_type == "student" else VOLUNTEER_POOL
    spec.about_note = ""
    named = any(matched_words(i, f"{event_words(spec)} | {spec.program}") for i in pool)
    if spec.theme or (named and not spec.about):
        return "", 0, 0
    words = sorted({w for i in pool + VOLUNTEER_POOL for w in i.get("match") or []})  # backgrounds come from the volunteer designs
    about = f"\nWhat the program is about: {spec.about}" if spec.about else ""
    schema = {"type": "object", "required": ["topics"],
              "properties": {"topics": {"type": "array", "items": {"type": "string", "enum": words}}}}
    try:
        data, i_t, o_t = _llm_json(cfg, TOPIC_SYSTEM.format(words=", ".join(words)),
                                   [{"role": "user", "content": f"Event name: {event_words(spec).strip(' |')}{about}"}], schema)
        picked = data.get("topics") if isinstance(data, dict) else None
        found = [w for w in picked if w in words][:3] if isinstance(picked, list) else []
        if spec.about:
            spec.about_note = f"program description read: {', '.join(found)}" if found else "program description read: no design topic found in it"
        return ", ".join(found), i_t, o_t
    except Exception as err:  # the artwork is a nicety: a model problem must not stop the certificate
        print(f"[cert] could not work out a topic: {err}", flush=True)
        if spec.about:
            spec.about_note = "program description NOT read: the AI model did not answer"
        return "", 0, 0


def look_reason(spec: CertSpec) -> str:
    if spec.pictures:
        shown = " and ".join({"person": "person", "back": "background"}[k] for k in ("person", "back") if k in spec.pictures)
        rest = f", {spec.scene_id[7:]} background" if spec.scene_id.startswith("colour:") else ""
        return f"made for this event with our own {shown} picture{'s' if ' and ' in shown else ''}{rest}"
    item = next((i for i in VOLUNTEER_POOL + STUDENT_POOL if look_key(i) == spec.look_id), None)
    if not item:
        return ""
    words = sorted(matched_words(item, f"{spec.theme} | {all_words(spec)}"))
    why = f"chosen for: {', '.join(words)}" if words else "neutral, because no approved design matches this event name"
    if spec.scene_id.startswith("colour:"):
        return f"{why}; new mix: person from {spec.look_id}, {spec.scene_id[7:]} background"
    return f"{why}; new mix: person from {spec.look_id}, background from {spec.scene_id}" if spec.scene_id else why


def _apply_look(entry: dict, spec: CertSpec) -> dict:
    """Resolve a pool entry to the design already chosen for this certificate."""
    pool = entry.get("pool")
    if not pool or entry.get("design_id") not in {i["id"] for i in pool}:  # one design pinned in the JSON file
        return entry
    chosen = next((i for i in pool if look_key(i) == spec.look_id), None)
    return {**entry, "design_id": chosen["id"], "pages": [chosen["page"]]} if chosen else entry


def looks_with(pool: list[dict], spec: CertSpec, used: dict[str, float]) -> list[dict]:
    """Designs that show the person the reviewer asked for, best first."""
    out = []
    for i in pool:
        key, tags, suits = look_key(i), WHO.get(look_key(i), set()), fit(i, spec)
        if spec.who[0] not in tags or key == spec.avoid_look or (key in WITH_PROP and not any(suits)):
            continue
        out.append(((-len(tags & set(spec.who)), bool(spec.back_colour) and key not in SEPARATE, *(-n for n in suits), used.get(key, 0.0)), i))
    return [i for _, i in sorted(out, key=lambda x: x[0])]


def reserve_look(spec: CertSpec, entry: dict) -> list[tuple[str, int]]:
    """Choose the design for a new certificate and mark it used, in one step. Returns it with the next best ones."""
    pool = entry.get("pool")
    if not pool or entry.get("design_id") not in {i["id"] for i in pool}:
        return [(entry["design_id"], choose_page(spec, entry))] + [(d, 1) for d in entry.get("fallback_ids") or []]
    with STORE.design_turn() as (used, mark):
        ranked = [i for i in rank_looks(pool, spec, used) if look_key(i) != spec.avoid_look]
        if spec.who and not spec.keep_look:
            ranked = looks_with(pool, spec, used)
            if not ranked:
                raise CanvaError(f"there is no approved design with a {spec.who[0]} for this certificate")
        keep = next((i for i in pool if spec.keep_look and look_key(i) == spec.keep_look), None)
        if keep:
            ranked = [keep, *(i for i in ranked if i is not keep)]
        if spec.variant and 1 <= spec.variant <= len(ranked):  # the user asked for option N
            ranked.insert(0, ranked.pop(spec.variant - 1))
        mark(look_key(ranked[0]))
    spec.look_id = look_key(ranked[0])
    return [(i["id"], i["page"]) for i in ranked[:6]]


def reserve_scenes(spec: CertSpec, look: str, avoid: str = "") -> list[tuple[str, bool]]:
    """Scenes to try behind this person, best first: (scene, does it fit the event name).

    A person and scene that were already used together come last, so no two certificates get the same design
    until every combination has been used.
    """
    items = {look_key(i): i for i in VOLUNTEER_POOL}
    with STORE.design_turn() as (used, mark):
        found = []
        for key, kind in SCENES.items():
            item = items.get(key) or {}
            score = (len(matched_words(item, spec.theme)), *fit(item, spec))
            if key in (look, avoid) or (kind == "topic" and not any(score)):
                continue
            found.append((used.get(f"{look}+{key}", 0.0), tuple(-n for n in score), used.get(f"scene:{key}", 0.0), key))
        found += [(used.get(f"{look}+colour:{c}", 0.0), (1,), used.get(f"scene:colour:{c}", 0.0), f"colour:{c}")
                  for c in SPARE_COLOURS if f"colour:{c}" != avoid]
        found.sort()
        found.sort(key=lambda f: f[3] != spec.keep_scene)
        if found:
            mark(f"{look}+{found[0][3]}")
            mark(f"scene:{found[0][3]}")
    # Two best ones, then two neutral ones, so a picture that cannot be reused does not end in a plain copy.
    neutral = [f for f in found[2:] if SCENES.get(f[3], "any") == "any"][:3]
    return [(key, any(n < 0 for n in score)) for _, score, _, key in [*found[:2], *neutral]]


def pick_template(spec: CertSpec) -> tuple[str, dict]:
    tpls = load_templates()
    for key in (f"{spec.cert_type}:{spec.word}", f"{spec.cert_type}:*"):
        if key in tpls and tpls[key].get("design_id"):
            return key, _apply_look(tpls[key], spec)
    raise CanvaError(f"No Canva template configured for '{spec.cert_type}' certificates")


def registry_prompt_hint() -> str:
    """Short text for the generic chat prompt so the model uses configured templates, not search results."""
    parts = [f"{k} -> {v['design_id']}" for k, v in load_templates().items() if v.get("design_id")]
    return "Configured certificate templates (copy only these; never search or resize): " + "; ".join(parts) + "."


# ======================================================================= text rules

def parse_date(value: str) -> Optional[date]:
    s = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", str(value or "").strip(), flags=re.I).replace(",", " ")
    s = re.sub(r"\s+", " ", s).strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%d %b %Y", "%d %B %Y", "%b %d %Y", "%B %d %Y", "%d/%m/%Y", "%d-%m-%Y", "%d-%b-%Y", "%d-%B-%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def fmt_date(d: date) -> str:
    """TE style: 4 Nov 2026 (no leading zero, no comma)."""
    return f"{d.day} {MONTHS[d.month - 1]} {d.year}"


def title_case_name(name: str) -> str:
    out = []
    for w in re.sub(r"\s+", " ", name.strip()).split(" "):
        if w.isupper() and len(w) <= 3 and "." in w:  # initials like "R.K."
            out.append(w)
        elif w.islower() or w.isupper():
            out.append("-".join(p[:1].upper() + p[1:].lower() for p in w.split("-")))
        else:
            out.append(w)
    return " ".join(out)


EVENT_TITLE_RE = re.compile(
    r"(?P<ids>\d{3,6}(?:\s*,\s*\d{3,6})*)\s*-\s*(?P<work>[^()\n]+?)\s*\((?P<org>[^)]+)\)\s*-\s*(?P<code>P|OTA)\s*-\s*(?P<city>[A-Za-z .]+)",
)


KEEP_SUFFIX_RE = re.compile(r"^(she builds|school transformation)$", re.I)  # suffixes that are part of the programme's name


def printed_work_name(work: str) -> str:
    """Titles add a city or batch after the name ("Cloth Bag Making - Pune"); certificates print only the name."""
    head, *rest = [p.strip() for p in re.split(r"\s+-\s*|\s*-\s+", work.strip())]
    head = re.sub(r"\s*\bbatch\s*[-#]?\s*\d+\s*$", "", head, flags=re.I) or head
    return " - ".join([head, *[p for p in rest if KEEP_SUFFIX_RE.match(p)]])


def dates_from_message(message: str) -> tuple[str, str]:
    """Read "Event Dates: 22-Dec-2026 to 25-Dec-2026" exactly, without the model. ("", "") when unclear."""
    m = re.search(r"^\s*Event\s+Dates?\s*:\s*(.+?)\s*$", message, re.I | re.M)
    if not m:
        return "", ""
    parts = [parse_date(p) for p in re.split(r"\s+(?:to|until|-|–|—)\s+", m.group(1))]
    if not 1 <= len(parts) <= 2 or None in parts:
        return "", ""
    return parts[0].isoformat(), parts[-1].isoformat() if len(parts) == 2 else ""


def apply_event_title(spec: CertSpec) -> None:
    m = EVENT_TITLE_RE.search(spec.event_title or "")
    if not m:
        return
    spec.event_title = m.group(0).strip()
    spec.event_id = spec.event_id or m.group("ids")
    spec.organiser = spec.organiser or m.group("org").strip()
    if not spec.work_name:
        spec.work_name = printed_work_name(m.group("work"))
    if not spec.mode and m.group("city").strip().lower() == "virtual":
        spec.mode = "virtual"


HANDS_ON_RE = re.compile(r"\b(making|make|create|creating|build|building|assemble|assembling|cards?|calendars?|craft|kits?)\b", re.I)


def _allows_blank_name(spec: CertSpec) -> bool:
    return bool(spec.target_design_id or (spec.target_folder_id and spec.reads_name_box))


def normalise(spec: CertSpec) -> CertSpec:
    apply_event_title(spec)
    spec.cert_type = (spec.cert_type or "").lower().strip()
    spec.word = (spec.word or "").lower().strip()
    spec.mode = (spec.mode or "").lower().replace("-", "_").replace(" ", "_").strip()
    if spec.mode in ("ipe", "inperson", "offline", "on_site", "onsite", "in_person_event"):
        spec.mode = "in_person"
    elif spec.mode in ("online", "remote"):
        spec.mode = "virtual"
    spec.names = [title_case_name(n) for n in spec.names]
    if _allows_blank_name(spec) and [n for n in spec.names if n.strip().lower() not in ("", "${name}")] == []:
        # "${Name}" means TE-Certificate adds the name later: leave it blank, also in the design title
        spec.names = [" "]
    work = re.sub(r"[‘’'\"“”]", "", spec.work_name or "").strip()
    work = re.sub(r"\s*-\s*Test Record\b", "", work, flags=re.I).strip()
    named_activity = bool(re.search(r"\bactivity$", work, flags=re.I))
    if named_activity:
        work = re.sub(r"\s*\bactivity$", "", work, flags=re.I).strip()
    spec.work_name = re.sub(r"\s+", " ", work)
    for attr in ("start_date", "end_date"):
        d = parse_date(getattr(spec, attr))
        setattr(spec, attr, d.isoformat() if d else "")
    if spec.end_date == spec.start_date:
        spec.end_date = ""
    # TE rule: the Event Type decides the word and the dates, whatever the model or the event name says.
    if spec.cert_type == "student":
        spec.word = "program"
    elif spec.mode == "in_person":
        spec.word = "event"
    else:
        if spec.mode == "virtual" and spec.word == "event":
            spec.word = ""
        if named_activity:
            spec.word = "activity"
        if not spec.word:
            single_day = bool(spec.start_date and not spec.end_date)
            if single_day and spec.mode != "virtual":
                spec.word = "event"
            else:  # hands-on work is an "activity", a skills course is a "program"
                spec.word = "activity" if HANDS_ON_RE.search(spec.work_name) else "program"
    spec.output_format = (spec.output_format or EXPORT_FORMAT).lower()
    if spec.output_format not in ("png", "pdf", "jpg"):
        spec.output_format = "png"
    return spec


def missing_fields(spec: CertSpec) -> list[str]:
    miss = []
    if spec.cert_type not in ("volunteer", "student"):
        miss.append("certificate type (volunteer thank-you or student completion)")
    if not spec.names and not _allows_blank_name(spec):
        miss.append("recipient name(s), spelled exactly")
    if not spec.work_name:
        miss.append("program / event / activity name (or the Tech event title)")
    if not spec.start_date:
        miss.append("date (one day for an in-person event, or start and end dates)")
    if spec.start_date and spec.end_date and spec.end_date < spec.start_date:
        miss.append("dates again: the end date is before the start date")
    return miss


def date_phrase(spec: CertSpec) -> str:
    start = parse_date(spec.start_date)
    end = parse_date(spec.end_date)
    if not start:
        return ""
    if spec.mode == "in_person" or not end:
        return f"on {fmt_date(start)}"
    return f"from {fmt_date(start)} to {fmt_date(end)}"


def target_body(spec: CertSpec) -> str:
    if spec.cert_type == "student":
        return f"For successfully completing ‘{spec.work_name}’ program conducted by Team Everest {date_phrase(spec)}."
    return f"A big thanks to you for volunteering in Team Everest ‘{spec.work_name}’ {spec.word} {date_phrase(spec)}."


def design_title(spec: CertSpec, name: str) -> str:
    prefix = "Student Certificate: " if spec.cert_type == "student" else "Vol Certificate: "
    base = spec.event_title or spec.work_name
    base = re.sub(r"\s*-\s*Test Record\b", "", base, flags=re.I)
    return (f"{prefix}{base} - {name}" if name.strip() else f"{prefix}{base}")[:255]


def accent_for(spec: CertSpec) -> str:
    low = f"{spec.theme} {spec.work_name}".lower()
    for words, colour in ACCENTS.items():
        if any(re.search(rf"\b{re.escape(w)}\b", low) for w in words):
            return colour
    seed = int(hashlib.sha1((spec.event_id or spec.work_name or "te").encode()).hexdigest(), 16)
    return SEEDED_ACCENTS[seed % len(SEEDED_ACCENTS)]


def same_look(spec: CertSpec, old: CertSpec) -> bool:
    return spec.theme == old.theme and spec.variant == old.variant and spec.cert_type == old.cert_type


def choose_page(spec: CertSpec, entry: dict) -> int:
    pages = [int(p) for p in (entry.get("pages") or [1])]
    if spec.variant and spec.variant in pages:
        return spec.variant
    if spec.variant and 1 <= spec.variant <= len(pages):
        return pages[spec.variant - 1]
    seed = int(hashlib.sha1((spec.event_id or spec.work_name or "te").encode()).hexdigest(), 16)
    return pages[seed % len(pages)]  # same event -> same background; different events vary


# ======================================================================= Canva JSON parsing

def parse_json(text: str) -> Any:
    s = (text or "").strip()
    if s.startswith("[MCP Tool Error]"):
        s = s[len("[MCP Tool Error]"):].strip()
    try:
        return json.loads(s)
    except Exception:
        pass
    i = s.find("{")
    if i >= 0:
        try:
            return json.JSONDecoder().raw_decode(s[i:])[0]
        except Exception:
            pass
    return {}


def find_key(obj: Any, keys: tuple[str, ...], pred=None) -> Optional[str]:
    stack = [obj]
    while stack:
        cur = stack.pop(0)
        if isinstance(cur, dict):
            for k in keys:
                v = cur.get(k)
                if isinstance(v, (str, int)) and str(v).strip() and (pred is None or pred(str(v))):
                    return str(v).strip()
            stack.extend(cur.values())
        elif isinstance(cur, list):
            stack.extend(cur)
    return None


def find_urls(obj: Any, key_hint: str = "") -> list[str]:
    out: list[str] = []
    stack: list[tuple[str, Any]] = [("", obj)]
    while stack:
        k, cur = stack.pop(0)
        if isinstance(cur, dict):
            stack.extend((str(kk), vv) for kk, vv in cur.items())
        elif isinstance(cur, list):
            stack.extend((k, vv) for vv in cur)
        elif isinstance(cur, str) and cur.startswith("https://") and (not key_hint or key_hint in k.lower()):
            if cur not in out:
                out.append(cur)
    return out


def is_design_id(v: str) -> bool:
    return bool(re.fullmatch(r"D[A-Za-z0-9_-]{10}", v or ""))


def call(sess: Any, tool: str, args: dict) -> Any:
    """Call a Canva tool and raise CanvaError on tool-level errors (they come back as text, not exceptions)."""
    try:
        raw = sess.call(tool, args, truncate=False)
    except TypeError:
        raw = sess.call(tool, args)
    low = (raw or "")[:600].lower()
    data = parse_json(raw)
    # An "error" deeper inside an answer is about one part only, such as a preview that is not ready: the caller decides what that means.
    unreadable = not isinstance(data, dict) or not data
    if (raw or "").startswith("[MCP Tool Error]") or (unreadable and '"error"' in low[:80]) or "permission_denied" in low:
        raise CanvaError(f"{tool}: {raw[:400]}")
    if isinstance(data, dict) and isinstance(data.get("error"), (str, dict)) and not data.get("design"):
        raise CanvaError(f"{tool}: {raw[:400]}")
    return data if data != {} else raw


_LOC_KEYS = ("locator_id", "locatorId", "locator")
_TEXT_KEYS = ("text", "plain_text", "plainText", "characters", "textRegions", "textContents", "value", "content")
_MARKUP_RE = re.compile(
    r"<(?P<tag>[A-Za-z_][\w-]*)(?P<attrs>[^>]*?\b(?:locator_id|locatorId|id)\s*=\s*\"(?P<id>[^\"]+)\"[^>]*)>(?P<body>.*?)</(?P=tag)>",
    re.S,
)


def _strings_under(node: Any) -> str:
    parts: list[str] = []
    stack = [node]
    while stack:
        cur = stack.pop(0)
        if isinstance(cur, str):
            parts.append(cur)
        elif isinstance(cur, list):
            stack[0:0] = cur
        elif isinstance(cur, dict):
            for k in _TEXT_KEYS:
                if k in cur:
                    stack.insert(0, cur[k])
                    break
    return "".join(parts)


def _num(node: dict, *keys: str) -> float:
    for k in keys:
        v = node.get(k)
        if isinstance(v, (int, float)):
            return float(v)
    for box in ("dimensions", "size", "position", "bounds", "box", "frame", "geometry", "layout"):
        sub = node.get(box)
        if isinstance(sub, dict):
            for k in keys:
                v = sub.get(k)
                if isinstance(v, (int, float)):
                    return float(v)
    return 0.0


def _font_of(node: dict) -> tuple[float, str]:
    regions = node.get("textRegions")
    fmt = next((r.get("formatting") for r in regions or [] if isinstance(r, dict) and isinstance(r.get("formatting"), dict)), {})
    size, color = fmt.get("fontSize"), fmt.get("color")
    return (float(size) if isinstance(size, (int, float)) else 0.0), (color if isinstance(color, str) else "")


def _font_ref_of(node: dict) -> str:
    """The font of the text, or "" when its parts use different fonts."""
    refs = {(r.get("formatting") or {}).get("fontRef") for r in node.get("textRegions") or [] if isinstance(r, dict)}
    return next(iter(refs)) or "" if len(refs) == 1 else ""


def collect_elements(obj: Any) -> tuple[list[El], list[str]]:
    """Find every element with a locator ID in a read-design response (JSON or markup), plus page IDs."""
    els: list[El] = []
    pages: list[str] = []
    seen: set[str] = set()

    def walk(node: Any, page_id: str) -> None:
        if isinstance(node, str):
            s = node.strip()
            if s[:1] in "{[":
                parsed = parse_json(s)
                if parsed:
                    walk(parsed, page_id)
                    return
            for m in _MARKUP_RE.finditer(s):
                loc = m.group("id")
                if loc in seen or "-" not in loc:  # a page/group wrapper: look inside it
                    if m.group("tag").lower() == "page" and loc not in pages:
                        pages.append(loc)
                    walk(m.group("body"), loc if m.group("tag").lower() == "page" else page_id)
                    continue
                seen.add(loc)
                body = re.sub(r"<br\s*/?>", "\n", m.group("body"))
                text = re.sub(r"<[^>]+>", "", body)
                kind = "image" if re.search(r"image|media|photo", m.group("tag") + m.group("attrs"), re.I) else "text"
                els.append(El(loc, text, kind, page_id=page_id))
                walk(m.group("body"), page_id)
            return
        if isinstance(node, list):
            for x in node:
                walk(x, page_id)
            return
        if not isinstance(node, dict):
            return
        pid = node.get("page_id") or node.get("pageId")
        if not pid and (str(node.get("type", "")).lower() in ("page", "fixed") or ("elements" in node and isinstance(node.get("id"), str))):
            pid = node.get("id")
        if isinstance(pid, str) and pid:
            page_id = pid
            if pid not in pages:
                pages.append(pid)
        loc = next((node[k] for k in _LOC_KEYS if isinstance(node.get(k), str) and node.get(k)), None)
        if loc and loc not in seen:
            seen.add(loc)
            typ = str(node.get("type") or node.get("element_type") or node.get("kind") or "").lower()
            has_bg_media = (
                (isinstance(node.get("background"), dict) and bool(node["background"].get("media")))
                or (isinstance(node.get("fill"), dict) and bool(node["fill"].get("media")))
            )
            if any(t in typ for t in ("image", "media", "photo", "video")) or "asset_id" in node or "media_id" in node or has_bg_media:
                kind = "image"
            elif any(t in typ for t in ("shape", "rect", "graphic", "path", "line", "sticker")):
                kind = "shape"
            elif "group" in typ:
                kind = "group"
            else:
                kind = "text" if typ in ("", "text", "richtext", "rich_text", "textbox") or "text" in typ else typ
            text = ""
            if kind not in ("group", "image"):
                for k in _TEXT_KEYS:
                    if k in node and not (k == "content" and isinstance(node[k], list) and any(
                        isinstance(c, dict) and any(lk in c for lk in _LOC_KEYS) for c in node[k]
                    )):
                        text = node[k] if isinstance(node[k], str) else _strings_under(node[k])
                        break
            font_size, color = _font_of(node)
            els.append(El(
                loc, text, kind, font_size=font_size, color=color, font_ref=_font_ref_of(node),
                runs=[str(r.get("characters") or "") for r in node.get("textRegions") or [] if isinstance(r, dict)],
                width=_num(node, "width", "w"), height=_num(node, "height", "h"),
                left=_num(node, "left", "x"), top=_num(node, "top", "y"), page_id=page_id,
            ))
        for v in node.values():
            if isinstance(v, (dict, list)) or (isinstance(v, str) and ("<" in v or v.strip()[:1] in "{[")):
                walk(v, page_id)

    walk(obj, "")
    return els, pages


def _norm(t: str) -> str:
    return " ".join((t or "").split()).lower()


ROLE_RULES: list[tuple[str, re.Pattern]] = [
    ("body", re.compile(r"volunteering in team everest|successfully completing|conducted by team everest")),
    ("title", re.compile(r"^(thank you for volunteering|certificate of (appreciation|participation|completion)|completion certificate)")),
    ("closing", re.compile(r"^we thank and appreciate")),
    ("vision", re.compile(r"\bvision\b")),
    ("website", re.compile(r"teameverest\.ngo")),
    ("signature", re.compile(r"karthee vidya|founder\s*&\s*ceo|founder, ceo")),
    ("greeting", re.compile(r"^(dear|this is awarded to|this certificate is (proudly )?presented to|presented to)$")),
    ("sign", re.compile(r"^(thank ?you!?|you did it!?)$")),
    ("decor", re.compile(r"^(certificate|of appreciation|appreciation|of participation|participation|of completion|"
                         r"of recognition|award|thanks|team everest|vision:?|supported by)$")),
]


def looks_like_name(t: str) -> bool:
    words = t.split()
    return 1 <= len(words) <= 6 and len(t) <= 60 and not re.search(r"\d|www|@|:", t)


def assign_roles(els: list[El], name_hint: str = "", name_locator_id: str = "") -> dict[str, El]:
    roles: dict[str, El] = {}
    leftovers: list[El] = []
    for e in els:
        t = _norm(e.text)
        if e.kind in ("image", "shape", "group") or not t:
            continue
        for role, rx in ROLE_RULES:
            if rx.search(t):
                roles.setdefault(role, e)
                break
        else:
            leftovers.append(e)
    hint = _norm(name_hint)
    cands = [e for e in leftovers if hint and _norm(e.text) == hint] or [e for e in leftovers if looks_like_name(e.text.strip())]
    if cands:
        roles["name"] = cands[0]
    elif name_locator_id:
        suffix = name_locator_id.split("-")[-1]
        match = next(
            (e for e in els if e.locator_id == name_locator_id or (suffix and e.locator_id.endswith(f"-{suffix}"))),
            None,
        )
        if match:
            roles["name"] = match
    if "name" not in roles and roles.get("greeting") and roles.get("body"):
        used = {el.locator_id for el in roles.values()}
        g_top, b_top = roles["greeting"].top, roles["body"].top
        between = [
            e for e in els
            if e.kind == "text" and e.locator_id not in used and g_top < e.top < b_top
        ]
        if between:
            roles["name"] = min(between, key=lambda e: abs(e.top - (g_top + b_top) / 2.0))
    return roles


# ======================================================================= edit planning

QUOTE_RE = re.compile(r"(?P<open>[‘'“\"])\s*(?P<work>[^‘’'“”\"]+?)\s*(?P<close>[’'”\"])")
WORD_RE = re.compile(r"[’'”\"]\s*(?P<word>program|event|activity|virtual training)\b", re.I)
DATES_RE = re.compile(r"\b(?P<phrase>(?:from|on|between)\b.*?)(?=\s*\.?\s*$)", re.I | re.S)


def _simulate(text: str, ops: list[tuple[str, str]]) -> str:
    for find, repl in ops:
        text = text.replace(find, repl)
    return text


def _mark_pieces(runs: list[str], body: str, m: "re.Match", new_name: str) -> list[tuple[str, str]]:
    """The old name and its marks can have different styles ("Everest '" normal, "Learning Wall’" bold). Canva changes text only inside
    one style, so then the name and each wrong mark are changed on their own. Empty list: one change is enough, or it is not possible."""
    old = m.group("work")
    if not runs or "".join(runs) != body or any(m.group(0) in r for r in runs) or body.count(old) != 1 or not any(old in r for r in runs):
        return []
    out = []
    for mark, pos, good in ((m.group("open"), m.start("open"), "‘"), (m.group("close"), m.start("close"), "’")):
        if mark == good:
            continue
        at = 0
        for run in runs:
            if at <= pos < at + len(run):
                break
            at += len(run)
        k = pos - at
        # the shortest text around the mark, inside its own style, that occurs only once
        spans = [(a, k + 1) for a in range(k, -1, -1)] + [(0, b) for b in range(k + 2, len(run) + 1)]
        a, b = next(((a, b) for a, b in spans if body.count(run[a:b]) == 1), (0, 0))
        if not b:
            return []
        out.append((run[a:b], run[a:k] + good + run[k + 1:b]))
    return [*out, (old, new_name)]


def plan_body_ops(body_el: El, spec: CertSpec) -> tuple[list[dict], list[str]]:
    """Piece-by-piece find_and_replace keeps the template's bold program name; full replace is the fallback."""
    body = body_el.text
    target = target_body(spec)
    if _norm(body) == _norm(target):
        return [], []
    pieces: list[tuple[str, str]] = []
    m = QUOTE_RE.search(body)
    if m:
        # Each find_text stays inside one formatting run, so bold and line breaks survive.
        new_quoted = f"‘{spec.work_name}’"
        if m.group(0) != new_quoted:
            old_name = m.group("work")
            if m.group(0) == f"‘{old_name}’" and body.count(old_name) == 1:
                pieces.append((old_name, spec.work_name))  # the marks can have another weight, so only the name is replaced
            elif (marks := _mark_pieces(body_el.runs, body, m, spec.work_name)):
                pieces += marks
            else:
                pieces.append((m.group(0), new_quoted))
        if m.start() and not body[m.start() - 1].isspace():
            pieces.append((new_quoted, f" {new_quoted}"))
        wm = WORD_RE.search(body, m.start("close"))
        dm = DATES_RE.search(body, m.end())
        new_phrase = date_phrase(spec)
        old_phrase = dm.group("phrase").rstrip(". \n") if dm else ""
        old_word = wm.group("word") if wm else ""
        if spec.cert_type != "student" and wm:
            if not body[m.end():wm.start("word")]:  # "’event" -> "’ event"
                pieces.append((new_quoted + old_word, f"{new_quoted} {old_word}"))
            if dm and new_phrase and not body[wm.end("word"):dm.start("phrase")].strip():
                old_tail = body[wm.start("word"):dm.start("phrase")] + old_phrase
                own_line = body[:wm.start("word")].endswith("\n")
                # Start the date on its own line, so a year is never left alone at the end.
                new_tail = f"{spec.word}{' ' if own_line else chr(10)}{new_phrase}"
                line = f"{body[:m.start()].rsplit(chr(10), 1)[-1]}{new_quoted}"
                fits = body_el.width / (0.55 * body_el.font_size) if body_el.width and body_el.font_size else 0
                if not own_line and fits and len(line) <= fits < len(f"{line} {spec.word}") + 1:
                    new_tail = f"\n{spec.word} {new_phrase}"  # the word would stand alone on a line, so it goes to the date
                if old_tail != new_tail:
                    pieces.append((old_tail, new_tail))
        elif dm and new_phrase and old_phrase != new_phrase:
            pieces.append((old_phrase, new_phrase))
        if re.search(r"\S  +\S", body):  # a double space inside a line; one before a line break is invisible
            pieces.append(("  ", " "))
    simulated = _simulate(body, pieces)
    if m and _norm(simulated).rstrip(".") == _norm(target).rstrip("."):
        if not simulated.rstrip().endswith(".") and target.endswith("."):
            pieces.append((simulated.rstrip()[-12:], simulated.rstrip()[-12:] + "."))
        ops = [{"type": "find_and_replace_text", "locator_id": body_el.locator_id, "find_text": f, "replace_text": r}
               for f, r in pieces if f and f != r]
        return ops, []
    return (
        [{"type": "replace_text", "locator_id": body_el.locator_id, "text": target}],
        ["Body text had an unexpected shape, so it was replaced whole (bold on the program name may be lost)."],
    )


NAME_CHAR_EM = 0.55  # average width of a capital letter in the TE name font, as a share of the font size


def name_fit_ops(name_el: El, body_el: Optional[El], name: str, base_font: float = 0.0) -> list[dict]:
    """Give the name the width of the text column, centred on the body sentence, and shrink only if it is too long."""
    ops: list[dict] = []
    width = name_el.width
    if body_el and body_el.width > name_el.width > 0:
        width = body_el.width
        ops += [
            {"type": "resize_element", "locator_id": name_el.locator_id, "width": round(width, 1)},
            {"type": "position_element", "locator_id": name_el.locator_id,
             "top": round(name_el.top, 1), "left": round(body_el.left, 1)},
        ]
    base = base_font or name_el.font_size
    if base and width:
        fitted = min(base, width / (NAME_CHAR_EM * max(1, len(name))))
        if fitted < base - 0.5 or (name_el.font_size and abs(name_el.font_size - fitted) > 0.5):
            ops.append({"type": "format_text", "locator_id": name_el.locator_id,
                        "formatting": {"font_size": round(base) if fitted == base else int(max(24.0, fitted))}})
    return ops


def page_size(data: Any, page: int = 1) -> tuple[float, float]:
    """Size of the opened page, from read-design. TE designs are 1200x816, a few are 1056x816 or 1125x812."""
    pages = data.get("page_metadata") if isinstance(data, dict) else None
    hit = next((p for p in pages or [] if isinstance(p, dict) and int(p.get("index") or p.get("page_number") or 1) == page), None)
    dims = (hit or {}).get("dimensions") or {}
    w, h = dims.get("width"), dims.get("height")
    return (float(w), float(h)) if w and h else (1200.0, 816.0)


def name_box(roles: dict[str, El], size: tuple[float, float] = (1200.0, 816.0)) -> dict:
    """Where an overlay should draw the recipient name: centred on the text column of this template.

    Always given for a 1200x816 page, whatever the design's own size, because that is what TE-Certificate scales from.
    """
    n, b = roles.get("name"), roles.get("body")
    if not n or not n.width:
        return {}
    col = b if b and b.width else n
    sx, sy = 1200 / size[0], 816 / size[1]
    return {"left": round(col.left * sx), "top": round(n.top * sy), "width": round(col.width * sx), "height": round(n.height * sy),
            "center_x": round((n.left + n.width / 2) * sx), "align": "center",
            "font_size": round(n.font_size, 1), "color": n.color or "#000000"}


STANDARD_VISION = "A world where everyone is a volunteer"


def vision_line(spec: CertSpec) -> str:
    return f"Vision: {spec.vision or STANDARD_VISION}"


def vision_ops(vis: El, spec: CertSpec) -> list[dict]:
    """Write the wording the reviewer asked for. Piece by piece when possible, so "Vision" and "everyone" stay bold."""
    if _norm(vis.text) == _norm(vision_line(spec)):
        return []
    parts = re.split(r"\beveryone\b", spec.vision, flags=re.I)
    if len(parts) == 2 and all(p.strip() for p in parts) and "A world where" in vis.text and "is a volunteer" in vis.text and "our vision" not in vis.text.lower():
        return [{"type": "find_and_replace_text", "locator_id": vis.locator_id, "find_text": f, "replace_text": r.strip()}
                for f, r in (("A world where", parts[0]), ("is a volunteer", parts[1]))]
    return [{"type": "replace_text", "locator_id": vis.locator_id, "text": vision_line(spec)}]


def plan_text_ops(roles: dict[str, El], spec: CertSpec, name: str, title: str, base_font: float = 0.0) -> tuple[list[dict], list[str]]:
    ops: list[dict] = [] if spec.target_design_id else [{"type": "update_title", "title": title}]
    warnings: list[str] = []
    name_el = roles.get("name")
    if not name_el:
        raise CanvaError("Could not find the recipient-name text box in the template. Set 'name_hint' in certificate_templates.json.")
    effective_name = " " if (_allows_blank_name(spec) and name.strip() in ("", "${Name}", "${name}")) else name
    if name_el.text != effective_name and (effective_name != " " or name_el.text.strip() != ""):
        ops.append({"type": "replace_text", "locator_id": name_el.locator_id, "text": effective_name})
    if effective_name.strip():
        ops += name_fit_ops(name_el, roles.get("body"), effective_name, base_font)
    body_el = roles.get("body")
    if body_el:
        b_ops, b_warn = plan_body_ops(body_el, spec)
        ops += b_ops
        warnings += b_warn
    else:
        warnings.append("No body sentence found in the template; only the name and title were changed.")
    vis = roles.get("vision")
    if vis and spec.vision:
        ops += vision_ops(vis, spec)
    elif vis and "our vision" in vis.text.lower():
        ops += [
            {"type": "find_and_replace_text", "locator_id": vis.locator_id, "find_text": f, "replace_text": r}
            for f, r in (("Our Vision", "Vision"), ("Inspiring", "A world where"), ("to Volunteer", "is a volunteer"))
        ]  # piece by piece, so "everyone" stays bold
        if 0 < vis.width < 580:
            ops.append({"type": "resize_element", "locator_id": vis.locator_id, "width": 620.0})
    return ops, warnings


# ======================================================================= checks before saving

PLACEHOLDER_RE = re.compile(r"\[[A-Za-z][^\]]{0,30}\]|<[A-Za-z][^>]{0,30}>|\$\{|_{4,}|rimberio|lorem ipsum", re.I)


def check_draft(els: list[El], roles: dict[str, El], spec: CertSpec, name: str, width: float, height: float) -> list[str]:
    """Compare the edited page with what it must say and with basic layout rules. Returns problems, [] when clean."""
    now = {e.locator_id: e for e in els}
    cur = {r: now.get(e.locator_id, e) for r, e in roles.items()}
    out: list[str] = []
    body = cur.get("body")
    if not body:
        out.append("The body sentence was not found.")
    elif _norm(body.text) != _norm(target_body(spec)):
        out.append(f"The body sentence reads “{' '.join(body.text.split())}”, not “{target_body(spec)}”.")
    if cur.get("name") and _norm(cur["name"].text) != _norm(name):
        out.append(f"The name box shows “{cur['name'].text.strip()}” instead of “{name.strip() or 'blank'}”.")
    title = _norm(cur["title"].text) if cur.get("title") else ""
    if title and (("volunteering" in title) != (spec.cert_type == "volunteer")):
        out.append(f"The title “{cur['title'].text.strip()}” is wrong for a {spec.cert_type} certificate.")
    if cur.get("vision") and _norm(spec.vision or STANDARD_VISION) not in _norm(cur["vision"].text):
        out.append("The Vision line is not the current wording.")
    for e in els:
        if e.kind == "text" and PLACEHOLDER_RE.search(e.text or ""):
            out.append(f"Placeholder text is left on the page: “{e.text.strip()[:40]}”.")
    return out + layout_problems(cur, width, height)


def layout_problems(cur: dict[str, El], width: float, height: float) -> list[str]:
    out: list[str] = []
    shown = ("title", "greeting", "name", "body", "closing", "website", "vision")
    boxes = [(r, cur[r]) for r in shown if cur.get(r) and cur[r].width and cur[r].height and cur[r].text.strip()]
    for r, e in boxes:
        if e.left < -6 or e.top < -6 or e.left + e.width > width + 6 or e.top + e.height > height + 6:
            out.append(f"The {r} text runs off the page.")
    for i, (r1, a) in enumerate(boxes):
        for r2, b in boxes[i + 1:]:
            dx = min(a.left + a.width, b.left + b.width) - max(a.left, b.left)
            dy = min(a.top + a.height, b.top + b.height) - max(a.top, b.top)
            if dx > 6 and dy > 6:
                out.append(f"The {r1} and {r2} texts overlap.")
    return out


QA_SCHEMA = {"type": "object", "properties": {"ok": {"type": "boolean"}, "problems": {"type": "array", "items": {"type": "string"}}},
             "required": ["ok", "problems"]}
QA_PROMPT = (
    "You check a certificate before it is sent. Report only clear visual defects: text overlapping other text or the person, "
    "text cut off, a sign message that is not inside the sign, a person with a rough cut-out or a leftover box behind them, "
    "or decorations that clash or cover text. {blank}Ignore wording, taste and colour. Return JSON: ok, problems."
)


def look_at_preview(url: str, name: str) -> tuple[list[str], str]:
    """Optional vision check. Returns (problems, note); a failure of the checker itself never blocks a certificate."""
    if not QA_MODEL or not url:
        return [], ""
    import base64

    try:
        img = requests.get(url, timeout=30)
        img.raise_for_status()
        blank = "" if name.strip() else "The space for the recipient's name is empty on purpose. "
        res = requests.post(f"{OLLAMA_URL}/api/chat", timeout=120, json={
            "model": QA_MODEL, "stream": False, "format": QA_SCHEMA, "options": {"temperature": 0},
            "messages": [{"role": "user", "content": QA_PROMPT.format(blank=blank),
                          "images": [base64.b64encode(img.content).decode()]}],
        })
        res.raise_for_status()
        data = parse_json((res.json().get("message") or {}).get("content") or "")
        if not isinstance(data, dict) or "ok" not in data:
            return [], "The visual check gave no usable answer, so only the text and layout checks ran."
        return ([] if data["ok"] else [str(p)[:160] for p in data.get("problems") or ["The visual check failed."]]), ""
    except Exception as err:
        print(f"[cert] visual check failed: {err}", flush=True)
        return [], "The visual check could not run, so only the text and layout checks ran."


# ======================================================================= job store

class JobStore:
    def __init__(self, path: Path):
        self.path = path
        self._lock = threading.Lock()

    def _conn(self) -> sqlite3.Connection:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        c = sqlite3.connect(str(self.path), timeout=10)
        c.execute("CREATE TABLE IF NOT EXISTS cert_jobs (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated REAL)")
        return c

    def get(self, key: str) -> Optional[dict]:
        with self._lock, self._conn() as c:
            row = c.execute("SELECT data FROM cert_jobs WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def put(self, key: str, job: dict) -> None:
        job["updated"] = time.time()
        with self._lock, self._conn() as c:
            c.execute("INSERT OR REPLACE INTO cert_jobs (key, data, updated) VALUES (?,?,?)",
                      (key, json.dumps(job, default=str), job["updated"]))


    @contextmanager
    def design_turn(self):
        """Read when each design was last used and mark one as used, safely across threads and processes."""
        with self._lock:
            c = self._conn()
            try:
                c.isolation_level = None
                c.execute("CREATE TABLE IF NOT EXISTS design_use (look TEXT PRIMARY KEY, turn INTEGER)")
                c.execute("BEGIN IMMEDIATE")
                used = {k: float(t) for k, t in c.execute("SELECT look, turn FROM design_use")}
                nxt = int(max(used.values(), default=0)) + 1
                yield used, lambda look: c.execute("INSERT OR REPLACE INTO design_use VALUES (?,?)", (look, nxt))
                c.execute("COMMIT")
            finally:
                c.close()


STORE = JobStore(JOB_DB)


# ======================================================================= spec extraction (1 model call)

SPEC_SCHEMA = {
    "type": "object",
    "properties": {
        "intent": {"type": "string", "enum": ["new", "approve", "revise", "cancel", "other"]},
        "cert_type": {"type": "string", "enum": ["volunteer", "student", ""]},
        "names": {"type": "array", "items": {"type": "string"}},
        "event_title": {"type": "string"},
        "work_name": {"type": "string"},
        "mode": {"type": "string", "enum": ["virtual", "in_person", ""]},
        "word": {"type": "string", "enum": ["program", "event", "activity", ""]},
        "start_date": {"type": "string"},
        "end_date": {"type": "string"},
        "theme": {"type": "string"},
        "variant": {"type": "integer"},
        "output_format": {"type": "string", "enum": ["png", "pdf", ""]},
    },
    "required": ["intent", "cert_type", "names", "event_title", "work_name", "mode", "word",
                 "start_date", "end_date", "theme", "variant", "output_format"],
}

SPEC_SYSTEM = """You read chat messages about Team Everest certificates and return JSON only.
Today is {today}.
- intent: "new" = a new certificate request; "approve" = the user accepts the pending preview (yes, ok, looks good, save, commit, go ahead);
  "revise" = change the pending preview (name, dates, background, colours, theme); "cancel" = drop it; "other" = anything else.
- cert_type: "volunteer" (thank-you for volunteering) or "student" (a student completed a program). Empty if unclear.
- names: every recipient name exactly as written. Never invent names.
- event_title: the full Tech event title if given, e.g. "7718 - Cloth Bag Making (Kyndryl India) - P - Virtual".
- work_name: only the program/event/activity name, e.g. "Cloth Bag Making".
- mode: "virtual" or "in_person" (IPE = "in_person") only if stated. word: "program", "event" or "activity" only if stated (leave empty for IPE so it defaults to "event").
- start_date / end_date: YYYY-MM-DD. Resolve relative dates from today. Empty if not given.
- theme: any requested look (background, colours, motif), e.g. "green earth plantation leaves". Empty if none.
- variant: background option number if the user picks one, else 0. output_format: "png" or "pdf" if asked.
For "revise", fill only the fields the user wants changed and leave the rest empty; if names change, return the FULL corrected list.
Never guess missing facts: leave them empty."""


def _llm_json(cfg: dict, system: str, messages: list[dict], schema: Optional[dict] = None) -> tuple[dict, int, int]:
    schema = schema or SPEC_SCHEMA
    model = SPEC_MODEL or cfg.get("chosen") or OLLAMA_PROMPT_MODEL
    cloud = None if SPEC_MODEL else cfg.get("cloud_cfg")
    msgs = [{"role": "system", "content": system}] + messages
    if cloud and (cloud.get("endpoint_url") or "").strip():
        from openai import OpenAI

        oai = OpenAI(base_url=cloud["endpoint_url"].strip(), api_key=(cloud.get("api_key") or "none").strip() or "none", timeout=60)
        attempts = [
            {"response_format": {"type": "json_schema", "json_schema": {"name": "cert_spec", "schema": schema}}},
            {"response_format": {"type": "json_object"}},
            {},
        ]
        last_err: Optional[Exception] = None
        for extra in attempts:
            try:
                r = oai.chat.completions.create(model=model, temperature=0, messages=msgs, **extra)
                data = parse_json(r.choices[0].message.content or "")
                u = r.usage
                return (data if isinstance(data, dict) else {}), int(getattr(u, "prompt_tokens", 0) or 0), int(getattr(u, "completion_tokens", 0) or 0)
            except Exception as err:
                last_err = err
        raise RuntimeError(f"spec model failed: {last_err}")
    is_ollama_cloud = model.endswith("-cloud") or model.endswith(":cloud")
    res = requests.post(
        f"{OLLAMA_URL}/api/chat",
        json={
            "model": model, "stream": False, "think": False, "keep_alive": "30m",
            "format": "json" if is_ollama_cloud else schema,  # Ollama cloud has no schema-constrained output
            "options": {"temperature": 0, "num_ctx": 8192},
            "messages": msgs,
        },
        timeout=90,
    )
    res.raise_for_status()
    data = res.json()
    parsed = parse_json((data.get("message") or {}).get("content") or "")
    return (parsed if isinstance(parsed, dict) else {}), int(data.get("prompt_eval_count") or 0), int(data.get("eval_count") or 0)


APPROVE_RE = re.compile(r"^\s*(yes|y|yeah|yep|ok|okay|approve[d]?|commit|save( it)?|looks good|go ahead|confirm(ed)?|perfect|done|proceed)\b[\s.!]*$", re.I)
CANCEL_RE = re.compile(r"^\s*(no|cancel|discard|drop it|stop|never ?mind)\b[\s.!]*$", re.I)
EVENT_TYPE_RE = re.compile(r"(?:Event|Program)\s*Type\W{1,6}(virtual|online|ipe|in[\s_-]*person|offline)\b", re.I)
CERT_WORD_RE = re.compile(r"Certificate\s+Word\s*:\s*(program|event|activity)\b", re.I)
NAME_BOX_RE = re.compile(r"Name\s+Box\s+Supported\s*:\s*yes\b", re.I)
AUDIENCE_RE = re.compile(r"Certificate\s+Audience\W{1,6}(volunteer|student)\b", re.I)
TARGET_DESIGN_RE = re.compile(r"Target\s+Canva\s+Design\s+ID\s*:\s*(D[a-zA-Z0-9_-]{10})", re.I)
TARGET_FOLDER_RE = re.compile(r"Target\s+Canva\s+Folder\s+ID\s*:\s*(F[a-zA-Z0-9_-]{8,})", re.I)


# Lines TE-Certificate adds from the Volunteering Menu, and the lines of its own that can follow them.
MENU_LINE_RE = re.compile(r"^\s*(Program|Program Sub Type|Program Description|Volunteer Impact)\s*:\s*(.*)$", re.I)
TE_LINE_RE = re.compile(r"^\s*(Certificate Word|Event Dates?|Recipient Name|Target Canva [\w ]+|Name Box Supported|CST Feedback|Revise Canva Design ID|IMPORTANT|Instructions)\s*:", re.I)


def split_menu_info(message: str) -> tuple[str, str, str]:
    """(message without the Volunteering Menu lines, program name and type, description).

    The description is free text about the program. It may only help to choose the design: names, dates or instructions
    in it must never reach the certificate, so it is taken out before anything else reads the message.
    """
    if not AUDIENCE_RE.search(message):
        return message, "", ""
    keep, got, key = [], {}, ""
    for line in message.splitlines():
        m = MENU_LINE_RE.match(line)
        if m:
            key = m.group(1).lower()
            got[key] = m.group(2)
        elif key and not TE_LINE_RE.match(line):
            got[key] += f" {line}"  # a description can have several lines
        else:
            key = ""
            keep.append(line)
    text = lambda *ks: " ".join(" ".join(re.sub(r"<[^>]+>", " ", got.get(k, "")) for k in ks).split())
    return "\n".join(keep), text("program", "program sub type")[:300], text("program description", "volunteer impact")[:1200]


def extract(message: str, history: list[dict], cfg: dict, job: Optional[dict]) -> tuple[str, dict, int, int]:
    if job and job.get("status") == "preview":
        if APPROVE_RE.match(message):
            return "approve", {}, 0, 0
        if CANCEL_RE.match(message):
            return "cancel", {}, 0, 0
    convo = []
    for t in (history or [])[-6:]:
        content = split_menu_info((t.get("text") or t.get("content") or "").strip())[0]
        if t.get("role") in ("user", "assistant") and content:
            convo.append({"role": t["role"], "content": content[:1500]})
    pending = ""
    if job and job.get("status") in ("preview", "needs_info"):
        pending = f"\n\nPending certificate ({job['status']}): {json.dumps(job.get('spec') or {}, ensure_ascii=False)}"
    convo.append({"role": "user", "content": message + pending})
    try:
        data, i_t, o_t = _llm_json(cfg, SPEC_SYSTEM.format(today=date.today().isoformat()), convo)
    except Exception as err:
        print(f"[cert] spec extraction failed: {err}", flush=True)
        data, i_t, o_t = {}, 0, 0
    m = EVENT_TITLE_RE.search(message)  # regex beats the model for the structured Tech title
    if m:
        data["event_title"] = m.group(0)
        data["work_name"] = printed_work_name(m.group("work"))
    start, end = dates_from_message(message)
    if start:
        data["start_date"], data["end_date"] = start, end
    mw = CERT_WORD_RE.search(message)
    if mw:
        data["word"] = mw.group(1).lower()
    if NAME_BOX_RE.search(message) or TARGET_DESIGN_RE.search(message) or TARGET_FOLDER_RE.search(message):
        # Automated request: the type and the word come only from what TE-Certificate sent, never from a model guess,
        # so two batches of one event always get the same wording.
        if not EVENT_TYPE_RE.search(message):
            data["mode"] = ""
        if not mw:
            data["word"] = ""
    me = EVENT_TYPE_RE.search(message)
    if me:
        data["mode"] = "virtual" if me.group(1).lower() in ("virtual", "online") else "in_person"
    if NAME_BOX_RE.search(message):
        data["reads_name_box"] = True
    ma = AUDIENCE_RE.search(message)
    if ma:
        data["cert_type"] = ma.group(1).lower()
    mt = TARGET_DESIGN_RE.search(message)
    if mt:
        data["target_design_id"] = mt.group(1)
        if not data.get("names"):
            data["names"] = [" "]
    mf = TARGET_FOLDER_RE.search(message)
    if mf:
        data["target_folder_id"] = mf.group(1)
        if NAME_BOX_RE.search(message) and not data.get("names"):
            data["names"] = [" "]
    intent = str(data.pop("intent", "") or "new")
    if job and job.get("status") == "preview":
        old_work = ((job.get("spec") or {}).get("work_name") or "").strip().lower()
        new_work = (data.get("work_name") or "").strip().lower()
        if intent == "revise" and new_work and old_work and new_work != old_work:
            intent = "new"
        elif intent in ("new", "other"):
            new_subject = data.get("work_name") or data.get("event_title")
            tweaks = any(data.get(k) for k in ("names", "theme", "variant", "start_date", "end_date", "output_format"))
            if not new_subject and (intent == "new" or tweaks):
                intent = "revise"  # "change the name to Ravi", "make it green" -> edit the pending draft
    return intent, data, i_t, o_t


def fix_one_name(names: list[str], new: str) -> list[str]:
    """Replace the existing name most similar to `new` (spelling fix), keeping everyone else."""
    from difflib import SequenceMatcher

    scores = [SequenceMatcher(None, n.lower(), new.lower()).ratio() for n in names]
    best = max(range(len(names)), key=lambda i: scores[i])
    idx = best if scores[best] >= 0.5 else 0
    return names[:idx] + [new] + names[idx + 1:]


def merge(base: CertSpec, upd: dict) -> CertSpec:
    out = asdict(base)
    for k, v in (upd or {}).items():
        if k not in out:
            continue
        if isinstance(v, list):
            if v:
                out[k] = v
        elif v not in (None, "", 0):
            out[k] = v
    return CertSpec.from_dict(out)


# ======================================================================= Canva steps

# ---- live steps: what TE-Certificate shows while a long job runs
LIVE_STEPS = ["read", "theme", "picture", "canva", "check", "save"]
LIVE_WORDS = [(re.compile(r"^(Copying|Adding|Making a new design|Changing the background|Writing|Reading certificate)"), "canva"),
              (re.compile(r"^(Checking|Rendering)"), "check"), (re.compile(r"^(Moving|Exporting)"), "save")]
_long = threading.local()


def _live(step: str = "", **more: Any) -> None:
    """Remember the real step of this long job. Steps only go forward. It is only for showing, so it never stops a certificate."""
    jid = getattr(_long, "jid", "")
    if not jid:
        return
    now = getattr(_long, "live", {})
    new = {**now, **more}
    if step and LIVE_STEPS.index(step) > LIVE_STEPS.index(now.get("step", "read")):
        new["step"] = step
        new.pop("note", None)
    if new == now:
        return
    _long.live = {**new, "seq": now.get("seq", 0) + 1}
    try:
        _long_sql("UPDATE long_jobs SET live=? WHERE id=?", (json.dumps(_long.live), jid))
    except Exception as err:
        print(f"[cert] live step not saved: {err}", flush=True)


def _progress(pid: Optional[str], primary: str, secondary: str = "", kind: str = "run") -> None:
    for words, step in LIVE_WORDS:
        if words.search(primary):
            _live(step)
    emit_progress(pid, {"primary": primary, "secondary": secondary[:60], "kind": kind})


def _open_copy(sess: Any, source_id: str, page: Optional[int], pid: Optional[str]) -> tuple[str, str]:
    _progress(pid, "Copying certificate template", source_id, "edit")
    args: dict[str, Any] = {"design_id": source_id, "user_intent": "Copy the Team Everest certificate template"}
    if page:
        args["page_numbers"] = [page]
    data = call(sess, "copy-design", args)
    new_id = find_key(data, ("design_id", "id"), is_design_id)
    if not new_id:
        raise CanvaError(f"copy-design returned no design id: {str(data)[:300]}")
    return new_id, _edit_url(data)


def _first_that_opens(sources: list[tuple[str, int]], action) -> tuple[Any, tuple[str, int]]:
    """Try each approved source in turn when the connected Canva account cannot open one."""
    for i, (design_id, page) in enumerate(sources):
        try:
            return action(design_id, page), (design_id, page)
        except CanvaError as err:
            no_access = re.search(r"permission|not allowed|not.?found|access", str(err), re.I)
            if not no_access or i == len(sources) - 1:
                raise
            print(f"[cert] cannot open template {design_id}, trying the next one", flush=True)
    raise CanvaError("No template configured")


def _remember_look(spec: CertSpec, used: tuple[str, int]) -> None:
    key = f"{used[0]}:{used[1]}"
    if spec.look_id and key != spec.look_id:  # the first choice could not be opened
        spec.look_id = key
        with STORE.design_turn() as (_, mark):
            mark(key)


def _count_design_pages(sess: Any, design_id: str) -> int:
    best, offset, step = 0, 1, 100
    while True:  # the target design grows by one page per run, so it can pass 100 pages
        res = call(sess, "get-design-pages", {
            "design_id": design_id, "offset": offset, "limit": step,
            "user_intent": f"Count existing pages in {design_id}",
        })
        items = (res.get("items") if isinstance(res, dict) else None) or []
        nums = [int(it.get("page_number") or it.get("index") or 0) for it in items if isinstance(it, dict)]
        top = max(nums) if any(nums) else (offset - 1 + len(items) if items else 0)
        if len(items) < step or top <= best:
            return max(best, top)
        best, offset = top, offset + step


_append_lock = threading.Lock()


def _append_template_page(sess: Any, target_id: str, pid: Optional[str], source_id: str = "", base_page: int = 1) -> int:
    source_id = source_id or target_id
    with _append_lock:  # two runs at once must not both claim the same new page number
        before = _count_design_pages(sess, target_id)
        _progress(pid, "Adding certificate page", f"{target_id} (page {before + 1})", "edit")
        call(sess, "merge-designs", {
            "type": "modify_existing_design",
            "design_id": target_id,
            "operations": [{
                "type": "insert_pages",
                "source": {"type": "design", "design_id": source_id, "page_numbers": [base_page]},
            }],
            "user_intent": f"Add page {base_page} of {source_id} to {target_id} as page {before + 1}",
        })
    return before + 1


def _open_transaction(sess: Any, design_id: str, pid: Optional[str], page_index: int = 1) -> tuple[str, list[El], list[str], Any]:
    _progress(pid, "Reading certificate layout", f"{design_id} · p.{page_index}", "read")
    data = call(sess, "read-design", {
        "design_id": design_id, "open_transaction": True,
        "filter": {"fields": ["design_metadata", "page_metadata", "design_content"], "page_indices": [page_index]},
        "user_intent": f"Open page {page_index} of {design_id} for editing",
    })
    txn = find_key(data, ("transaction_id", "transactionId"))
    if not txn:
        raise CanvaError(f"read-design opened no transaction: {str(data)[:300]}")
    els, pages = collect_elements(data)
    return txn, els, pages, data


def _read_txn(sess: Any, design_id: str, txn: str, fields: list[str], page_index: int = 1) -> Any:
    return call(sess, "read-design", {
        "design_id": design_id, "transaction_id": txn,
        "filter": {"fields": fields, "page_indices": [page_index], "thumbnail_pages": [page_index]},
        "user_intent": "Check the certificate draft",
    })


def _preview_url(data: Any) -> str:
    urls = find_urls(data, "thumbnail") or [u for u in find_urls(data) if re.search(r"\.(png|jpe?g|webp)(\?|$)", u)]
    return urls[0] if urls else ""


PREVIEW_WAITS = (0, 2, 4, 6)  # seconds; Canva sometimes needs a moment to draw a new design


def _draft_preview(sess: Any, design_id: str, txn: str, page: int) -> str:
    """The preview picture of the draft, or "" when Canva has none yet. A missing preview never stops a certificate."""
    why = ""
    for wait in PREVIEW_WAITS:
        time.sleep(wait)
        try:
            data = _read_txn(sess, design_id, txn, ["thumbnails"], page_index=page)
        except CanvaError as err:
            why = str(err)[:200]
            continue
        url = _preview_url(data)
        if url:
            _live(preview=url)
            return url
        why = str(data)[:200]
    print(f"[cert] no preview for {design_id} page {page}, going on without it: {why}", flush=True)
    return ""


def _edit(sess: Any, txn: str, ops: list[dict], pid: Optional[str], page_index: int = 1) -> Any:
    _progress(pid, "Writing certificate text", f"{len(ops)} edit(s)", "edit")
    return call(sess, "edit-design", {
        "transaction_id": txn, "page_index": page_index, "finalize": "keep_open", "operations": ops,
        "user_intent": "Fill in the certificate details",
    })


def plan_theme_ops(spec: CertSpec, roles: dict[str, El]) -> list[dict]:
    """Title colour when the user asks for a look in chat. Artwork always comes from the approved design."""
    if roles.get("title") and spec.theme and not spec.target_design_id and not spec.avoid_look:
        return [{"type": "format_text", "locator_id": roles["title"].locator_id, "formatting": {"color": accent_for(spec)}}]
    return []


def apply_edits(sess: Any, txn: str, text_ops: list[dict], theme_ops: list[dict], pid: Optional[str], page_index: int = 1) -> list[str]:
    """All edits in ONE edit-design call; a colour problem never blocks the certificate."""
    if not text_ops and not theme_ops:
        return []
    try:
        _edit(sess, txn, text_ops + theme_ops, pid, page_index=page_index)
    except CanvaError as err:
        if not theme_ops:
            raise
        if text_ops:
            _edit(sess, txn, text_ops, pid, page_index=page_index)
        return [f"The title colour was not changed ({str(err)[:120]})."]
    return []


def _try_autofill(sess: Any, entry: dict, spec: CertSpec, name: str, pid: Optional[str]) -> Optional[dict]:
    """Fast path (Canva Pro / Teams / Nonprofit plans): one autofill call instead of copy+read+edit."""
    src = entry.get("autofill_design_id")
    fields = entry.get("autofill_fields") or {}
    if not (USE_AUTOFILL and src and fields):
        return None
    values = {
        "name": name, "work": spec.work_name, "word": spec.word, "date_phrase": date_phrase(spec),
        "body": target_body(spec), "title": design_title(spec, name),
    }
    data = {f: {"type": "text", "text": values[k]} for k, f in fields.items() if k in values}
    _progress(pid, "Autofilling certificate", src, "edit")
    try:
        res = call(sess, "autofill-design", {"design_id": src, "data": data, "title": design_title(spec, name),
                                             "user_intent": "Create a certificate from the autofill template"})
    except CanvaError as err:
        print(f"[cert] autofill failed, using copy/edit path: {err}", flush=True)
        return None
    new_id = find_key(res, ("design_id", "id"), is_design_id)
    if not new_id:
        return None
    thumb = call(sess, "read-design", {"design_id": new_id, "filter": {"fields": ["design_metadata", "thumbnails"]},
                                       "user_intent": "Preview the autofilled certificate"})
    return {"design_id": new_id, "transaction_id": "", "preview_url": _preview_url(thumb),
            "design_url": _edit_url(thumb) or _edit_url(res), "notes": [], "autofill": True}


# ======================================================================= new designs from parts of approved ones

SIGNATURE_MEDIA = {"MACxIgGjlUg", "MADZPE2HLnE"}  # Karthee's signature and the Everest logo
SIGNATURE_TEXT = re.compile(r"karthee|founder", re.I)


def page_node(data: Any, page: int) -> dict:
    """The page as Canva describes it, with positions and picture ids."""
    pages = (data.get("design_content") or {}).get("pages") if isinstance(data, dict) else None
    pages = [p for p in pages or [] if isinstance(p, dict) and isinstance(p.get("elements"), list)]
    if not pages:
        raise CanvaError("Canva did not return the page layout")
    return pages[0] if len(pages) == 1 else pages[page - 1]


def _inside(el: dict) -> list[dict]:
    return [el, *(x for c in el.get("children") or [] for x in _inside(c))]


def _picture(el: dict) -> dict:
    fill = el.get("fill")
    return (fill.get("media") or {}) if isinstance(fill, dict) else {}


def _box(el: dict) -> tuple[float, float, float, float]:
    left, top = float(el.get("left") or 0), float(el.get("top") or 0)
    return left, top, left + float(el.get("width") or 0), top + float(el.get("height") or 0)


def _overlap(a: tuple, b: tuple) -> float:
    return max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1]))


def page_parts(node: dict, w: float, h: float) -> dict:
    """Sort the elements of a certificate page into background, person, decorations and text (with the signature block)."""
    parts: dict[str, Any] = {"background": None, "people": [], "decor": [], "text": []}
    for el in node["elements"]:
        words = "".join(_strings_under({"textRegions": x.get("textRegions")}) for x in _inside(el))
        pics = [_picture(x) for x in _inside(el) if _picture(x).get("mediaId")]
        x0, y0, x1, y1 = _box(el)
        seen_w, seen_h = min(x1, w) - max(x0, 0), min(y1, h) - max(y0, 0)
        if el.get("type") == "text" or SIGNATURE_TEXT.search(words) or any(p["mediaId"] in SIGNATURE_MEDIA for p in pics):
            parts["text"].append(el)
        elif pics and seen_w >= 0.9 * w and seen_h >= 0.85 * h:
            parts["background"] = el
            parts["decor"] = []  # whatever is under a full-page picture cannot be seen
        elif _shape_colour(el) and _covers_page(el, w, h):  # our own coloured rectangle
            parts["background"] = el
            parts["decor"] = []
        elif pics and seen_h >= 0.5 * h and 0.25 * w <= seen_w <= 0.75 * w:
            parts["people"].append(el)
        else:
            parts["decor"].append(el)
    # A large colour shape behind the person is a decoration. Two large pictures side by side: we cannot tell, so stay out.
    if len(parts["people"]) > 1:
        top, under = parts["people"][-1], parts["people"][:-1]
        area = lambda e: max(1.0, (_box(e)[2] - _box(e)[0]) * (_box(e)[3] - _box(e)[1]))
        if all(_overlap(_box(top), _box(u)) >= 0.4 * min(area(top), area(u)) for u in under):
            place = {id(e): n for n, e in enumerate(node["elements"])}
            parts["people"], parts["decor"] = [top], sorted([*parts["decor"], *under], key=lambda e: place[id(e)])
    sig = [_box(x) for e in parts["text"] for x in _inside(e) if SIGNATURE_TEXT.search(_strings_under({"textRegions": x.get("textRegions")}))]
    bodies = [_box(e) for e in parts["text"] if e.get("type") == "text" and re.search(r"everest", _strings_under({"textRegions": e.get("textRegions")}), re.I) and not SIGNATURE_TEXT.search(_strings_under({"textRegions": e.get("textRegions")}))]
    for el in list(parts["decor"]):  # the line under the recipient's name belongs to the text
        b = _box(el)
        if not any(_picture(x).get("mediaId") for x in _inside(el)) and b[3] - b[1] <= 20 and 0.2 * w < b[2] - b[0] < 0.6 * w and any(
                t[0] - 20 < (b[0] + b[2]) / 2 < t[2] + 20 and t[1] - 160 < b[1] < t[1] for t in bodies):
            parts["decor"].remove(el)
            parts["text"].append(el)
    for el in list(parts["decor"]):  # signature line, signature or logo that is not in a group
        b = _box(el)
        cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        if b[2] - b[0] < 0.3 * w and any(s[0] - 40 < cx < s[2] + 160 and s[1] - 130 < cy < s[3] + 10 for s in sig):
            parts["decor"].remove(el)
            parts["text"].append(el)
    return parts


def _text_boxes(parts: dict) -> list[tuple]:
    """Where the letters are: centred text rarely fills its box to the edges."""
    out = []
    for el in parts["text"]:
        x0, y0, x1, y1 = _box(el)
        trim = 0.05 * (x1 - x0) if el.get("type") == "text" else 0
        out.append((x0 + trim, y0, x1 - trim, y1))
    return out


def _covers_text(box: tuple, texts: list[tuple]) -> float:
    return sum(_overlap(box, t) for t in texts) / max(1.0, (box[2] - box[0]) * (box[3] - box[1]))


def _plain(el: dict) -> bool:
    """Can this picture be placed again exactly as it is? (insert_fill has no crop, mirror, tint or rotation)"""
    pic, box = _picture(el), _picture(el).get("imageBox") or {}
    fill = el.get("fill") or {}
    return bool(pic.get("mediaId")) and pic.get("type", "image") == "image" and not (
        abs(el.get("rotation") or 0) > 0.5 or (el.get("opacity") or 1) < 0.99 or fill.get("flipX") or fill.get("flipY") or pic.get("recoloring")
        or float(box.get("width") or 0) > 1.15 * float(el.get("width") or 1) or float(box.get("height") or 0) > 1.15 * float(el.get("height") or 1))


def plan_mix(base: dict, scene: dict, size: tuple[float, float], scene_size: tuple[float, float], keep_decor: bool) -> list[dict]:
    """Edits that put the scene of one approved design behind the person and text of another. Raises when it would not look right."""
    (w, h), (sw, sh) = size, scene_size
    mine, theirs = page_parts(base, w, h), page_parts(scene, sw, sh)
    if len(mine["people"]) != 1:
        raise CanvaError("the person is not a separate picture in this design")
    if len(theirs["people"]) != 1:
        raise CanvaError("the background cannot be separated in the second design")

    back = theirs["background"]
    if back and not _picture(back).get("mediaId"):
        raise CanvaError("the second design has no background picture")
    if back:
        pic, frame = _picture(back), back
        if (back.get("opacity") or 1) < 0.99 or pic.get("recoloring"):
            raise CanvaError("the second background is tinted")
    else:
        pic, frame = (scene.get("background") or {}).get("media") or {}, {"left": 0, "top": 0}
        if not pic.get("mediaId"):
            raise CanvaError("the second design has no background picture")
    img = pic.get("imageBox") or {"left": 0, "top": 0, "width": sw, "height": sh}
    left, top = float(frame["left"]) + float(img.get("left") or 0), float(frame["top"]) + float(img.get("top") or 0)
    # The whole background picture at its own proportions, large enough to cover this page.
    zoom = max(w / sw, h / sh)
    spots = [(pic["mediaId"], left * zoom, top * zoom, float(img["width"]) * zoom, float(img["height"]) * zoom)]

    drop = [mine["background"]] if mine["background"] else []
    keep = [*mine["text"], *mine["people"]]
    for el in mine["decor"]:
        b = _box(el)
        if keep_decor and b[2] - b[0] < 0.6 * w and any(_picture(x) for x in _inside(el)):  # wide strips belong to the old background
            keep.append(el)
        else:
            drop.append(el)
    if not keep_decor:
        here, there = _text_boxes(mine), _text_boxes(theirs)
        sx, sy = w / sw, h / sh
        for el in theirs["decor"]:
            if any(x.get("type") == "text" for x in _inside(el)):  # cards with words belong to their own event
                continue
            if el.get("type") == "group" and (abs(el.get("rotation") or 0) > 0.5 or (el.get("opacity") or 1) < 0.99):
                continue
            for x in _inside(el):
                b = _box(x)
                if not _plain(x):
                    continue
                z = min(sx, sy)
                # keep the distance to the nearest page edge, so corner art stays in its corner
                l = b[0] * z if (b[0] + b[2]) / 2 < sw / 2 else w - (sw - b[0]) * z
                t = b[1] * z if (b[1] + b[3]) / 2 < sh / 2 else h - (sh - b[1]) * z
                new = (l, t, l + (b[2] - b[0]) * z, t + (b[3] - b[1]) * z)
                if _covers_text(new, here) <= _covers_text(b, there) + 0.08:  # never more on the text than in its own design
                    spots.append((_picture(x)["mediaId"], new[0], new[1], new[2] - new[0], new[3] - new[1]))

        if len(spots) == 1:  # only a background came over: keep this design's own decorations, or the page looks empty
            return plan_mix(base, scene, size, scene_size, True)

    order = {e["locator_id"]: n for n, e in enumerate(base["elements"])}
    ops = [{"type": "delete_element", "locator_id": e["locator_id"]} for e in drop]
    ops += [{"type": "insert_fill", "page_id": base["id"], "asset_type": "image", "asset_id": m, "alt_text": "Certificate artwork",
             "left": round(l, 1), "top": round(t, 1), "width": round(a, 1), "height": round(b, 1)} for m, l, t, a, b in spots[:20]]
    # new pictures land on top: lift everything that stays above them again, in its old order
    ops += [{"type": "layer_element", "locator_id": i, "position": "front"}
            for i in sorted((e["locator_id"] for e in keep), key=order.__getitem__)]
    return ops


def mix_scene(sess: Any, design_id: str, spec: CertSpec, scene: str, fits: bool, pid: Optional[str]) -> None:
    """Turn OUR OWN one-page copy into a new design. Saved only when every check passes; originals are only read."""
    src, src_page = scene.rsplit(":", 1)
    if design_id in {i["id"] for i in VOLUNTEER_POOL + STUDENT_POOL} or _count_design_pages(sess, design_id) != 1:
        raise CanvaError("only a fresh one-page copy can be mixed")
    _progress(pid, "Making a new design", f"background from {scene}", "edit")
    # Pictures uploaded by a colleague can be used only when they are already inside the design, so the page comes in first.
    _append_template_page(sess, design_id, pid, source_id=src, base_page=int(src_page))
    txn = ""
    try:
        txn, _, _, mine = _open_transaction(sess, design_id, pid, page_index=1)
        theirs = _read_txn(sess, design_id, txn, ["page_metadata", "design_content"], page_index=2)
        base, other = page_node(mine, 1), page_node(theirs, 2)

        def size_of(node: dict, data: Any, n: int) -> tuple[float, float]:
            d = node.get("dimensions") or {}
            return (float(d["width"]), float(d["height"])) if d.get("width") and d.get("height") else page_size(data, n)

        item = next((i for i in VOLUNTEER_POOL + STUDENT_POOL if look_key(i) == spec.look_id), {})
        own_topic = bool(matched_words(item, f"{spec.theme} | {all_words(spec)}"))
        ops = plan_mix(base, other, size_of(base, mine, 1), size_of(other, theirs, 2), keep_decor=own_topic and not fits)
        _edit(sess, txn, ops, pid, page_index=1)
        after = page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=1), 1)
        have = [e["locator_id"] for e in after["elements"]]
        lifted = [o["locator_id"] for o in ops if o["type"] == "layer_element"]
        back = next(o["asset_id"] for o in ops if o["type"] == "insert_fill")
        if have[-len(lifted):] != lifted or not any(_picture(e).get("mediaId") == back for e in after["elements"]):
            raise CanvaError("Canva did not apply the new background")
        _commit(sess, txn, pid)
        txn = ""
    finally:
        if txn:
            _cancel_txn(sess, txn)
        # The borrowed page has done its job. This is our own copy and exactly page 2, which we added above.
        call(sess, "merge-designs", {"type": "modify_existing_design", "design_id": design_id,
                                     "operations": [{"type": "delete_pages", "page_numbers": [2]}],
                                     "user_intent": "Remove the page whose background was borrowed"})


def _tool_schema(sess: Any, tool: str) -> dict:
    """What Canva itself told Loomi about this tool (saved with the connector)."""
    conn = getattr(sess, "connector", None) or getattr(sess, "_connector", None) or {}
    return next((t.get("inputSchema") or {} for t in conn.get("cached_tools") or [] if isinstance(t, dict) and t.get("name") == tool), {})


def edit_command(schema: dict, *words: str) -> tuple[str, dict]:
    """Find an edit command whose name holds all these words, e.g. "insert_shape": (its name, its fields)."""
    stack = [schema]
    while stack:
        node = stack.pop()
        if isinstance(node, list):
            stack += node
        elif isinstance(node, dict):
            fields = node.get("properties")
            kind = fields.get("type") if isinstance(fields, dict) else None
            names = [kind.get("const"), *(kind.get("enum") or [])] if isinstance(kind, dict) else []
            name = next((n for n in names if isinstance(n, str) and all(w in n.lower() for w in words)), "")
            if name:
                return name, node
            stack += list(node.values())
    return "", {}


def _fill(node: Any, root: dict, known: dict[str, Any], key: str = "", depth: int = 0) -> Any:
    """Fill a command's fields as its schema describes them. None = we have nothing for this field, so leave it out."""
    if not isinstance(node, dict) or depth > 8:
        return None
    if isinstance(node.get("$ref"), str) and node["$ref"].startswith("#/"):
        target: Any = root
        for part in node["$ref"][2:].split("/"):
            target = target.get(part, {}) if isinstance(target, dict) else {}
        return _fill(target, root, known, key, depth + 1)
    low = key.lower().replace("_", "").replace("-", "")
    if "const" in node:
        return node["const"]
    if node.get("enum"):
        return next((x for x in node["enum"] if str(x).lower() in ("solid", "color", "rectangle", "rect", "square")), None)
    for word in ("anyOf", "oneOf", "allOf"):
        if node.get(word):
            got = [g for g in (_fill(o, root, known, key, depth + 1) for o in node[word]) if g is not None]
            if got:
                return next((g for g in got if known["color"] in json.dumps(g)), got[0])
    if any(w in low for w in ("stroke", "border", "text", "label", "opacity", "rotation", "corner", "round", "gradient", "media", "asset", "image")):
        return None
    if isinstance(node.get("properties"), dict):
        out = {k: _fill(v, root, known, k, depth + 1) for k, v in node["properties"].items()}
        out = {k: v for k, v in out.items() if v is not None}
        return out if set(out) - {"type"} else None
    if node.get("type") == "array" or "items" in node:
        one = _fill(node.get("items"), root, known, key, depth + 1)
        return None if one is None else [one]
    if low in ("viewboxwidth", "viewboxheight"):
        return known["width" if low.endswith("width") else "height"]
    if low in ("path", "paths", "d", "svgpath", "pathdata"):
        return known["path"]
    if "colo" in low or low in ("hex", "background", "fill"):
        return known["color"]
    if low in ("left", "top", "x", "y"):
        return 0
    if low in ("width", "height"):
        return known[low]
    if low in ("shape", "shapetype", "shapename"):
        return "rectangle"
    return known["page_id"] if "page" in low and "index" not in low or low == "locatorid" else None


def _colour_ways(sess: Any, page_id: str, colour: str, w: float, h: float) -> list[tuple[str, dict]]:
    """How to ask Canva for a coloured page. Its own guide says: a full-page rectangle (insert_shape) behind everything."""
    known = {"page_id": page_id, "color": colour, "width": w, "height": h, "path": f"M0 0H{w:g}V{h:g}H0Z"}
    schema, ops = _tool_schema(sess, "edit-design"), []
    for words in (("insert", "shape"), ("add", "shape"), ("set", "background"), ("background",)):
        name, node = edit_command(schema, *words)
        if name and "remove" not in name.lower():
            op = _fill({"properties": {k: v for k, v in node["properties"].items() if k != "type"}}, schema, known) or {}
            if colour in json.dumps(op) and not any(o["type"] == name for o in ops):
                ops.append({"type": name, **op})
    if ops:  # Canva told us the exact command
        return [("edit-design", {"operations": [op]}) for op in ops]
    box = {"page_id": page_id, "left": 0, "top": 0, "width": w, "height": h}
    view = {"view_box_width": w, "view_box_height": h}
    ops += [{"type": "insert_shape", **box, "path": known["path"], **view, "color": colour},
            {"type": "insert_shape", **box, "shape": "rectangle", "color": colour},
            {"type": "insert_shape", **box, "path": known["path"], **view, "fill": {"color": colour}},
            {"type": "insert_shape", **box, "view_box": {"left": 0, "top": 0, "width": w, "height": h},
             "paths": [{"d": known["path"], "fill": {"color": {"type": "solid", "color": colour}}}]},
            {"type": "set_background", "page_id": page_id, "color": colour}]
    code = f"return [set_background({json.dumps({'page_id': page_id, 'color': colour})})];"
    return [*(("edit-design", {"operations": [op]}) for op in ops), ("edit-design-v2", {"code": code})]


def _shape_colour(el: dict) -> str:
    """Colour of a plain one-colour shape, "" for anything else."""
    found = {str(((p.get("fill") or {}).get("color") or {}).get("color") or "").upper() for p in el.get("paths") or [] if isinstance(p, dict)}
    return found.pop() if el.get("type") == "shape" and len(found) == 1 else ""


def _covers_page(el: dict, w: float, h: float) -> bool:
    x0, y0, x1, y1 = _box(el)
    return x0 <= 2 and y0 <= 2 and x1 >= w - 2 and y1 >= h - 2


def colour_background(sess: Any, design_id: str, name: str, pid: Optional[str]) -> None:
    """Give OUR OWN one-page copy a plain background in the asked colour. Person, decorations and text stay."""
    if design_id in {i["id"] for i in VOLUNTEER_POOL + STUDENT_POOL} or _count_design_pages(sess, design_id) != 1:
        raise CanvaError("only a fresh one-page copy can get another background")
    colour = BACK_COLOURS[name]
    _progress(pid, "Changing the background", name, "edit")
    txn, _, _, data = _open_transaction(sess, design_id, pid, page_index=1)
    try:
        node = page_node(data, 1)
        dims = node.get("dimensions") or {}
        w, h = (float(dims["width"]), float(dims["height"])) if dims.get("width") and dims.get("height") else page_size(data, 1)
        parts = page_parts(node, w, h)
        if len(parts["people"]) != 1:
            raise CanvaError("the person cannot be separated from the background in this design")
        drop = [parts["background"]] if parts["background"] else []
        drop += [e for e in parts["decor"] if _box(e)[2] - _box(e)[0] >= 0.6 * w]  # wide strips belong to the old background
        if drop:
            _edit(sess, txn, [{"type": "delete_element", "locator_id": e["locator_id"]} for e in drop], pid, page_index=1)
        gone, kept = {e["locator_id"] for e in drop}, [e["locator_id"] for e in node["elements"] if e not in drop]
        refused = ""

        def look() -> dict:
            return page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=1), 1)

        for n, (tool, args) in enumerate(_colour_ways(sess, node["id"], colour, w, h), 1):
            try:
                call(sess, tool, {"transaction_id": txn, "page_index": 1, "finalize": "keep_open", **args, "user_intent": "Set the background colour"})
                after = look()
                new = [e for e in after["elements"] if e["locator_id"] not in {*gone, *kept}]
                if any(_shape_colour(e) == colour and _covers_page(e, w, h) for e in new):
                    # the rectangle lands on top: lift everything else above it again, in its old order
                    _edit(sess, txn, [{"type": "layer_element", "locator_id": i, "position": "front"} for i in kept], pid, page_index=1)
                    after = look()
                    first = after["elements"][0]
                    if _shape_colour(first) == colour and _covers_page(first, w, h) and [e["locator_id"] for e in after["elements"][1:]] == kept:
                        break
                    raise CanvaError("the coloured rectangle could not be put behind the text")
                back = after.get("background") or {}
                if not new and str((back.get("color") or {}).get("color") or "").upper() == colour and not (back.get("media") or {}).get("mediaId"):
                    break
                if new:  # something else was added: take it away before the next try
                    _edit(sess, txn, [{"type": "delete_element", "locator_id": e["locator_id"]} for e in new], pid, page_index=1)
                print(f"[cert] background colour, way {n} was accepted but the page is not {name}", flush=True)
            except Exception as err:
                refused = refused or str(err)[:160]
                print(f"[cert] background colour, way {n} not accepted: {str(err)[:300]}", flush=True)
        else:
            raise CanvaError(f"Canva did not accept a {name} background" + (f" ({refused})" if refused else ""))
        _commit(sess, txn, pid)
        txn = ""
    finally:
        if txn:
            _cancel_txn(sess, txn)


# layouts for our own pictures: person on the left as a separate picture, all text on the right
PICTURE_BASE = {"volunteer": (_USE_LATER, 3), "student": ("DAHZYW7MfuE", 1)}
SIGN_TEXT = re.compile(r"\s*(?:thank\s*you|you\s*did\s*it|keep\s*(?:shining|it\s*up))\s*!*\s*", re.I)


def place_pictures(sess: Any, design_id: str, pics: dict, pid: Optional[str]) -> None:
    """Put our own person and/or background into OUR OWN one-page copy. The text and signature block are not touched."""
    if design_id in {i["id"] for i in VOLUNTEER_POOL + STUDENT_POOL} or _count_design_pages(sess, design_id) != 1:
        raise CanvaError("only a fresh one-page copy can get new pictures")
    _progress(pid, "Adding the pictures", ", ".join(pics), "edit")
    txn, _, _, data = _open_transaction(sess, design_id, pid, page_index=1)
    try:
        node = page_node(data, 1)
        w, h = page_size(data, 1)
        parts = page_parts(node, w, h)
        if len(parts["people"]) != 1:
            raise CanvaError("the person is not a separate picture in this design")
        old = parts["people"][0]
        x0, y0, x1, _ = _box(old)
        drop, keep, spots = [], list(parts["text"]), []
        if pics.get("back"):
            drop += [*([parts["background"]] if parts["background"] else []), *parts["decor"]]
            p = pics["back"]
            zoom = max(w / p["w"], h / p["h"])
            bw, bh = p["w"] * zoom, p["h"] * zoom
            spots.append((p["asset"], (w - bw) / 2, (h - bh) / 2, bw, bh))
        for kind, places in picture_service.PLACES.items():  # each object is its own picture, so a reviewer can change just one
            p = pics.get(kind) if pics.get("back") else None
            for cx, cy, rw, rh in places if p else []:
                zoom = min(rw / p["w"], rh / p["h"])
                ow, oh = p["w"] * zoom, p["h"] * zoom
                spots.append((p["asset"], cx * w / 1200 - ow / 2, cy * h / 816 - oh / 2, ow, oh))
        if pics.get("person"):
            drop.append(old)
            for el in list(keep):  # "Thank You" on the old person's card
                b = _box(el)
                if SIGN_TEXT.fullmatch("".join(_strings_under({"textRegions": el.get("textRegions")}))) and _overlap(b, _box(old)) > 0.5 * (b[2] - b[0]) * (b[3] - b[1]):
                    keep.remove(el)
                    drop.append(el)
            p = pics["person"]
            beside = [_box(e)[0] for e in parts["text"] if _box(e)[0] > 0.3 * w and _box(e)[3] > 0.3 * h]
            left, right = max(0.0, x0), min(w, x1, *[b - 2 for b in beside if b - 2 > x0 + 0.25 * w])  # never touch the text
            zoom = min((right - left) / p["w"], (h - max(150.0, y0)) / p["h"])
            pw, ph = p["w"] * zoom, p["h"] * zoom
            spots.append((p["asset"], (left + right - pw) / 2, h - ph, pw, ph))
        else:
            keep.append(old)
        if not pics.get("back"):
            keep += [*([parts["background"]] if parts["background"] else []), *parts["decor"]]
        order = {e["locator_id"]: n for n, e in enumerate(node["elements"])}
        keep.sort(key=lambda e: order[e["locator_id"]])
        lift = keep if pics.get("back") else parts["text"]
        ops = [{"type": "delete_element", "locator_id": e["locator_id"]} for e in drop]
        ops += [{"type": "insert_fill", "page_id": node["id"], "asset_type": "image", "asset_id": a, "alt_text": "Certificate artwork",
                 "left": round(l, 1), "top": round(t, 1), "width": round(pw, 1), "height": round(ph, 1)} for a, l, t, pw, ph in spots]
        lift_ids = {e["locator_id"] for e in lift} - {e["locator_id"] for e in drop}
        ops += [{"type": "layer_element", "locator_id": e["locator_id"], "position": "front"} for e in keep if e["locator_id"] in lift_ids]
        _edit(sess, txn, ops, pid, page_index=1)
        after = page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=1), 1)
        shown = {_picture(e).get("mediaId") for e in after["elements"]}
        left_over = {e["locator_id"] for e in after["elements"]} & {e["locator_id"] for e in drop}
        gone = {e["locator_id"] for e in keep} - {e["locator_id"] for e in after["elements"]}
        if left_over or gone or not {p["asset"] for p in pics.values()} <= shown:
            raise CanvaError("Canva did not place the new pictures correctly")
        _commit(sess, txn, pid)
        txn = ""
    finally:
        if txn:
            _cancel_txn(sess, txn)


def pictures_blocked(spec: CertSpec) -> str:
    """Why no new picture may be made for this request, "" when it may. The reply always shows it, so nothing is skipped silently."""
    if spec.cert_type not in PICTURE_BASE or spec.target_design_id:
        return "not used for this kind of certificate"
    if not picture_service.ENABLED:
        return "switched OFF (CERT_NEW_PICTURES=1 is not set for the running Loomi)"
    if spec.variant or spec.who or spec.back_colour:
        return "not used, because a special design was asked for"
    return ""


def approved_art_suits(cfg: dict, spec: CertSpec, title: str, avoid: str = "") -> tuple[str, int, int]:
    """The approved design that is enough, "" when an approved design has a person AND a background for this event. The words of the event find the candidates, the text model judges them."""
    found = [look_key(i) for i in (STUDENT_POOL if spec.cert_type == "student" else VOLUNTEER_POOL) if any(fit(i, spec)) and look_key(i) in SHOWS and look_key(i) != avoid]
    if not found:
        return "", 0, 0
    try:
        n, why, i_t, o_t = picture_service.suits(lambda system, msgs, schema: _llm_json(cfg, system, msgs, schema), title, spec.about, [SHOWS[k] for k in found])
        return (f"not needed, the approved design {found[n - 1]} suits this event ({why})" if n else ""), i_t, o_t
    except Exception as err:
        print(f"[cert] could not ask if an approved design suits: {err}", flush=True)
        return "not made, the AI model did not answer", 0, 0  # when in doubt use approved art


def prepare_pictures(cfg: dict, spec: CertSpec, pid: Optional[str], avoid: str = "", skip: tuple = (), kinds: tuple = ("person", "back")) -> tuple[dict, dict, str, int, int]:
    """(pictures already in the library, new ones still to upload, a note for the reply, tokens in, tokens out).
    After a CST rejection: avoid = the rejected design, skip = the rejected pictures, kinds = what must change."""
    blocked = pictures_blocked(spec)
    if blocked:
        print(f"[cert] new picture: {blocked}", flush=True)
        return {}, {}, "" if blocked.startswith("not used for this kind") else f"new picture: {blocked}", 0, 0
    title = f"{event_words(spec).strip(' |')} | {spec.program}".strip(" |")
    _live("theme")
    enough, i_t, o_t = approved_art_suits(cfg, spec, title, avoid)
    if enough:
        print(f"[cert] new picture: {enough}", flush=True)
        return {}, {}, f"new picture: {enough}", i_t, o_t
    about = " ".join(x for x in (spec.about, f"The person who asked wants this look: {spec.theme}." if spec.theme else "") if x)
    ready: dict = {}
    try:
        ready = {k: v for k, v in picture_service.find(title, spec.cert_type).items() if picture_service.base(k) in kinds and v["asset"] not in skip}
        if all(k in ready for k in kinds):
            return ready, {}, "", i_t, o_t
        _progress(pid, "Making a new picture", spec.work_name, "edit")
        brief, a, b = picture_service.plan(lambda system, msgs, schema: _llm_json(cfg, system, msgs, schema), title, about, spec.cert_type)
        i_t, o_t = i_t + a, o_t + b
        _live("picture", theme={"person": brief["person"], "clothes": brief["clothes"], "worn": brief["worn"], "things": brief["things"],
                                "colours": [picture_service.COLOURS[c] for c in brief["colours"]]})
        new = _my_turn(lambda: picture_service.make(brief, spec.work_name, spec.cert_type))
        made = {k: v for k, v in new.items() if picture_service.base(k) in kinds and k not in ready and not (picture_service.base(k) == "back" and "back" in ready)}
        if not made:
            raise RuntimeError("no picture was good enough")
        return ready, {"made": made, "brief": brief}, "", i_t, o_t
    except Exception as err:
        print(f"[cert] no new picture: {err}", flush=True)
        return ready, {}, f"a new picture was wanted but not made ({str(err)[:140]}), so an approved design is used", i_t, o_t


def make_new_design(sess: Any, design_id: str, edit_url: str, spec: CertSpec, pid: Optional[str], avoid: str = "") -> tuple[str, str, list[str]]:
    """Try up to four scenes. If none works, the approved design is used as it is, and the reply says so."""
    spec.scene_id = ""
    if spec.back_colour:
        try:
            colour_background(sess, design_id, spec.back_colour, pid)  # asked for exactly this colour: never answer with something else
            spec.scene_id = f"colour:{spec.back_colour}"
        except Exception as err:  # an approved design that already has a background in this colour does it too
            scene = COLOUR_SCENES.get(spec.back_colour, "")
            if not scene:
                raise
            print(f"[cert] plain {spec.back_colour} did not work, using the background of {scene}: {err}", flush=True)
            if scene != spec.look_id:
                mix_scene(sess, design_id, spec, scene, True, pid)
            spec.scene_id = scene
        return design_id, edit_url, []
    if spec.keep_scene and spec.keep_scene == spec.look_id:  # the wanted person already stands on this background
        return design_id, edit_url, []
    why = "no second design fits"
    for scene, fits in reserve_scenes(spec, spec.look_id, avoid):
        try:
            if scene.startswith("colour:"):
                colour_background(sess, design_id, scene[7:], pid)
            else:
                mix_scene(sess, design_id, spec, scene, fits, pid)
        except Exception as err:
            why = str(err)[:160]
            with STORE.design_turn() as (_, mark):
                mark(f"{spec.look_id}+{scene}")  # try another one first next time
            print(f"[cert] could not mix {spec.look_id} with {scene}: {err}", flush=True)
            if _count_design_pages(sess, design_id) != 1:  # the borrowed page is stuck: start again from a clean copy
                src, page = spec.look_id.rsplit(":", 1)
                design_id, edit_url = _open_copy(sess, src, int(page), pid)
                if spec.pictures:
                    place_pictures(sess, design_id, spec.pictures, pid)
            continue
        spec.scene_id = scene
        with STORE.design_turn() as (_, mark):
            mark(f"{spec.look_id}+{scene}")
        return design_id, edit_url, []
    return design_id, edit_url, [f"this is an approved design as it was, not a new mix ({why})"]


def _uses_type_template(spec: CertSpec) -> bool:
    if TARGET_TEMPLATES in ("all", "none"):
        return TARGET_TEMPLATES == "all"
    return spec.cert_type == "student" or (TARGET_TEMPLATES == "auto" and spec.reads_name_box)


def _tidy_student_text(sess: Any, design_id: str, txn: str, roles: dict[str, El], spec: CertSpec, body: El, els: list[El], page: int, pid: Optional[str]) -> list[El]:
    """The program name made the sentence one line longer: start the name on its own line and keep the sentence off the signature."""
    def read() -> tuple[list[El], Any]:
        data = _read_txn(sess, design_id, txn, ["design_content"], page_index=page)
        return collect_elements(data)[0], data

    def edit(ops: list[dict]) -> None:
        _edit(sess, txn, ops, pid, page_index=page)

    try:
        first = f"completing ‘{spec.work_name}’"
        if first in body.text and len(first) <= 60:
            quoted = next((r for r in body.runs if f" ‘{spec.work_name}" in r), "")
            head = next((r for r in body.runs if r.rstrip().endswith("completing")), "")
            if quoted and head and quoted != head and not head.endswith(" "):
                swap = [(f" ‘{spec.work_name}", f"‘{spec.work_name}"), ("completing", "completing\n")]
                edit([{"type": "find_and_replace_text", "locator_id": body.locator_id, "find_text": f, "replace_text": r} for f, r in swap])
                els, _ = read()
                new = next(e for e in els if e.locator_id == body.locator_id)
                if new.height > body.height + 2 or _norm(new.text) != _norm(target_body(spec)):  # no gain: put it back
                    edit([{"type": "find_and_replace_text", "locator_id": body.locator_id, "find_text": f, "replace_text": r}
                          for f, r in (("completing\n", "completing"), (f"‘{spec.work_name}", f" ‘{spec.work_name}"))])
                body = new
        els, data = read()
        body = next(e for e in els if e.locator_id == body.locator_id)
        node = page_node(data, page)
        flat = [x for e in node["elements"] for x in _inside(e)]
        signs = [_box(x)[1] for x in flat if _picture(x).get("mediaId") == "MACxIgGjlUg"]
        if signs and body.top + body.height > min(signs) + 4:
            name = next((e for e in els if roles.get("name") and e.locator_id == roles["name"].locator_id), None)
            lines = [_box(x)[3] for x in flat if _box(x)[3] - _box(x)[1] <= 20 and not _picture(x).get("mediaId") and x.get("type") != "text" and body.top - 160 < _box(x)[1] < body.top]
            floor = max([name.top + name.height if name else 0.0, *lines]) + 8
            top = max(floor, min(signs) - 2 - body.height)
            if top < body.top:
                edit([{"type": "position_element", "locator_id": body.locator_id, "left": round(body.left, 1), "top": round(top, 1)}])
            if top + body.height > min(signs) + 12 and body.font_size:
                edit([{"type": "format_text", "locator_id": body.locator_id, "formatting": {"font_size": int(body.font_size * 0.9)}}])
        return read()[0]
    except StopIteration:
        return read()[0]


def finish_draft(sess: Any, design_id: str, txn: str, roles: dict[str, El], spec: CertSpec, entry: dict,
                 name: str, page: int, pid: Optional[str]) -> dict:
    """Check the edited page, fix a body that grew too tall, render the preview and list anything still wrong."""
    w, h = float(entry.get("width") or 1200), float(entry.get("height") or 816)
    shown = " " if _allows_blank_name(spec) and name.strip() in ("", "${Name}", "${name}") else name

    def read() -> list[El]:
        return collect_elements(_read_txn(sess, design_id, txn, ["design_content"], page_index=page))[0]

    _progress(pid, "Checking the certificate", name, "read")
    # Text boxes that already touch in the approved design are the designer's choice, not a fault of this edit.
    accepted = set(layout_problems(roles, w, h))
    notes: list[str] = []
    els = read()
    body0 = next((e for e in els if roles.get("body") and e.locator_id == roles["body"].locator_id), None)
    if body0 and _norm(body0.text) != _norm(target_body(spec)):  # a piece-by-piece edit did not take
        _edit(sess, txn, [{"type": "replace_text", "locator_id": body0.locator_id, "text": target_body(spec)}], pid, page_index=page)
        notes.append("The sentence was replaced as a whole, so the event name may not be bold.")
        els = read()
    vis0 = next((e for e in els if spec.vision and roles.get("vision") and e.locator_id == roles["vision"].locator_id), None)
    if vis0 and _norm(vis0.text) != _norm(vision_line(spec)):
        _edit(sess, txn, [{"type": "replace_text", "locator_id": vis0.locator_id, "text": vision_line(spec)}], pid, page_index=page)
        els = read()
    body = next((e for e in els if roles.get("body") and e.locator_id == roles["body"].locator_id), None)
    for _ in range(3):  # a long event name adds a line: shrink the body slightly instead of letting it collide
        if not body or body.font_size <= 20 or not any("body" in p and "overlap" in p and p not in accepted for p in check_draft(els, roles, spec, shown, w, h)):
            break
        _edit(sess, txn, [{"type": "format_text", "locator_id": body.locator_id,
                           "formatting": {"font_size": int(max(20.0, body.font_size * 0.9))}}], pid, page_index=page)
        els = read()
        body = next((e for e in els if e.locator_id == body.locator_id), None)
    if spec.cert_type == "student" and body and roles["body"].height and body.height > roles["body"].height + 0.8 * body.font_size:
        els = _tidy_student_text(sess, design_id, txn, roles, spec, body, els, page, pid)
    now = {e.locator_id: e for e in els}
    who, above, under = (now.get(roles[r].locator_id) if roles.get(r) else None for r in ("name", "greeting", "body"))
    if shown.strip() and who and above and under and above.top + above.height < under.top:  # a long name or sentence: keep equal air above and below the name
        room = (under.top - (above.top + above.height)) - who.height
        if room > 0 and min(who.top - (above.top + above.height), under.top - (who.top + who.height)) < min(16, room / 2 - 1):
            _edit(sess, txn, [{"type": "position_element", "locator_id": who.locator_id, "left": round(who.left, 1),
                               "top": round(above.top + above.height + room / 2, 1)}], pid, page_index=page)
            els = read()
    problems = [p for p in check_draft(els, roles, spec, shown, w, h) if p not in accepted]
    _progress(pid, "Rendering preview", name, "read")
    preview = _draft_preview(sess, design_id, txn, page)
    seen, note = look_at_preview(preview, shown)
    return {"preview_url": preview, "problems": problems + seen, "qa_notes": notes + ([note] if note else [])}


def build_preview(sess: Any, spec: CertSpec, name: str, pid: Optional[str], reuse_page: int = 0,
                  reuse_design: str = "", reuse_url: str = "", avoid_scene: str = "") -> dict:
    tpl_key, entry = pick_template(spec)
    from_pool = not spec.target_design_id or _uses_type_template(spec)
    sources: list[tuple[str, int]] = []
    mix_notes: list[str] = []
    if from_pool and not reuse_page and not reuse_design:
        sources = reserve_look(spec, entry)
    if spec.target_design_id:
        design_id = spec.target_design_id
        if not from_pool:
            sources = [(design_id, 1)]
        if reuse_page:  # the page from the expired draft is still there; do not add another one
            target_page = reuse_page
        else:
            target_page, used = _first_that_opens(
                sources, lambda src, p: _append_template_page(sess, design_id, pid, source_id=src, base_page=p))
            if from_pool:
                _remember_look(spec, used)
        edit_url = f"https://www.canva.com/design/{design_id}/edit"
    elif reuse_design:  # the draft expired but its copy is still in Canva; do not make a second one
        design_id, edit_url, target_page = reuse_design, reuse_url, 1
    else:
        fast = None if spec.pictures else _try_autofill(sess, entry, spec, name, pid)
        if fast:
            fast.update(template_key=tpl_key, page=1)
            return fast
        if spec.pictures.get("person"):  # our own person stands in a layout with room for the text
            sources = [PICTURE_BASE[spec.cert_type]]
        (design_id, edit_url), used = _first_that_opens(sources, lambda src, p: _open_copy(sess, src, p, pid))
        _remember_look(spec, used)
        if spec.pictures:
            try:
                place_pictures(sess, design_id, spec.pictures, pid)
            except Exception as err:
                print(f"[cert] could not use the new pictures: {err}", flush=True)
                spec.pictures, spec.look_id = {}, ""
                out = build_preview(sess, spec, name, pid, avoid_scene=avoid_scene)
                out["look"] += f"; the new pictures could not be placed ({str(err)[:120]})"
                return out
        if spec.pictures.get("back"):
            spec.scene_id = ""
        elif (MIX_DESIGNS or spec.back_colour) and from_pool and spec.look_id:
            design_id, edit_url, mix_notes = make_new_design(sess, design_id, edit_url, spec, pid, avoid=avoid_scene)
        if used[0] != entry["design_id"]:
            entry = {k: v for k, v in entry.items() if k not in ("name_hint", "name_locator_id")}
        target_page = 1
    txn, els, _, read_data = _open_transaction(sess, design_id, pid, page_index=target_page)
    size = page_size(read_data, target_page)
    entry = {**entry, "width": size[0], "height": size[1]}
    name_loc = "PBg9BY0L1NTSkr49-LBxdrGk9znvRVLjf" if spec.target_design_id else entry.get("name_locator_id", "")
    roles = assign_roles(els, "" if spec.target_design_id else entry.get("name_hint", ""), name_loc)
    footer = "" if roles.get("vision") and roles.get("website") else " (this design has no website or Vision line; add it in Canva)"
    text_ops, notes = plan_text_ops(roles, spec, name, design_title(spec, name))
    notes += apply_edits(sess, txn, text_ops, plan_theme_ops(spec, roles), pid, page_index=target_page)
    done = finish_draft(sess, design_id, txn, roles, spec, entry, name, target_page, pid)
    edit_url = _edit_url(read_data) or edit_url
    items = items_line(page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=target_page), target_page), *size, spec.pictures, roles["name"].locator_id if roles.get("name") else "")
    return {"design_id": design_id, "transaction_id": txn, "items": items, "preview_url": done["preview_url"], "design_url": edit_url,
            "template_key": tpl_key, "page": target_page, "target_design_id": spec.target_design_id,
            "name_box": name_box(roles, size), "size": list(size), "look": "; ".join([look_reason(spec) + footer, *mix_notes, *([spec.about_note] if spec.about_note else [])]), "name_locator": roles["name"].locator_id, "name_font": roles["name"].font_size, "problems": done["problems"],
            "notes": notes + done["qa_notes"], "autofill": False}


def _edit_url(data: Any) -> str:
    url = find_key(data, ("edit_url", "editUrl"), lambda v: v.startswith("https://"))
    return url or next((u for u in find_urls(data) if "/edit" in u), "")


def revise_preview(sess: Any, job: dict, spec: CertSpec, pid: Optional[str]) -> dict:
    """Re-plan edits against the current draft (same transaction); fall back to a fresh copy if it expired."""
    name = spec.names[0] if spec.names else " "
    old = CertSpec.from_dict(job.get("spec"))
    page = int(job.get("page") or 1) if job.get("target_design_id") else 1
    if same_look(spec, old):
        spec.look_id, spec.scene_id = old.look_id, old.scene_id  # changing a name or date keeps the design
    switch_look = not same_look(spec, old) and (not spec.target_design_id or _uses_type_template(spec))
    if (job.get("autofill") or not job.get("transaction_id") or spec.variant != old.variant
            or spec.cert_type != old.cert_type or switch_look):
        if job.get("transaction_id"):
            _cancel_txn(sess, job["transaction_id"])
        return build_preview(sess, spec, name, pid)
    try:
        cur = _read_txn(sess, job["design_id"], job["transaction_id"], ["design_content"], page_index=page)
    except CanvaError:
        return build_preview(sess, spec, name, pid, reuse_page=page if job.get("target_design_id") else 0)
    _, entry = pick_template(spec)
    els, _ = collect_elements(cur)
    if not els:
        return build_preview(sess, spec, name, pid, reuse_page=page if job.get("target_design_id") else 0)
    roles = assign_roles(els, old.names[0] if old.names else entry.get("name_hint", ""), entry.get("name_locator_id", ""))
    base_font = float(job.get("name_font") or 0)
    text_ops, notes = plan_text_ops(roles, spec, name, design_title(spec, name), base_font)
    theme_ops = plan_theme_ops(spec, roles) if spec.theme != old.theme else []
    notes += apply_edits(sess, job["transaction_id"], text_ops, theme_ops, pid, page_index=page)
    if job.get("size"):
        entry = {**entry, "width": job["size"][0], "height": job["size"][1]}
    done = finish_draft(sess, job["design_id"], job["transaction_id"], roles, spec, entry, name, page, pid)
    kept = ("design_id", "transaction_id", "design_url", "template_key", "page", "target_design_id", "name_box", "name_locator", "name_font", "size", "look")
    return {**{k: job.get(k) for k in kept}, "preview_url": done["preview_url"], "problems": done["problems"],
            "notes": notes + done["qa_notes"], "autofill": False}


def _cancel_txn(sess: Any, txn: str) -> None:
    try:
        sess.call("edit-design", {"transaction_id": txn, "finalize": "cancel", "user_intent": "Discard certificate draft"})
    except Exception:
        pass


def _commit(sess: Any, txn: str, pid: Optional[str]) -> None:
    _progress(pid, "Saving certificate in Canva", "", "edit")
    args = {"transaction_id": txn, "finalize": "commit", "user_intent": "Save the approved certificate"}
    try:
        call(sess, "edit-design", args)
    except CanvaError as err:
        if "warning" not in str(err).lower():
            raise
        # Canva counts a picture behind the text as an "overlap". Our own checks have already looked at the text.
        call(sess, "edit-design", {**args, "commit_despite_warnings": True})


def _move_to_folder(sess: Any, design_id: str, folder_id: str, pid: Optional[str]) -> Optional[str]:
    """Move a newly created Canva design into the requested folder. Returns a warning note on failure."""
    if not folder_id or not design_id:
        return None
    _progress(pid, "Moving certificate to folder", folder_id, "edit")
    try:
        call(sess, "move-item-to-folder", {
            "item_id": design_id,
            "to_folder_id": folder_id,
            "user_intent": f"Move certificate {design_id} into folder {folder_id}",
        })
        return None
    except Exception as err:
        print(f"[cert] move-item-to-folder failed for {design_id} -> {folder_id}: {err}", flush=True)
        return f"The certificate was saved, but moving it to folder {folder_id} failed ({str(err)[:120]})."


PNG_EXPORT_SIZE = (3600, 2448)  # 3x the 1200x816 page, so printed text and the logo stay sharp


EXPORT_WAITS = (0, 3, 8)


def export_size(size: Any) -> dict:
    """3x the design's own size, so a 1056x816 design is not stretched."""
    return {"width": round(size[0] * 3), "height": round(size[1] * 3)} if size else {}


def _export(
    sess: Any,
    design_id: str,
    fmt: str,
    pid: Optional[str],
    pages: Optional[list[int]] = None,
    width: Optional[int] = None,
    height: Optional[int] = None,
) -> list[str]:
    _progress(pid, "Exporting certificate", fmt.upper(), "run")
    base = {"design_id": design_id, "user_intent": "Download the approved certificate"}
    errors: list[str] = []
    extra_pages: dict[str, Any] = {"pages": pages} if pages else {}
    extra_dim: dict[str, Any] = (
        {"width": int(width or PNG_EXPORT_SIZE[0]), "height": int(height or PNG_EXPORT_SIZE[1])} if fmt == "png" else {}
    )
    attempts = [
        {"type": fmt, "export_quality": "pro", **extra_pages, **extra_dim},
        {"type": fmt, **extra_pages, **extra_dim},
        {"type": fmt, **extra_pages},
    ]
    for wait, f in [(w, f) for w in EXPORT_WAITS for f in (attempts if w == EXPORT_WAITS[-1] else attempts[:2])]:
        if f is attempts[0] and wait:
            time.sleep(wait)  # right after saving Canva is sometimes not ready yet
        try:
            data = call(sess, "export-design", {**base, "format": f})
            urls = [u for u in find_urls(data) if "canva.com/design" not in u and "/d/" not in u]
            if urls:
                if extra_dim and "width" not in f:
                    print(f"[cert] Canva refused {extra_dim}; {design_id} was exported at normal size and may look blurry", flush=True)
                return urls
            errors.append(f"no URL in {str(data)[:120]}")
        except CanvaError as err:
            errors.append(str(err)[:160])
    print(f"[cert] export failed for {design_id}: {errors}", flush=True)
    return []


def _make_for_name(connector: dict, source_id: str, source_name: str, spec: CertSpec, name: str, base_font: float = 0.0) -> dict:
    """Batch worker: copy the approved certificate, swap the name and title, commit, export."""
    with mcp_session(connector) as sess:
        new_id, edit_url = _open_copy(sess, source_id, None, None)
        txn, els, _, data = _open_transaction(sess, new_id, None)
        roles = assign_roles(els, source_name)
        if not roles.get("name"):
            raise CanvaError("name box not found in the approved certificate")
        # The approved copy already has the right art; only the name and the title differ per person.
        ops = [{"type": "update_title", "title": design_title(spec, name)},
               {"type": "replace_text", "locator_id": roles["name"].locator_id, "text": name},
               *name_fit_ops(roles["name"], roles.get("body"), name, base_font)]
        _edit(sess, txn, ops, None)
        _commit(sess, txn, None)
        if not spec.target_design_id and spec.target_folder_id:
            _move_to_folder(sess, new_id, spec.target_folder_id, None)
        urls = _export(sess, new_id, spec.output_format, None, **export_size(page_size(data)))
        return {"name": name, "design_id": new_id, "design_url": edit_url or _edit_url(data), "downloads": urls}


# ======================================================================= changes asked by the CST reviewer

# A request can have several lines: read all of them, up to the next line TE-Certificate writes itself.
FEEDBACK_RE = re.compile(r"^[ \t]*CST\s+Feedback\s*:\s*(.+?)\s*(?=^[ \t]*(?:Revise\s+Canva\s+Design\s+ID|Target\s+Canva\s+\w+\s+\w+)\s*:|\Z)", re.I | re.M | re.S)
REVISE_DESIGN_RE = re.compile(r"^\s*Revise\s+Canva\s+Design\s+ID\s*:\s*(D[A-Za-z0-9_-]{10})(?:\s*,\s*page\s+(\d+))?\s*$", re.I | re.M)

SCENE_ONLY_RE = re.compile(r"background|backdrop|\bbg\b|decorat", re.I)
PERSON_RE = re.compile(r"\b(person|people|photo|girl|boy|man|woman|lady|volunteer|design|template|look|everything)\b", re.I)
PARTS = ("title", "greeting", "name", "body", "closing", "website", "vision")
# Fonts a reviewer can ask for: name -> Canva's id for it (read from Canva on 23 Dec 2026).
FONTS = {
    "Verdana": "YAGzXTctYtQ,0", "Arial": "YAGyDvJ_4Ts,0", "Tahoma": "YAFcfipOFgg,0", "Georgia": "YAGzXkO0pEM,0",
    "Calibri": "YAFcfhdOoGk,0", "Cambria": "YAFcfgNlM2Y,0", "Garamond": "YAFcfhlhK9c,0", "Helvetica": "YAFcfuZZeUg,0",
    "Trebuchet": "YAFcfrglpVA,0", "Comic Sans": "YAFcfvtOAUY,1", "Open Sans": "YAFdJt8dAY0,1", "DM Sans": "YAD1aU3sLnI,0",
    "Poppins": "YAFdJjbTu24,1", "Montserrat": "YAFdtQi73Xs,0", "Lato": "YAFdJuFCnaw,0", "Nunito": "YAFdJoNRMmU,1",
    "Playfair Display": "YAFdJhem5V8,1", "Inter": "YAFdJvSyp_k,3", "Raleway": "YAFdJhmxbVQ,1", "Merriweather": "YACgEXvHxxs,0",
}
FONT_PARTS = tuple(p for p in PARTS if p != "name")  # the recipient's name is printed by TE-Certificate
PART_WORDS = {"title": r"title|heading|headline|thank you", "greeting": r"greeting|dear", "body": r"body|sentence|paragraph|event name|dates?",
              "closing": r"closing|efforts", "website": r"website|web ?site|url", "vision": r"vision"}
VISION_RE = re.compile(r"\b(?:change|replace|update|edit|make|correct|rewrite|set)\b[^\n]*?\bvision(?:\s+(?:line|text|statement|wording|sentence))?\s*"
                       r"(?:to\s+be|to|as|into|with)\s*[:\-]?\s*(?P<text>[^\n]+)", re.I)
NOT_WORDING = re.compile(r"\b(fonts?|colou?rs?|size|bigger|larger|smaller|bold|italic|left|right|up|down|" + "|".join(FONTS) + r")\b", re.I)


# One request can hold several wishes: "change X and make Y, but do not change Z". Cut only where a new wish starts.
WISH_CUT = re.compile(r"\s*(?:[\n.;]+|,|\bbut\b|\band\b|\balso\b|\bthen\b)\s*(?:(?:and|but|also|then|please|only|just)\s+)*"
                      r"(?=(?:change|make|use|set|replace|move|update|add|remove|keep|leave|put|show|do\s*n[o'’]?t|dont|never|(?:the\s+)?(?:background|person|font)\b[^,.;\n]*\b(?:should|must|to|in|same))\b)", re.I)
NOT_WANTED = re.compile(r"\b(?:do\s*n[o'’]?t|dont|never)\b|^\s*(?:only\s+|just\s+)?(?:keep|leave)\b|\b(?:stay|remain)s?\b|\bno\s+change", re.I)


def wishes(feedback: str) -> str:
    """The request without what must stay as it is ("do not change the background", "keep the same person")."""
    return "\n".join(w for w in WISH_CUT.split(feedback) if w.strip() and not NOT_WANTED.search(w))


def asked_fonts(feedback: str) -> dict[str, str]:
    """"Change the font to Verdana" -> every text part; "title font Georgia" -> only the title."""
    out: dict[str, str] = {}
    for line in re.split(r"[\n.;]+", wishes(feedback)):
        name = next((f for f in FONTS if re.search(rf"\b{f}\b", line, re.I)), "")
        if name and (re.search(r"\b(fonts?|typeface|typography|text|letters?|style)\b", line, re.I) or len(line.split()) <= 6):
            named = [p for p, rx in PART_WORDS.items() if re.search(rf"\b(?:{rx})\b", line, re.I)]
            out.update({p: name for p in named or FONT_PARTS})
    return out


def asked_vision(feedback: str, from_model: str = "") -> str:
    """The new Vision wording, in the reviewer's own words. A wording the model made up is not accepted."""
    hit = VISION_RE.search(wishes(feedback))
    text = hit.group("text") if hit and not NOT_WORDING.search(hit.group("text")) else ""
    if not text and from_model and _norm(from_model) in _norm(feedback):
        text = from_model
    text = re.sub(r"^\W*(?:our\s+)?(?:vision\s*:\s*)?", "", " ".join(text.split()), flags=re.I).strip(" .\"'“”‘’")
    return text[:1].upper() + text[1:120] if len(text.split()) >= 3 else ""


PEOPLE = [  # what a reviewer writes -> person on the design, most specific first
    (r"(?:girl|female)\s+(?:child|kid)|(?:little|small|young|school)\s*girl", ["child", "girl"]),
    (r"(?:boy|male)\s+(?:child|kid)|(?:little|small|young|school)\s*boy|boys?", ["boy"]),
    (r"child(?:ren)?|kids?|toddler", ["child"]), (r"girls?", ["girl"]),
    (r"wom[ae]n|lad(?:y|ies)|female", ["woman"]), (r"m[ae]n|gentlem[ae]n|male", ["man"]),
]
PEOPLE_RE = re.compile("|".join(rf"(?P<p{n}>\b(?:{rx})\b)" for n, (rx, _) in enumerate(PEOPLE)), re.I)
COLOUR_RE = re.compile(r"\b(" + "|".join(sorted(BACK_COLOURS, key=len, reverse=True)) + r")\b", re.I)
BACK_RE = re.compile(r"\b(back\s*ground|backdrop|bg)\b", re.I)


def _clauses(feedback: str) -> list[str]:
    return [c for c in re.split(r"[\n.;,]+|\band\b|\balso\b|\bthen\b", feedback, flags=re.I) if c.strip()]


def asked_person(feedback: str) -> list[str]:
    """"change the girl to child" -> ["child", "girl"]: the person AFTER "to" is wanted, the one before is on the design now."""
    for clause in _clauses(feedback):
        hits = [(m.start(), PEOPLE[int(m.lastgroup[1:])][1]) for m in PEOPLE_RE.finditer(clause)]
        if not hits or VISION_RE.search(clause):
            continue
        instead = re.search(r"\binstead\s+of\b", clause, re.I)
        to = re.search(r"\b(?:to|into|with|by|as)\b", clause, re.I)
        if instead:
            rest = PEOPLE_RE.sub("", clause[instead.end():])
            new = [t for at, t in hits if at < instead.start()] or ([hits[1][1]] if len(hits) > 1 and rest.strip() else [])
            was = [t for at, t in hits if at > instead.start() and t not in new]
        elif to and any(at > to.start() for at, _ in hits):
            new, was = [t for at, t in hits if at > to.start()], [t for at, t in hits if at < to.start()]
        elif re.search(r"\b(?:use|show|need|want|add|put|have|should|must|give|make)\b", clause, re.I) and not re.search(r"\b(?:remove|no|not|without|bigger|smaller|larger|move)\b", clause, re.I):
            new, was = [hits[-1][1]], []
        else:
            continue
        if new:
            girl_or_boy = [w for w in (was[0] if was else []) if w in ("girl", "boy")]
            return list(dict.fromkeys([*new[0], *(girl_or_boy if new[0] == ["child"] else [])]))
    return []


def asked_background(feedback: str) -> tuple[str, str]:
    """(colour, problem) for "make the background in purple colour"."""
    for clause in _clauses(feedback):
        if not BACK_RE.search(clause):
            continue
        to = re.search(r"\b(?:to|into|as|in|with)\b", clause, re.I)
        hits = list(COLOUR_RE.finditer(clause))
        after = [m for m in hits if to and m.start() > to.start()]
        if hits:
            return (after or hits)[0].group(1).lower(), ""
        if re.search(r"\b(black|navy|maroon)\b", clause, re.I):
            return "", "a dark background: the text on the certificate is black, so it could not be read"
    return "", ""


CHANGE_SCHEMA = {
    "type": "object",
    "properties": {
        "work_name": {"type": "string"}, "start_date": {"type": "string"}, "end_date": {"type": "string"},
        "word": {"type": "string", "enum": ["program", "event", "activity", ""]},
        "new_design": {"type": "boolean"}, "theme": {"type": "string"},
        "styles": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "part": {"type": "string", "enum": list(PARTS)}, "size_percent": {"type": "integer"}, "color": {"type": "string"},
                "move_right": {"type": "integer"}, "move_down": {"type": "integer"}},
            "required": ["part", "size_percent", "color", "move_right", "move_down"]}},
        "vision_text": {"type": "string"},
        "cannot_do": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["work_name", "start_date", "end_date", "word", "new_design", "theme", "styles", "vision_text", "cannot_do"],
}
CHANGE_SYSTEM = """A reviewer looked at a finished Team Everest certificate and asked for changes. Turn the request into JSON only.
Today is {today}. The certificate now says: {body}
Do only what the reviewer asked. Leave everything else empty, 0 or false.
- work_name, start_date, end_date (YYYY-MM-DD), word: the corrected value, only when the reviewer says that fact is wrong. For a new date range give both dates.
- styles: size, colour or position of one text part. Parts: "title" (Thank you for Volunteering / Certificate of Appreciation), "greeting" (dear),
  "name" (the recipient's name), "body" (the sentence with the event name and the dates; the event name is part of it), "closing" (We thank and appreciate your efforts),
  "website", "vision".
  size_percent: 115 = a little larger, 130 = much larger, 85 = smaller, 0 = no change. color: #RRGGBB, or empty for no change.
  move_right / move_down: pixels on a 1200 x 816 page, negative = left / up, a small move is 20.
- new_design: true only when the reviewer wants another background, picture, person or look. theme: the look they asked for in a few words.
- vision_text: the new wording of the Vision line at the bottom, copied exactly from the request. This is never the event name (work_name).
- Font names (Verdana, Arial ...) are handled separately: leave them out completely, also out of cannot_do.
- cannot_do: each request that none of the fields above can do (changing the logo or signature, fixed wording such as the title, adding new text or
  pictures, bold), in the reviewer's words. Also list a request here when it is unclear what they want.
Never drop a request silently: every request goes into a field or into cannot_do."""


def plan_changes(cfg: dict, feedback: str, body: str) -> tuple[dict, int, int]:
    """One small model call: the reviewer's words -> a fixed list of changes. Raises when the answer is unusable."""
    data, i_t, o_t = _llm_json(cfg, CHANGE_SYSTEM.format(today=date.today().isoformat(), body=body),
                               [{"role": "user", "content": f"Reviewer's request:\n{feedback}"}], CHANGE_SCHEMA)
    if not isinstance(data, dict) or not any(k in data for k in CHANGE_SCHEMA["properties"]):
        raise RuntimeError("the model did not return a list of changes")

    def num(v: Any, low: int, high: int) -> int:
        try:
            return max(low, min(high, int(v)))
        except (TypeError, ValueError):
            return 0

    cannot = [str(x).strip()[:160] for x in data.get("cannot_do") or [] if str(x).strip()]
    styles = []
    for s in data.get("styles") or []:
        if not isinstance(s, dict) or s.get("part") not in PARTS:
            continue
        size, color = num(s.get("size_percent"), 0, 160), str(s.get("color") or "").strip()
        item = {"part": s["part"], "size": max(60, size) if size and size != 100 else 0,
                "color": color.upper() if re.fullmatch(r"#[0-9a-fA-F]{6}", color) else "",
                "right": num(s.get("move_right"), -300, 300), "down": num(s.get("move_down"), -300, 300)}
        if item["part"] == "name" and (item["size"] or item["color"]):
            cannot.append("size or colour of the recipient's name (change it in the TE-Certificate designer, which prints the name)")
            item.update(size=0, color="")
        if item["size"] or item["color"] or item["right"] or item["down"]:
            styles.append(item)
    facts = {}
    for key in ("start_date", "end_date"):
        raw = str(data.get(key) or "").strip()
        if raw and not parse_date(raw):
            cannot.append(f"the date “{raw}”, which I could not read")
        elif raw:
            facts[key] = parse_date(raw).isoformat()
    if str(data.get("work_name") or "").strip():
        facts["work_name"] = str(data["work_name"]).strip()[:120]
    if data.get("word") in ("program", "event", "activity"):
        facts["word"] = data["word"]
    fonts, vision = asked_fonts(feedback), asked_vision(feedback, str(data.get("vision_text") or ""))
    if vision and facts.get("work_name") and (_norm(facts["work_name"]) in _norm(vision) or _norm(vision) in _norm(facts["work_name"])):
        facts.pop("work_name")  # a small model sometimes takes the Vision wording for the event name
    handled = [f.lower() for f in set(fonts.values())] + ([vision.lower(), "vision"] if vision else [])
    cannot = [c for c in cannot if not any(h in _norm(c) for h in handled)]
    if not fonts and re.search(r"\bfonts?\s+(?:to|as|into)\s+(?!be\b)\w+", feedback, re.I) and not styles:
        cannot = [c for c in cannot if "font" not in c.lower()] + [f"the font: I can use {', '.join(FONTS)}"]
    who, (back, back_problem) = asked_person(wishes(feedback)), asked_background(wishes(feedback))
    if back_problem:
        cannot = [c for c in cannot if not BACK_RE.search(c)] + [back_problem]
    if who or back:  # read from the reviewer's own words, so what the model guessed about them is dropped
        data["theme"], data["new_design"] = "", True
        cannot = [c for c in cannot if not ((back and BACK_RE.search(c)) or (who and PEOPLE_RE.search(c)))]
    if back and not any(COLOUR_RE.search(c) and not BACK_RE.search(c) for c in _clauses(feedback)):
        styles = [x for x in ({**x, "color": ""} for x in styles) if x["size"] or x["right"] or x["down"]]  # the colour was for the background
    return {"facts": facts, "fonts": fonts, "vision": vision, "who": who, "back": back, "styles": styles, "new_design": data.get("new_design") is True,
            "theme": str(data.get("theme") or "").strip()[:80], "cannot": cannot}, i_t, o_t


def _saved_roles(els: list[El], name_loc: str) -> dict[str, El]:
    """Roles on a certificate we saved: its name box is blank, so find it by its stored id or its place on the page."""
    roles = assign_roles(els)
    texts = [e for e in els if e.kind == "text"]
    taken = {e.locator_id for r, e in roles.items() if r != "name"}
    hit = next((e for e in texts if name_loc and e.locator_id == name_loc), None)
    if not hit and roles.get("greeting") and roles.get("body"):
        top, bottom = roles["greeting"].top, roles["body"].top
        hit = next((e for e in texts if not e.text.strip() and e.locator_id not in taken and top < e.top < bottom), None)
    if hit:
        roles["name"] = hit
    return roles


def _style_ops(el: El, st: dict, share: float, page_w: float = 1200.0) -> list[dict]:
    ops: list[dict] = []
    if st["size"] and el.font_size:
        ops.append({"type": "format_text", "locator_id": el.locator_id,
                    "formatting": {"font_size": max(1, round(el.font_size * (1 + (st["size"] / 100 - 1) * share)))}})
    left, wider = el.left, 0.0
    if ops and st["size"] > 100 and st["part"] not in ("body", "name") and el.width:
        # one-line texts fill their box, so give the bigger text a wider box around the same centre
        wider = round(min(page_w - 40, max(el.width, el.width * (1 + (st["size"] / 100 - 1) * share))), 1)
        left = max(20.0, min(el.left - (wider - el.width) / 2, page_w - 20 - wider))
        ops.insert(0, {"type": "resize_element", "locator_id": el.locator_id, "width": wider})
    if wider or st["right"] or st["down"]:
        ops.append({"type": "position_element", "locator_id": el.locator_id,
                    "left": round(left + st["right"] * share, 1), "top": round(el.top + st["down"] * share, 1)})
    return ops


def _apply_styles(sess: Any, design_id: str, txn: str, page: int, roles: dict[str, El], styles: list[dict],
                  w: float, h: float, pid: Optional[str]) -> tuple[list[str], list[str], dict[str, El]]:
    """Apply each style change. When it makes texts collide, use less of it; when even a little collides, undo it."""
    done, refused = [], []

    def read() -> dict[str, El]:
        now = {e.locator_id: e for e in collect_elements(_read_txn(sess, design_id, txn, ["design_content"], page_index=page))[0]}
        return {r: now.get(e.locator_id, e) for r, e in roles.items()}

    def label(st: dict, share: float) -> str:
        bits = []
        if st["size"]:
            bits.append(f"{abs(round((st['size'] - 100) * share))}% {'larger' if st['size'] > 100 else 'smaller'}")
        if st["right"] or st["down"]:
            bits.append("moved")
        return f"{shown(st)} ({', '.join(bits)})"

    def shown(st: dict) -> str:
        return "sentence" if st["part"] == "body" else st["part"]

    roles = read()
    for st in styles:
        el = roles.get(st["part"])
        if not el or not (st["color"] or _style_ops(el, st, 1.0)):
            refused.append(f"{shown(st)}: this text was not found on the design")
            continue
        if st["color"]:  # a colour never needs more room
            _edit(sess, txn, [{"type": "format_text", "locator_id": el.locator_id, "formatting": {"color": st["color"]}}], pid, page_index=page)
            done.append(f"{shown(st)} (colour {st['color']})")
        if not _style_ops(el, st, 1.0):
            continue
        before = set(layout_problems(_with_blank(roles), w, h))
        for share in (1.0, 0.66, 0.33):
            _edit(sess, txn, _style_ops(el, st, share, w), pid, page_index=page)
            now = read()
            if not set(layout_problems(_with_blank(now), w, h)) - before:
                roles = now
                done.append(label(st, share))
                break
        else:  # put it back
            undo: list[dict] = []
            if st["size"] and el.font_size:
                undo.append({"type": "format_text", "locator_id": el.locator_id, "formatting": {"font_size": max(1, round(el.font_size))}})
                if el.width:
                    undo.append({"type": "resize_element", "locator_id": el.locator_id, "width": el.width})
            if el.width or st["right"] or st["down"]:
                undo.append({"type": "position_element", "locator_id": el.locator_id, "left": el.left, "top": el.top})
            _edit(sess, txn, undo, pid, page_index=page)
            roles = read()
            refused.append(f"{label(st, 1.0)}: there is no room, it would run into other text or off the page")
    return done, refused, roles


def _format_ways() -> list[tuple[str, Any]]:
    """Two kinds of Canva tool: one takes operations (whole-number sizes), the other takes code."""
    def ops(changes: dict) -> dict:
        return {"operations": [
            {"type": "format_text", "locator_id": loc, "formatting": {**({"font_ref": c["font"]} if c.get("font") else {}), **({"font_size": round(c["size"])} if c.get("size") else {})}}
            for loc, c in changes.items()]}

    def code(changes: dict) -> dict:
        calls = [{"locator_id": loc, **({"font_ref": c["font"]} if c.get("font") else {}), **({"font_size": c["size"]} if c.get("size") else {})} for loc, c in changes.items()]
        return {"code": f"return {json.dumps(calls)}.map(c => format_text(c));"}

    return [("edit-design", ops), ("edit-design-v2", code)]


def can_change_fonts(sess: Any) -> bool:
    """False when Canva's own tool list says there is no font setting, so nothing is tried in vain."""
    schema = json.dumps(_tool_schema(sess, "edit-design")).lower()
    return schema == "{}" or "font_ref" in schema or "font_family" in schema or bool(_tool_schema(sess, "edit-design-v2"))


_format_way: list[int] = []  # the way that worked last time


def _set_format(sess: Any, design_id: str, txn: str, page: int, changes: dict[str, dict], pid: Optional[str]) -> dict[str, El]:
    """Set font and/or size of several texts. Returns the page's elements when Canva really applied it, else {}."""
    ways = _format_ways()
    _progress(pid, "Changing the font", f"{len(changes)} text(s)", "edit")
    for n in [*_format_way, *(i for i in range(len(ways)) if i not in _format_way)]:
        tool, build = ways[n]
        try:
            call(sess, tool, {"transaction_id": txn, "page_index": page, "finalize": "keep_open", **build(changes), "user_intent": "Change the font the reviewer asked for"})
        except Exception as err:
            print(f"[cert] font change, way {n + 1} not accepted: {str(err)[:160]}", flush=True)
            continue
        now = {e.locator_id: e for e in collect_elements(_read_txn(sess, design_id, txn, ["design_content"], page_index=page))[0]}
        if all((not c.get("font") or now[loc].font_ref == c["font"]) and (not c.get("size") or abs(now[loc].font_size - c["size"]) < 0.6)
               for loc, c in changes.items() if loc in now):
            _format_way[:] = [n]
            return now
        print(f"[cert] font change, way {n + 1} was accepted but changed nothing", flush=True)
    return {}


def _apply_fonts(sess: Any, design_id: str, txn: str, page: int, roles: dict[str, El], fonts: dict[str, str],
                 w: float, h: float, pid: Optional[str]) -> tuple[list[str], list[str], dict[str, El]]:
    """Change fonts, then make a text a little smaller when the new font is wider. A text that still does not fit gets its old font back."""
    def by_role(now: dict[str, El]) -> dict[str, El]:
        return {r: now.get(e.locator_id, e) for r, e in roles.items()}

    now = {e.locator_id: e for e in collect_elements(_read_txn(sess, design_id, txn, ["design_content"], page_index=page))[0]}
    first = by_role(now)
    todo = {p: f for p, f in fonts.items() if first.get(p) and first[p].text.strip() and first[p].font_ref != FONTS[f]}
    names = ", ".join(sorted(set(fonts.values())))
    if not todo:
        return [], [f"font {names}: these texts already use it, or are not on this design"], first
    by_hand = f"font {names}: Canva's tool for Loomi cannot change fonts. Do it in Canva: select the texts (not the signature block) and choose {names}"
    if not can_change_fonts(sess):
        return [], [by_hand], first
    now = _set_format(sess, design_id, txn, page, {first[p].locator_id: {"font": FONTS[f]} for p, f in todo.items()}, pid)
    if not now:
        return [], [by_hand], first
    cur, known = by_role(now), set(layout_problems(_with_blank(first), w, h))

    def too_big() -> list[str]:
        clash = " ".join(set(layout_problems(_with_blank(cur), w, h)) - known)
        return [p for p in todo if cur[p].height > first[p].height * 1.12 or re.search(rf"\b{p}\b", clash)]

    size = {p: first[p].font_size for p in todo}
    while True:
        small = [p for p in too_big() if first[p].font_size and size[p] * 0.92 >= first[p].font_size * 0.6]
        if not small:
            break
        size.update({p: round(size[p] * 0.92, 1) for p in small})
        now = _set_format(sess, design_id, txn, page, {first[p].locator_id: {"size": size[p]} for p in small}, pid)
        if not now:
            break
        cur = by_role(now)
    undo = too_big()
    if undo:
        if any(not first[p].font_ref for p in undo):
            raise CanvaError(f"the {undo[0]} text does not fit in {names}")  # mixed fonts cannot be put back; nothing is saved
        now = _set_format(sess, design_id, txn, page, {first[p].locator_id: {"font": first[p].font_ref, "size": round(first[p].font_size, 2)} for p in undo}, pid)
        if not now:
            raise CanvaError("the old font could not be put back")
        cur = by_role(now)
    good = [p for p in todo if p not in undo]
    show = lambda ps: ", ".join("sentence" if p == "body" else p for p in ps)
    done = [f"font {f} ({show([p for p in good if todo[p] == f])})" for f in dict.fromkeys(todo[p] for p in good)]
    return done, ([f"font of the {show(undo)}: there is no room for {names}"] if undo else []), cur


def _with_blank(roles: dict[str, El]) -> dict[str, El]:
    """The blank name box still needs its space, because the name is printed there later."""
    n = roles.get("name")
    if not n or n.text.strip():
        return roles
    return {**roles, "name": El(**{**asdict(n), "text": "Name"})}


# ---- pins: CST clicks on one item of the certificate and writes what to change there. Only that item changes.
_PIN_HEAD = r"\d{1,2}\.\s*\[[^\]\n]{1,80}? at \d{1,3}%"
PIN_RE = re.compile(r"(?:^|(?<=\s))\d{1,2}\.\s*\[([^\]\n]{1,80}?) at (\d{1,3})%\s*,\s*(\d{1,3})%[^\]\n]*\]([^\n]*?)(?=\s+" + _PIN_HEAD + r"|\n|\Z)", re.I)
TEXT_NAMES = {"title": "Title", "greeting": "Greeting", "name": "Recipient name", "body": "Event sentence", "closing": "Closing line", "website": "Website", "vision": "Vision line"}
FIXED = {"signature": "Signature", "logo": "Everest logo"}
REMOVE_RE = re.compile(r"^\W*(?:please\s+|pls\s+|just\s+)*(?:remove|delete|hide|take\s+(?:it|this|that)\s+(?:away|out|off)|not\s+needed|no\s+need)\b(?!.*\b(?:and|with|then|instead|replace|add|put)\b)", re.I)
ITEM_SYSTEM = """A reviewer clicked on single items of a finished certificate and wrote what to change. Return JSON only, one entry for each number.
- action: "replace" = the item must become something else or look different; "remove" = take it away; "adjust" = only its size or place;
  "unclear" = you cannot tell what they want.
- object: for "replace", what must be there now, as a plain noun of 1 to 4 words with its colour or look when they say one, for example "small red kite".
  When they only want the same item in another look, use the item's own name with that look. Otherwise empty.
- size_percent: 125 = bigger, 150 = much bigger, 80 = smaller, 0 = no change.
- move_right / move_down: pixels on a 1200 x 816 page, negative = left / up, a small move is 30, 0 = no change.
Never add anything they did not ask for."""
ITEM_SCHEMA = {"type": "object", "required": ["items"], "properties": {"items": {"type": "array", "items": {
    "type": "object", "required": ["n", "action", "object", "size_percent", "move_right", "move_down"],
    "properties": {"n": {"type": "integer"}, "action": {"type": "string", "enum": ["replace", "remove", "adjust", "unclear"]}, "object": {"type": "string"},
                   "size_percent": {"type": "integer"}, "move_right": {"type": "integer"}, "move_down": {"type": "integer"}}}}}}


def split_pins(feedback: str) -> tuple[list[dict], str]:
    """The pins, and what the reviewer wrote besides them."""
    pins = [{"n": i, "label": m[1].strip(), "x": int(m[2]), "y": int(m[3]), "note": re.sub(r"^\s*please review/adjust this area\s*$", "", m[4], flags=re.I).strip()}
            for i, m in enumerate(PIN_RE.finditer(feedback), 1)]
    rest = re.sub(r"^\s*Pinned changes:\s*", "", PIN_RE.sub("", feedback), flags=re.I).strip() if pins else feedback
    return pins, rest


def _region(x: float, y: float) -> str:
    v, h = "top" if y < 33 else "bottom" if y > 67 else "middle", "left" if x < 33 else "right" if x > 67 else "center"
    return "center" if (v, h) == ("middle", "center") else f"{v} {h}"


def page_items(node: dict, w: float, h: float, pictures: dict, name_loc: str = "") -> list[dict]:
    """Every item a reviewer can point at: {kind, label, key, asset, ids, box, boxes}. The background is not in the list."""
    flat = [x for e in node["elements"] for x in _inside(e)]
    parts = page_parts(node, w, h)
    ours = {p.get("asset"): k for k, p in pictures.items() if k.startswith("thing")}
    roles = {e.locator_id: r for r, e in _saved_roles(collect_elements({"design_content": {"pages": [node]}})[0], name_loc).items()}
    out: list[dict] = []

    def add(kind: str, label: str, els: list[dict], key: str = "") -> None:
        boxes = [_box(e) for e in els]
        out.append({"kind": kind, "label": label, "key": key, "asset": _picture(els[0]).get("mediaId") or "", "ids": [e["locator_id"] for e in els], "boxes": boxes,
                    "box": (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))})

    seen: set[str] = set()
    area = lambda e: (_box(e)[2] - _box(e)[0]) * (_box(e)[3] - _box(e)[1])
    for e in sorted((x for x in flat if _picture(x).get("mediaId") in ours), key=area, reverse=True):
        asset = _picture(e)["mediaId"]
        name = (pictures[ours[asset]].get("label") or "decoration").capitalize()
        add("thing", f"{name} (small)" if asset in seen else name, [e], ours[asset])
        seen.add(asset)
        parts["decor"] = [d for d in parts["decor"] if d is not e]
    for e in parts["people"]:
        add("person", "Person", [e], "person" if _picture(e).get("mediaId") == (pictures.get("person") or {}).get("asset") else "")
    sign: list[dict] = []
    for e in (x for t in parts["text"] for x in _inside(t)):
        words, asset = "".join(_strings_under({"textRegions": e.get("textRegions")})), _picture(e).get("mediaId")
        role = roles.get(e["locator_id"], "")
        if asset in ours or e.get("type") == "group":
            continue
        if asset == "MADZPE2HLnE":
            add("logo", FIXED["logo"], [e])
        elif role in TEXT_NAMES:
            add(role, TEXT_NAMES[role], [e])
        elif role == "sign":
            add("sign", "Words on the card", [e])
        elif asset or SIGNATURE_TEXT.search(words):
            sign.append(e)
    if sign:
        low, high = min(_box(e)[1] for e in sign), max(_box(e)[3] for e in sign)
        left, right = min(_box(e)[0] for e in sign), max(_box(e)[2] for e in sign)
        sign += [e for e in flat if e.get("type") in ("shape", "line") and e not in sign and low < _box(e)[1] < high and _box(e)[0] >= left - 5 and _box(e)[2] <= right + 5]
        add("signature", FIXED["signature"], sign)
    decor = [e for e in parts["decor"] if area(e) < 0.3 * w * h and _box(e)[2] > 0 and _box(e)[0] < w]
    for e in decor:
        b = _box(e)
        add("decor", f"Decoration, {_region((b[0] + b[2]) / 2 / w * 100, (b[1] + b[3]) / 2 / h * 100)}", [e])
    used: dict[str, int] = {}
    for it in out:  # two items never have the same name
        used[it["label"]] = used.get(it["label"], 0) + 1
        if used[it["label"]] > 1:
            it["label"] += f" {used[it['label']]}"
    return out


def find_item(items: list[dict], pin: dict, w: float, h: float) -> Optional[dict]:
    """The item under the pin. The name chosen in the list wins, then the smallest item at that place."""
    named = [i for i in items if i["label"].lower() == pin["label"].lower()]
    if len(named) == 1:
        return named[0]
    if re.search(r"background|colou?rs", pin["label"], re.I):
        return None
    x, y = pin["x"] / 100 * w, pin["y"] / 100 * h
    under = [i for i in items if any(b[0] - 8 <= x <= b[2] + 8 and b[1] - 8 <= y <= b[3] + 8 for b in i["boxes"])]
    return min(under, key=lambda i: (i["box"][2] - i["box"][0]) * (i["box"][3] - i["box"][1]), default=None)


def items_line(node: dict, w: float, h: float, pictures: dict, name_loc: str = "") -> list[dict]:
    """What TE-Certificate needs to show the names on the pins: places in percent of the page."""
    try:
        return [{"label": i["label"], "left": round(max(0.0, i["box"][0]) / w * 100, 1), "top": round(max(0.0, i["box"][1]) / h * 100, 1),
                 "width": round((min(w, i["box"][2]) - max(0.0, i["box"][0])) / w * 100, 1), "height": round((min(h, i["box"][3]) - max(0.0, i["box"][1])) / h * 100, 1)}
                for i in page_items(node, w, h, pictures, name_loc)]
    except Exception as err:  # only for showing names, so it never stops a certificate
        print(f"[cert] could not list the items: {err}", flush=True)
        return []


def plan_items(cfg: dict, todo: list[dict]) -> tuple[list[str], int, int]:
    """Read each note: fills in action, object, size, right, down. Returns what cannot be done."""
    ask = [t for t in todo if not REMOVE_RE.search(t["note"])]
    for t in todo:
        t.update(action="remove", object="", size=0, right=0, down=0)
    i_t = o_t = 0
    if ask:
        lines = "\n".join(f"{t['n']}. {t['item']['label']}: {t['note']}" for t in ask)
        data, i_t, o_t = _llm_json(cfg, ITEM_SYSTEM, [{"role": "user", "content": lines}], ITEM_SCHEMA)
        got = {d.get("n"): d for d in data.get("items") or [] if isinstance(d, dict)}

        def num(v: Any, low: int, high: int) -> int:
            return max(low, min(high, int(v))) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0

        for t in ask:
            d = got.get(t["n"]) or {}
            size = num(d.get("size_percent"), 0, 220)
            t.update(action=d.get("action") if d.get("action") in ("replace", "remove", "adjust") else "unclear", object=str(d.get("object") or ""),
                     size=max(40, size) if size and size != 100 else 0, right=num(d.get("move_right"), -900, 900), down=num(d.get("move_down"), -600, 600))
    cannot, keep = [], []
    for t in todo:
        kind, name = t["item"]["kind"], t["item"]["label"]
        if t["action"] == "adjust" and not (t["size"] or t["right"] or t["down"]):
            t["action"] = "unclear"
        why = ""
        if t["action"] == "unclear":
            why = f"I did not understand “{t['note'][:80]}”"
        elif kind in FIXED and t["action"] != "adjust":
            why = "it is fixed on every certificate; I can only move it or change its size"
        elif kind == "person" and t["action"] == "remove":
            why = "a certificate always shows a person"
        elif t["action"] == "replace" and kind != "person":
            t["object"] = picture_service.good_thing(t["object"])
            if not t["item"]["asset"]:
                why = "this shape cannot become a picture; I can remove, move or resize it"
            elif not t["object"]:
                why = f"I cannot make a picture of “{t['note'][:80]}”"
        if why:
            cannot.append(f"{name}: {why}")
        else:
            keep.append(t)
    todo[:] = keep
    return cannot, i_t, o_t


def _my_turn(make: Any) -> Any:
    """One certificate at a time makes pictures: in a long job, wait for our turn."""
    until = time.time() + (PICTURE_WAIT_SECONDS if getattr(_long, "on", False) else 0)
    while True:
        try:
            return make()
        except RuntimeError as err:
            if "being made right now" not in str(err) or time.time() >= until:
                raise
            _live(note="Another certificate is making its pictures. This one is next.")
            time.sleep(5)
            _live(note="")


def make_item_pictures(cfg: dict, spec: CertSpec, todo: list[dict]) -> tuple[list[str], dict, int, int]:
    """New pictures for the items that must become something else. Items without a good picture are taken out of `todo`."""
    want = [t for t in todo if t["action"] == "replace"]
    if not want:
        return [], {}, 0, 0
    things, person = [t for t in want if t["item"]["kind"] != "person"][:3], next((t for t in want if t["item"]["kind"] == "person"), None)
    i_t = o_t = 0
    try:
        if not picture_service.ENABLED:
            raise RuntimeError("new pictures are switched off")
        title = f"{event_words(spec).strip(' |')} | {spec.program}".strip(" |")
        brief = {"who": "", "person": "", "clothes": "", "worn": "", "words": [title.split(" | ")[0].split()[0].lower()] if title else ["x"], "colours": []}
        if person:
            _live("theme")
            about = f"{spec.about} IMPORTANT: a reviewer looked at the finished picture of the person and wrote: \"{person['note'][:200]}\". The new person must be exactly so.".strip()
            brief, i_t, o_t = picture_service.plan(lambda system, msgs, schema: _llm_json(cfg, system, msgs, schema), title, about, spec.cert_type)
        words = next((json.loads(w) for w in [picture_service.words_of(spec.pictures)] if w), brief["words"])
        brief = {**brief, "words": words, "things": [t["object"] for t in things]}
        ratio = lambda t: round((t["item"]["boxes"][0][2] - t["item"]["boxes"][0][0]) / max(1.0, t["item"]["boxes"][0][3] - t["item"]["boxes"][0][1]), 4)
        shapes = {**({"person": ratio(person)} if person else {}), **{f"thing{n}": ratio(t) for n, t in enumerate(things)}}
        _live("picture")
        only = (*(["person"] if person else []), *(["things"] if things else []))
        made = _my_turn(lambda: picture_service.make(brief, spec.work_name, spec.cert_type, only=only, shapes=shapes))
    except Exception as err:
        print(f"[cert] no picture for the pin: {err}", flush=True)
        todo[:] = [t for t in todo if t["action"] != "replace"]
        return [f"{t['item']['label']}: the new picture could not be made ({str(err)[:140]})" for t in want], {}, i_t, o_t
    cannot = []
    for t in want:
        key = "person" if t is person else f"thing{things.index(t)}" if t in things else ""
        if made.get(key):
            t["made"] = {**made[key], "label": t["object"] if key != "person" else ""}
        else:
            cannot.append(f"{t['item']['label']}: no picture was good enough, please ask again")
            todo.remove(t)
    return cannot, brief, i_t, o_t


def _item_box(item: dict, t: dict, share: float, w: float, h: float) -> tuple:
    """The new place of an item: resized around its middle (a person stays on the bottom edge), and never off the page."""
    x0, y0, x1, y1 = item["boxes"][0] if t["size"] else item["box"]
    k = 1 + (t["size"] / 100 - 1) * share if t["size"] else 1.0
    nw, nh = (x1 - x0) * k, (y1 - y0) * k
    cx, cy = (x0 + x1) / 2 + t["right"] * share, (y0 + y1) / 2 + t["down"] * share
    left, top = cx - nw / 2, y1 - nh if item["kind"] == "person" else cy - nh / 2
    return max(0.0, min(left, w - nw)), max(0.0, min(top, h - nh)), nw, nh


def change_items(sess: Any, spec: CertSpec, design_id: str, page: int, name_loc: str, todo: list[dict], pid: Optional[str]) -> tuple[list[str], list[str], str, list[dict]]:
    """Change only the pinned items in our own saved design: (changed, not changed, open transaction, item list). The caller saves or cancels it."""
    changed, cannot, left = [], [], list(todo)
    while True:  # when Canva refuses one item, start again without it, so nothing half-done stays
        txn, _, _, data = _open_transaction(sess, design_id, pid, page_index=page)
        w, h = page_size(data, page)
        changed = []
        failed = None

        def items() -> list[dict]:
            return page_items(page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=page), page), w, h, spec.pictures, name_loc)

        try:
            for t in left:
                failed = t
                now = page_items(page_node(data, page), w, h, spec.pictures, name_loc) if t is left[0] else items()
                item = next((i for i in now if i["ids"] == t["item"]["ids"]), None) or next((i for i in now if i["label"] == t["item"]["label"] and i["kind"] == t["item"]["kind"]), None)
                if not item:
                    raise CanvaError("it is no longer on the design")
                name = item["label"]
                same = [i for i in now if item["kind"] == "thing" and i["asset"] == item["asset"]] or [item]  # the small copy changes together with the large one
                ids = [x for i in same for x in i["ids"]]
                if t["action"] == "remove":
                    _edit(sess, txn, [{"type": "delete_element", "locator_id": x} for x in ids], pid, page_index=page)
                    if {x for i in items() for x in i["ids"]} & set(ids):
                        raise CanvaError("Canva did not remove it")
                    changed.append(f"{name} removed")
                elif t["action"] == "replace":
                    _edit(sess, txn, [{"type": "update_fill", "locator_id": x, "asset_type": "image", "asset_id": t["asset"], "alt_text": "Certificate artwork"} for x in ids], pid, page_index=page)
                    flat = {e["locator_id"]: e for n in page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=page), page)["elements"] for e in _inside(n)}
                    if any(_picture(flat.get(x) or {}).get("mediaId") != t["asset"] for x in ids):
                        raise CanvaError("Canva did not place the new picture")
                    changed.append("a new person" if item["kind"] == "person" else f"{name} is now a {t['object']}")
                if t["size"] or t["right"] or t["down"]:
                    others = [b for i in now if (i["kind"] in {*TEXT_NAMES, *FIXED} or (item["kind"] != "person" and i["kind"] in ("person", "thing"))) and i["ids"] != item["ids"] for b in i["boxes"]]
                    solid = item["boxes"][0] if t["size"] else item["box"]
                    before = sum(_overlap(solid, b) for b in others)
                    for share in (1.0, 0.66, 0.33) if max(abs(t["right"]), abs(t["down"])) <= 80 else (1.0,):  # a far move is done fully or not at all
                        l, tp, nw, nh = _item_box(item, t, share, w, h)
                        if sum(_overlap((l, tp, l + nw, tp + nh), b) for b in others) <= before + 4 and (abs(l - solid[0]) + abs(tp - solid[1]) + abs(nw - solid[2] + solid[0]) > 2):
                            break
                    else:
                        raise CanvaError("there is no room, it would cover text or another item")
                    ops: list[dict] = []
                    if t["size"]:
                        ops = [{"type": "resize_element", "locator_id": item["ids"][0], "width": round(nw, 1), "height": round(nh, 1)},
                               {"type": "position_element", "locator_id": item["ids"][0], "left": round(l, 1), "top": round(tp, 1)}]
                    else:
                        dx, dy = l - item["box"][0], tp - item["box"][1]
                        ops = [{"type": "position_element", "locator_id": x, "left": round(b[0] + dx, 1), "top": round(b[1] + dy, 1)} for x, b in zip(item["ids"], item["boxes"])]
                    _edit(sess, txn, ops, pid, page_index=page)
                    flat = {e["locator_id"]: _box(e) for n in page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=page), page)["elements"] for e in _inside(n)}
                    for o in ops:
                        if o["type"] == "position_element" and (o["locator_id"] not in flat or abs(flat[o["locator_id"]][0] - o["left"]) + abs(flat[o["locator_id"]][1] - o["top"]) > 4):
                            raise CanvaError("Canva did not move it to the right place")
                    if t["action"] == "adjust":
                        what = [f"{abs(round((nw / max(1.0, solid[2] - solid[0]) - 1) * 100))}% {'larger' if t['size'] > 100 else 'smaller'}"] if t["size"] else []
                        changed.append(f"{name} ({', '.join([*what, *(['moved'] if t['right'] or t['down'] else [])])})")
            _live("check")
            node = page_node(_read_txn(sess, design_id, txn, ["design_content"], page_index=page), page)
            return changed, cannot, txn, [node, w, h]
        except Exception as err:
            _cancel_txn(sess, txn)
            if failed is None:
                raise
            print(f"[cert] pin {failed['n']} ({failed['item']['label']}) not changed: {err}", flush=True)
            cannot.append(f"{failed['item']['label']}: {re.sub(r'^edit-design: ', '', str(err))[:140]}")
            left.remove(failed)
            if not left:
                return [], cannot, "", []


def revise_saved(message: str, history: list[dict], cfg: dict, connector: dict, job_key: str, job: Optional[dict],
                 progress_id: Optional[str], program: str = "", about: str = "") -> CertResult:
    """Change a saved certificate exactly as the CST reviewer asked. A pin changes only the item under it, everything else goes the usual way."""
    found = FEEDBACK_RE.search(message)
    pins, rest = split_pins(found.group(1))
    if not pins:
        return _revise_general(message, history, cfg, connector, job_key, job, progress_id, program, about)
    job = job or {}
    asked = REVISE_DESIGN_RE.search(message)
    design_id = asked.group(1) if asked else str(job.get("design_id") or "")
    same_job = bool(job.get("spec")) and job.get("design_id") == design_id
    page = int((asked and asked.group(2)) or (same_job and job.get("page")) or 1)
    i_t = o_t = 0
    if not design_id or design_id in {i["id"] for i in VOLUNTEER_POOL + STUDENT_POOL}:
        return _revise_general(message, history, cfg, connector, job_key, job, progress_id, program, about)  # it says why this is not possible

    def failed(why: str) -> CertResult:
        return CertResult(f"Revision: failed\n**Not changed:** {why}", status="error", in_tok=i_t, out_tok=o_t)

    if same_job:
        spec = normalise(CertSpec.from_dict(job["spec"]))
    else:
        _, data, i_t, o_t = extract(FEEDBACK_RE.sub("", message), [], cfg, None)
        spec = normalise(merge(CertSpec(), data))
        if missing_fields(spec):
            return failed("I could not read the event details for this certificate.")
    spec.program, spec.about = program or spec.program, about or spec.about
    name_loc = str(job.get("name_locator") or "") if same_job else ""

    # 1. what is under each pin?
    cannot, todo, words = [], [], []
    try:
        with mcp_session(connector) as sess:
            txn, _, _, data = _open_transaction(sess, design_id, progress_id, page_index=page)
            _cancel_txn(sess, txn)
        w, h = page_size(data, page)
        items = page_items(page_node(data, page), w, h, spec.pictures, name_loc)
    except Exception as err:
        print(f"[cert] could not read the pinned design: {err}", flush=True)
        return failed(str(err)[:300])
    flat = bool(spec.pictures.get("back")) and not any(k.startswith("thing") for k in spec.pictures)
    for pin in pins:
        item = find_item(items, pin, w, h)
        kind = item["kind"] if item else ""
        if not pin["note"]:
            cannot.append(f"pin {pin['n']} ({item['label'] if item else pin['label']}): nothing was written, so I don't know what to change")
        elif kind in TEXT_NAMES:
            words.append(f"{'The sentence with the event name' if kind == 'body' else 'The ' + TEXT_NAMES[kind].lower()}: {pin['note']}")
        elif kind == "person" and not item["key"]:
            words.append(f"The person: {pin['note']}")  # an approved design: another approved person is used
        elif kind == "sign":
            cannot.append("Words on the card: they are fixed (“Thank You” for volunteers, “You did it!” for students)")
        elif item:
            todo.append({"n": pin["n"], "note": pin["note"], "item": item})
        elif re.search(r"background|colou?rs", pin["label"], re.I):
            words.append(f"The background: {pin['note']}")
        elif re.search(r"decorat|logo|signature|person|photo", pin["label"], re.I):
            cannot.append(f"pin {pin['n']} ({pin['label']}): " + ("on this older certificate the objects are one flat picture with the background, so one alone cannot change. Ask for a new background, or make the certificate again"
                                                                   if flat else "there is no single item at this place"))
        else:
            words.append(f"{pin['note']} (at the {_region(pin['x'], pin['y'])} of the page)")
    if rest:
        words.append(rest)

    # 2. texts, background and everything that is not one picture
    first: Optional[CertResult] = None
    if words:
        a, b = found.span(1)
        first = _revise_general(message[:a] + "\n".join(words) + message[b:], history, cfg, connector, job_key, job, progress_id, program, about)
        i_t, o_t = i_t + first.in_tok, o_t + first.out_tok
        if first.status == "done":
            job = STORE.get(job_key) or job
            spec, design_id, page, name_loc = normalise(CertSpec.from_dict(job["spec"])), job["design_id"], int(job.get("page") or 1), str(job.get("name_locator") or "")
        else:
            cannot += first.cannot

    # 3. the single items
    changed: list[str] = []
    brief: dict = {}
    if todo:
        try:
            no, a, b = plan_items(cfg, todo)
            cannot, i_t, o_t = cannot + no, i_t + a, o_t + b
        except Exception as err:
            print(f"[cert] could not read the pins: {err}", flush=True)
            cannot += [f"{t['item']['label']}: the AI model could not read the request, please try again" for t in todo]
            todo = []
        no, brief, a, b = make_item_pictures(cfg, spec, todo)
        cannot, i_t, o_t = cannot + no, i_t + a, o_t + b
    downloads: list[str] = []
    out = {"design_id": design_id, "page": page, "size": [w, h], "design_url": f"https://www.canva.com/design/{design_id}/edit", **(job if job.get("design_id") == design_id else {})}
    if todo:
        txn = ""
        try:
            with mcp_session(connector) as sess:
                _live("canva")
                old, new = dict(spec.pictures), {}
                grp = (old.get("back") or {}).get("grp") or ""
                for t in todo:
                    if t.get("made"):
                        key = t["item"]["key"] or "extra"
                        up = picture_service.upload_and_add(lambda tool, args: call(sess, tool, args), {key if key != "extra" else "thing0": t["made"]}, brief, spec.work_name, spec.cert_type, grp=grp)
                        t["pic"] = next(iter(up.values()))
                        t["asset"] = t["pic"]["asset"]
                changed, no, txn, seen = change_items(sess, spec, design_id, page, name_loc, todo, progress_id)
                cannot += no
                if changed:
                    refused = {x.split(":")[0] for x in no}
                    for t in todo:
                        key = t["item"]["key"]
                        if t["item"]["label"] in refused or not key:
                            continue
                        if t["action"] == "remove":
                            new[key] = spec.pictures.pop(key, None)
                        elif t.get("pic"):
                            new[key] = spec.pictures.get(key)
                            spec.pictures[key] = t["pic"]
                    url = _draft_preview(sess, design_id, txn, page) if getattr(_long, "on", False) else ""
                    out.update(items=items_line(seen[0], seen[1], seen[2], spec.pictures, name_loc), **({"preview_url": url} if url else {}))
                    _commit(sess, txn, progress_id)
                    txn = ""
                    picture_service.reject({k: v for k, v in new.items() if v})
                    picture_service.link(spec.pictures, design_id)
                    downloads = _export(sess, design_id, spec.output_format, progress_id, **export_size([w, h]), pages=[page] if spec.target_design_id else None)
        except Exception as err:
            if txn:
                with mcp_session(connector) as sess:
                    _cancel_txn(sess, txn)
            print(f"[cert] pins failed: {err}", flush=True)
            changed = []
            cannot += [f"{t['item']['label']}: {str(err)[:140]}" for t in todo]
    done_first = bool(first and first.status == "done")
    if not changed and not done_first:
        return failed("; ".join(dict.fromkeys(cannot)) or "I did not find a change in this request.")
    if not changed and first:
        first.changed, first.cannot = first.changed, list(dict.fromkeys([*first.cannot, *cannot]))
        first.text = _revision_text(first.changed, first.cannot, first.text)
        first.in_tok, first.out_tok = i_t, o_t
        return first
    box = job.get("name_box") or {}
    STORE.put(job_key, {**out, "status": "done", "spec": asdict(spec), "raw": asdict(spec), "connector_id": connector.get("id"), "transaction_id": "", "name_box": box, "name_locator": name_loc})
    if done_first:
        changed, cannot = first.changed + changed, first.cannot + cannot
    return _revision_reply(spec, out, downloads, changed, list(dict.fromkeys(cannot)), [], box, connector, i_t, o_t)


def _revision_text(changed: list[str], cannot: list[str], old: str) -> str:
    text = re.sub(r"\n?\*\*Not changed:\*\*[^\n]*\n?", "\n", old)
    return re.sub(r"(\*\*Changed:\*\*[^\n]*\n?)", lambda m: m[1].rstrip("\n") + (f"\n\n**Not changed:** {'; '.join(cannot)}\n" if cannot else "\n"), text, count=1)


def _revision_reply(spec: CertSpec, out: dict, downloads: list[str], changed: list[str], cannot: list[str], notes: list[str], box: dict,
                    connector: dict, i_t: int, o_t: int) -> CertResult:
    name = spec.names[0] if spec.names else " "
    dl = " · ".join(f"[download {i + 1}]({u})" for i, u in enumerate(downloads)) or "export link unavailable"
    lines = ["Revision: done", "Saved 1 certificate in Canva:", f"- **{name}**: [Canva]({out['design_url']}) · {dl}", f"\n**Changed:** {'; '.join(changed)}"]
    if cannot:
        lines.append(f"\n**Not changed:** {'; '.join(cannot)}")
    lines.append(f"\nCanva design: {out['design_id']}, page {out['page']}")
    if box:
        lines.append(f"\nName box: {json.dumps({**box, 'blank': not name.strip()})}")
    if out.get("items"):
        lines.append(f"\nItems: {json.dumps(out['items'], ensure_ascii=False)}")
    lines += [f"\nNote: {n}" for n in notes]
    src = _source(connector, "Certificate changed", design_title(spec, name), out)
    return CertResult("\n".join(lines), sources=[src], status="done", design_url=out["design_url"], name_box=box, in_tok=i_t, out_tok=o_t, changed=changed, cannot=cannot)


def _revise_general(message: str, history: list[dict], cfg: dict, connector: dict, job_key: str, job: Optional[dict],
                 progress_id: Optional[str], program: str = "", about: str = "") -> CertResult:
    """Change a certificate that is already saved in Canva, exactly as the CST reviewer asked."""
    feedback = FEEDBACK_RE.search(message).group(1)
    job = job or {}
    asked = REVISE_DESIGN_RE.search(message)
    design_id = asked.group(1) if asked else str(job.get("design_id") or "")
    same_job = bool(job.get("spec")) and job.get("design_id") == design_id
    page = int((asked and asked.group(2)) or (same_job and job.get("page")) or 1)
    i_t = o_t = 0

    def stop(why: str) -> CertResult:
        return CertResult(f"Revision: failed\n**Not changed:** {why}", status="error", in_tok=i_t, out_tok=o_t, cannot=[why])

    if not design_id:
        return stop("I don't know which Canva design to change. Generate the certificate again.")
    if design_id in {i["id"] for i in VOLUNTEER_POOL + STUDENT_POOL}:
        return stop("This is an approved original design, and originals are never edited.")
    if same_job:
        spec = normalise(CertSpec.from_dict(job["spec"]))
    else:  # a certificate from before this feature, or another chat: use the facts sent with the request
        _, data, i_t, o_t = extract(FEEDBACK_RE.sub("", message), [], cfg, None)
        spec = normalise(merge(CertSpec(), data))
        if missing_fields(spec):
            return stop("I could not read the event details for this certificate.")
    try:
        plan, a, b = plan_changes(cfg, feedback, target_body(spec))
        i_t, o_t = i_t + a, o_t + b
    except Exception as err:
        print(f"[cert] could not read the feedback: {err}", flush=True)
        return stop("The AI model could not read the request. Please try again.")
    cannot, changed = list(plan["cannot"]), []
    if plan["back"] and spec.target_design_id:
        cannot.append(f"{plan['back']} background: this works only when each certificate is its own Canva design (folder mode)")
        plan["back"] = ""
        plan["new_design"] = bool(plan["who"])
    pool = STUDENT_POOL if spec.cert_type == "student" else VOLUNTEER_POOL
    if plan["who"] and not looks_with(pool, CertSpec.from_dict({**asdict(spec), "who": plan["who"], "avoid_look": spec.look_id}), {}):
        cannot.append(f"the person: there is no approved design with a {plan['who'][0]} that suits this certificate")
        plan["who"] = []
        plan["new_design"] = bool(plan["back"])
    spec.program, spec.about = program or spec.program, about or spec.about
    if plan["new_design"] and spec.about:  # another design must suit the program too
        spec.theme = ""
        spec.topic, a, b = find_topic(cfg, spec)
        i_t, o_t = i_t + a, o_t + b

    old = CertSpec.from_dict(asdict(spec))
    if plan["facts"]:
        facts = dict(plan["facts"])
        if "start_date" in facts and "end_date" not in facts:
            facts["end_date"] = "" if not old.end_date or facts["start_date"] > old.end_date else old.end_date
        for k, v in facts.items():
            setattr(spec, k, v)
        if facts.get("work_name") and old.work_name:
            spec.event_title = spec.event_title.replace(old.work_name, facts["work_name"])
        spec = normalise(spec)
        if missing_fields(spec):
            return stop("; ".join(missing_fields(spec)))
        if target_body(spec) != target_body(old):
            changed.append(f"sentence now reads “{target_body(spec)}”")
        elif not (plan["who"] or plan["back"] or plan["fonts"] or plan["vision"] or plan["styles"] or plan["new_design"]):
            cannot.append("the event details: the certificate already says this, or the Event Type decides it")
    if plan["vision"]:
        if _norm(plan["vision"]) == _norm(spec.vision or STANDARD_VISION):
            cannot.append("the Vision line: it already says this")
        else:
            spec.vision = plan["vision"]
            changed.append(f"Vision line now reads “{vision_line(spec)}”")
    if set(plan["fonts"]) == set(FONT_PARTS):
        cannot.append("font of the recipient's name (TE-Certificate prints the name, so change it in its designer)")
    fonts = {**(spec.fonts if plan["new_design"] else {}), **plan["fonts"]}  # a new design gets the fonts asked for earlier
    if not (changed or plan["styles"] or plan["new_design"] or plan["fonts"]):
        return stop("; ".join(cannot) or "I did not find a change in this request. Please say what to change.")

    name = spec.names[0] if spec.names else " "
    notes: list[str] = []
    txn = ""
    about_back = bool(plan["back"] or SCENE_ONLY_RE.search(wishes(feedback)))
    only_scene = bool(old.look_id and (MIX_DESIGNS or plan["back"]) and not spec.target_design_id and about_back
                      and not plan["who"] and (plan["back"] or not PERSON_RE.search(wishes(feedback))))
    ready: dict = {}
    to_upload: dict = {}
    if plan["new_design"] and not plan["who"] and not plan["back"]:  # CST did not like the art: make pictures for this event, before Canva is opened
        want = CertSpec.from_dict({**asdict(spec), "theme": plan["theme"], "variant": 0, "who": old.who, "back_colour": "" if about_back else old.back_colour})
        ready, to_upload, note, a, b = prepare_pictures(cfg, want, progress_id, avoid=old.look_id, skip=tuple(v["asset"] for v in old.pictures.values()),
                                                        kinds=("back",) if only_scene else ("person", "back"))
        i_t, o_t = i_t + a, o_t + b
        notes += [note] if note else []
    try:
        with mcp_session(connector) as sess:
            try:
                _, entry = pick_template(spec)
                if to_upload:
                    try:
                        ready.update(picture_service.upload_and_add(lambda t, a: call(sess, t, a), to_upload["made"], to_upload["brief"], spec.work_name, spec.cert_type))
                    except Exception as err:
                        print(f"[cert] picture upload failed: {err}", flush=True)
                        notes.append(f"the new picture could not be uploaded to Canva ({str(err)[:140]}), so an approved design is used")
                if plan["new_design"]:
                    spec.theme, spec.variant, spec.avoid_look, spec.look_id = plan["theme"], 0, old.look_id or "-", ""
                    if old.pictures:  # CST did not want what is replaced here, so it never comes back
                        keep = "person" if only_scene else "back" if plan["who"] and not about_back else ""
                        spec.pictures = {k: v for k, v in old.pictures.items() if picture_service.base(k) == keep}
                        picture_service.reject({k: v for k, v in old.pictures.items() if picture_service.base(k) != keep})
                    spec.pictures = {**spec.pictures, **ready}
                    spec.who = plan["who"] or old.who
                    spec.back_colour = plan["back"] or ("" if about_back else old.back_colour or (old.scene_id[7:] if old.scene_id.startswith("colour:") else ""))
                    spec.keep_scene = "" if about_back else old.scene_id  # only the person changes: the background stays
                    if only_scene:  # "change the background": the person stays
                        spec.avoid_look, spec.keep_look = "", old.look_id
                    out = build_preview(sess, spec, name, progress_id, avoid_scene="" if spec.keep_scene else old.scene_id)
                    if only_scene and not spec.scene_id and not spec.pictures.get("back"):
                        raise CanvaError("no other background could be placed behind this person")
                    txn = out["transaction_id"]
                    if not txn:
                        raise CanvaError("this template type cannot be revised")
                    if spec.pictures:
                        picture_service.link(spec.pictures, out["design_id"])
                    if plan["who"]:
                        changed.append(f"the person is now a {plan['who'][0]}")
                    if plan["back"] and spec.scene_id.startswith("colour:"):
                        changed.append(f"{plan['back']} background")
                    elif plan["back"]:  # Canva refused the plain colour: say exactly what was used instead
                        green = plan["back"] == "green"
                        changed.append("a green background from an approved design" if green else "a very light lilac background from an approved design")
                        if not green:
                            cannot.append(f"a stronger {plan['back']} background: Canva refused the plain colour (see the Loomi log)")
                    if not (plan["who"] or plan["back"]):
                        ours = [k for k in ("person", "back") if k in spec.pictures and k in ready]
                        changed.append(("a new background" if only_scene else "a different design") + (" made for this event" if ours else ""))
                    w, h = out["size"]
                    roles = _saved_roles(collect_elements(_read_txn(sess, out["design_id"], txn, ["design_content"], page_index=out["page"]))[0],
                                         out.get("name_locator") or "")
                else:
                    txn, els, _, raw = _open_transaction(sess, design_id, progress_id, page_index=page)
                    w, h = page_size(raw, page)
                    entry = {**entry, "width": w, "height": h}
                    roles = _saved_roles(els, str(job.get("name_locator") or "") if same_job else "")
                    shown_vision = " ".join(roles["vision"].text.split()) if roles.get("vision") else ""
                    if not spec.vision and shown_vision and "our vision" not in shown_vision.lower() and STANDARD_VISION.lower() not in shown_vision.lower():
                        spec.vision = re.sub(r"^vision\s*:\s*", "", shown_vision, flags=re.I)  # a wording asked for in an earlier change
                    text_ops, notes = plan_text_ops(roles, spec, name, design_title(spec, name))
                    apply_edits(sess, txn, text_ops, [], progress_id, page_index=page)
                    fin = finish_draft(sess, design_id, txn, roles, spec, entry, name, page, progress_id)
                    out = {**(job if same_job else {}), "design_id": design_id, "page": page, "size": [w, h], "problems": fin["problems"],
                           "design_url": _edit_url(raw) or str(job.get("design_url") or "") or f"https://www.canva.com/design/{design_id}/edit",
                           "target_design_id": spec.target_design_id}
                    notes += fin["qa_notes"]
                if plan["vision"] and not roles.get("vision"):
                    changed = [c for c in changed if not c.startswith("Vision line")]
                    cannot.append("the Vision line: this design has none; add it in Canva")
                if out.get("problems"):
                    raise CanvaError("the changed certificate failed its checks: " + " ".join(out["problems"]))
                if fonts:
                    done, refused, roles = _apply_fonts(sess, out["design_id"], txn, out["page"], roles, fonts, w, h, progress_id)
                    changed += done
                    cannot += refused
                    if done:
                        spec.fonts = {**spec.fonts, **fonts}
                done, refused, roles = _apply_styles(sess, out["design_id"], txn, out["page"], roles, plan["styles"], w, h, progress_id)
                changed += done
                cannot += refused
                if not changed:
                    _cancel_txn(sess, txn)
                    return stop("; ".join(cannot))
                out["items"] = items_line(page_node(_read_txn(sess, out["design_id"], txn, ["design_content"], page_index=out["page"]), out["page"]), w, h, spec.pictures,
                                          roles["name"].locator_id if roles.get("name") else "")
                _commit(sess, txn, progress_id)
            except Exception:
                if txn:
                    _cancel_txn(sess, txn)  # nothing half-done is ever saved
                raise
            if plan["new_design"] and not spec.target_design_id and spec.target_folder_id:
                note = _move_to_folder(sess, out["design_id"], spec.target_folder_id, progress_id)
                notes += [note] if note else []
            downloads = _export(sess, out["design_id"], spec.output_format, progress_id, **export_size(out["size"]),
                                pages=[int(out["page"])] if spec.target_design_id else None)
    except Exception as err:
        print(f"[cert] revision failed: {err}", flush=True)
        return stop(f"{str(err)[:300]}")

    box = name_box(roles, tuple(out["size"]))
    spec.avoid_look = spec.keep_look = spec.keep_scene = ""
    STORE.put(job_key, {**out, "status": "done", "spec": asdict(spec), "raw": asdict(spec), "connector_id": connector.get("id"),
                        "transaction_id": "", "name_box": box, "name_locator": roles["name"].locator_id if roles.get("name") else ""})
    return _revision_reply(spec, out, downloads, changed, cannot, notes, box, connector, i_t, o_t)


# ======================================================================= public entry points

def is_enabled() -> bool:
    return PIPELINE_ENABLED


def find_canva_connector(connectors: list[dict]) -> Optional[dict]:
    for c in connectors or []:
        if (c.get("provider") or "").lower() == "canva" or "canva" in (c.get("url") or "").lower():
            return c
    return None


def _source(connector: dict, action: str, detail: str, out: dict, kind: str = "edit") -> dict:
    src = {
        "title": f"MCP · {connector.get('name', 'Canva')}: {action}", "tool": "certificate-pipeline", "action": action,
        "detail": detail, "kind": kind, "url": connector.get("url") or "", "snippet": detail[:220],
        "design_refs": [{"id": out.get("design_id", ""), "title": detail[:80]}] if out.get("design_id") else [],
    }
    for k in ("preview_url", "design_url"):
        if str(out.get(k) or "").startswith("https://"):
            src[k] = out[k]
    if out.get("transaction_id"):
        src["txn"] = out["transaction_id"]
    return src


def _preview_reply(spec: CertSpec, out: dict) -> str:
    name = spec.names[0] if spec.names else " "
    more = f"\n\nAfter you approve, I'll make the other {len(spec.names) - 1} the same way: {', '.join(spec.names[1:])}." if len(spec.names) > 1 else ""
    look = spec.theme or "Team Everest standard"
    lines = [
        f"**Preview ready for {name}** ({spec.cert_type} certificate, background option {out.get('page', 1)}, look: {look}).",
        f"- Body: {target_body(spec)}",
        f"- Canva title: {design_title(spec, name)}",
    ]
    if out.get("preview_url"):
        lines.append(f"- [Open preview image]({out['preview_url']})")
    if out.get("look"):
        lines.append(f"- Design {out['look']}")
    for n in out.get("notes") or []:
        lines.append(f"- Note: {n}")
    for p in out.get("problems") or []:
        lines.append(f"- **Needs fixing:** {p}")
    if out.get("autofill"):
        lines.append("\nThis was made with Canva autofill and is already saved. Reply **yes** to export it, or tell me what to change.")
    else:
        lines.append(f"\nThis is a draft and is **not saved** on the Canva link yet. Reply **yes** to save and export as {spec.output_format.upper()}, "
                     "or tell me what to change (name, dates, background option, theme).")
    return "\n".join(lines) + more


# ---- long jobs. Cloudflare cuts every request after about 120 seconds, and making pictures can take longer.
# TE-Certificate sends "Long Job ID: <id>". The work then runs in the background: Loomi answers before the limit with
# "still working", and TE-Certificate asks again with the same id until the finished answer is there.
LONG_JOB_RE = re.compile(r"^[ \t]*Long Job ID\s*:\s*([A-Za-z0-9-]{8,64})[ \t]*$\n?", re.I | re.M)
WAIT_SECONDS = float(os.getenv("CERT_WAIT_SECONDS", "75"))  # must stay well below 120
PICTURE_WAIT_SECONDS = 480.0  # how long one certificate waits while another one makes its pictures
JOB_BEAT = 5.0
JOB_LOST = 60.0
LONG_SEEN_RE = re.compile(r"^[ \t]*Long Job Seen\s*:\s*(\d{1,6})[ \t]*$\n?", re.I | re.M)  # "I already know this step": answer when there is a newer one


def _long_db() -> sqlite3.Connection:
    c = STORE._conn()
    c.execute("CREATE TABLE IF NOT EXISTS long_jobs (id TEXT PRIMARY KEY, job_key TEXT, started REAL, beat REAL, result TEXT, live TEXT)")
    if "live" not in {r[1] for r in c.execute("PRAGMA table_info(long_jobs)")}:
        c.execute("ALTER TABLE long_jobs ADD COLUMN live TEXT")
    return c


def _long_sql(sql: str, args: tuple = ()) -> tuple[Optional[tuple], int]:
    c = _long_db()
    try:
        with c:
            cur = c.execute(sql, args)
            return (cur.fetchone() if sql.startswith("SELECT") else None), cur.rowcount
    finally:
        c.close()


def _start_long_job(jid: str, job_key: str, work: Any) -> None:
    """Start the work once. The same id sent twice never makes a second certificate."""
    now = time.time()
    _long_sql("DELETE FROM long_jobs WHERE started<?", (now - 7 * 86400,))
    if not _long_sql("INSERT OR IGNORE INTO long_jobs (id, job_key, started, beat, live) VALUES (?,?,?,?,?)", (jid, job_key, now, now, json.dumps({"step": "read", "seq": 1})))[1]:
        return

    def go() -> None:
        _long.on, _long.jid, _long.live = True, jid, {"step": "read", "seq": 1}
        try:
            res = work() or CertResult("I could not read this as a certificate request.", status="error")
        except Exception as err:
            print(f"[cert] long job {jid} failed: {err}", flush=True)
            res = CertResult(f"I couldn't build the certificate: {str(err)[:300]}", status="error")
        _long_sql("UPDATE long_jobs SET result=?, beat=? WHERE id=?", (json.dumps(asdict(res), default=str), time.time(), jid))
        print(f"[cert] long job {jid} finished in {time.time() - now:.0f}s", flush=True)

    def watch(t: threading.Thread) -> None:  # shows that the work is still alive
        while t.is_alive():
            _long_sql("UPDATE long_jobs SET beat=? WHERE id=?", (time.time(), jid))
            t.join(JOB_BEAT)

    worker = threading.Thread(target=go, daemon=True)
    worker.start()
    threading.Thread(target=watch, args=(worker,), daemon=True).start()


def _wait_long_job(jid: str, job_key: str, seen: Optional[int] = None) -> CertResult:
    until = time.time() + WAIT_SECONDS
    while True:
        row, _ = _long_sql("SELECT job_key, started, beat, result, live FROM long_jobs WHERE id=?", (jid,))
        if not row:
            return CertResult(f"Certificate job {jid}: unknown", status="error")
        first_key, started, beat, result, live = row
        if result:
            res = CertResult(**json.loads(result))
            if first_key != job_key and STORE.get(first_key):  # asked from another chat: later changes must work there too
                STORE.put(job_key, STORE.get(first_key))
            res.text += f"\n\nCertificate job {jid}: finished"
            return res
        if time.time() - beat > JOB_LOST:
            return CertResult(f"Loomi was restarted while this certificate was being made. Please try again.\n\nCertificate job {jid}: finished", status="error")
        news = seen is not None and int(json.loads(live or "{}").get("seq", 0)) > seen
        if news or time.time() >= until:
            return CertResult(f"Certificate job {jid}: still working ({time.time() - started:.0f}s)" + (f"\n\nLive: {live}" if live and seen is not None else ""), status="working")
        time.sleep(min(1.0, WAIT_SECONDS / 4))


PICTURE_OK_RE = re.compile(r"^\s*CST Approved Canva Design ID\s*:\s*(D[A-Za-z0-9_-]{8,})", re.I | re.M)


EXPORT_RE = re.compile(r"^\s*Export Canva Design ID\s*:\s*(D[A-Za-z0-9_-]{10})(?:\s*,\s*page\s+(\d{1,3}))?\s*$", re.I | re.M)


def export_saved(connector: dict, design_id: str, page: int) -> CertResult:
    """TE-Certificate asks again for the full-size picture of a certificate that is already saved. Nothing in Canva changes."""
    try:
        with mcp_session(connector) as sess:
            data = call(sess, "read-design", {"design_id": design_id, "filter": {"fields": ["page_metadata"], "page_indices": [page]}, "user_intent": "Read the page size"})
            many = _count_design_pages(sess, design_id) != 1
            urls = _export(sess, design_id, "png", None, pages=[page] if many else None, **export_size(page_size(data, page)))
    except Exception as err:
        print(f"[cert] full-size picture of {design_id} failed: {err}", flush=True)
        return CertResult(f"Export failed: {str(err)[:200]}", status="error")
    return CertResult(f"Export done: [download 1]({urls[0]})", status="done") if urls else CertResult("Export failed: Canva gave no picture. See the Loomi log.", status="error")


def handle_message(
    message: str,
    history: Optional[list[dict]],
    cfg: dict,
    connector: dict,
    job_key: str,
    progress_id: Optional[str] = None,
) -> Optional[CertResult]:
    """One chat turn of the certificate pipeline. `job_key` identifies the chat or Space (e.g. 'chat:65').

    Returns None when the message is not a certificate action, so the caller can use normal chat.
    """
    again = EXPORT_RE.search(message)
    if again:
        return export_saved(connector, again.group(1), int(again.group(2) or 1))
    asked = LONG_JOB_RE.search(message)
    if not asked:
        return _handle(message, history, cfg, connector, job_key, progress_id)
    seen = LONG_SEEN_RE.search(message)
    jid, rest = asked.group(1), LONG_SEEN_RE.sub("", LONG_JOB_RE.sub("", message))
    if re.search(r"^\s*(?:Event Name|CST Feedback)\s*:", rest, re.I | re.M):  # the request itself; without it, only a question if the job is ready
        _start_long_job(jid, job_key, lambda: _handle(rest, history, cfg, connector, job_key, progress_id))
    return _wait_long_job(jid, job_key, int(seen.group(1)) if seen else None)


def _handle(
    message: str,
    history: Optional[list[dict]],
    cfg: dict,
    connector: dict,
    job_key: str,
    progress_id: Optional[str] = None,
) -> Optional[CertResult]:
    shown_ok = PICTURE_OK_RE.search(message)
    if shown_ok:  # TE-Certificate sends this line when CST approves a certificate
        try:
            n = picture_service.approve(shown_ok.group(1))
        except Exception as err:
            print(f"[cert] the picture library could not be updated: {err}", flush=True)
            return CertResult(f"Certificate approved, but the picture library could not be updated: {str(err)[:150]}", status="done")
        return CertResult(f"Certificate approved. {n} new picture{'s' if n != 1 else ''} added to the library.", status="done")
    message, program, about = split_menu_info(message)
    job = STORE.get(job_key)
    status = (job or {}).get("status")
    if FEEDBACK_RE.search(message):  # TE-Certificate sends this line when CST asks for changes
        return revise_saved(message, history or [], cfg, connector, job_key, job, progress_id, program, about)
    intent, data, i_t, o_t = extract(message, history or [], cfg, job)

    if intent == "approve" and status == "preview":
        res = approve(job_key, connector, progress_id)
        res.in_tok, res.out_tok = i_t, o_t
        return res
    if intent == "cancel" and status in ("preview", "needs_info"):
        if job.get("transaction_id"):
            with mcp_session(connector) as sess:
                _cancel_txn(sess, job["transaction_id"])
        job["status"] = "cancelled"
        STORE.put(job_key, job)
        return CertResult("Cancelled. The draft was discarded and nothing was saved.", status="cancelled", in_tok=i_t, out_tok=o_t)

    has_facts = any(data.get(k) for k in ("names", "work_name", "event_title", "start_date"))
    if intent == "other" and not has_facts and status not in ("needs_info",):
        return None  # a question, greeting, etc. -> normal chat

    revising = intent == "revise" and status == "preview" and bool(job.get("design_id"))
    filling = status == "needs_info"
    # "raw" = only what the user said; inferred values (word, mode) are recomputed every turn.
    base = CertSpec.from_dict(job.get("raw") or job.get("spec")) if (revising or filling) else CertSpec()
    if revising and len(data.get("names") or []) == 1 and len(base.names) > 1:
        data["names"] = fix_one_name(base.names, data["names"][0])  # "the first name is Anbu K" -> keep the others
    raw = merge(base, data)
    spec = normalise(CertSpec.from_dict(asdict(raw)))
    missing = missing_fields(spec)
    if missing:
        keep = job if revising else {}
        STORE.put(job_key, {**keep, "status": "preview" if revising else "needs_info",
                            "spec": asdict(spec) if not revising else keep.get("spec"),
                            "raw": asdict(raw) if not revising else keep.get("raw"), "connector_id": connector.get("id")})
        ask = "To make the certificate I still need:\n" + "\n".join(f"- {m}" for m in missing)
        ask += "\n\nYou can paste the Tech event title (e.g. `7718 - Cloth Bag Making (Kyndryl India) - P - Virtual`) and the dates."
        return CertResult(ask, status="needs_info", in_tok=i_t, out_tok=o_t)

    t0 = time.time()
    try:
        to_upload: dict = {}
        picture_note = ""
        if not revising:  # everything that needs time and no Canva comes first
            spec.program, spec.about = program or spec.program, about or spec.about
            spec.topic, a, b = find_topic(cfg, spec)
            i_t, o_t = i_t + a, o_t + b
            spec.pictures, to_upload, picture_note, a, b = prepare_pictures(cfg, spec, progress_id)
            i_t, o_t = i_t + a, o_t + b
        with mcp_session(connector) as sess:
            if revising:
                out = revise_preview(sess, job, spec, progress_id)
            else:
                if status == "preview" and job.get("transaction_id"):
                    _cancel_txn(sess, job["transaction_id"])  # a new request replaces the old draft
                if to_upload:
                    try:
                        spec.pictures = {**spec.pictures, **picture_service.upload_and_add(lambda t, a: call(sess, t, a), to_upload["made"], to_upload["brief"], spec.work_name, spec.cert_type)}
                    except Exception as err:
                        print(f"[cert] picture upload failed: {err}", flush=True)
                        picture_note = f"the new picture could not be uploaded to Canva ({str(err)[:140]}), so an approved design is used"
                out = build_preview(sess, spec, spec.names[0] if spec.names else " ", progress_id)
                if spec.pictures and to_upload:
                    b = to_upload["brief"]
                    out["look"] += f"; picture instruction written for this event: {picture_service.describe(b)}"
                if picture_note:
                    out["look"] += f"; {picture_note}"
                if spec.pictures:
                    picture_service.link(spec.pictures, out["design_id"])
    except Exception as err:
        print(f"[cert] preview failed: {err}", flush=True)
        hint = ""
        if "permission" in str(err).lower():
            hint = ("\n\nThe Canva account connected to this app can't open that template. Connect the Team Everest Canva "
                    "account, or put a template this account owns in certificate_templates.json.")
        return CertResult(f"I couldn't build the certificate: {str(err)[:300]}{hint}", status="error", in_tok=i_t, out_tok=o_t)

    if spec.cert_type == "volunteer" and not spec.mode:
        out["notes"] = (out.get("notes") or []) + ["No Event Type was given, so the word and dates were worked out from the dates."]
    if spec.cert_type == "volunteer" and not raw.word and spec.mode != "in_person":
        out["notes"] = (out.get("notes") or []) + [f"The word “{spec.word}” was chosen from the event name. Please check it."]
    STORE.put(job_key, {"status": "preview", "spec": asdict(spec), "raw": asdict(raw), "connector_id": connector.get("id"), **out})
    print(f"[cert] design for “{spec.work_name}”: {spec.look_id} ({out.get('look') or 'fixed'})", flush=True)
    print(f"[cert] preview {out.get('design_id')} in {time.time() - t0:.1f}s", flush=True)
    auto_commit = bool(re.search(r'\bfinalize\s*=\s*["\']?commit\b|\bcommit\s+(?:the\s+edits\s+)?immediately\b', message, re.I))
    if auto_commit and out.get("problems"):
        print(f"[cert] not committed, checks failed: {out['problems']}", flush=True)
    if auto_commit and not out.get("problems"):
        res = approve(job_key, connector, progress_id)
        res.in_tok += i_t
        res.out_tok += o_t
        return res
    title = design_title(spec, spec.names[0] if spec.names else " ")
    approval = {
        "title": f"Save & export certificate{'s' if len(spec.names) > 1 else ''}",
        "summary": f"{len(spec.names)} × {spec.cert_type} · ‘{spec.work_name}’ {date_phrase(spec)}",
        "args": {"job_key": job_key},
    }
    return CertResult(
        _preview_reply(spec, out), sources=[_source(connector, "Certificate preview ready", title, out)],
        in_tok=i_t, out_tok=o_t, status="preview", approval=approval,
        preview_url=out.get("preview_url", ""), design_url=out.get("design_url", ""), name_box=out.get("name_box") or {},
    )


def approve(job_key: str, connector: dict, progress_id: Optional[str] = None) -> CertResult:
    """Commit the previewed draft, export it, then build the remaining names in parallel."""
    job = STORE.get(job_key)
    if not job or job.get("status") != "preview":
        return CertResult("There is no certificate preview waiting for approval.", status="idle")
    spec = CertSpec.from_dict(job.get("spec"))
    first = spec.names[0] if spec.names else " "
    notes: list[str] = []
    try:
        with mcp_session(connector) as sess:
            if job.get("transaction_id"):
                try:
                    _commit(sess, job["transaction_id"], progress_id)
                except CanvaError as err:
                    if not re.search(r"transaction|expired|not found|invalid", str(err), re.I):
                        raise
                    notes.append("The draft session had expired, so I rebuilt the same certificate and saved it.")
                    fresh = build_preview(
                        sess, spec, first, progress_id,
                        reuse_page=int(job.get("page") or 0) if job.get("target_design_id") else 0,
                        reuse_design="" if job.get("target_design_id") or job.get("autofill") else job.get("design_id") or "",
                        reuse_url=job.get("design_url") or "")
                    if fresh.get("problems"):
                        raise CanvaError("the rebuilt draft failed its checks: " + "; ".join(fresh["problems"]))
                    job.update(fresh)
                    if fresh.get("transaction_id"):
                        _commit(sess, fresh["transaction_id"], progress_id)
            if not spec.target_design_id and spec.target_folder_id:
                move_note = _move_to_folder(sess, job["design_id"], spec.target_folder_id, progress_id)
                if move_note:
                    notes.append(move_note)
            export_pages = [int(job["page"])] if job.get("target_design_id") and job.get("page") else None
            downloads = _export(
                sess,
                job["design_id"],
                spec.output_format,
                progress_id,
                pages=export_pages,
                **export_size(job.get("size")),
            )
    except Exception as err:
        return CertResult(f"Saving failed: {str(err)[:300]}. The draft is still open; reply **yes** to retry.", status="error")

    results = [{"name": first, "design_id": job["design_id"], "design_url": job.get("design_url", ""), "downloads": downloads}]
    failed: list[str] = []
    rest = spec.names[1:]
    if rest:
        _progress(progress_id, "Making the other certificates", f"{len(rest)} name(s)", "edit")
        with ThreadPoolExecutor(max_workers=min(BATCH_WORKERS, len(rest))) as pool:
            futs = {pool.submit(_make_for_name, connector, job["design_id"], first, spec, n, float(job.get("name_font") or 0)): n for n in rest}
            for fut in as_completed(futs):
                n = futs[fut]
                try:
                    results.append(fut.result())
                    update_last_progress(progress_id, {"primary": "Making the other certificates",
                                                        "secondary": f"{len(results) - 1}/{len(rest)} done", "kind": "edit"})
                except Exception as err:
                    failed.append(f"{n} ({str(err)[:120]})")
    order = {n: i for i, n in enumerate(spec.names)}
    results.sort(key=lambda r: order.get(r["name"], 999))
    job.update(status="done", results=results, failed=failed)
    STORE.put(job_key, job)

    lines = [f"Saved {len(results)} certificate{'s' if len(results) != 1 else ''} in Canva:"]
    for r in results:
        dl = " · ".join(f"[download {i + 1}]({u})" for i, u in enumerate(r["downloads"])) or "export link unavailable"
        link = f"[Canva]({r['design_url']})" if r.get("design_url") else r["design_id"]
        lines.append(f"- **{r['name']}**: {link} · {dl}")
    if failed:
        lines.append("\nNot made (reply with the names to retry): " + "; ".join(failed))
    if job.get("name_box") and (job.get("target_design_id") or spec.reads_name_box):
        lines.append(f"\nCanva design: {job['design_id']}, page {int(job.get('page') or 1)}")
        lines.append(f"\nName box: {json.dumps({**job['name_box'], 'blank': not first.strip()})}")
        if job.get("items"):
            lines.append(f"\nItems: {json.dumps(job['items'], ensure_ascii=False)}")
    if job.get("look"):
        lines.append(f"\nDesign {job['look']}")
    for n in notes:
        lines.append(f"\nNote: {n}")
    srcs = [_source(connector, "Certificate saved", design_title(spec, r["name"]),
                    {"design_id": r["design_id"], "design_url": r.get("design_url", "")}) for r in results]
    return CertResult("\n".join(lines), sources=srcs, status="done", design_url=results[0].get("design_url", ""),
                      name_box=job.get("name_box") or {})


# ======================================================================= admin helper

def inspect_design(connector: dict, design_id: str) -> dict:
    """Show how the pipeline sees a template: elements, detected roles, background slot. Cancels its transaction."""
    with mcp_session(connector) as sess:
        txn, els, pages, raw = _open_transaction(sess, design_id, None)
        _cancel_txn(sess, txn)
    roles = assign_roles(els)
    return {
        "pages": pages,
        "elements": [asdict(e) for e in els],
        "roles": {k: {"locator_id": v.locator_id, "text": v.text[:120]} for k, v in roles.items()},
        "raw_preview": json.dumps(raw, default=str)[:3000] if not isinstance(raw, str) else raw[:3000],
    }


if __name__ == "__main__":  # python -m backend.services.certificate_service inspect <design_id> <connector_id>
    import sys

    import db

    if len(sys.argv) >= 4 and sys.argv[1] == "inspect":
        conns = db.get_mcp_connectors_by_ids([int(sys.argv[3])], None, is_admin=True)
        print(json.dumps(inspect_design(conns[0], sys.argv[2]), indent=2, ensure_ascii=False))
    else:
        print("usage: python -m backend.services.certificate_service inspect <design_id> <connector_id>")