"""Deterministic financial audit engine for InvoiceGuard.

Contains zero AI/LLM calls. Implements five deterministic verification checks:
1. Indian GSTIN format + Mod-36 checksum validation
2. Line-item, subtotal, and GST math verification
3. Duplicate invoice detection against historical records
4. Vendor-level silent price-hike detection (>5% above historical average)
5. MSME compliance guardrails (RCM applicability & Section 43B(h) 45-day deadline)
"""

from collections import defaultdict
from datetime import date, datetime, timedelta
import re
from typing import Optional

from sqlalchemy.orm import Session

from gstin_verifier import GstinVerificationResult, verify_gstin_live, verify_gstin_offline
from hsn_validator import lookup_hsn_slab
from models import Invoice, InvoiceItem, Vendor
from schemas import (
    AuditFlag,
    AuditResultResponse,
    ExtractedInvoice,
    ExtractedLineItem,
    GstinVerificationInfo,
    LineItemAuditResult,
)

# Official 15-character Indian GSTIN pattern with valid state/UT codes (01-38, 97, 99)
GSTIN_REGEX = re.compile(
    r"^(0[1-9]|[1-2][0-9]|3[0-8]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$"
)
GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"

MATH_TOLERANCE = 1.0
PRICE_HIKE_THRESHOLD_PCT = 5.0


def _normalize_text(value: str) -> str:
    """Normalize text for deterministic case-insensitive matching."""
    return " ".join(value.strip().lower().split())


def compute_gstin_checksum(gstin_prefix_14: str) -> str:
    """Compute the 15th Mod-36 checksum character for the first 14 characters of a GSTIN."""
    if len(gstin_prefix_14) != 14:
        raise ValueError("GSTIN prefix must be exactly 14 characters.")

    normalized = gstin_prefix_14.upper()
    total = 0
    for index, char in enumerate(normalized):
        code_point = GSTIN_CHARSET.index(char)
        factor = 1 if index % 2 == 0 else 2
        quotient, remainder = divmod(code_point * factor, 36)
        total += quotient + remainder

    check_code_point = (36 - (total % 36)) % 36
    return GSTIN_CHARSET[check_code_point]


def _find_vendor_by_name(db: Session, vendor_name: str) -> Optional[Vendor]:
    """Find a vendor using whitespace-collapsed, case-insensitive matching."""
    target = _normalize_text(vendor_name)
    if not target:
        return None
    for vendor in db.query(Vendor).all():
        if _normalize_text(vendor.name) == target:
            return vendor
    return None


def validate_gstin(gstin: Optional[str], gst_amount: float = 0.0) -> list[AuditFlag]:
    """Validate an Indian 15-character GSTIN using regex and Mod-36 checksum."""
    gst_exposure = round(max(0.0, gst_amount), 2)

    if not gstin or not gstin.strip():
        if gst_exposure > 0:
            return [
                AuditFlag(
                    severity="HIGH",
                    category="GSTIN_INVALID",
                    message=(
                        f"Vendor GSTIN is missing, yet GST of ₹{gst_exposure:,.2f} is billed. "
                        "Input Tax Credit cannot be claimed without a valid GSTIN."
                    ),
                    financial_impact=gst_exposure,
                )
            ]
        return []

    normalized = gstin.strip().upper()
    if not GSTIN_REGEX.match(normalized):
        return [
            AuditFlag(
                severity="HIGH",
                category="GSTIN_INVALID",
                message=(
                    f"GSTIN '{normalized}' does not match the 15-character Indian GSTIN structure."
                ),
                financial_impact=gst_exposure,
            )
        ]

    expected_check_char = compute_gstin_checksum(normalized[:14])
    actual_check_char = normalized[14]
    if actual_check_char != expected_check_char:
        return [
            AuditFlag(
                severity="HIGH",
                category="GSTIN_INVALID",
                message=(
                    f"GSTIN '{normalized}' failed Mod-36 checksum verification "
                    f"(expected '{expected_check_char}', found '{actual_check_char}')."
                ),
                financial_impact=gst_exposure,
            )
        ]

    return []


