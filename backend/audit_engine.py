"""Deterministic financial audit engine for InvoiceGuard.

Contains zero AI/LLM calls. Uses Decimal (ROUND_HALF_UP) for all monetary math
and implements:
1. Indian GSTIN format + Mod-36 checksum validation (+ live portal status)
2. Line-item, subtotal, and GST math verification
3. HSN GST-slab validation
4. Duplicate invoice detection against historical records
5. Fuzzy + 3-baseline (last / avg / base) price-hike & creep detection
6. MSME compliance guardrails (RCM applicability & Section 43B(h) 45-day deadline)
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from difflib import SequenceMatcher
import re
from typing import Optional

try:
    from rapidfuzz import fuzz as _rapidfuzz
except ImportError:
    _rapidfuzz = None

from sqlalchemy.orm import Session

from gstin_verifier import (
    GSTIN_REGEX,
    GstinVerificationResult,
    compute_gstin_checksum,
    verify_gstin_live,
    verify_gstin_offline,
)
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

MONEY_QUANT = Decimal("0.01")
MATH_TOLERANCE = Decimal("1.00")
MSME_PAYMENT_TERM_DAYS = 45
MSME_ALERT_WINDOW_DAYS = 7
FUZZY_MATCH_THRESHOLD = 85.0


def _d(value: float | int | str | Decimal) -> Decimal:
    """Convert numeric input to Decimal cleanly via string representation."""
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def _q_money(value: Decimal) -> Decimal:
    """Round monetary Decimal to 2 decimal places using ROUND_HALF_UP."""
    return value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


def _q_pct(value: Decimal) -> Decimal:
    """Round percentage Decimal to 2 decimal places using ROUND_HALF_UP."""
    return value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


def _normalize_text(value: str) -> str:
    """Normalize text for deterministic case-insensitive matching."""
    return " ".join(value.strip().lower().split())


def _normalize_item_name(value: str) -> str:
    """Normalize item names by lowercasing, stripping punctuation, and collapsing whitespace."""
    cleaned = re.sub(r"[^\w\s]", " ", value.lower())
    return " ".join(cleaned.split())


def _normalize_hsn(hsn_code: Optional[str]) -> Optional[str]:
    if not hsn_code:
        return None
    digits = "".join(ch for ch in hsn_code.strip() if ch.isdigit())
    return digits[:4] if len(digits) >= 4 else (digits or None)


def _token_set_similarity(a_norm: str, b_norm: str) -> float:
    """Compute token-set similarity (0-100) using RapidFuzz or difflib fallback."""
    if not a_norm or not b_norm:
        return 0.0
    if a_norm == b_norm:
        return 100.0
    if _rapidfuzz is not None:
        return float(_rapidfuzz.token_set_ratio(a_norm, b_norm))

    tokens_a = set(a_norm.split())
    tokens_b = set(b_norm.split())
    inter = sorted(tokens_a & tokens_b)
    diff_ab = sorted(tokens_a - tokens_b)
    diff_ba = sorted(tokens_b - tokens_a)
    t0 = " ".join(inter)
    t1 = " ".join(inter + diff_ab).strip()
    t2 = " ".join(inter + diff_ba).strip()
    scores = [
        SequenceMatcher(None, t0, t1).ratio() * 100.0 if t0 else 0.0,
        SequenceMatcher(None, t0, t2).ratio() * 100.0 if t0 else 0.0,
        SequenceMatcher(None, t1, t2).ratio() * 100.0,
    ]
    return max(scores)


def compute_effective_unit_price(item: ExtractedLineItem) -> Decimal:
    """Return effective unit price (line_total / quantity when positive) as Decimal."""
    qty = _d(item.quantity)
    line_total = _d(item.line_total)
    unit_price = _q_money(_d(item.unit_price))
    if qty > Decimal("0") and line_total > Decimal("0"):
        return _q_money(line_total / qty)
    return unit_price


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
    gst_exposure = float(_q_money(max(Decimal("0.00"), _d(gst_amount))))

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
    """Verify line-item totals, subtotal sum, GST composition, and grand total using Decimal."""
    invoice_flags: list[AuditFlag] = []
    item_flags: dict[int, list[AuditFlag]] = defaultdict(list)

    for idx, item in enumerate(invoice.items):
        expected_line_total = _q_money(_d(item.quantity) * _d(item.unit_price))
        actual_line_total = _q_money(_d(item.line_total))
        diff = abs(expected_line_total - actual_line_total)
        if diff > MATH_TOLERANCE:
            item_flags[idx].append(
                AuditFlag(
                    severity="HIGH",
                    category="MATH_ERROR",
                    message=(
                        f"Line item '{item.item_name}' math error: "
                        f"{item.quantity:g} × ₹{float(_d(item.unit_price)):,.2f} = ₹{float(expected_line_total):,.2f}, "
                        f"but billed ₹{float(actual_line_total):,.2f} (discrepancy ₹{float(_q_money(diff)):,.2f})."
                    ),
                    financial_impact=float(_q_money(diff)),
                    item_name=item.item_name,
                )
            )

    if invoice.items:
        computed_subtotal = _q_money(
            sum((_d(item.line_total) for item in invoice.items), Decimal("0.00"))
        )
        stated_subtotal = _q_money(_d(invoice.subtotal))
        subtotal_diff = abs(computed_subtotal - stated_subtotal)
        if subtotal_diff > MATH_TOLERANCE:
            invoice_flags.append(
                AuditFlag(
                    severity="HIGH",
                    category="MATH_ERROR",
                    message=(
                        f"Subtotal mismatch: sum of line items is ₹{float(computed_subtotal):,.2f}, "
                        f"but invoice states ₹{float(stated_subtotal):,.2f} "
                        f"(discrepancy ₹{float(_q_money(subtotal_diff)):,.2f})."
                    ),
                    financial_impact=float(_q_money(subtotal_diff)),
                )
            )

    computed_grand_total = _q_money(
        _d(invoice.subtotal) + _d(invoice.cgst) + _d(invoice.sgst) + _d(invoice.igst)
    )
    stated_grand_total = _q_money(_d(invoice.grand_total))
    grand_total_diff = abs(computed_grand_total - stated_grand_total)
    if grand_total_diff > MATH_TOLERANCE:
        invoice_flags.append(
            AuditFlag(
                severity="HIGH",
                category="MATH_ERROR",
                message=(
                    f"Grand total mismatch: subtotal + GST = ₹{float(computed_grand_total):,.2f}, "
                    f"but invoice states ₹{float(stated_grand_total):,.2f} "
                    f"(discrepancy ₹{float(_q_money(grand_total_diff)):,.2f})."
                ),
                financial_impact=float(_q_money(grand_total_diff)),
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
    target_total = _q_money(_d(invoice.grand_total))

    flags: list[AuditFlag] = []
    for existing in query.all():
        same_number = _normalize_text(existing.invoice_number) == target_inv_no
        same_date_and_total = (
            existing.invoice_date.strip() == target_date
            and abs(_q_money(_d(existing.grand_total)) - target_total) <= Decimal("0.01")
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
                financial_impact=float(target_total),
            )
        )

    return flags


@dataclass
class PriceBaselineMetrics:
    """Computed 3-baseline price comparison metrics for a single line item."""

    matched_historical_name: str
    last_price: float
    avg_price: float
    base_price: float
    hike_vs_last_pct: float
    hike_vs_base_pct: float
    extra_cost: float


def check_price_hikes(
    invoice: ExtractedInvoice,
    db: Session,
    exclude_invoice_id: Optional[int] = None,
) -> tuple[dict[int, list[AuditFlag]], dict[int, PriceBaselineMetrics]]:
    """Detect price hikes and cumulative creep using fuzzy matching & 3 Decimal baselines."""
    vendor = _find_vendor_by_name(db, invoice.vendor_name)
    if vendor is None:
        return {}, {}

    query = (
        db.query(InvoiceItem, Invoice)
        .join(Invoice, InvoiceItem.invoice_id == Invoice.id)
        .filter(InvoiceItem.vendor_id == vendor.id)
    )
    if exclude_invoice_id is not None:
        query = query.filter(InvoiceItem.invoice_id != exclude_invoice_id)

    rows = query.order_by(
        Invoice.invoice_date.asc(), Invoice.id.asc(), InvoiceItem.id.asc()
    ).all()

    # Bucket historical records by normalized item name
    buckets: dict[str, dict] = {}
    for hist_item, hist_inv in rows:
        norm_name = _normalize_item_name(hist_item.item_name)
        if not norm_name:
            continue
        qty_d = _d(hist_item.quantity)
        line_d = _d(hist_item.line_total)
        eff_price = (
            _q_money(line_d / qty_d)
            if qty_d > Decimal("0") and line_d > Decimal("0")
            else _q_money(_d(hist_item.unit_price))
        )
        if norm_name not in buckets:
            buckets[norm_name] = {
                "canonical_name": hist_item.item_name,
                "hsn_norm": _normalize_hsn(hist_item.hsn_code),
                "prices": [],
            }
        buckets[norm_name]["prices"].append(eff_price)
        if not buckets[norm_name]["hsn_norm"]:
            buckets[norm_name]["hsn_norm"] = _normalize_hsn(hist_item.hsn_code)

    item_flags: dict[int, list[AuditFlag]] = defaultdict(list)
    metrics_map: dict[int, PriceBaselineMetrics] = {}

    for idx, item in enumerate(invoice.items):
        item_norm = _normalize_item_name(item.item_name)
        item_hsn = _normalize_hsn(item.hsn_code)
        if not item_norm or not buckets:
            continue

        matched_bucket = buckets.get(item_norm)
        if matched_bucket is None:
            best_score = 0.0
            for hist_norm, bucket in buckets.items():
                hist_hsn = bucket["hsn_norm"]
                if item_hsn and hist_hsn and item_hsn != hist_hsn:
                    continue
                score = _token_set_similarity(item_norm, hist_norm)
                if score >= FUZZY_MATCH_THRESHOLD and score > best_score:
                    best_score = score
                    matched_bucket = bucket

        if matched_bucket is None or not matched_bucket["prices"]:
            continue

        prices: list[Decimal] = matched_bucket["prices"]
        base_price = prices[0]
        last_price = prices[-1]
        avg_price = _q_money(sum(prices, Decimal("0.00")) / Decimal(len(prices)))
        new_price = compute_effective_unit_price(item)
        qty_d = _d(item.quantity)

        hike_vs_last_pct = (
            _q_pct(((new_price - last_price) / last_price) * Decimal("100"))
            if last_price > Decimal("0")
            else Decimal("0.00")
        )
        hike_vs_base_pct = (
            _q_pct(((new_price - base_price) / base_price) * Decimal("100"))
            if base_price > Decimal("0")
            else Decimal("0.00")
        )
        extra_cost = (
            _q_money((new_price - last_price) * qty_d)
            if new_price > last_price
            else Decimal("0.00")
        )

        metrics_map[idx] = PriceBaselineMetrics(
            matched_historical_name=matched_bucket["canonical_name"],
            last_price=float(last_price),
            avg_price=float(avg_price),
            base_price=float(base_price),
            hike_vs_last_pct=float(hike_vs_last_pct),
            hike_vs_base_pct=float(hike_vs_base_pct),
            extra_cost=float(extra_cost),
        )

        # Tiered severity: track EVERY price increase
        if hike_vs_last_pct >= Decimal("5.0") or hike_vs_base_pct >= Decimal("10.0"):
            is_last_trigger = hike_vs_last_pct >= Decimal("5.0")
            category = "PRICE_HIKE" if is_last_trigger else "CUMULATIVE_PRICE_CREEP"
            ref_rate = last_price if is_last_trigger else base_price
            ref_pct = hike_vs_last_pct if is_last_trigger else hike_vs_base_pct
            msg = (
                f"{'Silent price hike' if is_last_trigger else 'Cumulative price creep'} on "
                f"'{item.item_name}': billed ₹{float(new_price):,.2f} vs "
                f"{'last rate' if is_last_trigger else 'base rate'} ₹{float(ref_rate):,.2f} "
                f"(+{float(ref_pct):.2f}%"
                + (
                    f", extra cost ₹{float(extra_cost):,.2f}"
                    if extra_cost > Decimal("0")
                    else ""
                )
                + ")."
            )
            item_flags[idx].append(
                AuditFlag(
                    severity="HIGH",
                    category=category,
                    message=msg,
                    financial_impact=float(extra_cost),
                    item_name=item.item_name,
                    previous_rate=float(ref_rate),
                    new_rate=float(new_price),
                    percentage_increase=float(ref_pct),
                )
            )
        elif hike_vs_last_pct >= Decimal("3.0") or hike_vs_base_pct >= Decimal("5.0"):
            is_last_trigger = hike_vs_last_pct >= Decimal("3.0")
            category = "PRICE_HIKE" if is_last_trigger else "CUMULATIVE_PRICE_CREEP"
            ref_rate = last_price if is_last_trigger else base_price
            ref_pct = hike_vs_last_pct if is_last_trigger else hike_vs_base_pct
            item_flags[idx].append(
                AuditFlag(
                    severity="MEDIUM",
                    category=category,
                    message=(
                        f"Moderate {'price hike' if is_last_trigger else 'price creep'} on "
                        f"'{item.item_name}': +{float(ref_pct):.2f}% vs ₹{float(ref_rate):,.2f} "
                        f"(extra cost ₹{float(extra_cost):,.2f})."
                    ),
                    financial_impact=float(extra_cost),
                    item_name=item.item_name,
                    previous_rate=float(ref_rate),
                    new_rate=float(new_price),
                    percentage_increase=float(ref_pct),
                )
            )
        elif hike_vs_last_pct > Decimal("0.0"):
            item_flags[idx].append(
                AuditFlag(
                    severity="LOW",
                    category="PRICE_HIKE",
                    message=(
                        f"Minor price increase tracked: +{float(hike_vs_last_pct):.2f}% "
                        f"(billed ₹{float(new_price):,.2f} vs last ₹{float(last_price):,.2f})."
                    ),
                    financial_impact=float(extra_cost),
                    item_name=item.item_name,
                    previous_rate=float(last_price),
                    new_rate=float(new_price),
                    percentage_increase=float(hike_vs_last_pct),
                )
            )

    return dict(item_flags), metrics_map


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
    """Verify billed GST tax_rate against official Indian HSN tax slabs using Decimal."""
    item_flags: dict[int, list[AuditFlag]] = defaultdict(list)

    for idx, item in enumerate(line_items):
        slab = lookup_hsn_slab(item.hsn_code)
        if slab is None:
            continue

        matched_prefix, official_rate, description = slab
        if abs(item.tax_rate - official_rate) <= 0.5:
            continue

        line_d = _d(item.line_total)
        billed_tax = line_d * (_d(item.tax_rate) / Decimal("100"))
        expected_tax = line_d * (_d(official_rate) / Decimal("100"))
        tax_diff = _q_money(abs(billed_tax - expected_tax))
        direction = "overcharged" if item.tax_rate > official_rate else "undercharged"

        item_flags[idx].append(
            AuditFlag(
                severity="HIGH",
                category="TAX_SLAB_MISMATCH",
                message=(
                    f"HSN {matched_prefix} ({description}) official GST slab is {official_rate:g}%, "
                    f"but billed {item.tax_rate:g}% ({direction} tax ₹{float(tax_diff):,.2f})."
                ),
                financial_impact=float(tax_diff),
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
        "CUMULATIVE_PRICE_CREEP": 20,
        "RCM_COMPLIANCE": 15,
        "MSME_43BH": 15,
    }
    severity_bonus = {
        "HIGH": 10,
        "MEDIUM": 0,
        "LOW": -15,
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
    """Run all deterministic checks and combine with GSTIN & 3-baseline price metrics."""
    total_gst = float(_q_money(_d(invoice.cgst) + _d(invoice.sgst) + _d(invoice.igst)))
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
                financial_impact=total_gst,
            )
        )

    math_invoice_flags, math_item_flags = verify_math_and_gst(invoice)
    duplicate_flags = check_duplicate(invoice, db, exclude_invoice_id=exclude_invoice_id)
    hike_item_flags, price_metrics_map = check_price_hikes(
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
        metrics = price_metrics_map.get(idx)

        line_item_results.append(
            LineItemAuditResult(
                item=item,
                is_flagged=bool(combined_flags),
                flags=combined_flags,
                historical_avg_price=metrics.avg_price if metrics else None,
                price_hike_pct=metrics.hike_vs_last_pct if metrics else None,
                matched_historical_name=metrics.matched_historical_name if metrics else None,
                last_price=metrics.last_price if metrics else None,
                avg_price=metrics.avg_price if metrics else None,
                base_price=metrics.base_price if metrics else None,
                hike_vs_last_pct=metrics.hike_vs_last_pct if metrics else None,
                hike_vs_base_pct=metrics.hike_vs_base_pct if metrics else None,
                extra_cost=metrics.extra_cost if metrics else 0.0,
            )
        )

    all_flags = invoice_flags + all_line_flags
    has_blocking_flag = any(f.severity in ("HIGH", "MEDIUM") for f in all_flags)
    risk_score = _calculate_risk_score(all_flags)
    total_flagged_amount = float(
        _q_money(sum((_d(flag.financial_impact) for flag in all_flags), Decimal("0.00")))
    )
    status = "FLAGGED" if has_blocking_flag else "APPROVED"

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
