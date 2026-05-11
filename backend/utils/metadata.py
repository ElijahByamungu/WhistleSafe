"""
backend/utils/metadata.py — Strip identifying metadata from decrypted files.

Run on the journalist's machine AFTER decrypting attachments.
Never run on the server — the server never sees plaintext files.

Supported formats:
  Images : JPEG, PNG, TIFF, WebP  (requires Pillow)
  PDF    : all versions            (requires pypdf)

Usage from journalist-cli:
    from backend.utils.metadata import strip, inspect_metadata

Usage as CLI:
    python -m backend.utils.metadata <file>
    python -m backend.utils.metadata --inspect <file>
"""

from __future__ import annotations

import io
import sys
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Optional dependency guards — give clear messages instead of ImportError noise
# ---------------------------------------------------------------------------

def _require_pillow():
    try:
        from PIL import Image
        return Image
    except ImportError:
        raise SystemExit(
            "Pillow is required for image metadata stripping: pip install Pillow"
        )


def _require_pypdf():
    try:
        from pypdf import PdfReader, PdfWriter
        return PdfReader, PdfWriter
    except ImportError:
        raise SystemExit(
            "pypdf is required for PDF metadata stripping: pip install pypdf"
        )


# ---------------------------------------------------------------------------
# Image stripping
# ---------------------------------------------------------------------------

_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".tiff", ".tif", ".webp"}


def _strip_image(src: Path, dst: Path) -> None:
    """
    Copy pixel data into a fresh Image with no metadata attached, then save.

    Pillow attaches metadata only when loading from a file. A newly
    constructed Image object starts with no EXIF, GPS, ICC profile, or XMP.
    We copy only the raw pixel array — nothing else comes along.
    """
    Image = _require_pillow()

    with Image.open(src) as img:
        original_format = img.format  # e.g. "JPEG", "PNG"

        # Force load so the pixel data is in memory before we close the file.
        img.load()

        # Build a brand-new image with the same dimensions and colour mode.
        clean = Image.new(img.mode, img.size)
        clean.putdata(list(img.getdata()))

        fmt = original_format or _format_from_suffix(src.suffix)
        save_kwargs: dict[str, Any] = {"format": fmt}

        # JPEG-specific: strip EXIF explicitly as a belt-and-suspenders measure.
        if fmt == "JPEG":
            save_kwargs["exif"] = b""
            save_kwargs["quality"] = 95

        clean.save(dst, **save_kwargs)


def _inspect_image(src: Path) -> dict[str, Any]:
    """Return a dict of all metadata found in an image file."""
    Image = _require_pillow()

    with Image.open(src) as img:
        info: dict[str, Any] = {}

        # Raw EXIF bytes
        exif_data = img.getexif()
        if exif_data:
            try:
                from PIL.ExifTags import TAGS
                info["exif"] = {
                    TAGS.get(tag, str(tag)): val
                    for tag, val in exif_data.items()
                }
            except Exception:
                info["exif"] = dict(exif_data)

        # GPS sub-IFD
        try:
            from PIL.ExifTags import GPSTAGS
            gps_ifd = exif_data.get_ifd(0x8825)  # GPSInfo tag
            if gps_ifd:
                info["gps"] = {
                    GPSTAGS.get(k, str(k)): v for k, v in gps_ifd.items()
                }
        except Exception:
            pass

        # Other image info (ICC, XMP, etc.)
        other = {k: v for k, v in img.info.items() if k.lower() != "exif"}
        if other:
            info["image_info"] = other

        return info


# ---------------------------------------------------------------------------
# PDF stripping
# ---------------------------------------------------------------------------

