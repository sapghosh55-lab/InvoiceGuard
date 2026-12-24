"""FastAPI application entrypoint and REST API routes for InvoiceGuard."""

import asyncio
import base64
from collections import defaultdict
from contextlib import asynccontextmanager
import csv
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
import io
import json
import os
from typing import Any, Literal, Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from sqlalchemy import inspect as sa_inspect, text
from sqlalchemy.orm import Session, joinedload
from starlette.datastructures import UploadFile as StarletteUploadFile

from audit_engine import (
    _find_vendor_by_name,
    _normalize_text,
    check_msme_compliance,
    compute_effective_unit_price,
    run_audit,
    run_audit_async,
    validate_gstin,
)
from database import Base, SessionLocal, engine, get_db
from demo_samples import DEMO_SAMPLES, get_demo_sample
from dispute_generator import generate_dispute_message
from extractor import extract_invoice_from_bytes, extract_invoice_from_file
from models import Invoice, InvoiceItem, PriceChangeLog, Vendor
from realtime import broadcaster, format_sse_data
from schemas import (
    ApproveInvoiceRequest,
    ApproveInvoiceResponse,
    AuditFlag,
    AuditResultResponse,
    BatchAuditItemResult,
    BatchAuditResponse,
    DashboardStatsResponse,
    DisputeGenerateRequest,
    DisputeGenerateResponse,
    ExtractedInvoice,
    InvoiceDetailOut,
    InvoiceItemOut,
    InvoiceSummaryOut,
    LineItemAuditResult,
    PriceChangeLogOut,
    PriceTrendPoint,
    VendorItemPriceTrend,
    VendorScorecardOut,
    WebhookIngestResponse,
)
from seed import seed_database
from telegram_worker import run_telegram_worker

load_dotenv()

MAX_BATCH_FILES = 10


def _ensure_schema_up_to_date() -> None:
    """Ensure SQLite tables match current ORM columns; recreate cleanly if upgraded."""
    inspector = sa_inspect(engine)
    if inspector.has_table("invoices"):
        cols = {col["name"] for col in inspector.get_columns("invoices")}
        required = {"is_rcm_applicable", "payment_due_date"}
        if not required.issubset(cols) or not inspector.has_table("price_change_logs"):
            Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)


