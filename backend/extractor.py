"""Multimodal Indian GST invoice extractor powered by Google Gemini."""

import asyncio
import io
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import HTTPException, UploadFile
from google import genai
from google.genai import types
from google.genai.errors import APIError
from PIL import Image, UnidentifiedImageError
from pydantic import ValidationError

from schemas import ExtractedInvoice

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
EXTRACTION_TIMEOUT_SECONDS = 25.0

ALLOWED_MIME_TYPES: dict[str, str] = {
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/png": "image/png",
    "image/webp": "image/webp",
    "application/pdf": "application/pdf",
}

EXTENSION_MIME_FALLBACK: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
}

SYSTEM_PROMPT = """You are an expert Indian GST invoice parser for MSME pre-payment auditing.
Extract the invoice into the exact JSON schema provided:
- vendor_name: Legal or trade name of the supplier/vendor.
- vendor_gstin: 15-character Indian GSTIN string if printed, or null if absent.
- invoice_number: Exact invoice/bill number as printed.
- invoice_date: Invoice date formatted strictly as YYYY-MM-DD.
- subtotal: Pre-tax taxable subtotal amount as a float.
- cgst: Total Central GST amount as a float (0.0 if absent).
- sgst: Total State GST amount as a float (0.0 if absent).
- igst: Total Integrated GST amount as a float (0.0 if absent).
- grand_total: Final payable invoice total as a float.
- items: Every line item row containing item_name, hsn_code (string or null), quantity, unit_price, tax_rate (percentage float, 0.0 if absent), and line_total.

Strict rules:
1. Never invent, guess, or extrapolate numbers that are not present on the invoice.
2. Never correct or recalculate printed math errors; copy the exact printed subtotal, tax amounts, line totals, and grand_total verbatim so downstream audit checks can detect discrepancies.
3. If any tax field (cgst, sgst, igst, tax_rate) is absent on the document, return 0.0."""


def _resolve_mime_type(upload: UploadFile) -> str:
    """Resolve and validate the uploaded file's MIME type."""
    raw_content_type = (upload.content_type or "").split(";")[0].strip().lower()
    if raw_content_type in ALLOWED_MIME_TYPES:
        return ALLOWED_MIME_TYPES[raw_content_type]

    ext = Path(upload.filename or "").suffix.lower()
    if ext in EXTENSION_MIME_FALLBACK:
        return EXTENSION_MIME_FALLBACK[ext]

    raise HTTPException(
        status_code=415,
        detail=(
            f"Unsupported file type '{upload.content_type or ext}'. "
            "Supported formats: JPG, PNG, WEBP, PDF."
        ),
    )


def _validate_file_payload(file_bytes: bytes, mime_type: str) -> None:
    """Ensure uploaded file bytes are non-empty and valid for images."""
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    if mime_type.startswith("image/"):
        try:
            with Image.open(io.BytesIO(file_bytes)) as img:
                img.verify()
        except (UnidentifiedImageError, OSError, SyntaxError) as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid or corrupted image file: {exc}",
            ) from exc


def _call_gemini_sync(
    api_key: str, file_bytes: bytes, mime_type: str, model_name: str = GEMINI_MODEL
) -> ExtractedInvoice:
    """Execute synchronous Gemini multimodal extraction with structured JSON schema."""
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=int(EXTRACTION_TIMEOUT_SECONDS * 1000)),
    )
    file_part = types.Part.from_bytes(data=file_bytes, mime_type=mime_type)

    response = client.models.generate_content(
        model=model_name,
        contents=[
            file_part,
            "Parse this Indian GST invoice accurately according to the system instructions.",
        ],
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            temperature=0.0,
            response_mime_type="application/json",
            response_schema=ExtractedInvoice,
        ),
    )

    if isinstance(response.parsed, ExtractedInvoice):
        return response.parsed

    if response.text:
        return ExtractedInvoice.model_validate_json(response.text)

    raise ValueError("Gemini returned an empty extraction response.")


async def extract_invoice_from_bytes(
    file_bytes: bytes, mime_type: str
) -> ExtractedInvoice:
    """Extract structured invoice data from raw image/PDF bytes via Gemini."""
    load_dotenv(override=True)
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model_name = os.getenv("GEMINI_MODEL", GEMINI_MODEL).strip() or GEMINI_MODEL
    if not api_key or api_key == "your_api_key_here":
        raise HTTPException(
            status_code=503,
            detail=(
                "GEMINI_API_KEY is missing or unconfigured. Add a valid key to backend/.env "
                "or use POST /api/audit/sample/{sample_id} for offline demo mode."
            ),
        )

    normalized_mime = ALLOWED_MIME_TYPES.get(mime_type.lower())
    if not normalized_mime:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported MIME type '{mime_type}'. Supported: JPG, PNG, WEBP, PDF.",
        )

    _validate_file_payload(file_bytes, normalized_mime)

    try:
        return await asyncio.wait_for(
            asyncio.to_thread(_call_gemini_sync, api_key, file_bytes, normalized_mime, model_name),
            timeout=EXTRACTION_TIMEOUT_SECONDS,
        )
    except (TimeoutError, asyncio.TimeoutError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Gemini invoice extraction timed out after {int(EXTRACTION_TIMEOUT_SECONDS)}s.",
        ) from exc
    except APIError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Gemini API error during invoice extraction: {exc}",
        ) from exc
    except (ValidationError, ValueError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Gemini returned invalid invoice structure: {exc}",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Unexpected failure during AI invoice extraction: {exc}",
        ) from exc


async def extract_invoice_from_file(upload: UploadFile) -> ExtractedInvoice:
    """Extract structured invoice data from an uploaded image or PDF via Gemini."""
    mime_type = _resolve_mime_type(upload)
    file_bytes = await upload.read()
    return await extract_invoice_from_bytes(file_bytes, mime_type)
