"""New pictures for certificates, made on this server only when no approved design fits the event.

The text model writes the instruction, this file checks it and makes one person and one background, and uses them on that certificate.
A picture is used again only after CST approved the certificate it was made for. A rejected picture is never used again.
If anything goes wrong the caller uses an existing design, so a certificate never gets stuck.

Turn on with CERT_NEW_PICTURES=1. Check the Canva upload with: python -m backend.services.picture_service
"""
from __future__ import annotations

import base64
import fcntl
import json
import os
import random
import re
import signal
import sqlite3
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable, Optional

import requests

from backend.config import OLLAMA_URL

ENABLED = os.getenv("CERT_NEW_PICTURES", "0").strip().lower() in ("1", "true", "yes", "on")
DIR = Path(os.getenv("CERT_PICTURE_DIR") or Path.home() / "te-pictures")
PYTHON = os.getenv("CERT_PICTURE_PYTHON") or str(DIR / ".venv/bin/python")
# Loomi in Docker has no graphics card: then picture_worker.py on the host makes the pictures, and DIR is only for the library.
WORKER_URL = os.getenv("CERT_PICTURE_URL", "").rstrip("/")
WORKER_TOKEN = os.getenv("CERT_PICTURE_TOKEN", "").strip()
PER_DAY = int(os.getenv("CERT_NEW_PICTURES_PER_DAY", "5"))
MAX_SECONDS = int(os.getenv("CERT_PICTURE_SECONDS", "300"))
START_GB = 45.0  # needed before the picture model is loaded
STOP_GB = 8.0    # below this the picture job ends at once, so the text and OCR models stay safe

CARD = {"volunteer": ["Thank", "You"], "student": ["You", "did it!"]}  # the words on the person's card
WHO = ("woman", "man", "girl", "boy")  # for finding a person again; how they look is written by the text model
COLOURS = {"red": "#D64545", "green": "#2F8F5B", "blue": "#3F78C9", "sky blue": "#6DB7E8", "yellow": "#F2C230", "orange": "#F08A3C",
           "purple": "#8A5CC7", "pink": "#E77BA0", "teal": "#2F9C95", "brown": "#A9744F", "gold": "#D9A62E"}

PERSON_PROMPT = ("Studio photo of {person}, wearing {clothes}{worn}, warm natural smile, looking at the camera, waist up, holding one large completely "
                 "blank white card in front of the chest with both hands, all fingers natural. The whole head and anything worn on it is inside the picture, "
                 "with empty wall above. Plain light grey wall behind, soft even light, sharp focus, realistic skin. Nothing is written on the card.")
THING_PROMPT = ("Cheerful hand painted illustration of one {thing}, bright clear colours, neat clean shape, thin darker outline, a single object in the middle, the whole "
                "object is visible with space around it. Plain empty light grey background, no shadow, no people, no text, no letters, no frame.")
BRIEF_SYSTEM = """You are the art director for certificates of Team Everest, an NGO in Chennai, India. For each event you write the instruction for an
image model: one person who holds a card, and three objects that decorate the page. Return JSON only.
Someone who sees the certificate without reading it must know at once which event it is for. So first think what everybody connects with this event:
its colours, what people wear for it, and its objects. Then use exactly that. Never choose something general when the event has its own look.
- who: woman, man, girl or boy. Use a girl or boy only when the event is for or about children, or when the person is a young student.
- person: how the person looks, 4 to 20 words: age, that they are Indian, hair, and a role or character when the event has one that everybody knows.
- clothes: what they wear, 2 to 12 words, modest: the costume, uniform or safety gear of this event, in the event's colours. Plain everyday
  clothes only when the event has no clothes of its own.
- worn: the one thing worn on the head or around the neck that people connect with this event, 1 to 6 words, for example a festive hat, hard hat,
  chef hat, straw hat, garland, scarf or medal. Write "none" only when nothing suits.
- colours: the 2 different colours that people connect with this event, the strongest first.
- things: the 3 objects that people connect most with this event. Plain nouns of 1 to 3 words, for example "watering can". Three different objects.
  Never something with writing on it, such as a sign, banner or poster.
- words: 1 to 3 words copied exactly from the event name or program name that say what the event is about, for finding this artwork again.
Never use real people, brands, logos, flags, gods or religious symbols. The person holds only the card, so do not mention anything in the hands."""
BRIEF_SCHEMA = {
    "type": "object", "required": ["who", "person", "clothes", "worn", "colours", "things", "words"],
    "properties": {"who": {"type": "string", "enum": list(WHO)}, "person": {"type": "string"}, "clothes": {"type": "string"}, "worn": {"type": "string"},
                   "colours": {"type": "array", "items": {"type": "string", "enum": list(COLOURS)}},
                   "things": {"type": "array", "items": {"type": "string"}}, "words": {"type": "array", "items": {"type": "string"}}},
}
SUITS_SYSTEM = """A volunteering certificate shows a person and a background. We have some finished designs. Decide if one of them suits the event. Return JSON only.
- theme: what someone expects to see on a certificate for this event, in a few words.
- design: the number of the finished design that is closest.
- person_suits: true only when that person clearly belongs to this event.
- background_suits: true only when that background clearly shows this event's own theme. Plain paper, shapes or colours show no theme: false.
- reason: why, in at most 12 words.
Be strict: a festival, a profession or a cause with its own look needs its own artwork."""
SUITS_SCHEMA = {"type": "object", "required": ["theme", "design", "person_suits", "background_suits", "reason"],
                "properties": {"theme": {"type": "string"}, "design": {"type": "integer"}, "person_suits": {"type": "boolean"},
                               "background_suits": {"type": "boolean"}, "reason": {"type": "string"}}}