async def _ingest_bytes_and_audit(
    file_bytes: bytes,
    mime_type: str,
    filename: str,
    source: str,
) -> dict[str, Any]:
    """Shared real-time ingestion pipeline used by Telegram worker & webhook."""
    await broadcaster.publish(
        "INVOICE_RECEIVED",
        {"source": source, "filename": filename},
    )
    extracted = await extract_invoice_from_bytes(file_bytes, mime_type)
    db = SessionLocal()
    try:
        audit_res = await run_audit_async(extracted, db)
        auto_status: Literal["PENDING", "FLAGGED"] = (
            "FLAGGED" if audit_res.risk_score > 0 else "PENDING"
        )
        saved = _persist_audited_invoice(
            db=db,
            ext=audit_res.extracted_invoice,
            status=auto_status,
            invoice_flags=audit_res.invoice_flags,
            line_item_results=audit_res.line_item_results,
            risk_score=audit_res.risk_score,
            total_flagged_amount=audit_res.total_flagged_amount,
            is_rcm_applicable=audit_res.is_rcm_applicable,
            payment_due_date=audit_res.payment_due_date,
        )
        audit_payload = audit_res.model_dump(mode="json")
        await broadcaster.publish(
            "INVOICE_AUDITED",
            {
                "invoice_id": saved.id,
                "source": source,
                "filename": filename,
                "vendor_name": saved.vendor.name,
                "invoice_number": saved.invoice_number,
                "grand_total": saved.grand_total,
                "risk_score": saved.risk_score,
                "total_flagged_amount": saved.total_flagged_amount,
                "status": saved.status,
                "audit_result": audit_payload,
            },
        )
        return {
            "invoice_id": saved.id,
            "source": source,
            "audit_result": audit_payload,
        }
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize/upgrade database schema, seed data, and start background workers."""
    broadcaster.bind_loop(asyncio.get_running_loop())
    _ensure_schema_up_to_date()
    db = SessionLocal()
    try:
        seed_database(db)
    finally:
        db.close()

    telegram_task: Optional[asyncio.Task[None]] = None
    telegram_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if telegram_token:
        telegram_task = asyncio.create_task(
            run_telegram_worker(telegram_token, _ingest_bytes_and_audit)
        )

    try:
        yield
    finally:
        if telegram_task is not None:
            telegram_task.cancel()
            try:
                await telegram_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title="InvoiceGuard API",
    description="AI-powered pre-payment invoice auditing platform for Indian MSMEs.",
    version="0.3.0",
    lifespan=lifespan,
)


def _get_allowed_origins() -> list[str]:
    """Parse comma-separated ALLOWED_ORIGINS env var, defaulting to '*'."""
    raw = os.getenv("ALLOWED_ORIGINS", "*").strip()
    if not raw or raw == "*":
        return ["*"]
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["*"]


app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_allowed_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _to_invoice_summary(invoice: Invoice) -> InvoiceSummaryOut:
    """Convert an Invoice ORM model (with loaded vendor) to InvoiceSummaryOut."""
    return InvoiceSummaryOut(
        id=invoice.id,
        vendor_id=invoice.vendor_id,
        vendor_name=invoice.vendor.name,
        vendor_gstin=invoice.vendor.gstin,
        invoice_number=invoice.invoice_number,
        invoice_date=invoice.invoice_date,
        subtotal=invoice.subtotal,
        cgst=invoice.cgst,
        sgst=invoice.sgst,
        igst=invoice.igst,
        grand_total=invoice.grand_total,
        status=invoice.status,
        risk_score=invoice.risk_score,
        total_flagged_amount=invoice.total_flagged_amount,
        is_rcm_applicable=invoice.is_rcm_applicable,
        payment_due_date=invoice.payment_due_date,
        created_at=invoice.created_at,
    )


def _parse_audit_summary(raw_json: Optional[str]) -> Optional[dict[str, Any]]:
    """Safely deserialize stored audit summary JSON."""
    if not raw_json:
        return None
    try:
        parsed = json.loads(raw_json)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _extract_all_flags(invoice: Invoice) -> list[dict[str, Any]]:
    """Extract all invoice-level and line-item-level flag dicts from audit_summary_json."""
    summary = _parse_audit_summary(invoice.audit_summary_json)
    if not summary:
        return []

    flags: list[dict[str, Any]] = []
    inv_flags = summary.get("invoice_flags")
    if isinstance(inv_flags, list):
        flags.extend(f for f in inv_flags if isinstance(f, dict))

    line_results = summary.get("line_item_results")
    if isinstance(line_results, list):
        for row in line_results:
            if isinstance(row, dict) and isinstance(row.get("flags"), list):
                flags.extend(f for f in row["flags"] if isinstance(f, dict))

    return flags


def _count_price_hikes(invoices: list[Invoice]) -> int:
    """Count total PRICE_HIKE flags recorded across saved invoices."""
    count = 0
    for invoice in invoices:
        flags = _extract_all_flags(invoice)
        if flags:
            count += sum(
                1
                for flag in flags
                if flag.get("category") in ("PRICE_HIKE", "CUMULATIVE_PRICE_CREEP")
            )
        else:
            count += sum(
                1
                for item in invoice.items
                if item.is_flagged and item.flag_reason and "price hike" in item.flag_reason.lower()
            )
    return count


def _compute_dashboard_impact_metrics(
    invoices: list[Invoice],
) -> tuple[float, float, int]:
    """Compute direct_cash_saved, itc_protected, and upcoming_43bh_count."""
    direct_cash_saved = 0.0
    itc_protected = 0.0
    upcoming_43bh_count = 0
    cutoff = date.today() + timedelta(days=7)

    for inv in invoices:
        flags = _extract_all_flags(inv)
        has_gst_or_tax_issue = inv.is_rcm_applicable

        if flags:
            for flag in flags:
                cat = flag.get("category")
                impact = float(flag.get("financial_impact") or 0.0)
                if cat in (
                    "PRICE_HIKE",
                    "CUMULATIVE_PRICE_CREEP",
                    "MATH_ERROR",
                    "DUPLICATE",
                    "TAX_SLAB_MISMATCH",
                ):
                    direct_cash_saved += impact
                if cat in (
                    "GSTIN_INVALID",
                    "GSTIN_CANCELLED",
                    "MATH_ERROR",
                    "TAX_SLAB_MISMATCH",
                    "RCM_COMPLIANCE",
                ):
                    has_gst_or_tax_issue = True
        elif inv.total_flagged_amount > 0:
            direct_cash_saved += inv.total_flagged_amount

        if has_gst_or_tax_issue:
            itc_protected += inv.cgst + inv.sgst + inv.igst

        if inv.status in ("PENDING", "FLAGGED") and inv.payment_due_date:
            try:
                due = date.fromisoformat(inv.payment_due_date.strip())
                if due <= cutoff:
                    upcoming_43bh_count += 1
            except ValueError:
                pass

    return round(direct_cash_saved, 2), round(itc_protected, 2), upcoming_43bh_count


@app.get("/health", tags=["System"])
def health_check(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Verify API availability and SQLite database connectivity."""
    db.execute(text("SELECT 1"))
    return {
        "status": "ok",
        "service": "InvoiceGuard API",
        "database": "connected",
        "vendors": db.query(Vendor).count(),
        "invoices": db.query(Invoice).count(),
    }


