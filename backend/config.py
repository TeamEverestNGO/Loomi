"""Application configuration, paths, prompts, and model registry."""
import json
import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT_DIR / "static"
CONFIG_FILE = Path(os.getenv("MODELS_FILE", ROOT_DIR / "models.json"))


def _load_dotenv(env_path: Path) -> None:
    """Populate os.environ from a local .env file without overriding existing vars."""
    if not env_path.is_file():
        return
    for raw in env_path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv(ROOT_DIR / ".env")

HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8090"))
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGIN", "").split(",") if o.strip()]

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
OLLAMA_PROMPT_MODEL = os.getenv("OLLAMA_PROMPT_MODEL", "qwen3.6:35b")

AUTHENTIK_URL = os.getenv("AUTHENTIK_URL", "https://authentik.teameverest.ngo").rstrip("/")
AUTHENTIK_FLOW = os.getenv("AUTHENTIK_FLOW", "default-authentication-flow")
AUTHENTIK_API_TOKEN = os.getenv("AUTHENTIK_API_TOKEN", "")

DEFAULT_PROMPT = (
    "Read all the text in this image exactly as written, including handwriting, "
    "stamps and signatures. Keep the reading order. Output tables as HTML <table> "
    "and everything else as plain text. Do not correct, translate or add anything."
)
CHANDRA_FALLBACK_PROMPT = (
    "OCR this image to HTML. Return all text exactly as written. Wrap each "
    'block in <div data-bbox="x0 y0 x1 y1" data-label="Text|Table|..."> '
    "using coordinates normalised to 0-1000, and keep tables as <table>."
)


def load_models() -> dict:
    """Load configured OCR models from models.json or environment defaults, applying env overrides."""
    if CONFIG_FILE.exists():
        data = json.loads(CONFIG_FILE.read_text())
    else:
        data = [
            {
                "id": "chandra",
                "label": "Chandra 2",
                "kind": "chandra",
                "url": os.getenv("VLLM_URL", "http://127.0.0.1:8100/v1"),
                "model": os.getenv("VLLM_MODEL", "chandra"),
            },
        ]
    models = {m["id"]: m for m in data}
    if "chandra" in models:
        if os.getenv("VLLM_URL"):
            models["chandra"]["url"] = os.getenv("VLLM_URL")
        if os.getenv("VLLM_MODEL"):
            models["chandra"]["model"] = os.getenv("VLLM_MODEL")
    return models