# Not for certificates, whatever the text model writes.
UNSAFE = re.compile(r"\b(nude|naked|topless|shirtless|bare|underwear|lingerie|bikini|swim\w*|sexy|tight|short skirt|gun|rifle|pistol|knife|sword|weapon|blood\w*|wound\w*|"
                    r"cigarette|smok\w*|alcohol|beer|wine|celebrity|actor|actress|politician|minister|president|cricketer|logo|brand|flag|god|goddess|jesus|cross|holding|holds)\b", re.I)
DULL = {"team", "everest", "event", "events", "activity", "program", "programme", "session", "batch", "virtual", "volunteer", "volunteering",
        "the", "and", "for", "with", "from", "day", "chennai", "ota", "one", "all", "new", "online"}


# Where the objects stand on the 1200 x 816 page, always outside the text: (centre x, centre y, room wide, room high).
# The first place is the large one, the second a small copy at the right edge.
PLACES = {"thing0": [(86, 92, 156, 170), (1167, 352, 56, 64)], "thing1": [(1113, 80, 152, 148), (1167, 566, 54, 62)], "thing2": [(84, 318, 134, 156)]}
KIND = re.compile(r"person|back|thing[0-2]")


def base(kind: str) -> str:
    """The objects belong to the background: they are chosen, kept and thrown out together with it."""
    return "back" if kind.startswith("thing") else kind


def say(text: str) -> None:
    print(f"[pictures] {text}", flush=True)


say(f"new pictures are {'ON' if ENABLED else 'OFF (set CERT_NEW_PICTURES=1 to use them)'}; folder {DIR}; made {'by the worker at ' + WORKER_URL if WORKER_URL else 'on this machine'}")


# ---------------------------------------------------------------- library

@contextmanager
def _db():
    DIR.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(str(DIR / "pictures.db"), timeout=10)
    c.row_factory = sqlite3.Row
    try:
        c.execute("CREATE TABLE IF NOT EXISTS pictures (id INTEGER PRIMARY KEY, made REAL, event TEXT, kind TEXT, who TEXT, words TEXT, "
                  "asset TEXT, w INTEGER, h INTEGER, file TEXT, design TEXT DEFAULT '', status TEXT DEFAULT 'pending', used REAL DEFAULT 0)")
        c.execute("CREATE TABLE IF NOT EXISTS runs (at REAL)")
        if "card" not in {r["name"] for r in c.execute("PRAGMA table_info(pictures)")}:
            c.execute("ALTER TABLE pictures ADD COLUMN card TEXT DEFAULT 'Thank You'")  # all pictures made before this say Thank You
        if "label" not in {r["name"] for r in c.execute("PRAGMA table_info(pictures)")}:
            c.execute("ALTER TABLE pictures ADD COLUMN label TEXT DEFAULT ''")  # what an object shows, for example "bell"
            c.execute("ALTER TABLE pictures ADD COLUMN grp TEXT DEFAULT ''")  # a background and its objects
        with c:
            yield c
    finally:
        c.close()


def _as_pic(r: sqlite3.Row) -> dict:
    return {"id": r["id"], "asset": r["asset"], "w": r["w"], "h": r["h"], "who": r["who"], "label": r["label"], "grp": r["grp"]}