def _persist_audited_invoice(
    db: Session,
    ext: ExtractedInvoice,
    status: Literal["PENDING", "APPROVED", "FLAGGED"],
    invoice_flags: list[AuditFlag],
    line_item_results: list[LineItemAuditResult],
    risk_score: int,
    total_flagged_amount: float,
    is_rcm_applicable: bool,
    payment_due_date: Optional[str],
) -> Invoice:
    """Upsert vendor and persist an audited invoice and its line items."""
    vendor = _find_vendor_by_name(db, ext.vendor_name)
    cleaned_gstin = ext.vendor_gstin.strip().upper() if ext.vendor_gstin else None
    if vendor is None:
        vendor = Vendor(name=ext.vendor_name.strip(), gstin=cleaned_gstin)
        db.add(vendor)
        db.flush()
    elif not vendor.gstin and cleaned_gstin and not validate_gstin(cleaned_gstin):
        vendor.gstin = cleaned_gstin

    audit_summary = {
        "status": status,
        "risk_score": risk_score,
        "total_flagged_amount": round(total_flagged_amount, 2),
        "is_rcm_applicable": is_rcm_applicable,
        "payment_due_date": payment_due_date,
        "invoice_flags": [flag.model_dump(mode="json") for flag in invoice_flags],
        "line_item_results": [res.model_dump(mode="json") for res in line_item_results],
    }

    invoice = Invoice(
        vendor_id=vendor.id,
        invoice_number=ext.invoice_number.strip(),
        invoice_date=ext.invoice_date.strip(),
        subtotal=round(ext.subtotal, 2),
        cgst=round(ext.cgst, 2),
        sgst=round(ext.sgst, 2),
        igst=round(ext.igst, 2),
        grand_total=round(ext.grand_total, 2),
        status=status,
        risk_score=risk_score,
        total_flagged_amount=round(total_flagged_amount, 2),
        is_rcm_applicable=is_rcm_applicable,
        payment_due_date=payment_due_date,
        audit_summary_json=json.dumps(audit_summary),
    )
    db.add(invoice)
    db.flush()

    for idx, item in enumerate(ext.items):
        item_res = line_item_results[idx] if idx < len(line_item_results) else None
        is_flagged = bool(item_res.is_flagged) if item_res else False
        flag_reason = (
            "; ".join(flag.message for flag in item_res.flags)
            if item_res and item_res.flags
            else None
        )
        eff_price = compute_effective_unit_price(item)
        db.add(
            InvoiceItem(
                invoice_id=invoice.id,
                vendor_id=vendor.id,
                item_name=item.item_name.strip(),
                hsn_code=item.hsn_code.strip() if item.hsn_code else None,
                quantity=item.quantity,
                unit_price=float(eff_price),
                tax_rate=item.tax_rate,
                line_total=round(item.line_total, 2),
                is_flagged=is_flagged,
                flag_reason=flag_reason,
            )
        )

        # Auto-log PriceChangeLog for every price increase above last historical price
        if item_res and item_res.last_price is not None:
            last_p = Decimal(str(item_res.last_price)).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            base_p = Decimal(
                str(item_res.base_price if item_res.base_price is not None else item_res.last_price)
            ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

            if eff_price > last_p and last_p > Decimal("0"):
                hike_vs_last = (
                    ((eff_price - last_p) / last_p) * Decimal("100")
                ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                hike_vs_base = (
                    (((eff_price - base_p) / base_p) * Decimal("100")).quantize(
                        Decimal("0.01"), rounding=ROUND_HALF_UP
                    )
                    if base_p > Decimal("0")
                    else hike_vs_last
                )
                extra_cost = (
                    (eff_price - last_p) * Decimal(str(item.quantity))
                ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                if hike_vs_last >= Decimal("5.0") or hike_vs_base >= Decimal("10.0"):
                    sev = "HIGH"
                elif hike_vs_last >= Decimal("3.0") or hike_vs_base >= Decimal("5.0"):
                    sev = "MEDIUM"
                else:
                    sev = "LOW"

                db.add(
                    PriceChangeLog(
                        vendor_id=vendor.id,
                        invoice_id=invoice.id,
                        canonical_item_name=(
                            item_res.matched_historical_name or item.item_name.strip()
                        ),
                        hsn_code=item.hsn_code.strip() if item.hsn_code else None,
                        previous_price=float(last_p),
                        new_price=float(eff_price),
                        base_price=float(base_p),
                        hike_vs_last_pct=float(hike_vs_last),
                        hike_vs_base_pct=float(hike_vs_base),
                        quantity=item.quantity,
                        extra_cost=float(extra_cost),
                        severity=sev,
                    )
                )

    db.commit()
    db.refresh(invoice)
    return invoice


@app.get("/api/events/stream", tags=["Realtime"])
async def stream_audit_events(request: Request) -> StreamingResponse:
    """Stream real-time Server-Sent Events (SSE) for incoming & audited invoices."""
    queue = broadcaster.subscribe()

    async def _event_generator():
        try:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=20.0)
                    yield format_sse_data(event)
                except asyncio.TimeoutError:
                    yield ": heartbeat\n\n"
        finally:
            broadcaster.unsubscribe(queue)

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post(
    "/api/webhooks/ingest",
    response_model=WebhookIngestResponse,
    tags=["Realtime"],
)
async def ingest_webhook_invoice(
    request: Request,
    db: Session = Depends(get_db),
) -> WebhookIngestResponse:
    """Ingest an invoice via multipart upload, base64 payload, or demo sample_id and broadcast SSE events."""
    content_type = (request.headers.get("content-type") or "").lower()
    source = "MOBILE"
    filename = "mobile_invoice.pdf"
    sample_id: Optional[str] = None
    file_bytes: Optional[bytes] = None
    mime_type = "application/pdf"

    if "application/json" in content_type:
        body = await request.json()
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="Invalid JSON webhook payload.")
        source = str(body.get("source") or "MOBILE").strip().upper()
        filename = str(body.get("filename") or filename).strip()
        sample_id = body.get("sample_id")
        if body.get("content_base64"):
            try:
                file_bytes = base64.b64decode(str(body["content_base64"]))
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Invalid base64 payload: {exc}") from exc
            mime_type = str(body.get("mime_type") or "image/jpeg").strip()
    else:
        form = await request.form()
        source = str(form.get("source") or "MOBILE").strip().upper()
        raw_sample = form.get("sample_id")
        sample_id = str(raw_sample).strip() if raw_sample else None
        upload = form.get("file")
        if isinstance(upload, (UploadFile, StarletteUploadFile)):
            filename = upload.filename or filename
            mime_type = (upload.content_type or "image/jpeg").split(";")[0].strip()
            file_bytes = await upload.read()
        elif form.get("content_base64"):
            try:
                file_bytes = base64.b64decode(str(form.get("content_base64")))
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Invalid base64 payload: {exc}") from exc
            mime_type = str(form.get("mime_type") or "image/jpeg").strip()
            if form.get("filename"):
                filename = str(form.get("filename"))

    if source not in ("TELEGRAM", "WHATSAPP", "EMAIL", "MOBILE"):
        source = "MOBILE"

    await broadcaster.publish(
        "INVOICE_RECEIVED",
        {"source": source, "filename": filename},
    )

    if sample_id:
        extracted = get_demo_sample(sample_id)
        filename = f"{sample_id}.pdf"
    elif file_bytes is not None:
        extracted = await extract_invoice_from_bytes(file_bytes, mime_type)
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide a multipart 'file', 'content_base64', or 'sample_id'.",
        )

    audit_res = await run_audit_async(extracted, db)
    auto_status: Literal["PENDING", "FLAGGED"] = (
        "FLAGGED" if audit_res.risk_score > 0 else "PENDING"
    )
    saved = _persist_audited_invoice(
        db=db,
        ext=audit_res.extracted_invoice,
        status=auto_status,
        invoice_flags=audit_res.invoice_flags,
        line_item_results=audit_res.line_item_results,
        risk_score=audit_res.risk_score,
        total_flagged_amount=audit_res.total_flagged_amount,
        is_rcm_applicable=audit_res.is_rcm_applicable,
        payment_due_date=audit_res.payment_due_date,
    )

    await broadcaster.publish(
        "INVOICE_AUDITED",
        {
            "invoice_id": saved.id,
            "source": source,
            "filename": filename,
            "vendor_name": saved.vendor.name,
            "invoice_number": saved.invoice_number,
            "grand_total": saved.grand_total,
            "risk_score": saved.risk_score,
            "total_flagged_amount": saved.total_flagged_amount,
            "status": saved.status,
            "audit_result": audit_res.model_dump(mode="json"),
        },
    )

    return WebhookIngestResponse(
        invoice_id=saved.id,
        source=source,
        audit_result=audit_res,
    )