def verify_math_and_gst(
    invoice: ExtractedInvoice,
) -> tuple[list[AuditFlag], dict[int, list[AuditFlag]]]:
    """Verify line-item totals, subtotal sum, GST composition, and grand total."""
    invoice_flags: list[AuditFlag] = []
    item_flags: dict[int, list[AuditFlag]] = defaultdict(list)

    for idx, item in enumerate(invoice.items):
        expected_line_total = round(item.quantity * item.unit_price, 2)
        diff = abs(expected_line_total - item.line_total)
        if diff > MATH_TOLERANCE:
            item_flags[idx].append(
                AuditFlag(
                    severity="HIGH",
                    category="MATH_ERROR",
                    message=(
                        f"Line item '{item.item_name}' math error: "
                        f"{item.quantity:g} × ₹{item.unit_price:,.2f} = ₹{expected_line_total:,.2f}, "
                        f"but billed ₹{item.line_total:,.2f} (discrepancy ₹{diff:,.2f})."
                    ),
                    financial_impact=round(diff, 2),
                    item_name=item.item_name,
                )
            )

    if invoice.items:
        computed_subtotal = round(sum(item.line_total for item in invoice.items), 2)
        subtotal_diff = abs(computed_subtotal - invoice.subtotal)
        if subtotal_diff > MATH_TOLERANCE:
            invoice_flags.append(
                AuditFlag(
                    severity="HIGH",
                    category="MATH_ERROR",
                    message=(
                        f"Subtotal mismatch: sum of line items is ₹{computed_subtotal:,.2f}, "
                        f"but invoice states ₹{invoice.subtotal:,.2f} "
                        f"(discrepancy ₹{subtotal_diff:,.2f})."
                    ),
                    financial_impact=round(subtotal_diff, 2),
                )
            )

    computed_grand_total = round(
        invoice.subtotal + invoice.cgst + invoice.sgst + invoice.igst, 2
    )
    grand_total_diff = abs(computed_grand_total - invoice.grand_total)
    if grand_total_diff > MATH_TOLERANCE:
        invoice_flags.append(
            AuditFlag(
                severity="HIGH",
                category="MATH_ERROR",
                message=(
                    f"Grand total mismatch: subtotal + GST = ₹{computed_grand_total:,.2f}, "
                    f"but invoice states ₹{invoice.grand_total:,.2f} "
                    f"(discrepancy ₹{grand_total_diff:,.2f})."
                ),
                financial_impact=round(grand_total_diff, 2),
            )
        )

    if invoice.igst > 0 and (invoice.cgst > 0 or invoice.sgst > 0):
        invoice_flags.append(
            AuditFlag(
                severity="MEDIUM",
                category="MATH_ERROR",
                message=(
                    f"Invalid GST split: intra-state taxes (CGST+SGST ₹{invoice.cgst + invoice.sgst:,.2f}) "
                    f"and inter-state tax (IGST ₹{invoice.igst:,.2f}) cannot both be applied."
                ),
                financial_impact=0.0,
            )
        )

    return invoice_flags, dict(item_flags)


def check_duplicate(
    invoice: ExtractedInvoice,
    db: Session,
    exclude_invoice_id: Optional[int] = None,
) -> list[AuditFlag]:
    """Detect duplicate invoices by (vendor + invoice_number) or (vendor + date + grand_total)."""
    vendor = _find_vendor_by_name(db, invoice.vendor_name)
    if vendor is None:
        return []

    query = db.query(Invoice).filter(Invoice.vendor_id == vendor.id)
    if exclude_invoice_id is not None:
        query = query.filter(Invoice.id != exclude_invoice_id)

    target_inv_no = _normalize_text(invoice.invoice_number)
    target_date = invoice.invoice_date.strip()
    target_total = invoice.grand_total

    flags: list[AuditFlag] = []
    for existing in query.all():
        same_number = _normalize_text(existing.invoice_number) == target_inv_no
        same_date_and_total = (
            existing.invoice_date.strip() == target_date
            and abs(existing.grand_total - target_total) <= 0.01
        )
        if not (same_number or same_date_and_total):
            continue

        reasons: list[str] = []
        if same_number:
            reasons.append(f"matching invoice number '{existing.invoice_number}'")
        if same_date_and_total:
            reasons.append(
                f"matching date ({existing.invoice_date}) and grand total (₹{existing.grand_total:,.2f})"
            )

        flags.append(
            AuditFlag(
                severity="HIGH",
                category="DUPLICATE",
                message=(
                    f"Potential duplicate of existing invoice #{existing.id} "
                    f"('{existing.invoice_number}') for {vendor.name}: "
                    f"{' and '.join(reasons)}."
                ),
                financial_impact=round(invoice.grand_total, 2),
            )
        )

    return flags


