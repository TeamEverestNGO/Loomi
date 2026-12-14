"""Self-training pipeline: capture corrected OCR/chat examples, export JSONL, LoRA fine-tune, and deploy to Ollama."""
import importlib.util
import json
import os
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Optional

from backend.db.core import get_db

TRAINING_DIR = Path(os.getenv("LOOMI_TRAINING_DIR", "data/training"))
DEFAULT_BASE_MODEL = os.getenv("OLLAMA_PROMPT_MODEL", "qwen3.6:35b")


def list_training_dashboard(user_id: Optional[int] = None, limit: int = 200) -> dict[str, Any]:
    with get_db() as conn:
        examples = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM training_examples ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        ]
        runs = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM training_runs ORDER BY id DESC LIMIT 30"
            ).fetchall()
        ]
        total = conn.execute("SELECT count(*) FROM training_examples").fetchone()[0]
        approved = conn.execute("SELECT count(*) FROM training_examples WHERE approved = 1").fetchone()[0]
    return {
        "ok": True,
        "stats": {
            "total": int(total),
            "approved": int(approved),
            "pending": int(total) - int(approved),
            "runs": len(runs),
        },
        "examples": examples,
        "runs": runs,
    }


def save_example(user_id: Optional[int], data: dict[str, Any]) -> dict[str, Any]:
    source = str(data.get("source") or "chat").strip()
    extraction_id = data.get("extraction_id")
    skill_name = str(data.get("skill_name") or "").strip()
    model = str(data.get("model") or DEFAULT_BASE_MODEL).strip()
    filename = str(data.get("filename") or "").strip()
    image_path = str(data.get("image_path") or "").strip()
    prompt = str(data.get("prompt") or "Extract all visible text and structured fields accurately.").strip()
    original_output = str(data.get("original_output") or "")
    corrected_output = str(data.get("corrected_output") or original_output).strip()
    if not corrected_output:
        raise ValueError("corrected_output is required")
    approved = 1 if data.get("approved", True) else 0

    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO training_examples
                (user_id, source, extraction_id, skill_name, model, filename, image_path, prompt, original_output, corrected_output, approved)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, source, extraction_id, skill_name, model, filename, image_path, prompt, original_output, corrected_output, approved),
        )
        row = dict(conn.execute("SELECT * FROM training_examples WHERE id = ?", (cur.lastrowid,)).fetchone())
    return row


def update_example(example_id: int, data: dict[str, Any]) -> Optional[dict[str, Any]]:
    fields = []
    args: list[Any] = []
    for key in ("prompt", "corrected_output", "skill_name", "model"):
        if key in data and data[key] is not None:
            fields.append(f"{key} = ?")
            args.append(str(data[key]))
    if "approved" in data and data["approved"] is not None:
        fields.append("approved = ?")
        args.append(1 if data["approved"] else 0)
    if not fields:
        return None
    fields.append("updated_at = CURRENT_TIMESTAMP")
    args.append(example_id)
    with get_db() as conn:
        conn.execute(f"UPDATE training_examples SET {', '.join(fields)} WHERE id = ?", args)
        row = conn.execute("SELECT * FROM training_examples WHERE id = ?", (example_id,)).fetchone()
        return dict(row) if row else None