@app.post(
    "/api/audit/upload",
    response_model=AuditResultResponse,
    tags=["Audit"],
)
async def audit_uploaded_invoice(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> AuditResultResponse:
    """Extract an uploaded invoice (JPG/PNG/WEBP/PDF) with Gemini and run all deterministic audit checks."""
    extracted = await extract_invoice_from_file(file)
    return await run_audit_async(extracted, db)


@app.post(
    "/api/audit/sample/{sample_id}",
    response_model=AuditResultResponse,
    tags=["Audit"],
)
async def audit_sample_invoice(
    sample_id: str,
    db: Session = Depends(get_db),
) -> AuditResultResponse:
    """Load a pre-built demo invoice sample and run all deterministic audit checks against SQLite."""
    sample_invoice = get_demo_sample(sample_id)
    return await run_audit_async(sample_invoice, db)


@app.post(
    "/api/audit/batch",
    response_model=BatchAuditResponse,
    tags=["Audit"],
)
async def audit_batch_invoices(
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
) -> BatchAuditResponse:
    """Audit up to 10 uploaded invoices in one batch with per-file error isolation."""
    if not files:
        raise HTTPException(status_code=400, detail="At least one file must be provided.")
    if len(files) > MAX_BATCH_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"Batch limit exceeded. Maximum {MAX_BATCH_FILES} files per batch.",
        )

    results: list[BatchAuditItemResult] = []
    clean_count = 0
    flagged_count = 0
    failed_count = 0
    total_amount_at_risk = 0.0

    for upload in files:
        filename = upload.filename or "unnamed_invoice"
        try:
            extracted = await extract_invoice_from_file(upload)
            audit_res = await run_audit_async(extracted, db)
            results.append(
                BatchAuditItemResult(
                    filename=filename,
                    status="AUDITED",
                    audit_result=audit_res,
                )
            )
            if audit_res.status == "APPROVED":
                clean_count += 1
            else:
                flagged_count += 1
            total_amount_at_risk += audit_res.total_flagged_amount
        except HTTPException as exc:
            failed_count += 1
            results.append(
                BatchAuditItemResult(
                    filename=filename,
                    status="FAILED",
                    error=str(exc.detail),
                )
            )
        except Exception as exc:
            failed_count += 1
            results.append(
                BatchAuditItemResult(
                    filename=filename,
                    status="FAILED",
                    error=str(exc),
                )
            )

    return BatchAuditResponse(
        total_scanned=len(files),
        clean_count=clean_count,
        flagged_count=flagged_count,
        failed_count=failed_count,
        total_amount_at_risk=round(total_amount_at_risk, 2),
        results=results,
    )


