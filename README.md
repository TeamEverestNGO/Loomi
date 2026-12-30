<p align="center">
  <img src="./.github/banner.svg" alt="Team Everest — Loomi" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React_18_%C2%B7_Vite-0F172A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 18 · Vite" />
  <img src="https://img.shields.io/badge/FastAPI_%C2%B7_Python_3.12-0F172A?style=flat-square&logo=fastapi&logoColor=009688" alt="FastAPI · Python 3.12" />
  <img src="https://img.shields.io/badge/PostgreSQL_%C2%B7_SQLite-0F172A?style=flat-square&logo=postgresql&logoColor=4169E1" alt="PostgreSQL · SQLite" />
  <img src="https://img.shields.io/badge/Docker_%C2%B7_ARM64-0F172A?style=flat-square&logo=docker&logoColor=2496ED" alt="Docker · ARM64" />
  <img src="https://img.shields.io/badge/Coolify_%C2%B7_v4.7.13-0F172A?style=flat-square&logo=coolify&logoColor=A78BFA" alt="Coolify · v4.7.13" />
</p>

<p align="center">
  <a href="#overview">Overview</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#deployment">Deployment</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#reference">Reference</a>
</p>

> [!IMPORTANT]
> **Deployment Guardrail (Developers & AI Coding Agents)**
> This repository is deployed solely via **Coolify v4.7.13 Docker Compose** (`Base directory: /`, `/docker-compose.yml`).
> **Internal application** — both **Staging** and **Production** run on **`DGX Spark`** (ARM64).
> Do **not** add fixed `container_name:`, do **not** add host `ports:` bindings, and do **not** commit `.env` files.
> Preserve internal ports (**frontend `8092`**, **backend `8091`**), non-root runtime users (`101:101` / `1001:1001`), ARM64 image compatibility, persistent volumes (`/app/data`, `/app/hf-cache`, `/app/data/te-pictures`), and health endpoints (`/health` & `/api/models`).

---

## Overview

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Chandra OCR 2 &amp; Vision-Language</strong><br/>
      Layout-aware extraction powered by local vLLM (<code>chandra</code>) and Ollama (<code>qwen3.6:35b</code>) with bounding-box sync and table parsing.
    </td>
    <td width="50%" valign="top">
      <strong>AI Workspaces, Dots &amp; Skills</strong><br/>
      Interactive chat threads, reusable extraction skills, MCP connectors (Canva / Zoho / Airtable), and audio/video transcription via Faster-Whisper.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Developer API &amp; Pipelines</strong><br/>
      OpenAI-compatible <code>/v1/ocr</code> and <code>/v1/models</code> endpoints with SHA-256 hashed API keys, plus Zoho Creator / WorkDrive automation pipelines.
    </td>
    <td width="50%" valign="top">
      <strong>Authentik SSO &amp; Dual DB</strong><br/>
      Protected by Authentik ForwardAuth / session login with PostgreSQL (<code>DATABASE_URL</code>) primary storage and SQLite WAL fallback (<code>/app/data/chandra.db</code>).
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
%%{init: {'theme': 'dark', 'themeVariables': {'primaryColor': '#1E293B', 'primaryTextColor': '#F8FAFC', 'primaryBorderColor': '#475569', 'lineColor': '#F59E0B', 'secondaryColor': '#0F172A', 'tertiaryColor': '#1E293B', 'edgeLabelBackground': '#0F172A'}}}%%
flowchart LR
    U["Staff User<br/>(HTTPS)"] --> CF["Cloudflare<br/>Zero Trust"]
    CF -->|"DGX Spark Tunnel → 127.0.0.1:80<br/>(Stage & Prod)"| TR["Coolify<br/>Traefik Proxy"]
    TR -->|":8092"| FE["Frontend<br/>(Nginx 1.27)"]
    FE -->|"/api, /v1 → :8091"| BE["Backend<br/>(FastAPI / Py 3.12)"]
    BE --> DB["PostgreSQL<br/>(supabase_loomi_net)"]
    BE --> VOL["Volumes<br/>/app/data · /app/hf-cache"]
    BE --> LLM["Host vLLM :8100<br/>& Ollama :11434"]
