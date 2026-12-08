# Chandra OCR 2 (React + Tailwind + FastAPI + SQLite)

Next-generation document intelligence and vision-language OCR web application powered by **Chandra OCR 2** and **vLLM**, featuring SQLite database accounting, Authentik SSO, and an OpenAI-compatible Developer API for external apps.

```
chandra-ocr/
  ocr_app.py            FastAPI backend serving /api, /v1 API, auth, and static assets
  db.py                 SQLite WAL database layer (users, api_keys, extractions, tokens)
  chandra.db            SQLite database instance
  nginx-authentik.conf  Nginx ForwardAuth reverse-proxy configuration template
  static/               Production-compiled React UI (served by FastAPI)
  frontend/             React 18 + Vite + Tailwind CSS source code
```

## Highlights & New Capabilities

- **Chandra 2 Primary Engine**: Runs Chandra 2 exclusively by default for maximum throughput, low token usage, and layout-aware HTML/markdown output.
- **Optional 3-Model Bake-off Switch**: Toggle on demand in the header to run head-to-head benchmarks against `dots.mocr` and `Qwen3-VL 8B Instruct`.
- **Authentik SSO & Login Page**: Full support for Authentik ForwardAuth headers (`X-authentik-username`, `Remote-User`, `X-authentik-email`) and direct session login.
- **Developer API (`/v1/ocr`, `/v1/models`)**: Generate user API keys (`sk-chandra-...`) in the UI to integrate Chandra 2 into external applications (mobile, Python, n8n, Zapier).
- **SQLite Database Accounting**: Automatically tracks every extraction, token usage (prompt tokens, completion tokens, elapsed time), and per-key usage statistics in `chandra.db`.
- **Auto Image Optimization**: High-resolution receipts are automatically normalized with PIL Lanczos filters to eliminate token overflow errors while preserving legibility.

---

## Developer API Quickstart

### 1. Generate an API Key
Open `http://localhost:8090/` -> Click your user profile in the top-right -> Select **API Keys** -> Create a new key. Your key begins with `sk-chandra-...`.

### 2. Extract Text via cURL

```bash
curl -X POST http://localhost:8090/v1/ocr \
  -H "Authorization: Bearer sk-chandra-YOUR_KEY" \
  -F "file=@receipt.jpg" \
  -F "model=chandra"
```

**Response:**
```json
{
  "id": "ext-3",
  "filename": "receipt.jpg",
  "model": "chandra",
  "text": "<div data-bbox=\"261 64 485 84\" data-label=\"Section-Header\"><p>ACME COFFEE SHOP</p></div>...",
  "took": 1.45,
  "usage": {
    "prompt_tokens": 1200,
    "completion_tokens": 162,
    "total_tokens": 1362
  }
}
```

### 3. Extract Text via Python

```python
import requests

api_key = "sk-chandra-YOUR_KEY"
url = "http://localhost:8090/v1/ocr"

with open("receipt.png", "rb") as f:
    response = requests.post(
        url,
        headers={"Authorization": f"Bearer {api_key}"},
        files={"file": ("receipt.png", f, "image/png")},
        data={"model": "chandra"}
    )

data = response.json()
print("Extracted Text:", data["text"])
print("Tokens Used:", data["usage"]["total_tokens"])
```

---

## SQLite Database (`chandra.db`)

All activity is recorded in SQLite with WAL (Write-Ahead Logging) mode:

- `users`: User identity, email, role, auth provider (`authentik`).
- `api_keys`: SHA-256 hashed secret keys, token consumption counters, request counts, and last used timestamps.
- `extractions`: Complete log of processed receipts, filenames, models used, prompt/completion tokens, processing duration, and extracted text.

To query usage stats from terminal:
```bash
sqlite3 chandra.db "SELECT id, filename, model, total_tokens, took_seconds FROM extractions ORDER BY id DESC LIMIT 5;"
```

---

## Nginx & Authentik Setup

Use `nginx-authentik.conf` to secure Chandra behind Authentik with ForwardAuth. External API requests with `Authorization: Bearer sk-chandra-...` automatically pass through without requiring Authentik browser login.

---

## Running the Application

```bash
# In active Python virtual environment:
source ~/chandra-env/bin/activate
PORT=8090 python ocr_app.py
```

Access via SSH tunnel:
```bash
ssh -L 8090:127.0.0.1:8090 team_everest@spark-c73b
```
Then visit `http://localhost:8090`.

## Features

- **High-Fidelity Document Layout Extraction**: Detects titles, headers, paragraphs, lists, formulas, and footers with normalized bounding boxes.
- **Interactive Bounding Box Sync**: Hover over bounding boxes on the scan to highlight corresponding text; hover over text cards to locate them on the scan.
- **Image Controls & Rotation**: Zoom (50% – 400%), fit to width, 90° clockwise/counter-clockwise rotation (ideal for sideways scans).
- **Multi-View Structured Results**:
  - **Document**: Interactive block cards with category badges and per-block copy.
  - **Markdown**: Formatted GitHub-flavored markdown with word & character statistics.
  - **Tables**: Spreadsheet grid with row/column counts, Copy CSV, Copy Markdown Table, and Download CSV.
  - **Plain Text**: Clean text output with reading time estimation.
  - **JSON & BBoxes**: Structured JSON tree with normalized coordinates for API integrations.
  - **Raw Model Output**: Direct inference output from the model.