@app.post(
    "/api/audit/batch/demo",
    response_model=BatchAuditResponse,
    tags=["Audit"],
)
async def audit_demo_batch(db: Session = Depends(get_db)) -> BatchAuditResponse:
    """Run all 3 demo samples through the deterministic audit engine as a single batch."""
    sample_order = ["pharma_hike", "duplicate_bill", "clean_bill"]
    results: list[BatchAuditItemResult] = []
    clean_count = 0
    flagged_count = 0
    total_amount_at_risk = 0.0

    for sid in sample_order:
        if sid not in DEMO_SAMPLES:
            continue
        sample = get_demo_sample(sid)
        audit_res = await run_audit_async(sample, db)
        results.append(
            BatchAuditItemResult(
                filename=f"{sid}.pdf",
                status="AUDITED",
                audit_result=audit_res,
            )
        )
        if audit_res.status == "APPROVED":
            clean_count += 1
        else:
            flagged_count += 1
        total_amount_at_risk += audit_res.total_flagged_amount

    return BatchAuditResponse(
        total_scanned=len(results),
        clean_count=clean_count,
        flagged_count=flagged_count,
        failed_count=0,
        total_amount_at_risk=round(total_amount_at_risk, 2),
        results=results,
    )


@app.post(
    "/api/disputes/generate",
    response_model=DisputeGenerateResponse,
    tags=["Disputes"],
)
def create_dispute_message(
    payload: DisputeGenerateRequest,
) -> DisputeGenerateResponse:
    """Generate a deterministic multilingual supplier dispute message (EN / HI / BN)."""
    return generate_dispute_message(payload)