```

Single public domain per environment: Nginx serves the React SPA and proxies `/api/` and `/v1/` internally to `http://backend:8091` over the Coolify stack network (with WebSocket headers and `100M` upload limit). The backend is never exposed directly.

---

## Deployment

| Setting | Staging | Production |
| :--- | :--- | :--- |
| **Branch** | `stage` | `main` |
| **Server** | `DGX Spark` (ARM64) | `DGX Spark` (ARM64) |
| **Coolify App UUID** | `n3fj29nktzh3hrhpqlirnabz` | `xv9f7umsjudip4ku8qzrqxlo` |
| **Public URL** | `https://stage-loomi.teameverest.ngo` | `https://loomi.teameverest.ngo` |
| **Ingress** | Cloudflare Zero Trust (`DGX-Spark@Team Everest` → `127.0.0.1:80`) | Cloudflare Zero Trust (`DGX-Spark@Team Everest` → `127.0.0.1:80`) |
| **`APP_ENV`** | `stage` | `prod` |
| **Container Prefix** *(UI)* | `loomi-stage-` | `loomi-prod-` |
| **Search Indexing** | Disabled | Disabled |
| **Coolify Default Vars** | Disabled | Enabled |
| **Log Drain** | Enabled | Enabled |

**Release flow:** `feature/*` → `stage` → verify on DGX Spark → PR → `main` → deploy Production on DGX Spark.

<details>
<summary><strong>Rules for Developers &amp; AI Coding Agents</strong></summary>

- **Project:** Coolify project `Loomi` (`koxukuolnkfhb4tjgrzcfubc`), GitHub App `team-everest-coolify`, Compose path `/docker-compose.yml`.
- **Immutable image tags:** `teameverest/loomi-{frontend,backend}:${APP_ENV:-local}-${SOURCE_COMMIT:-dev}` (never use bare `:latest`).
- **No fixed names or host ports:** Keep `container_name:` and host `ports:` omitted so rolling updates never collide.
- **Stateful storage:**
  - `chandra_data` → `/app/data` (SQLite fallback `chandra.db` & runtime artifacts — isolated per environment)
  - `whisper_cache` → `/app/hf-cache` (HuggingFace / Faster-Whisper model cache — isolated per environment)
  - `/home/team_everest/te-pictures/library-data` → `/app/data/te-pictures` (shared host picture library; keep `CERT_NEW_PICTURES=0` on Staging)
- **External network & host models:** Keep `supabase_loomi_net` (`external: true`) for Postgres connectivity and `extra_hosts: host.docker.internal:host-gateway` for host vLLM (`8100`) & Ollama (`11434`).
- **Coolify v4.7.13 API tips:**
  - Pass `http://<domain>:8092` in `docker_compose_domains` AND set `ports_exposes: "8092"`. Do **not** pass a separate `port` key.
  - `custom_name_prefix`, `noindex_domains`, and the per-app **Log drain** toggle should be verified in the Coolify UI.
  - Always **redeploy** after changing a domain's internal port so Traefik regenerates the routing label.
- **Never commit secrets** and never push directly to `main` for unreviewed changes.

</details>

---

## Quick Start

**Prerequisites:** Python 3.12+, Node.js 22+, Docker Compose v2, and access to vLLM (`8100`) / Ollama (`11434`) or configured backend credentials.

```sh
# 1. Configure environment (gitignored)
cp .env.example .env

# 2. Start backend (port 8091)
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
PORT=8091 python ocr_app.py

# 3. Start frontend (separate terminal)
cd frontend && npm ci && npm run dev
```

```sh
# Validate Compose configuration (zero secrets printed)
docker compose -f docker-compose.yml --env-file .env.example config --quiet
```

---

## Reference

<details>
<summary><strong>Repository Map</strong></summary>