def find(text: str, audience: str = "volunteer") -> dict:
    """Approved pictures made for events like this one: {"person": ..., "back": ...}, least recently used first."""
    out: dict[str, dict] = {}
    with _db() as c:
        for r in c.execute("SELECT * FROM pictures WHERE status='approved' AND asset<>'' ORDER BY used, id").fetchall():
            if r["kind"].startswith("thing"):
                continue  # they come with their background
            if r["kind"] == "person" and r["card"] != " ".join(CARD[audience]):
                continue  # a student never gets a "Thank You" card
            if r["kind"] not in out and any(re.search(rf"\b{re.escape(w)}\b", text, re.I) for w in json.loads(r["words"])):
                out[r["kind"]] = _as_pic(r)
        if out.get("back", {}).get("grp"):
            for r in c.execute("SELECT * FROM pictures WHERE status='approved' AND asset<>'' AND kind LIKE 'thing%' AND grp=? ORDER BY id", (out["back"]["grp"],)).fetchall():
                out[r["kind"]] = _as_pic(r)  # the newest one, when an object was changed later
        for p in out.values():
            c.execute("UPDATE pictures SET used=? WHERE id=?", (time.time(), p["id"]))
    return out


def link(pics: dict, design_id: str) -> None:
    """Remember which certificate shows these pictures. Pictures already approved stay approved."""
    with _db() as c:
        for p in pics.values():
            c.execute("UPDATE pictures SET design=? WHERE id=? AND status='pending'", (design_id, p["id"]))


def words_of(pics: dict) -> str:
    """The words the background of this certificate is found by, so a changed object is found together with it."""
    n = (pics.get("back") or pics.get("person") or {}).get("id")
    with _db() as c:
        row = c.execute("SELECT words FROM pictures WHERE id=?", (n,)).fetchone() if n else None
    return row["words"] if row else ""


def approve(design_id: str) -> int:
    with _db() as c:
        c.execute("UPDATE pictures SET status='approved' WHERE design=? AND status='pending' AND kind LIKE 'thing%'", (design_id,))
        return c.execute("UPDATE pictures SET status='approved' WHERE design=? AND status='pending'", (design_id,)).rowcount


def reject(pics: dict) -> None:
    """CST wanted another picture on a certificate. Only a picture nobody approved yet is thrown out."""
    with _db() as c:
        for p in pics.values():
            c.execute("UPDATE pictures SET status='rejected' WHERE id=? AND status='pending'", (p["id"],))


# ---------------------------------------------------------------- decide and describe

def _clean(text: Any, most: int) -> str:
    """Plain words only, or "" when the text is not usable in a picture instruction."""
    t = " ".join(str(text or "").split()).strip(" .,")
    return t if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ,'’-]{2,%d}" % most, t) and not UNSAFE.search(t) else ""


NOT_A_THING = re.compile(r"\b(person|people|man|woman|child|girl|boy|text|word|letter|sign|signboard|board|banner|poster|placard|newspaper|certificate|number plate|licen[cs]e plate|temple|church|mosque)s?\b")


def good_thing(name: Any) -> str:
    """The object in plain words, or "" when it cannot be a picture on a certificate."""
    t = _clean(name, 28).lower() if isinstance(name, str) else ""
    return "" if not t or NOT_A_THING.search(t) else t


def suits(llm: Callable[..., tuple], title: str, about: str, designs: list[str]) -> tuple[int, str, int, int]:
    """Ask the text model if one of these finished designs already fits the event: (its number or 0, why, tokens in, tokens out)."""
    shown = "\n".join(f"{n}. {d}" for n, d in enumerate(designs, 1))
    data, i_t, o_t = llm(SUITS_SYSTEM, [{"role": "user", "content": f"Event name: {title}\nWhat the program is about: {about or 'not given'}\n\nDesigns:\n{shown}"}], SUITS_SCHEMA)
    n = data.get("design")
    good = type(n) is int and 1 <= n <= len(designs) and data.get("person_suits") is True and data.get("background_suits") is True
    say(f"“{title}”: design {n} suits: person {data.get('person_suits')}, background {data.get('background_suits')} ({str(data.get('reason'))[:120]})")
    return (n if good else 0), " ".join(str(data.get("reason") or "").split())[:100], i_t, o_t