@app.post(
    "/api/invoices/approve",
    response_model=ApproveInvoiceResponse,
    tags=["Invoices"],
)
async def approve_or_flag_invoice(
    payload: ApproveInvoiceRequest,
    db: Session = Depends(get_db),
) -> ApproveInvoiceResponse:
    """Persist an audited invoice and its line items as APPROVED or FLAGGED for future baseline comparison."""
    ext = payload.extracted_invoice

    if (
        payload.risk_score is None
        or payload.total_flagged_amount is None
        or (ext.items and not payload.line_item_results)
    ):
        computed = await run_audit_async(ext, db)
        invoice_flags = computed.invoice_flags
        line_item_results = computed.line_item_results
        risk_score = computed.risk_score
        total_flagged_amount = computed.total_flagged_amount
        is_rcm_applicable = computed.is_rcm_applicable
        payment_due_date = computed.payment_due_date
    else:
        invoice_flags = payload.invoice_flags
        line_item_results = payload.line_item_results
        risk_score = payload.risk_score
        total_flagged_amount = payload.total_flagged_amount
        if payload.is_rcm_applicable is None or payload.payment_due_date is None:
            _, computed_rcm, computed_due = check_msme_compliance(ext)
            is_rcm_applicable = (
                payload.is_rcm_applicable
                if payload.is_rcm_applicable is not None
                else computed_rcm
            )
            payment_due_date = payload.payment_due_date or computed_due
        else:
            is_rcm_applicable = payload.is_rcm_applicable
            payment_due_date = payload.payment_due_date

    invoice = _persist_audited_invoice(
        db=db,
        ext=ext,
        status=payload.status,
        invoice_flags=invoice_flags,
        line_item_results=line_item_results,
        risk_score=risk_score,
        total_flagged_amount=total_flagged_amount,
        is_rcm_applicable=is_rcm_applicable,
        payment_due_date=payment_due_date,
    )

    await broadcaster.publish(
        "INVOICE_SAVED",
        {
            "invoice_id": invoice.id,
            "vendor_name": invoice.vendor.name,
            "invoice_number": invoice.invoice_number,
            "grand_total": invoice.grand_total,
            "risk_score": invoice.risk_score,
            "total_flagged_amount": invoice.total_flagged_amount,
            "status": invoice.status,
        },
    )

    return ApproveInvoiceResponse(
        id=invoice.id,
        vendor_id=invoice.vendor_id,
        vendor_name=invoice.vendor.name,
        invoice_number=invoice.invoice_number,
        status=payload.status,
        risk_score=invoice.risk_score,
        total_flagged_amount=invoice.total_flagged_amount,
        message=f"Invoice '{invoice.invoice_number}' saved with status {payload.status}.",
    )


@app.get(
    "/api/dashboard/stats",
    response_model=DashboardStatsResponse,
    tags=["Dashboard"],
)
def get_dashboard_stats(db: Session = Depends(get_db)) -> DashboardStatsResponse:
    """Return KPI metrics, cash/ITC protection metrics, 43B(h) alerts, and recent invoices."""
    invoices = (
        db.query(Invoice)
        .options(joinedload(Invoice.vendor), joinedload(Invoice.items))
        .order_by(Invoice.created_at.desc(), Invoice.id.desc())
        .all()
    )

    total_invoices_scanned = len(invoices)
    total_money_flagged = round(sum(inv.total_flagged_amount for inv in invoices), 2)
    flagged_invoices_count = sum(1 for inv in invoices if inv.status == "FLAGGED")
    price_hikes_caught = _count_price_hikes(invoices)
    direct_cash_saved, itc_protected, upcoming_43bh_count = (
        _compute_dashboard_impact_metrics(invoices)
    )
    recent_invoices = [_to_invoice_summary(inv) for inv in invoices[:10]]

    return DashboardStatsResponse(
        total_invoices_scanned=total_invoices_scanned,
        total_money_flagged=total_money_flagged,
        price_hikes_caught=price_hikes_caught,
        flagged_invoices_count=flagged_invoices_count,
        direct_cash_saved=direct_cash_saved,
        itc_protected=itc_protected,
        upcoming_43bh_count=upcoming_43bh_count,
        recent_invoices=recent_invoices,
    )


@app.get(
    "/api/invoices",
    response_model=list[InvoiceDetailOut],
    tags=["Invoices"],
)
def list_invoices(db: Session = Depends(get_db)) -> list[InvoiceDetailOut]:
    """Return all saved invoices ordered by created_at descending."""
    invoices = (
        db.query(Invoice)
        .options(joinedload(Invoice.vendor), joinedload(Invoice.items))
        .order_by(Invoice.created_at.desc(), Invoice.id.desc())
        .all()
    )
    results: list[InvoiceDetailOut] = []
    for inv in invoices:
        summary = _to_invoice_summary(inv)
        results.append(
            InvoiceDetailOut(
                **summary.model_dump(),
                items=[InvoiceItemOut.model_validate(item) for item in inv.items],
                audit_summary=_parse_audit_summary(inv.audit_summary_json),
            )
        )
    return results


