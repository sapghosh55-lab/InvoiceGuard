"""Standalone seed script and startup hook for InvoiceGuard historical data."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import json
from typing import Any, Optional, TypedDict

from sqlalchemy.orm import Session

from audit_engine import compute_payment_due_date
from database import Base, SessionLocal, engine
from models import Invoice, InvoiceItem, PriceChangeLog, Vendor


class _SeedItemSpec(TypedDict, total=False):
    item_name: str
    hsn_code: str
    quantity: float
    unit_price: float
    tax_rate: float
    is_flagged: bool
    flag_reason: Optional[str]


class _SeedInvoiceSpec(TypedDict, total=False):
    invoice_number: str
    invoice_date: str
    status: str
    risk_score: int
    total_flagged_amount: float
    is_rcm_applicable: bool
    grand_total_override: Optional[float]
    invoice_flags: list[dict[str, Any]]
    line_item_flags: dict[int, list[dict[str, Any]]]
    items: list[_SeedItemSpec]


class _SeedVendorSpec(TypedDict):
    name: str
    gstin: Optional[str]
    invoices: list[_SeedInvoiceSpec]


def _days_ago_iso(days: int) -> str:
    return (date.today() - timedelta(days=days)).isoformat()


def _build_seed_data() -> list[_SeedVendorSpec]:
    approaching_41_days = _days_ago_iso(41)
    approaching_43_days = _days_ago_iso(43)
    recent_10_days = _days_ago_iso(10)

    return [
        {
            "name": "MedPlus Pharma Distributors",
            "gstin": "27AABCM1234A1Z7",
            "invoices": [
                {
                    "invoice_number": "MPD-2026-1014",
                    "invoice_date": "2026-10-06",
                    "items": [
                        {
                            "item_name": "Paracetamol 500mg Strip",
                            "hsn_code": "3004",
                            "quantity": 100.0,
                            "unit_price": 23.50,
                            "tax_rate": 12.0,
                        },
                        {
                            "item_name": "Amoxicillin 250mg Box",
                            "hsn_code": "3004",
                            "quantity": 40.0,
                            "unit_price": 142.00,
                            "tax_rate": 12.0,
                        },
                        {
                            "item_name": "ORS Electrolyte Sachet Pack",
                            "hsn_code": "3004",
                            "quantity": 80.0,
                            "unit_price": 18.00,
                            "tax_rate": 5.0,
                        },
                    ],
                },
                {
                    "invoice_number": "MPD-2026-1142",
                    "invoice_date": "2026-11-04",
                    "items": [
                        {
                            "item_name": "Paracetamol 500mg Strip",
                            "hsn_code": "3004",
                            "quantity": 120.0,
                            "unit_price": 24.00,
                            "tax_rate": 12.0,
                        },
                        {
                            "item_name": "Amoxicillin 250mg Box",
                            "hsn_code": "3004",
                            "quantity": 50.0,
                            "unit_price": 145.00,
                            "tax_rate": 12.0,
                        },
                        {
                            "item_name": "Azithromycin 500mg Strip",
                            "hsn_code": "3004",
                            "quantity": 60.0,
                            "unit_price": 78.00,
                            "tax_rate": 12.0,
                        },
                    ],
                },
                {
                    "invoice_number": "MPD-2026-1289",
                    "invoice_date": "2026-12-03",
                    "items": [
                        {
                            "item_name": "Paracetamol 500mg Strip",
                            "hsn_code": "3004",
                            "quantity": 150.0,
                            "unit_price": 24.50,
                            "tax_rate": 12.0,
                        },
                        {
                            "item_name": "Amoxicillin 250mg Box",
                            "hsn_code": "3004",
                            "quantity": 35.0,
                            "unit_price": 148.00,
                            "tax_rate": 12.0,
                        },
                        {
                            "item_name": "Azithromycin 500mg Strip",
                            "hsn_code": "3004",
                            "quantity": 50.0,
                            "unit_price": 78.00,
                            "tax_rate": 12.0,
                        },
                        {
                            "item_name": "ORS Electrolyte Sachet Pack",
                            "hsn_code": "3004",
                            "quantity": 100.0,
                            "unit_price": 18.00,
                            "tax_rate": 5.0,
                        },
                    ],
                },
                {
                    "invoice_number": "MPD-2026-1315",
                    "invoice_date": recent_10_days,
                    "status": "FLAGGED",
                    "risk_score": 65,
                    "total_flagged_amount": 510.00,
                    "invoice_flags": [
                        {
                            "severity": "HIGH",
                            "category": "GSTIN_INVALID",
                            "message": "GSTIN typo '27AABCM1234A1Z9' on printed bill failed Mod-36 checksum.",
                            "financial_impact": 110.00,
                        }
                    ],
                    "line_item_flags": {
                        0: [
                            {
                                "severity": "HIGH",
                                "category": "PRICE_HIKE",
                                "message": "Silent price hike on 'ORS Electrolyte Sachet Pack': billed ₹22.00 vs historical avg ₹18.00 (+22.22%, extra cost ₹400.00).",
                                "financial_impact": 400.00,
                                "item_name": "ORS Electrolyte Sachet Pack",
                                "previous_rate": 18.00,
                                "new_rate": 22.00,
                                "percentage_increase": 22.22,
                            }
                        ]
                    },
                    "items": [
                        {
                            "item_name": "ORS Electrolyte Sachet Pack",
                            "hsn_code": "3004",
                            "quantity": 100.0,
                            "unit_price": 22.00,
                            "tax_rate": 5.0,
                            "is_flagged": True,
                            "flag_reason": "Silent price hike (+22.22% vs ₹18.00 avg)",
                        }
                    ],
                },
            ],
        },
        {
            "name": "Shree Ganesh Wholesale Mart",
            "gstin": "24AABCS5678B1ZH",
            "invoices": [
                {
                    "invoice_number": "SGW/26-27/0412",
                    "invoice_date": "2026-10-10",
                    "items": [
                        {
                            "item_name": "Fortune Mustard Oil 1L",
                            "hsn_code": "1514",
                            "quantity": 60.0,
                            "unit_price": 140.00,
                            "tax_rate": 5.0,
                        },
                        {
                            "item_name": "Aashirvaad Atta 10kg Bag",
                            "hsn_code": "1101",
                            "quantity": 30.0,
                            "unit_price": 405.00,
                            "tax_rate": 5.0,
                        },
                        {
                            "item_name": "Tata Salt 1kg Pack",
                            "hsn_code": "2501",
                            "quantity": 100.0,
                            "unit_price": 22.00,
                            "tax_rate": 0.0,
                        },
                    ],
                },
                {
                    "invoice_number": "SGW/26-27/0538",
                    "invoice_date": "2026-11-12",
                    "items": [
                        {
                            "item_name": "Fortune Mustard Oil 1L",
                            "hsn_code": "1514",
                            "quantity": 80.0,
                            "unit_price": 142.00,
                            "tax_rate": 5.0,
                        },
                        {
                            "item_name": "Aashirvaad Atta 10kg Bag",
                            "hsn_code": "1101",
                            "quantity": 40.0,
                            "unit_price": 410.00,
                            "tax_rate": 5.0,
                        },
                        {
                            "item_name": "Toor Dal Premium 5kg",
                            "hsn_code": "0713",
                            "quantity": 25.0,
                            "unit_price": 675.00,
                            "tax_rate": 5.0,
                        },
                    ],
                },
                {
                    "invoice_number": "SGW/26-27/0640",
                    "invoice_date": approaching_41_days,
                    "status": "FLAGGED",
                    "risk_score": 50,
                    "total_flagged_amount": 120.00,
                    "grand_total_override": 14950.00,
                    "invoice_flags": [
                        {
                            "severity": "HIGH",
                            "category": "MATH_ERROR",
                            "message": "Grand total mismatch: subtotal + GST = ₹14,830.00, but invoice states ₹14,950.00 (discrepancy ₹120.00).",
                            "financial_impact": 120.00,
                        },
                        {
                            "severity": "MEDIUM",
                            "category": "MSME_43BH",
                            "message": "MSME Sec. 43B(h) deadline due in 4 day(s). Late payment beyond 45 days risks disallowance of income-tax expense deduction.",
                            "financial_impact": 0.0,
                        },
                    ],
                    "items": [
                        {
                            "item_name": "Fortune Mustard Oil 1L",
                            "hsn_code": "1514",
                            "quantity": 100.0,
                            "unit_price": 141.24,
                            "tax_rate": 5.0,
                        }
                    ],
                },
                {
                    "invoice_number": "SGW/26-27/0691",
                    "invoice_date": "2026-12-08",
                    "items": [
                        {
                            "item_name": "Fortune Mustard Oil 1L",
                            "hsn_code": "1514",
                            "quantity": 75.0,
                            "unit_price": 144.00,
                            "tax_rate": 5.0,
                        },
                        {
                            "item_name": "Aashirvaad Atta 10kg Bag",
                            "hsn_code": "1101",
                            "quantity": 35.0,
                            "unit_price": 415.00,
                            "tax_rate": 5.0,
                        },
                        {
                            "item_name": "Tata Salt 1kg Pack",
                            "hsn_code": "2501",
                            "quantity": 120.0,
                            "unit_price": 22.00,
                            "tax_rate": 0.0,
                        },
                        {
                            "item_name": "Toor Dal Premium 5kg",
                            "hsn_code": "0713",
                            "quantity": 20.0,
                            "unit_price": 685.00,
                            "tax_rate": 5.0,
                        },
                    ],
                },
            ],
        },
        {
            "name": "Bengal Hardware & Electricals",
            "gstin": "19AABCB9012C1Z3",
            "invoices": [
                {
                    "invoice_number": "BHE-26-089",
                    "invoice_date": "2026-10-15",
                    "items": [
                        {
                            "item_name": "Havells 1.5mm Wire Coil",
                            "hsn_code": "8544",
                            "quantity": 15.0,
                            "unit_price": 1440.00,
                            "tax_rate": 18.0,
                        },
                        {
                            "item_name": "Anchor Roma 6A Switch",
                            "hsn_code": "8536",
                            "quantity": 120.0,
                            "unit_price": 38.00,
                            "tax_rate": 18.0,
                        },
                        {
                            "item_name": "Crompton 12W LED Bulb",
                            "hsn_code": "8539",
                            "quantity": 50.0,
                            "unit_price": 115.00,
                            "tax_rate": 18.0,
                        },
                    ],
                },
                {
                    "invoice_number": "BHE-26-134",
                    "invoice_date": "2026-11-18",
                    "items": [
                        {
                            "item_name": "Havells 1.5mm Wire Coil",
                            "hsn_code": "8544",
                            "quantity": 20.0,
                            "unit_price": 1460.00,
                            "tax_rate": 18.0,
                        },
                        {
                            "item_name": "Anchor Roma 6A Switch",
                            "hsn_code": "8536",
                            "quantity": 150.0,
                            "unit_price": 38.50,
                            "tax_rate": 18.0,
                        },
                        {
                            "item_name": "Asian Paints Apex 20L",
                            "hsn_code": "3209",
                            "quantity": 6.0,
                            "unit_price": 3800.00,
                            "tax_rate": 28.0,
                        },
                    ],
                },
                {
                    "invoice_number": "BHE-26-178",
                    "invoice_date": "2026-12-10",
                    "items": [
                        {
                            "item_name": "Havells 1.5mm Wire Coil",
                            "hsn_code": "8544",
                            "quantity": 18.0,
                            "unit_price": 1480.00,
                            "tax_rate": 18.0,
                        },
                        {
                            "item_name": "Anchor Roma 6A Switch",
                            "hsn_code": "8536",
                            "quantity": 100.0,
                            "unit_price": 39.00,
                            "tax_rate": 18.0,
                        },
                        {
                            "item_name": "Asian Paints Apex 20L",
                            "hsn_code": "3209",
                            "quantity": 8.0,
                            "unit_price": 3900.00,
                            "tax_rate": 28.0,
                        },
                        {
                            "item_name": "Crompton 12W LED Bulb",
                            "hsn_code": "8539",
                            "quantity": 60.0,
                            "unit_price": 115.00,
                            "tax_rate": 18.0,
                        },
                    ],
                },
            ],
        },
        {
            "name": "Apex Packaging & Logistics",
            "gstin": None,
            "invoices": [
                {
                    "invoice_number": "APL-26-104",
                    "invoice_date": approaching_43_days,
                    "status": "FLAGGED",
                    "risk_score": 30,
                    "total_flagged_amount": 0.0,
                    "is_rcm_applicable": True,
                    "invoice_flags": [
                        {
                            "severity": "MEDIUM",
                            "category": "RCM_COMPLIANCE",
                            "message": "Unregistered vendor (No GSTIN). Reverse Charge Mechanism (RCM) self-invoicing required within 30 days.",
                            "financial_impact": 0.0,
                        },
                        {
                            "severity": "MEDIUM",
                            "category": "MSME_43BH",
                            "message": "MSME Sec. 43B(h) deadline due in 2 day(s). Late payment beyond 45 days risks disallowance of income-tax expense deduction.",
                            "financial_impact": 0.0,
                        },
                    ],
                    "items": [
                        {
                            "item_name": "5-Ply Corrugated Carton Box",
                            "hsn_code": "4819",
                            "quantity": 200.0,
                            "unit_price": 42.00,
                            "tax_rate": 0.0,
                        }
                    ],
                },
                {
                    "invoice_number": "APL-26-119",
                    "invoice_date": recent_10_days,
                    "status": "FLAGGED",
                    "risk_score": 55,
                    "total_flagged_amount": 1600.00,
                    "is_rcm_applicable": True,
                    "invoice_flags": [
                        {
                            "severity": "MEDIUM",
                            "category": "RCM_COMPLIANCE",
                            "message": "Unregistered vendor (No GSTIN). Reverse Charge Mechanism (RCM) self-invoicing required within 30 days.",
                            "financial_impact": 0.0,
                        }
                    ],
                    "line_item_flags": {
                        0: [
                            {
                                "severity": "HIGH",
                                "category": "PRICE_HIKE",
                                "message": "Silent price hike on '5-Ply Corrugated Carton Box': billed ₹50.00 vs historical avg ₹42.00 (+19.05%, extra cost ₹1,600.00).",
                                "financial_impact": 1600.00,
                                "item_name": "5-Ply Corrugated Carton Box",
                                "previous_rate": 42.00,
                                "new_rate": 50.00,
                                "percentage_increase": 19.05,
                            }
                        ]
                    },
                    "items": [
                        {
                            "item_name": "5-Ply Corrugated Carton Box",
                            "hsn_code": "4819",
                            "quantity": 200.0,
                            "unit_price": 50.00,
                            "tax_rate": 0.0,
                            "is_flagged": True,
                            "flag_reason": "Silent price hike (+19.05% vs ₹42.00 avg)",
                        }
                    ],
                },
            ],
        },
    ]


def seed_database(db: Session) -> bool:
    """Populate historical vendors, invoices, and line items if the database is empty.

    Returns True if seed data was inserted, or False if data already exists.
    """
    if db.query(Vendor).count() > 0 or db.query(Invoice).count() > 0:
        return False

    for vendor_spec in _build_seed_data():
        vendor = Vendor(name=vendor_spec["name"], gstin=vendor_spec["gstin"])
        db.add(vendor)
        db.flush()

        # Track chronological prices per item so PriceChangeLog is seeded accurately
        item_history: dict[str, list[Decimal]] = {}
        ordered_invoices = sorted(
            vendor_spec["invoices"], key=lambda inv: inv["invoice_date"]
        )

        for inv_spec in ordered_invoices:
            subtotal = 0.0
            total_gst = 0.0
            line_items: list[InvoiceItem] = []
            line_item_results_summary: list[dict[str, Any]] = []
            line_flags_map = inv_spec.get("line_item_flags", {})
            pending_price_logs: list[dict[str, Any]] = []

            for idx, item_spec in enumerate(inv_spec["items"]):
                line_total = round(item_spec["quantity"] * item_spec["unit_price"], 2)
                item_gst = line_total * (item_spec["tax_rate"] / 100.0)
                subtotal += line_total
                total_gst += item_gst

                item_flags = line_flags_map.get(idx, [])
                is_flagged = bool(item_spec.get("is_flagged", False) or item_flags)
                flag_reason = item_spec.get("flag_reason")

                item_key = item_spec["item_name"].strip().lower()
                new_price_d = Decimal(str(item_spec["unit_price"])).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                )
                hist_prices = item_history.get(item_key, [])
                if hist_prices:
                    last_price_d = hist_prices[-1]
                    base_price_d = hist_prices[0]
                    if new_price_d > last_price_d:
                        hike_last = (
                            ((new_price_d - last_price_d) / last_price_d)
                            * Decimal("100")
                        ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                        hike_base = (
                            ((new_price_d - base_price_d) / base_price_d)
                            * Decimal("100")
                        ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                        extra_cost_d = (
                            (new_price_d - last_price_d)
                            * Decimal(str(item_spec["quantity"]))
                        ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                        if hike_last >= Decimal("5.0") or hike_base >= Decimal("10.0"):
                            sev = "HIGH"
                        elif hike_last >= Decimal("3.0") or hike_base >= Decimal("5.0"):
                            sev = "MEDIUM"
                        else:
                            sev = "LOW"
                        pending_price_logs.append(
                            {
                                "canonical_item_name": item_spec["item_name"],
                                "hsn_code": item_spec["hsn_code"],
                                "previous_price": float(last_price_d),
                                "new_price": float(new_price_d),
                                "base_price": float(base_price_d),
                                "hike_vs_last_pct": float(hike_last),
                                "hike_vs_base_pct": float(hike_base),
                                "quantity": item_spec["quantity"],
                                "extra_cost": float(extra_cost_d),
                                "severity": sev,
                            }
                        )
                item_history.setdefault(item_key, []).append(new_price_d)

                line_items.append(
                    InvoiceItem(
                        vendor_id=vendor.id,
                        item_name=item_spec["item_name"],
                        hsn_code=item_spec["hsn_code"],
                        quantity=item_spec["quantity"],
                        unit_price=item_spec["unit_price"],
                        tax_rate=item_spec["tax_rate"],
                        line_total=line_total,
                        is_flagged=is_flagged,
                        flag_reason=flag_reason,
                    )
                )
                line_item_results_summary.append(
                    {
                        "item": {
                            "item_name": item_spec["item_name"],
                            "hsn_code": item_spec["hsn_code"],
                            "quantity": item_spec["quantity"],
                            "unit_price": item_spec["unit_price"],
                            "tax_rate": item_spec["tax_rate"],
                            "line_total": line_total,
                        },
                        "is_flagged": is_flagged,
                        "flags": item_flags,
                    }
                )

            subtotal = round(subtotal, 2)
            cgst = round(total_gst / 2.0, 2)
            sgst = round(total_gst / 2.0, 2)
            igst = 0.0
            grand_total = round(
                inv_spec.get("grand_total_override") or (subtotal + cgst + sgst + igst),
                2,
            )

            status = inv_spec.get("status", "APPROVED")
            risk_score = inv_spec.get("risk_score", 0)
            total_flagged_amount = inv_spec.get("total_flagged_amount", 0.0)
            is_rcm_applicable = inv_spec.get("is_rcm_applicable", False)
            payment_due_date = compute_payment_due_date(inv_spec["invoice_date"])
            invoice_flags = inv_spec.get("invoice_flags", [])

            summary = {
                "status": status,
                "risk_score": risk_score,
                "total_flagged_amount": total_flagged_amount,
                "is_rcm_applicable": is_rcm_applicable,
                "payment_due_date": payment_due_date,
                "invoice_flags": invoice_flags,
                "line_item_results": line_item_results_summary,
                "notes": "Historical baseline invoice (seeded).",
            }

            invoice = Invoice(
                vendor_id=vendor.id,
                invoice_number=inv_spec["invoice_number"],
                invoice_date=inv_spec["invoice_date"],
                subtotal=subtotal,
                cgst=cgst,
                sgst=sgst,
                igst=igst,
                grand_total=grand_total,
                status=status,
                risk_score=risk_score,
                total_flagged_amount=total_flagged_amount,
                is_rcm_applicable=is_rcm_applicable,
                payment_due_date=payment_due_date,
                audit_summary_json=json.dumps(summary),
            )
            db.add(invoice)
            db.flush()

            for line_item in line_items:
                line_item.invoice_id = invoice.id
                db.add(line_item)

            try:
                inv_dt = datetime.strptime(
                    inv_spec["invoice_date"], "%Y-%m-%d"
                ).replace(tzinfo=timezone.utc)
            except ValueError:
                inv_dt = datetime.now(timezone.utc)

            for plog in pending_price_logs:
                db.add(
                    PriceChangeLog(
                        vendor_id=vendor.id,
                        invoice_id=invoice.id,
                        recorded_at=inv_dt,
                        **plog,
                    )
                )

    db.commit()
    return True


def main() -> None:
    """Create tables if missing and run database seeding as a standalone script."""
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        inserted = seed_database(db)
        vendor_count = db.query(Vendor).count()
        invoice_count = db.query(Invoice).count()
        item_count = db.query(InvoiceItem).count()
        if inserted:
            print(
                f"Seeded InvoiceGuard DB: {vendor_count} vendors, "
                f"{invoice_count} invoices, {item_count} line items."
            )
        else:
            print(
                f"Database already populated ({vendor_count} vendors, "
                f"{invoice_count} invoices, {item_count} line items). Skipping seed."
            )
    finally:
        db.close()


if __name__ == "__main__":
    main()