def check_price_hikes(
    invoice: ExtractedInvoice,
    db: Session,
    exclude_invoice_id: Optional[int] = None,
    threshold_pct: float = PRICE_HIKE_THRESHOLD_PCT,
) -> tuple[dict[int, list[AuditFlag]], dict[int, float], dict[int, float]]:
    """Flag line items priced >5% above the vendor's historical average unit price."""
    vendor = _find_vendor_by_name(db, invoice.vendor_name)
    if vendor is None:
        return {}, {}, {}

    query = db.query(InvoiceItem).filter(InvoiceItem.vendor_id == vendor.id)
    if exclude_invoice_id is not None:
        query = query.filter(InvoiceItem.invoice_id != exclude_invoice_id)

    historical_prices: dict[str, list[float]] = defaultdict(list)
    for hist_item in query.all():
        historical_prices[_normalize_text(hist_item.item_name)].append(hist_item.unit_price)

    item_flags: dict[int, list[AuditFlag]] = defaultdict(list)
    avg_price_map: dict[int, float] = {}
    hike_pct_map: dict[int, float] = {}

    for idx, item in enumerate(invoice.items):
        key = _normalize_text(item.item_name)
        prices = historical_prices.get(key)
        if not prices:
            continue

        avg_price = sum(prices) / len(prices)
        avg_price_map[idx] = round(avg_price, 2)
        if avg_price <= 0:
            continue

        pct_increase = ((item.unit_price - avg_price) / avg_price) * 100.0
        if pct_increase > threshold_pct:
            extra_cost = (item.unit_price - avg_price) * item.quantity
            rounded_pct = round(pct_increase, 2)
            hike_pct_map[idx] = rounded_pct
            severity = "HIGH" if pct_increase >= 15.0 else "MEDIUM"
            item_flags[idx].append(
                AuditFlag(
                    severity=severity,
                    category="PRICE_HIKE",
                    message=(
                        f"Silent price hike on '{item.item_name}': billed ₹{item.unit_price:,.2f} "
                        f"vs historical avg ₹{avg_price:,.2f} (+{rounded_pct:.2f}%, "
                        f"extra cost ₹{extra_cost:,.2f})."
                    ),
                    financial_impact=round(extra_cost, 2),
                    item_name=item.item_name,
                    previous_rate=round(avg_price, 2),
                    new_rate=round(item.unit_price, 2),
                    percentage_increase=rounded_pct,
                )
            )

    return dict(item_flags), avg_price_map, hike_pct_map


MSME_PAYMENT_TERM_DAYS = 45
MSME_ALERT_WINDOW_DAYS = 7


def _parse_invoice_date(date_str: str) -> Optional[date]:
    """Parse common invoice date formats into a date object."""
    cleaned = date_str.strip()
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue
    return None


def compute_payment_due_date(invoice_date_str: str) -> Optional[str]:
    """Compute the 45-day Section 43B(h) payment deadline in YYYY-MM-DD format."""
    parsed = _parse_invoice_date(invoice_date_str)
    if parsed is None:
        return None
    return (parsed + timedelta(days=MSME_PAYMENT_TERM_DAYS)).isoformat()