@app.get(
    "/api/analytics/price-trends",
    response_model=list[VendorItemPriceTrend],
    tags=["Analytics"],
)
def get_price_trends(
    vendor_name: Optional[str] = Query(default=None, description="Optional vendor name filter"),
    item_name: Optional[str] = Query(default=None, description="Optional item name filter"),
    db: Session = Depends(get_db),
) -> list[VendorItemPriceTrend]:
    """Return historical unit_price series grouped by vendor_name and item_name."""
    rows = (
        db.query(InvoiceItem, Invoice, Vendor)
        .join(Invoice, InvoiceItem.invoice_id == Invoice.id)
        .join(Vendor, InvoiceItem.vendor_id == Vendor.id)
        .order_by(Invoice.invoice_date.asc(), Invoice.id.asc(), InvoiceItem.id.asc())
        .all()
    )

    vendor_filter = _normalize_text(vendor_name) if vendor_name else None
    item_filter = _normalize_text(item_name) if item_name else None

    grouped: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"vendor_name": "", "item_name": "", "hsn_code": None, "points": []}
    )

    for line_item, invoice, vendor in rows:
        if vendor_filter and _normalize_text(vendor.name) != vendor_filter:
            continue
        if item_filter and _normalize_text(line_item.item_name) != item_filter:
            continue

        key = (_normalize_text(vendor.name), _normalize_text(line_item.item_name))
        bucket = grouped[key]
        bucket["vendor_name"] = vendor.name
        bucket["item_name"] = line_item.item_name
        if line_item.hsn_code and not bucket["hsn_code"]:
            bucket["hsn_code"] = line_item.hsn_code
        bucket["points"].append(
            PriceTrendPoint(
                invoice_date=invoice.invoice_date,
                invoice_number=invoice.invoice_number,
                unit_price=line_item.unit_price,
                quantity=line_item.quantity,
            )
        )

    trends: list[VendorItemPriceTrend] = []
    for bucket in grouped.values():
        prices = [pt.unit_price for pt in bucket["points"]]
        trends.append(
            VendorItemPriceTrend(
                vendor_name=bucket["vendor_name"],
                item_name=bucket["item_name"],
                hsn_code=bucket["hsn_code"],
                average_price=round(sum(prices) / len(prices), 2),
                latest_price=prices[-1],
                min_price=min(prices),
                max_price=max(prices),
                points=bucket["points"],
            )
        )

    trends.sort(key=lambda t: (t.vendor_name.lower(), t.item_name.lower()))
    return trends


def _trust_grade(score: int) -> Literal["A", "B", "C", "D"]:
    if score >= 85:
        return "A"
    if score >= 70:
        return "B"
    if score >= 50:
        return "C"
    return "D"


@app.get(
    "/api/analytics/vendor-scorecards",
    response_model=list[VendorScorecardOut],
    tags=["Analytics"],
)
def get_vendor_scorecards(db: Session = Depends(get_db)) -> list[VendorScorecardOut]:
    """Compute deterministic 0-100 Vendor Trust Scorecards from historical invoices."""
    vendors = (
        db.query(Vendor)
        .options(joinedload(Vendor.invoices).joinedload(Invoice.items))
        .all()
    )

    scorecards: list[VendorScorecardOut] = []
    for vendor in vendors:
        invoices = vendor.invoices
        total_invoices = len(invoices)
        total_items = sum(len(inv.items) for inv in invoices)
        flagged_invoices = sum(1 for inv in invoices if inv.status == "FLAGGED")
        total_at_risk = round(sum(inv.total_flagged_amount for inv in invoices), 2)

        price_hiked_items = 0
        math_or_dup_invoices = 0
        gst_or_rcm_invoices = 0

        for inv in invoices:
            flags = _extract_all_flags(inv)
            inv_cats = {flag.get("category") for flag in flags}

            if flags:
                price_hiked_items += sum(
                    1
                    for flag in flags
                    if flag.get("category") in ("PRICE_HIKE", "CUMULATIVE_PRICE_CREEP")
                )
            else:
                price_hiked_items += sum(
                    1
                    for item in inv.items
                    if item.is_flagged
                    and item.flag_reason
                    and "price hike" in item.flag_reason.lower()
                )

            if (
                "MATH_ERROR" in inv_cats
                or "DUPLICATE" in inv_cats
                or "TAX_SLAB_MISMATCH" in inv_cats
            ):
                math_or_dup_invoices += 1

            if (
                inv.is_rcm_applicable
                or not vendor.gstin
                or "GSTIN_INVALID" in inv_cats
                or "GSTIN_CANCELLED" in inv_cats
                or "RCM_COMPLIANCE" in inv_cats
            ):
                gst_or_rcm_invoices += 1

        if total_invoices == 0:
            price_score = 40.0
            math_score = 30.0
            gst_score = 30.0 if vendor.gstin else 15.0
        else:
            price_deduction = min(
                40.0, (price_hiked_items / max(1, total_items)) * 120.0
            )
            math_deduction = min(
                30.0, (math_or_dup_invoices / total_invoices) * 50.0
            )
            gst_deduction = min(
                30.0, (gst_or_rcm_invoices / total_invoices) * 45.0
            )
            price_score = round(40.0 - price_deduction, 1)
            math_score = round(30.0 - math_deduction, 1)
            gst_score = round(30.0 - gst_deduction, 1)

        trust_score = max(0, min(100, round(price_score + math_score + gst_score)))

        scorecards.append(
            VendorScorecardOut(
                vendor_id=vendor.id,
                vendor_name=vendor.name,
                gstin=vendor.gstin,
                trust_score=trust_score,
                grade=_trust_grade(trust_score),
                price_stability_score=price_score,
                math_accuracy_score=math_score,
                gst_compliance_score=gst_score,
                total_invoices=total_invoices,
                flagged_invoices=flagged_invoices,
                total_at_risk_amount=total_at_risk,
            )
        )

    scorecards.sort(key=lambda s: (-s.trust_score, s.vendor_name.lower()))
    return scorecards