- **In-Document Search**: Live `Ctrl+F` style search highlighting across all blocks.
- **Instant Demo Samples**: 1-click loading of realistic tax invoices and corporate financial statements without uploading files.
- **Clipboard Paste (`⌘V` / `Ctrl+V`)**: Paste screenshots directly from the clipboard anywhere in the application.
- **Export & Download**: One-click export to `.md`, `.txt`, `.html`, `.json`, `.csv`, and Print/PDF.
- **Dark / Light Modes**: Sleek high-contrast themes inspired by Linear and Raycast.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘ / Ctrl + O` | Open file picker to upload documents |
| `⌘ / Ctrl + V` | Paste screenshot directly from clipboard |
| `1` – `6` | Switch result view tabs (Document, Markdown, Tables, Plain Text, JSON, Raw) |
| `O` | Toggle bounding-box overlay outlines on the scan |
| `R` | Rotate document image clockwise 90° |
| `Shift + R` | Rotate document image counter-clockwise 90° |
| `+` / `-` | Zoom in / Zoom out |
| `0` | Reset zoom to 100% |
| `?` | Toggle keyboard shortcuts dialog |
| `Esc` | Close dialogs or clear selection |

## Run on the Server

```bash
source ~/chandra-env/bin/activate
pip install fastapi uvicorn python-multipart openai
PORT=8090 python ocr_app.py
```

From your local computer through SSH tunnel:
```bash
ssh -L 8090:127.0.0.1:8090 team_everest@spark-c73b
```
Then open `http://localhost:8090` in your browser.

## Developing the Frontend

```bash
cd frontend
npm install
npm run dev        # Live dev server at http://localhost:5173
npm run build      # Compiles production bundle directly into ../static
```

## Docker Deployment (Frontend + Backend)

Both the FastAPI backend (`backend/Dockerfile`) and React/Nginx frontend (`frontend/Dockerfile`, `frontend/nginx.conf.template`) are containerized via `docker-compose.yml`:

```bash
cp .env.example .env          # Optional: override ports, model URLs, or Authentik env vars
docker compose up -d --build  # Builds and starts chandra-ocr-backend + chandra-ocr-frontend
```

Default ports:
- **Frontend (Nginx)**: `http://localhost:8092` (set `FRONTEND_PORT=8090` in `.env` if replacing the standalone Python server).
- **Backend (FastAPI)**: `127.0.0.1:8091` (`BACKEND_PORT=8091` with `network_mode: host` so the container can reach localhost-bound `chandra-vllm` on `8100` and Ollama on `11434`).
- **Coolify / bridge-network deployments**: replace `network_mode: host` with a shared Docker network, expose `BACKEND_PORT=8090`, and set `API_UPSTREAM=backend:8090`.
- Persistent SQLite storage and HuggingFace/Whisper model cache are stored in the `chandra_data` (`/app/data/chandra.db`) and `whisper_cache` volumes.

## Project Structure

```text
chandra-ocr/
├── ocr_app.py                     # FastAPI entrypoint & static SPA fallback
├── db.py                          # Backward-compatible facade over backend/db/
├── backend/
│   ├── Dockerfile                 # Python 3.12-slim backend container
│   ├── config.py                  # Env configuration & model registry
│   ├── deps.py, schemas.py        # Auth/admin dependencies & Pydantic models
│   ├── db/                        # Modular SQLite repositories
│   │   ├── core.py                # Connection helpers & schema migrations
│   │   ├── users.py, keys.py      # Users, sessions & API key CRUD
│   │   ├── extractions.py         # Extraction history & chat threads
│   │   ├── cloud_models.py        # Cloud model limits & usage tracking
│   │   ├── skills.py, admin.py    # Extraction skills & admin queries
│   │   └── __init__.py
│   ├── routers/                   # FastAPI routers (auth, chat, ocr, api_v1, admin, ...)
│   └── services/
│       ├── progress.py            # Per-job extraction progress store
│       ├── image_prep.py          # PDF/image conversion & bounding-box prep
│       ├── llm_client.py          # vLLM / Ollama / cloud model streaming client
│       ├── ocr_engine.py          # High-level OCR & chat orchestration
│       ├── audio_engine.py, authentik.py, web_search.py
└── frontend/
    ├── Dockerfile                 # Multi-stage Vite builder + Nginx runtime
    ├── nginx.conf.template        # Reverse proxy (/api, /v1) + SPA history fallback
    └── src/components/
        ├── ChatView.jsx           # Chat container + chat/* submodules
        ├── chat/                  # chatUtils, tableParser, chatStyles, MarkdownBody,
        │                          # TablePreview, ThinkingBlock, MessageParts, ArtifactPanel
        ├── GlyphMoundVoiceInput.jsx + voice/glyphEngine.js
        ├── Sidebar.jsx            + sidebar/{sidebarHelpers.js,SidebarMenus.jsx}
        ├── ApiKeysModal.jsx       + apikeys/{apiKeyHelpers.jsx,KeysTab.jsx,CodeSamplesTab.jsx,ExtractionHistoryTab.jsx}
        └── AdminDatabaseModal.jsx + admin/{adminHelpers.jsx,ExtractionPanel.jsx,CloudLimitsManager.jsx}
```