def check_msme_compliance(
    invoice: ExtractedInvoice,
    reference_date: Optional[date] = None,
) -> tuple[list[AuditFlag], bool, Optional[str]]:
    """Check Reverse Charge Mechanism (RCM) and Section 43B(h) 45-day compliance."""
    flags: list[AuditFlag] = []
    is_rcm_applicable = False

    if not invoice.vendor_gstin or not invoice.vendor_gstin.strip():
        is_rcm_applicable = True
        flags.append(
            AuditFlag(
                severity="MEDIUM",
                category="RCM_COMPLIANCE",
                message=(
                    "Unregistered vendor (No GSTIN). Reverse Charge Mechanism (RCM) "
                    "self-invoicing required within 30 days."
                ),
                financial_impact=0.0,
            )
        )

    payment_due_date_str = compute_payment_due_date(invoice.invoice_date)
    if payment_due_date_str is not None:
        due_date = date.fromisoformat(payment_due_date_str)
        today = reference_date or date.today()
        days_remaining = (due_date - today).days

        if days_remaining <= MSME_ALERT_WINDOW_DAYS:
            if days_remaining < 0:
                timing_text = f"overdue by {abs(days_remaining)} day(s) (due {payment_due_date_str})"
            elif days_remaining == 0:
                timing_text = f"due today ({payment_due_date_str})"
            else:
                timing_text = f"due in {days_remaining} day(s) ({payment_due_date_str})"

            flags.append(
                AuditFlag(
                    severity="MEDIUM",
                    category="MSME_43BH",
                    message=(
                        f"MSME Sec. 43B(h) deadline {timing_text}. Late payment beyond "
                        "45 days risks disallowance of income-tax expense deduction."
                    ),
                    financial_impact=0.0,
                )
            )

    return flags, is_rcm_applicable, payment_due_date_str


def check_hsn_tax_slabs(
    line_items: list[ExtractedLineItem],
) -> dict[int, list[AuditFlag]]:
    """Verify billed GST tax_rate against official Indian HSN tax slabs."""
    item_flags: dict[int, list[AuditFlag]] = defaultdict(list)

    for idx, item in enumerate(line_items):
        slab = lookup_hsn_slab(item.hsn_code)
        if slab is None:
            continue

        matched_prefix, official_rate, description = slab
        if abs(item.tax_rate - official_rate) <= 0.5:
            continue

        billed_tax = item.line_total * (item.tax_rate / 100.0)
        expected_tax = item.line_total * (official_rate / 100.0)
        tax_diff = round(abs(billed_tax - expected_tax), 2)
        direction = "overcharged" if item.tax_rate > official_rate else "undercharged"

        item_flags[idx].append(
            AuditFlag(
                severity="HIGH",
                category="TAX_SLAB_MISMATCH",
                message=(
                    f"HSN {matched_prefix} ({description}) official GST slab is {official_rate:g}%, "
                    f"but billed {item.tax_rate:g}% ({direction} tax ₹{tax_diff:,.2f})."
                ),
                financial_impact=tax_diff,
                item_name=item.item_name,
            )
        )

    return dict(item_flags)


def _calculate_risk_score(flags: list[AuditFlag]) -> int:
    """Compute a deterministic 0-100 risk score from audit flags."""
    if not flags:
        return 0

    category_weights = {
        "DUPLICATE": 50,
        "GSTIN_CANCELLED": 45,
        "GSTIN_INVALID": 35,
        "MATH_ERROR": 25,
        "TAX_SLAB_MISMATCH": 25,
        "PRICE_HIKE": 20,
        "RCM_COMPLIANCE": 15,
        "MSME_43BH": 15,
    }
    severity_bonus = {
        "HIGH": 10,
        "MEDIUM": 0,
        "LOW": -10,
    }

    score = 0
    for flag in flags:
        base = category_weights.get(flag.category, 15)
        bonus = severity_bonus.get(flag.severity, 0)
        score += max(5, base + bonus)

    return min(100, score)