def plan(llm: Callable[..., tuple], title: str, about: str, audience: str = "volunteer") -> tuple[dict, int, int]:
    """The text model writes the picture instruction. Its words are checked before they reach the image model."""
    age = random.choice(("22", "26", "31", "38", "45"))  # only so that two events do not get the same face
    msgs = [{"role": "user", "content": f"Event name: {title}\nWhat the program is about: {about or 'not given'}\nIf the person is an ordinary adult volunteer, use an age of about {age}."}]
    if audience == "student":
        msgs[0]["content"] = (f"Event name: {title}\nWhat the program is about: {about or 'not given'}\nThis certificate is for a STUDENT who completed the program. "
                              f"The person is an Indian school or college student of about {random.choice((13, 15, 17, 19, 21))}, proud and happy, never a volunteer or teacher. "
                              "Show the theme of the event clearly: with what the student wears, the colours and the objects.")
    i_t = o_t = 0
    known = {w.lower() for w in re.findall(r"[A-Za-z]{3,}", re.sub(r"\(.*?\)", " ", title))} - DULL
    for _ in range(2):
        data, a, b = llm(BRIEF_SYSTEM, msgs, BRIEF_SCHEMA)
        i_t, o_t = i_t + a, o_t + b
        things = [t for t in map(good_thing, data.get("things") or []) if t][:3]
        words = [w.lower() for w in data.get("words") or [] if isinstance(w, str) and w.lower() in known][:3] or sorted(known, key=len, reverse=True)[:1]
        brief = {"who": data.get("who") if data.get("who") in WHO else "", "person": _clean(data.get("person"), 160), "clothes": _clean(data.get("clothes"), 110),
                 "colours": list(dict.fromkeys(c for c in data.get("colours") or [] if c in COLOURS))[:2], "things": things, "words": words}
        if len(brief["colours"]) < 2:
            brief["colours"] = []
        worn = str(data.get("worn") or "").strip(" .")
        nothing = not worn or worn.lower().startswith(("none", "nothing", "no "))
        if all(brief.values()) and (nothing or _clean(worn, 60)):
            brief["worn"] = "" if nothing else _clean(worn, 60)
            return brief, i_t, o_t
        missing = ", ".join([k for k, v in brief.items() if not v] or ["worn"])
        say(f"the picture instruction was not usable ({missing}): {json.dumps(data, ensure_ascii=False)[:300]}")
        msgs = [*msgs, {"role": "user", "content": f"These fields were empty or not allowed: {missing}. Write them again in plain words and follow every rule."}]
    raise ValueError("the text model gave no usable picture instruction")


# ---------------------------------------------------------------- make

def free_gb() -> float:
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) / 1024 / 1024
    return 0.0


def unload_text_model() -> None:
    """Ask Ollama to give its memory back. It finishes a running answer first and loads again on the next request."""
    try:
        for m in requests.get(f"{OLLAMA_URL}/api/ps", timeout=10).json().get("models") or []:
            requests.post(f"{OLLAMA_URL}/api/generate", json={"model": m.get("name") or m.get("model"), "keep_alive": 0}, timeout=60)
    except Exception as err:
        say(f"could not unload the text model: {err}")
    end = time.time() + 40
    while free_gb() < START_GB and time.time() < end:
        time.sleep(1)


def _right_card(asked: list, got: Any) -> None:
    """An old make_picture.py or picture_worker.py always writes "Thank You". That is fine for volunteers, but never for students."""
    if asked != CARD["volunteer"] and got != asked:
        raise RuntimeError("make_picture.py or picture_worker.py on the host is an old version, please replace both")


def _ask_worker(job: dict, out: Path) -> dict[str, dict]:
    """Let the worker on the host make the pictures and save them here."""
    try:
        r = requests.post(f"{WORKER_URL}/make", json={k: job[k] for k in ("person", "things", "colours", "shapes", "seed", "event", "card")},
                          headers={"X-Picture-Token": WORKER_TOKEN}, timeout=(5, MAX_SECONDS + 120))
    except Exception as err:
        raise RuntimeError(f"the picture worker at {WORKER_URL} does not answer ({type(err).__name__})") from None
    try:
        body = r.json()
    except ValueError:
        body = {}
    if r.status_code != 200:
        raise RuntimeError(f"picture worker: {body.get('error') or 'HTTP ' + str(r.status_code)}")
    _right_card(job["card"], body.get("card"))
    done = {}
    for kind, p in (body.get("pictures") or {}).items():
        if KIND.fullmatch(kind):
            (out / f"{kind}.png").write_bytes(base64.b64decode(p["png"]))
            done[kind] = {"file": str(out / f"{kind}.png"), "w": int(p["w"]), "h": int(p["h"])}
    say(f"the worker made {', '.join(done) or 'nothing usable'}")
    return done