def delete_example(example_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM training_examples WHERE id = ?", (example_id,))
        return cur.rowcount > 0


def import_from_extractions(user_id: Optional[int] = None, limit: int = 100) -> dict[str, Any]:
    """Import General Chat / OCR rows from extractions table into training_examples (skipping duplicates)."""
    with get_db() as conn:
        existing_ids = {
            r[0]
            for r in conn.execute(
                "SELECT extraction_id FROM training_examples WHERE extraction_id IS NOT NULL"
            ).fetchall()
        }
        rows = conn.execute(
            "SELECT id, user_id, filename, model, prompt, text FROM extractions "
            "WHERE text IS NOT NULL AND trim(text) != '' ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
        imported = 0
        skipped = 0
        for r in rows:
            if r["id"] in existing_ids:
                skipped += 1
                continue
            prompt = (r["prompt"] or "").strip() or (
                f"Extract all text, tables, and structured content from {r['filename'] or 'this document'} accurately."
            )
            conn.execute(
                """
                INSERT INTO training_examples
                    (user_id, source, extraction_id, model, filename, prompt, original_output, corrected_output, approved)
                VALUES (?, 'ocr', ?, ?, ?, ?, ?, ?, 1)
                """,
                (r["user_id"] or user_id, r["id"], r["model"] or DEFAULT_BASE_MODEL, r["filename"] or "", prompt, r["text"], r["text"]),
            )
            imported += 1
    return {"ok": True, "imported": imported, "skipped": skipped}


def export_dataset_jsonl(dest_path: Optional[Path] = None) -> tuple[Path, int]:
    TRAINING_DIR.mkdir(parents=True, exist_ok=True)
    out = dest_path or (TRAINING_DIR / "training_dataset.jsonl")
    out.parent.mkdir(parents=True, exist_ok=True)
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM training_examples WHERE approved = 1 ORDER BY id ASC"
        ).fetchall()
    lines = []
    for r in rows:
        sys_msg = (
            f"You are Loomi AI ({r['skill_name']})."
            if r["skill_name"]
            else "You are Loomi AI, an expert document OCR and structured extraction assistant."
        )
        record = {
            "messages": [
                {"role": "system", "content": sys_msg},
                {"role": "user", "content": r["prompt"] or "Extract all content accurately."},
                {"role": "assistant", "content": r["corrected_output"]},
            ],
            "metadata": {
                "id": r["id"],
                "source": r["source"],
                "filename": r["filename"],
                "model": r["model"],
            },
        }
        if r["image_path"]:
            record["images"] = [r["image_path"]]
        lines.append(json.dumps(record, ensure_ascii=False))
    out.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    return out, len(lines)


def _check_training_deps(py_bin: str) -> list[str]:
    required = ("torch", "transformers", "peft", "trl", "datasets")
    if py_bin == sys.executable:
        return [p for p in required if importlib.util.find_spec(p) is None]
    code = (
        "import importlib.util, sys; "
        f"missing=[p for p in {list(required)!r} if importlib.util.find_spec(p) is None]; "
        "print(','.join(missing))"
    )
    res = subprocess.run([py_bin, "-c", code], capture_output=True, text=True, timeout=15)
    if res.returncode != 0:
        return list(required)
    out = res.stdout.strip()
    return [x for x in out.split(",") if x]


def _execute_training_run(run_id: int) -> None:
    with get_db() as conn:
        run = dict(conn.execute("SELECT * FROM training_runs WHERE id = ?", (run_id,)).fetchone())
        conn.execute("UPDATE training_runs SET status = 'running' WHERE id = ?", (run_id,))

    run_dir = TRAINING_DIR / f"run_{run_id}"
    adapter_dir = run_dir / "adapter"
    dataset_path = Path(run["dataset_path"])
    py_bin = os.getenv("LOOMI_TRAIN_PYTHON", sys.executable)
    logs: list[str] = [f"[train] Starting run #{run_id} on {run['base_model']} -> {run['output_model_name']}"]

    try:
        missing = _check_training_deps(py_bin)
        if missing:
            raise RuntimeError(
                f"Missing ML training packages in {py_bin}: {', '.join(missing)}. "
                f"Install with: {py_bin} -m pip install torch transformers peft trl datasets accelerate bitsandbytes"
            )

        hf_base = os.getenv("LOOMI_HF_BASE_MODEL", "Qwen/Qwen2.5-7B-Instruct")
        train_script = run_dir / "train_lora.py"
        train_script.write_text(
            f"""import json
from datasets import Dataset
from transformers import AutoTokenizer, AutoModelForCausalLM
from peft import LoraConfig
from trl import SFTTrainer, SFTConfig

rows = [json.loads(l) for l in open({str(dataset_path)!r}, encoding='utf-8') if l.strip()]
ds = Dataset.from_list(rows)
tok = AutoTokenizer.from_pretrained({hf_base!r}, trust_remote_code=True)
if tok.pad_token is None:
    tok.pad_token = tok.eos_token

def fmt(ex):
    return {{"text": tok.apply_chat_template(ex["messages"], tokenize=False)}}

ds = ds.map(fmt)
model = AutoModelForCausalLM.from_pretrained({hf_base!r}, device_map="auto", torch_dtype="auto", trust_remote_code=True)
lora = LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, task_type="CAUSAL_LM", target_modules=["q_proj", "v_proj", "k_proj", "o_proj"])
cfg = SFTConfig(
    output_dir={str(adapter_dir)!r},
    num_train_epochs={int(run['epochs'])},
    per_device_train_batch_size=1,
    gradient_accumulation_steps=4,
    learning_rate={float(run['learning_rate'])},
    logging_steps=1,
    save_strategy="no",
)
trainer = SFTTrainer(model=model, train_dataset=ds, peft_config=lora, args=cfg)
trainer.train()
trainer.model.save_pretrained({str(adapter_dir)!r})
tok.save_pretrained({str(adapter_dir)!r})
print("SAVED_ADAPTER", {str(adapter_dir)!r})
""",
            encoding="utf-8",
        )
        proc = subprocess.run([py_bin, str(train_script)], capture_output=True, text=True, timeout=7200)
        logs.append(proc.stdout[-4000:] if proc.stdout else "")
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or "Training failed")[-2000:])

        modelfile = run_dir / "Modelfile"
        modelfile.write_text(f"FROM {run['base_model']}\nADAPTER {adapter_dir.resolve()}\n", encoding="utf-8")
        ol = subprocess.run(["ollama", "create", run["output_model_name"], "-f", str(modelfile)], capture_output=True, text=True, timeout=300)
        logs.append(ol.stdout or ol.stderr or "")
        if ol.returncode != 0:
            raise RuntimeError(f"ollama create failed: {ol.stderr}")

        with get_db() as conn:
            conn.execute(
                "UPDATE training_runs SET status = 'done', adapter_path = ?, log_text = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?",
                (str(adapter_dir), "\n".join(logs), run_id),
            )
    except Exception as exc:
        err = str(exc)
        logs.append(f"[error] {err}")
        with get_db() as conn:
            conn.execute(
                "UPDATE training_runs SET status = 'failed', error_message = ?, log_text = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?",
                (err, "\n".join(logs), run_id),
            )