def _assemble_audit_result(
    invoice: ExtractedInvoice,
    db: Session,
    gstin_verif: GstinVerificationResult,
    exclude_invoice_id: Optional[int] = None,
) -> AuditResultResponse:
    """Run all deterministic checks and combine with GSTIN verification metadata."""
    total_gst = invoice.cgst + invoice.sgst + invoice.igst
    gstin_flags = validate_gstin(invoice.vendor_gstin, gst_amount=total_gst)

    if gstin_verif.status in ("Cancelled", "Suspended"):
        gstin_flags.append(
            AuditFlag(
                severity="HIGH",
                category="GSTIN_CANCELLED",
                message=(
                    f"Live GST portal reports GSTIN '{gstin_verif.gstin}' status as "
                    f"'{gstin_verif.status}'. Input Tax Credit of ₹{total_gst:,.2f} is blocked."
                ),
                financial_impact=round(max(0.0, total_gst), 2),
            )
        )

    math_invoice_flags, math_item_flags = verify_math_and_gst(invoice)
    duplicate_flags = check_duplicate(invoice, db, exclude_invoice_id=exclude_invoice_id)
    hike_item_flags, avg_price_map, hike_pct_map = check_price_hikes(
        invoice, db, exclude_invoice_id=exclude_invoice_id
    )
    hsn_item_flags = check_hsn_tax_slabs(invoice.items)
    msme_flags, is_rcm_applicable, payment_due_date = check_msme_compliance(invoice)

    invoice_flags = gstin_flags + math_invoice_flags + duplicate_flags + msme_flags

    line_item_results: list[LineItemAuditResult] = []
    all_line_flags: list[AuditFlag] = []
    for idx, item in enumerate(invoice.items):
        combined_flags = (
            math_item_flags.get(idx, [])
            + hike_item_flags.get(idx, [])
            + hsn_item_flags.get(idx, [])
        )
        all_line_flags.extend(combined_flags)
        line_item_results.append(
            LineItemAuditResult(
                item=item,
                is_flagged=bool(combined_flags),
                flags=combined_flags,
                historical_avg_price=avg_price_map.get(idx),
                price_hike_pct=hike_pct_map.get(idx),
            )
        )

    all_flags = invoice_flags + all_line_flags
    risk_score = _calculate_risk_score(all_flags)
    total_flagged_amount = round(sum(flag.financial_impact for flag in all_flags), 2)
    status = "FLAGGED" if all_flags else "APPROVED"

    return AuditResultResponse(
        extracted_invoice=invoice,
        invoice_flags=invoice_flags,
        line_item_results=line_item_results,
        risk_score=risk_score,
        total_flagged_amount=total_flagged_amount,
        status=status,
        is_rcm_applicable=is_rcm_applicable,
        payment_due_date=payment_due_date,
        gstin_verification=GstinVerificationInfo(
            gstin=gstin_verif.gstin,
            is_valid_checksum=gstin_verif.is_valid_checksum,
            status=gstin_verif.status,
            legal_name=gstin_verif.legal_name,
            state=gstin_verif.state,
            verification_mode=gstin_verif.verification_mode,
        ),
    )


def run_audit(
    invoice: ExtractedInvoice,
    db: Session,
    exclude_invoice_id: Optional[int] = None,
) -> AuditResultResponse:
    """Synchronous audit execution using offline Mod-36 + state-code GSTIN verification."""
    gstin_verif = verify_gstin_offline(invoice.vendor_gstin)
    return _assemble_audit_result(
        invoice=invoice,
        db=db,
        gstin_verif=gstin_verif,
        exclude_invoice_id=exclude_invoice_id,
    )


async def run_audit_async(
    invoice: ExtractedInvoice,
    db: Session,
    exclude_invoice_id: Optional[int] = None,
) -> AuditResultResponse:
    """Async audit execution using live GSTIN verification (with offline fallback)."""
    gstin_verif = await verify_gstin_live(invoice.vendor_gstin)
    return _assemble_audit_result(
        invoice=invoice,
        db=db,
        gstin_verif=gstin_verif,
        exclude_invoice_id=exclude_invoice_id,
    )
