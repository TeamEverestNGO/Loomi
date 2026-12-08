"""Image optimization and PDF page rendering helpers for OCR inference."""
from pathlib import Path

from PIL import Image, ImageOps


def _is_pdf(path: Path, header: bytes = b"") -> bool:
    return path.suffix.lower() == ".pdf" or header.startswith(b"%PDF")


def render_pdf_pages(src: Path, out_dir: Path, label_name: str, max_pages: int = 15) -> list[tuple[str, Path]]:
    """Render PDF pages to JPEG images so both vLLM and Ollama vision can read PDFs cleanly."""
    import pypdfium2 as pdfium

    rendered: list[tuple[str, Path]] = []
    pdf = pdfium.PdfDocument(str(src))
    try:
        count = min(len(pdf), max_pages)
        for i in range(count):
            page = pdf[i]
            try:
                pil_img = page.render(scale=200 / 72).to_pil().convert("RGB")
                out_path = out_dir / f"{src.stem}_p{i + 1:02d}.jpg"
                pil_img.save(out_path, format="JPEG", quality=92, optimize=True)
                lbl = label_name if count == 1 else f"{label_name} (page {i + 1})"
                rendered.append((lbl, out_path))
            finally:
                page.close()
    finally:
        pdf.close()
    return rendered


def expand_upload_paths(items: list[tuple[str, bytes]], tmp: Path) -> tuple[list[tuple[str, Path]], list[str]]:
    """Write uploaded bytes to tmp and convert any PDFs into page images; collect per-file prep errors."""
    expanded: list[tuple[str, Path]] = []
    errors: list[str] = []
    for idx, (fname, raw) in enumerate(items):
        safe_name = Path(fname or f"file-{idx + 1}").name or f"file-{idx + 1}"
        p = tmp / f"{idx:02d}_{safe_name}"
        p.write_bytes(raw)
        if _is_pdf(p, raw[:8]):
            try:
                pages = render_pdf_pages(p, tmp, fname)
                if pages:
                    expanded.extend(pages)
                else:
                    errors.append(f"{fname}: PDF has no pages")
            except Exception as err:
                errors.append(f"{fname}: could not render PDF ({err})")
        else:
            expanded.append((fname, p))
    return expanded, errors


def optimize_image_for_ocr(src: Path, max_side: int = 1400) -> Path:
    """Resize high-res images so vision tokens fit cleanly inside the vision context window."""
    try:
        with Image.open(src) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "L"):
                im = im.convert("RGB")
            w, h = im.size
            if max(w, h) > max_side:
                scale = max_side / max(w, h)
                im = im.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
            out = src.with_name(f"{src.stem}_opt.jpg")
            im.save(out, format="JPEG", quality=92, optimize=True)
            return out
    except Exception as e:
        print(f"[optimize_image] Skipped optimization: {e}", flush=True)
        raise ValueError(f"Unsupported or unreadable image '{src.name}': {e}") from e