def _strip_pdf(src: Path, dst: Path) -> None:
    """
    Copy every page into a fresh PdfWriter (which has no metadata by default).

    pypdf's PdfWriter starts with empty /Info and /XMP metadata. We copy
    pages only — no document-level metadata crosses over.
    """
    PdfReader, PdfWriter = _require_pypdf()

    reader = PdfReader(str(src))
    writer = PdfWriter()

    for page in reader.pages:
        writer.add_page(page)

    # Explicitly blank all fields — including pypdf's auto-injected /Producer.
    writer.add_metadata({
        "/Author":   "",
        "/Creator":  "",
        "/Producer": "",
        "/Subject":  "",
        "/Title":    "",
        "/Keywords": "",
    })

    with open(dst, "wb") as f:
        writer.write(f)


def _inspect_pdf(src: Path) -> dict[str, Any]:
    """Return a dict of all document-level metadata found in a PDF."""
    PdfReader, _ = _require_pypdf()

    reader = PdfReader(str(src))
    meta = reader.metadata or {}

    # pypdf metadata keys look like '/Author', '/Creator', etc.
    return {k.lstrip("/"): v for k, v in meta.items() if v}


# ---------------------------------------------------------------------------
# Format helpers
# ---------------------------------------------------------------------------

def _format_from_suffix(suffix: str) -> str:
    return {
        ".jpg": "JPEG",
        ".jpeg": "JPEG",
        ".png": "PNG",
        ".tiff": "TIFF",
        ".tif": "TIFF",
        ".webp": "WEBP",
    }.get(suffix.lower(), "PNG")


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def inspect_metadata(src: Path | str) -> dict[str, Any]:
    """
    Return all metadata found in a file without modifying it.

    Useful for showing the journalist what will be removed before stripping.
    """
    src = Path(src)
    if not src.exists():
        raise FileNotFoundError(src)

    suffix = src.suffix.lower()
    if suffix in _IMAGE_EXTENSIONS:
        return _inspect_image(src)
    if suffix == ".pdf":
        return _inspect_pdf(src)

    return {}  # unsupported type — no metadata extracted


def strip(src: Path | str, dst: Path | str | None = None) -> Path:
    """
    Strip all identifying metadata from a file and write the result to dst.

    If dst is omitted, writes to <src.stem>.clean<src.suffix> in the same
    directory.  The original file is never modified.

    Returns the path of the cleaned output file.
    """
    src = Path(src)
    if not src.exists():
        raise FileNotFoundError(src)

    if dst is None:
        dst = src.with_name(f"{src.stem}.clean{src.suffix}")
    dst = Path(dst)

    suffix = src.suffix.lower()

    if suffix in _IMAGE_EXTENSIONS:
        _strip_image(src, dst)
    elif suffix == ".pdf":
        _strip_pdf(src, dst)
    else:
        raise NotImplementedError(
            f"Metadata stripping not supported for {suffix!r} files. "
            f"Supported: {sorted(_IMAGE_EXTENSIONS | {'.pdf'})}"
        )

    return dst


# ---------------------------------------------------------------------------
# CLI entry point:  python -m backend.utils.metadata [--inspect] <file>
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    import json

    args = sys.argv[1:]
    inspect_mode = "--inspect" in args
    files = [a for a in args if not a.startswith("--")]

    if not files:
        print("Usage: python -m backend.utils.metadata [--inspect] <file>")
        sys.exit(1)

    for f in files:
        path = Path(f)
        if inspect_mode:
            found = inspect_metadata(path)
            if found:
                print(f"\n[{path.name}] Metadata found:")
                print(json.dumps(found, default=str, indent=2))
            else:
                print(f"\n[{path.name}] No metadata found (or unsupported type).")
        else:
            before = inspect_metadata(path)
            out = strip(path)
            after = inspect_metadata(out)
            removed = set(before.keys()) - set(after.keys())
            print(f"\n[{path.name}]")
            print(f"  Cleaned file : {out}")
            print(f"  Fields before: {sorted(before.keys()) or 'none'}")
            print(f"  Fields after : {sorted(after.keys()) or 'none'}")
            print(f"  Removed      : {sorted(removed) or 'none'}")