```text
Loomi/
├── .github/banner.svg         # Offline README header banner
├── backend/
│   ├── Dockerfile             # Multi-stage Python 3.12-slim runtime (UID 1001)
│   ├── config.py              # Env configuration & model registry
│   ├── db/                    # PostgreSQL/SQLite compat layer & repositories
│   ├── routers/               # FastAPI routers (auth, ocr, v1, pictures, pipelines, ...)
│   └── services/              # OCR, LLM client, audio, Authentik, WorkDrive, pictures
├── frontend/
│   ├── Dockerfile             # Multi-stage Node 22 build + Nginx 1.27-unprivileged (UID 101)
│   ├── .dockerignore          # Scoped ignore list for ./frontend build context
│   ├── nginx.conf.template    # /health, /api & /v1 proxy, /downloads/, SPA fallback
│   └── src/                   # React 18 + Vite + Tailwind source
├── ocr_app.py                 # FastAPI entrypoint
├── db.py                      # Backward-compatible facade over backend/db/
├── docker-compose.yml         # Coolify-ready Compose stack
├── .dockerignore              # Root build context exclusions
└── .env.example               # Sanitized Coolify Bulk Editor template
```

</details>

<details>
<summary><strong>Environment Variables</strong></summary>

Configure in Coolify under **Application → Environment Variables** using `.env.example`. *(In Coolify's staging resource, enter staging values inside the section labeled **Production**.)*

| Group | Variables |
| :--- | :--- |
| **Build + Runtime** | `APP_ENV` (`stage` / `prod`) |
| **Runtime Only (Non-secret)** | `APP_BASE_URL`, `API_BASE_URL`, `FRONTEND_PORT`, `BACKEND_PORT`, `CORS_ORIGIN`, `VLLM_URL`, `VLLM_MODEL`, `OLLAMA_URL`, `OLLAMA_PROMPT_MODEL`, `AUTHENTIK_URL`, `AUTHENTIK_FLOW`, `ZOHO_CREATOR_BASE`, `ZOHO_ACCOUNTS_BASE`, `ZOHO_BASE_URL`, `ZOHO_ACCOUNTS_URL`, `ZOHO_ACCOUNT_OWNER`, `ZOHO_APP_LINK_NAME`, `ZOHO_FORM_LINK_NAME`, `WORKDRIVE_API_URL`, `WORKDRIVE_PORTAL_URL`, `CERT_NEW_PICTURES`, `CERT_PICTURE_DIR`, `CERT_PICTURE_URL`, `CERT_PICTURE_SECONDS`, `CERT_NEW_PICTURES_PER_DAY`, `CERT_IMAGE_PROVIDER`, `CERT_IMAGE_API_URL`, `CERT_IMAGE_MODEL` |
| **Runtime Secrets (`literal`)** | `DATABASE_URL`, `AUTHENTIK_API_TOKEN`, `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, `WORKDRIVE_CLIENT_ID`, `WORKDRIVE_CLIENT_SECRET`, `WORKDRIVE_ROOT_FOLDER_ID`, `WORKDRIVE_REFRESH_TOKEN`, `CERT_PICTURE_TOKEN`, `CERT_IMAGE_API_KEY` |

</details>

<details>
<summary><strong>Health Checks &amp; Security</strong></summary>

- **Health endpoints:** Frontend `GET /health` (`200 ok`) · Backend `GET /api/models` (`200 JSON`)
- **Non-root containers:** Nginx `101:101` · Backend `1001:1001`
- **Graceful shutdown:** Handles `SIGTERM` / `SIGINT` within Coolify's `30s` stop grace period (`--timeout-graceful-shutdown 25`).
- **Uploads & downloads:** Nginx enforces `client_max_body_size 100M` and serves `/downloads/` with `try_files $uri =404;` so missing files never fall back to `index.html`.
- **Developer API:** External callers authenticate with `Authorization: Bearer sk-chandra-...` (SHA-256 hashed in DB).

</details>

<details>
<summary><strong>Logs &amp; Rollback</strong></summary>

- **Logs:** Coolify **Runtime Logs / Deployment Logs** and centralized Grafana & Loki (`https://monitor.teameverest.ngo`).
- **Rollback:** Coolify **Rollback** to the previous immutable commit-tagged image, or revert via PR.
- **Destructive-action guardrail:** Never run `docker compose down -v` or delete `/app/data`, `/app/hf-cache`, `/home/team_everest/te-pictures/library-data`, databases, or backups without explicit approval.

</details>

---

<p align="center">
  <sub>
    Internal <strong>Team Everest</strong> repository — request credentials and Coolify access from the engineering lead.<br/>
    Deployment platform: <a href="https://coolify.teameverest.ngo">coolify.teameverest.ngo</a> &nbsp;·&nbsp;
    License: None declared (private internal repository)
  </sub>
</p>
