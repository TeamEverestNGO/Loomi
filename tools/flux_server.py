"""Optional: run an open image model on your own GPU for certificate backgrounds.

Exposes an OpenAI-compatible endpoint, POST /v1/images/generations, which image_gen.py calls.
Default model: FLUX.1 [schnell] (4 steps, fast). Any diffusers FLUX checkpoint works via FLUX_MODEL.

Install (in a separate venv from vLLM is easiest):
    pip install "diffusers>=0.30" transformers accelerate sentencepiece protobuf torch fastapi uvicorn
Run:
    FLUX_MODEL=black-forest-labs/FLUX.1-schnell python tools/flux_server.py      # listens on :8189
Point the app at it:
    CERT_IMAGE_PROVIDER=openai CERT_IMAGE_API_URL=http://127.0.0.1:8189/v1 CERT_IMAGE_MODEL=flux-schnell

Notes
- vLLM reserves most GPU memory by default (gpu_memory_utilization=0.9). Lower it, use a second GPU,
  or keep FLUX_CPU_OFFLOAD=1 (slower, much less VRAM).
- You may need to accept the model's terms on Hugging Face and set HF_TOKEN before the first download.
- Images are cached by prompt in the app, so a batch for one event generates one background.
"""
import base64
import io
import os
import threading
import time
from typing import Optional

import torch
import uvicorn
from diffusers import FluxPipeline
from fastapi import FastAPI
from pydantic import BaseModel

MODEL = os.getenv("FLUX_MODEL", "black-forest-labs/FLUX.1-schnell")
STEPS = int(os.getenv("FLUX_STEPS", "4"))
GUIDANCE = float(os.getenv("FLUX_GUIDANCE", "0.0"))  # schnell is guidance-distilled; use ~3.5 for FLUX.1 [dev]
OFFLOAD = os.getenv("FLUX_CPU_OFFLOAD", "1") == "1"
PORT = int(os.getenv("FLUX_PORT", "8189"))

pipe = FluxPipeline.from_pretrained(MODEL, torch_dtype=torch.bfloat16)
if OFFLOAD:
    pipe.enable_model_cpu_offload()
else:
    pipe.to("cuda")
_gpu_lock = threading.Lock()  # one image at a time on the GPU

app = FastAPI(title="FLUX image server")


class GenerateRequest(BaseModel):
    prompt: str
    size: str = "1216x832"
    n: int = 1
    model: Optional[str] = None
    response_format: Optional[str] = "b64_json"
    seed: Optional[int] = None


@app.get("/health")
def health() -> dict:
    return {"ok": True, "model": MODEL}


@app.post("/v1/images/generations")
def generate(req: GenerateRequest) -> dict:
    w, h = (int(x) for x in req.size.lower().split("x", 1))
    w, h = max(256, w // 16 * 16), max(256, h // 16 * 16)
    generator = torch.Generator("cpu").manual_seed(req.seed) if req.seed is not None else None
    t0 = time.time()
    with _gpu_lock:
        image = pipe(
            req.prompt, width=w, height=h, num_inference_steps=STEPS, guidance_scale=GUIDANCE,
            max_sequence_length=256, generator=generator,
        ).images[0]
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    print(f"[flux] {w}x{h} in {time.time() - t0:.1f}s", flush=True)
    return {"created": int(time.time()), "data": [{"b64_json": base64.b64encode(buf.getvalue()).decode()}]}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT)
