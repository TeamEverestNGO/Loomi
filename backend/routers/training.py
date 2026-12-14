"""Self-training dataset & LoRA fine-tuning endpoints (/api/training/*)."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.deps import require_admin, require_user
from backend.services import self_training

router = APIRouter(prefix="/api/training", tags=["training"])


class TrainingExampleCreate(BaseModel):
    source: str = "chat"
    extraction_id: Optional[int] = None
    skill_name: str = ""
    model: str = ""
    filename: str = ""
    image_path: str = ""
    prompt: str = ""
    original_output: str = ""
    corrected_output: str
    approved: bool = True


class TrainingExampleUpdate(BaseModel):
    prompt: Optional[str] = None
    corrected_output: Optional[str] = None
    skill_name: Optional[str] = None
    model: Optional[str] = None
    approved: Optional[bool] = None


class TrainingRunCreate(BaseModel):
    base_model: str = "qwen3.6:35b"
    output_model_name: str = "loomi-ft:latest"
    epochs: int = 3
    learning_rate: float = 0.0002


@router.get("/examples")
def list_training(user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return self_training.list_training_dashboard(user_id=user["id"])


@router.post("/examples")
def create_training_example(req: TrainingExampleCreate, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    try:
        return {"ok": True, "example": self_training.save_example(user["id"], req.model_dump())}
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.patch("/examples/{example_id}")
def patch_training_example(example_id: int, req: TrainingExampleUpdate, user_and_key=Depends(require_user)):
    row = self_training.update_example(example_id, req.model_dump(exclude_none=True))
    if not row:
        raise HTTPException(status_code=404, detail="Training example not found")
    return {"ok": True, "example": row}


@router.delete("/examples/{example_id}")
def remove_training_example(example_id: int, user_and_key=Depends(require_user)):
    if not self_training.delete_example(example_id):
        raise HTTPException(status_code=404, detail="Training example not found")
    return {"ok": True}


@router.post("/import-extractions")
def import_extractions(limit: int = 100, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return self_training.import_from_extractions(user_id=user["id"], limit=limit)


@router.get("/export")
def export_jsonl(user_and_key=Depends(require_user)):
    path, count = self_training.export_dataset_jsonl()
    if count == 0:
        raise HTTPException(status_code=400, detail="No approved training examples to export.")
    return FileResponse(str(path), media_type="application/jsonl", filename="loomi_training_dataset.jsonl")


@router.post("/runs")
def launch_training_run(req: TrainingRunCreate, admin=Depends(require_admin)):
    try:
        run = self_training.start_training_run(
            admin["id"],
            base_model=req.base_model,
            output_model_name=req.output_model_name,
            epochs=req.epochs,
            learning_rate=req.learning_rate,
        )
        return {"ok": True, "run": run}
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