def start_training_run(
    user_id: Optional[int],
    *,
    base_model: str = DEFAULT_BASE_MODEL,
    output_model_name: str = "loomi-ft:latest",
    epochs: int = 3,
    learning_rate: float = 2e-4,
) -> dict[str, Any]:
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO training_runs (user_id, base_model, output_model_name, epochs, learning_rate, status)
            VALUES (?, ?, ?, ?, ?, 'queued')
            """,
            (user_id, base_model.strip() or DEFAULT_BASE_MODEL, output_model_name.strip() or "loomi-ft:latest", epochs, learning_rate),
        )
        run_id = cur.lastrowid

    run_dir = TRAINING_DIR / f"run_{run_id}"
    dataset_path, count = export_dataset_jsonl(run_dir / "dataset.jsonl")
    if count == 0:
        with get_db() as conn:
            conn.execute(
                "UPDATE training_runs SET status = 'failed', error_message = 'No approved training examples found.', finished_at = CURRENT_TIMESTAMP WHERE id = ?",
                (run_id,),
            )
        raise ValueError("No approved training examples found. Import or approve at least 1 example first.")

    with get_db() as conn:
        conn.execute(
            "UPDATE training_runs SET num_examples = ?, dataset_path = ? WHERE id = ?",
            (count, str(dataset_path), run_id),
        )
        row = dict(conn.execute("SELECT * FROM training_runs WHERE id = ?", (run_id,)).fetchone())

    threading.Thread(target=_execute_training_run, args=(run_id,), daemon=True).start()
    return row
