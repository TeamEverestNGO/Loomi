"""
Chandra OCR 2 Server Entrypoint:
- Wires FastAPI middleware, modular routers, static React UI, and SPA fallback.
"""
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.config import HOST, PORT, STATIC_DIR, load_models
from backend.routers import admin, audio, auth, dots, extractions, keys, mcp, ocr, skills, v1

app = FastAPI(title="Chandra OCR 2 Intelligence Platform")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(keys.router)
app.include_router(extractions.router)
app.include_router(admin.router)
app.include_router(skills.router)
app.include_router(dots.router)
app.include_router(mcp.router)
app.include_router(audio.router)
app.include_router(v1.router)
app.include_router(ocr.router)

if (STATIC_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")


@app.get("/")
def index():
    index_file = STATIC_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return {"service": "chandra-ocr-backend", "status": "ok"}


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    if full_path.startswith(("api/", "v1/", "assets/")):
        raise HTTPException(status_code=404, detail="Not Found")
    static_root = STATIC_DIR.resolve()
    candidate = (static_root / full_path).resolve()
    if full_path and static_root.is_dir() and candidate.is_relative_to(static_root) and candidate.is_file():
        return FileResponse(candidate)
    index_file = STATIC_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    raise HTTPException(status_code=404, detail="Not Found")


if __name__ == "__main__":
    models = load_models()
    for m in models.values():
        print(f"[ocr] {m['id']:10s} {m['url']}  (model name: {m['model']})", flush=True)
    uvicorn.run(app, host=HOST, port=PORT)