@app.get(
    "/api/analytics/price-hike-log",
    response_model=list[PriceChangeLogOut],
    tags=["Analytics"],
)
def get_price_hike_log(db: Session = Depends(get_db)) -> list[PriceChangeLogOut]:
    """Return chronological feed of every tracked unit-price increase across all vendors."""
    rows = (
        db.query(PriceChangeLog, Vendor, Invoice)
        .join(Vendor, PriceChangeLog.vendor_id == Vendor.id)
        .join(Invoice, PriceChangeLog.invoice_id == Invoice.id)
        .order_by(PriceChangeLog.recorded_at.desc(), PriceChangeLog.id.desc())
        .all()
    )
    return [
        PriceChangeLogOut(
            id=log.id,
            vendor_id=vendor.id,
            vendor_name=vendor.name,
            invoice_id=invoice.id,
            invoice_number=invoice.invoice_number,
            invoice_date=invoice.invoice_date,
            canonical_item_name=log.canonical_item_name,
            hsn_code=log.hsn_code,
            previous_price=float(log.previous_price),
            new_price=float(log.new_price),
            base_price=float(log.base_price),
            hike_vs_last_pct=log.hike_vs_last_pct,
            hike_vs_base_pct=log.hike_vs_base_pct,
            quantity=log.quantity,
            extra_cost=float(log.extra_cost),
            severity=log.severity,  # type: ignore[arg-type]
            recorded_at=log.recorded_at,
        )
        for log, vendor, invoice in rows
    ]


@app.get("/api/export/csv", tags=["Export"])
def export_invoices_csv(db: Session = Depends(get_db)) -> StreamingResponse:
    """Stream an Indian CA / Tally-ready CSV export of all audited invoices."""
    invoices = (
        db.query(Invoice)
        .options(joinedload(Invoice.vendor))
        .order_by(Invoice.invoice_date.asc(), Invoice.id.asc())
        .all()
    )

    def _generate_csv():
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(
            [
                "Invoice Date",
                "Invoice Number",
                "Vendor Name",
                "GSTIN",
                "Taxable Subtotal",
                "CGST",
                "SGST",
                "IGST",
                "Grand Total",
                "Audit Status",
                "Flagged Amount",
            ]
        )
        yield buffer.getvalue()
        buffer.seek(0)
        buffer.truncate(0)

        for inv in invoices:
            writer.writerow(
                [
                    inv.invoice_date,
                    inv.invoice_number,
                    inv.vendor.name,
                    inv.vendor.gstin or "",
                    f"{inv.subtotal:.2f}",
                    f"{inv.cgst:.2f}",
                    f"{inv.sgst:.2f}",
                    f"{inv.igst:.2f}",
                    f"{inv.grand_total:.2f}",
                    inv.status,
                    f"{inv.total_flagged_amount:.2f}",
                ]
            )
            yield buffer.getvalue()
            buffer.seek(0)
            buffer.truncate(0)

    return StreamingResponse(
        _generate_csv(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="invoiceguard_ca_export.csv"'
        },
    )