def describe(brief: dict) -> str:
    return (f"{brief['person']}, wearing {brief['clothes']}{' and ' + brief['worn'] if brief['worn'] else ''}; "
            f"{' and '.join(brief['colours'])} background with {', '.join(brief['things'])}")


def make(brief: dict, event: str, audience: str = "volunteer", only: tuple = (), shapes: Optional[dict] = None) -> dict[str, dict]:
    """Make the person, the background and its objects. Returns {"person": {"file", "w", "h"}, "back": ..., "thing0": ...} with only the good ones.
    `only`: for a change request, just these ("person" and/or "things"), with `shapes` = width / height of the pictures they replace. Raises when it cannot run."""
    worker = DIR / "make_picture.py"
    for need in () if WORKER_URL else (worker, Path(PYTHON), DIR / "PatrickHand-Regular.ttf"):
        if not need.exists():
            raise RuntimeError(f"{need} is missing")
    DIR.mkdir(parents=True, exist_ok=True)
    with open(DIR / "job.lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError("another picture is being made right now") from None
        with _db() as c:
            if c.execute("SELECT count(*) FROM runs WHERE at>?", (time.time() - 86400,)).fetchone()[0] >= PER_DAY:
                raise RuntimeError(f"the limit of {PER_DAY} new pictures a day is reached")
            c.execute("INSERT INTO runs VALUES (?)", (time.time(),))
        if not WORKER_URL:
            unload_text_model()
            if free_gb() < START_GB:
                raise RuntimeError(f"only {free_gb():.0f} GB memory is free, {START_GB:.0f} GB is needed")
        out = DIR / "made" / time.strftime("%Y%m%d-%H%M%S")
        out.mkdir(parents=True, exist_ok=True)
        job = {"person": PERSON_PROMPT.format(person=brief["person"], clothes=brief["clothes"], worn=f" and {brief['worn']}" if brief["worn"] else "") if not only or "person" in only else "",
               "things": [THING_PROMPT.format(thing=t) for t in brief["things"]] if not only or "things" in only else [],
               "colours": [] if only else [COLOURS[c] for c in brief["colours"]], "shapes": shapes or {},
               "out": str(out), "seed": random.randrange(1, 10**6), "card": CARD[audience]}
        (out / "job.json").write_text(json.dumps({**job, "event": event}, indent=1), "utf-8")
        say(f"making pictures for “{event}”: {describe(brief) if not only else ' and '.join(['a new person'] * ('person' in only) + brief['things'] * ('things' in only))}")
        started = time.time()
        if WORKER_URL:
            try:
                return _ask_worker({**job, "event": event}, out)
            except RuntimeError:
                with _db() as c:  # nothing was made, so it does not count for today
                    c.execute("DELETE FROM runs WHERE rowid=(SELECT max(rowid) FROM runs)")
                raise
        with open(out / "log.txt", "w") as log:
            p = subprocess.Popen([PYTHON, str(worker), str(out / "job.json")], stdout=log, stderr=subprocess.STDOUT, start_new_session=True, cwd=str(DIR))
            why = ""
            try:
                while p.poll() is None:
                    if free_gb() < STOP_GB:
                        why = "memory got low, so the text model goes first"
                    elif time.time() - started > MAX_SECONDS:
                        why = f"it took longer than {MAX_SECONDS} seconds"
                    if why:
                        break
                    time.sleep(0.5)
            finally:
                if p.poll() is None:
                    os.killpg(p.pid, signal.SIGKILL)
                    p.wait()
        if why:
            raise RuntimeError(f"the picture job was stopped: {why}")
        if p.returncode or not (out / "result.json").exists():
            raise RuntimeError(f"the picture job failed, see {out / 'log.txt'}")
        sizes = json.loads((out / "result.json").read_text("utf-8"))
        _right_card(job["card"], sizes.pop("card", None))
        if sizes.pop("style", None) != 3:
            raise RuntimeError("make_picture.py is an old version, please replace it")
        say(f"made {', '.join(sizes) or 'nothing usable'} in {time.time() - started:.0f}s")
        return {k: {"file": str(out / f"{k}.png"), "w": v[0], "h": v[1]} for k, v in sizes.items() if KIND.fullmatch(k)}


# ---------------------------------------------------------------- Canva

def _texts(node: Any, key: str = ""):
    if isinstance(node, dict):
        for k, v in node.items():
            yield from _texts(v, k)
    elif isinstance(node, list):
        for v in node:
            yield from _texts(v, key)
    elif isinstance(node, str):
        yield key, node


def asset_id(answer: Any) -> str:
    """The picture's ID in Canva's upload answer. Canva picture IDs start with M and have 11 characters."""
    found = [(k, v) for k, v in _texts(answer) if re.fullmatch(r"M[A-Za-z0-9_-]{10}", v)]
    found.sort(key=lambda x: not re.search(r"media|asset", x[0], re.I))
    return found[0][1] if found else ""


def upload(call: Callable[[str, dict], Any], file: str) -> str:
    """Put one picture in the Canva library and return its ID."""
    answer = call("create-upload-url", {"user_intent": "Upload a certificate picture made by Team Everest"})
    url = next((v for _, v in _texts(answer) if v.startswith("https://")), "")
    if not url:
        raise RuntimeError("Canva gave no upload address")
    r = requests.post(url, data=Path(file).read_bytes(), headers={"Content-Type": "application/octet-stream"}, timeout=120)
    if r.status_code >= 300:
        raise RuntimeError(f"Canva refused the upload: HTTP {r.status_code} {r.text[:200]}")
    try:
        body = r.json()
    except ValueError:
        body = {"text": r.text}
    found = asset_id(body) or next(iter(re.findall(r"\bM[A-Za-z0-9_-]{10}\b", r.text)), "")
    if not found:
        raise RuntimeError(f"no picture ID in Canva's answer: {r.text[:300]}")
    return found


def upload_and_add(call: Callable[[str, dict], Any], made: dict[str, dict], brief: dict, event: str, audience: str = "volunteer", grp: str = "") -> dict[str, dict]:
    out = {}
    grp = grp or f"{time.time():.3f}"
    for kind, m in made.items():
        asset = upload(call, m["file"])
        who = brief.get("who", "") if kind == "person" else ""
        label = m.get("label") or (brief["things"][int(kind[-1])] if kind.startswith("thing") and int(kind[-1]) < len(brief["things"]) else "")
        with _db() as c:
            n = c.execute("INSERT INTO pictures (made, event, kind, who, words, asset, w, h, file, card, label, grp) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                          (time.time(), event, kind, who, json.dumps(brief["words"]), asset, m["w"], m["h"], m["file"], " ".join(CARD[audience]), label, grp)).lastrowid
        out[kind] = {"id": n, "asset": asset, "w": m["w"], "h": m["h"], "who": who, "label": label, "grp": grp}
    return out


def _test() -> None:
    """Upload one small test picture and show Canva's answer. It adds one picture to your Canva uploads and changes no design."""
    import struct
    import zlib

    import db
    from backend.services.certificate_service import call, mcp_session

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    test = Path("/tmp/te_upload_test.png")
    row = b"\0" + bytes((217, 194, 245)) * 300
    test.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 300, 200, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(row * 200)) + chunk(b"IEND", b""))
    try:
        with _db():
            print("OK      library folder can be written:", DIR)
    except Exception as err:
        print(f"PROBLEM library folder {DIR}: {err}")
    if WORKER_URL:
        try:
            r = requests.get(f"{WORKER_URL}/health", headers={"X-Picture-Token": WORKER_TOKEN}, timeout=10)
            print("OK      worker answers:" if r.status_code == 200 and r.json().get("ok") else "PROBLEM worker:", r.text[:300])
        except Exception as err:
            print(f"PROBLEM worker {WORKER_URL} does not answer: {err}")
    else:
        for need in (DIR / "make_picture.py", Path(PYTHON), DIR / "PatrickHand-Regular.ttf"):
            print("OK     " if need.exists() else "MISSING", need)
        print(f"Memory free: {free_gb():.0f} GB.")
    print(f"New pictures are {'ON' if ENABLED else 'OFF'}.")
    for n in range(1, 200):
        c = db.get_mcp_connector(n, include_secrets=True)
        if c and "canva" in str(c.get("url") or "").lower():
            with mcp_session(c) as sess:
                print("Upload works. Canva picture ID:", upload(lambda t, a: call(sess, t, a), str(test)))
            return
    print("No Canva connector found.")


if __name__ == "__main__":
    _test()