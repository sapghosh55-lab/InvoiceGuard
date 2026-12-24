"""Pre-built realistic ExtractedInvoice payloads for offline demos and testing."""

from fastapi import HTTPException

from schemas import ExtractedInvoice, ExtractedLineItem

DEMO_SAMPLES: dict[str, ExtractedInvoice] = {
    "pharma_hike": ExtractedInvoice(
        vendor_name="MedPlus Pharma Distributors",
        # Valid GSTIN for this vendor is 27AABCM1234A1Z7; '9' deliberately fails Mod-36 checksum.
        vendor_gstin="27AABCM1234A1Z9",
        invoice_number="MPD-2026-1499",
        invoice_date="2026-12-24",
        subtotal=9420.00,
        cgst=565.20,
        sgst=565.20,
        igst=0.0,
        # Exact total is 10550.40; +350.00 GST addition error yields 10900.40.
        grand_total=10900.40,
        items=[
            ExtractedLineItem(
                item_name="Paracetamol 500mg Strip",
                hsn_code="3004",
                quantity=200.0,
                # Seeded historical avg is 24.00; 27.60 is an exact +15.0% silent hike.
                unit_price=27.60,
                tax_rate=12.0,
                line_total=5520.00,
            ),
            ExtractedLineItem(
                item_name="Azithromycin 500mg Strip",
                hsn_code="3004",
                quantity=50.0,
                unit_price=78.00,
                tax_rate=12.0,
                line_total=3900.00,
            ),
        ],
    ),
    "duplicate_bill": ExtractedInvoice(
        vendor_name="Shree Ganesh Wholesale Mart",
        vendor_gstin="24AABCS5678B1ZH",
        # Matches seeded invoice SGW/26-27/0691 in SQLite.
        invoice_number="SGW/26-27/0691",
        invoice_date="2026-12-08",
        subtotal=41665.00,
        cgst=975.62,
        sgst=975.62,
        igst=0.0,
        grand_total=43616.24,
        items=[
            ExtractedLineItem(
                item_name="Fortune Mustard Oil 1L",
                hsn_code="1514",
                quantity=75.0,
                unit_price=144.00,
                tax_rate=5.0,
                line_total=10800.00,
            ),
            ExtractedLineItem(
                item_name="Aashirvaad Atta 10kg Bag",
                hsn_code="1101",
                quantity=35.0,
                unit_price=415.00,
                tax_rate=5.0,
                line_total=14525.00,
            ),
            ExtractedLineItem(
                item_name="Tata Salt 1kg Pack",
                hsn_code="2501",
                quantity=120.0,
                unit_price=22.00,
                tax_rate=0.0,
                line_total=2640.00,
            ),
            ExtractedLineItem(
                item_name="Toor Dal Premium 5kg",
                hsn_code="0713",
                quantity=20.0,
                unit_price=685.00,
                tax_rate=5.0,
                line_total=13700.00,
            ),
        ],
    ),
    "clean_bill": ExtractedInvoice(
        vendor_name="Bengal Hardware & Electricals",
        vendor_gstin="19AABCB9012C1Z3",
        invoice_number="BHE-26-215",
        invoice_date="2026-12-24",
        subtotal=26260.00,
        cgst=2363.40,
        sgst=2363.40,
        igst=0.0,
        grand_total=30986.80,
        items=[
            ExtractedLineItem(
                item_name="Havells 1.5mm Wire Coil",
                hsn_code="8544",
                quantity=12.0,
                unit_price=1480.00,
                tax_rate=18.0,
                line_total=17760.00,
            ),
            ExtractedLineItem(
                item_name="Anchor Roma 6A Switch",
                hsn_code="8536",
                quantity=100.0,
                unit_price=39.00,
                tax_rate=18.0,
                line_total=3900.00,
            ),
            ExtractedLineItem(
                item_name="Crompton 12W LED Bulb",
                hsn_code="8539",
                quantity=40.0,
                unit_price=115.00,
                tax_rate=18.0,
                line_total=4600.00,
            ),
        ],
    ),
}


def get_demo_sample(sample_id: str) -> ExtractedInvoice:
    """Return a copy of the requested demo sample invoice or raise HTTP 404."""
    sample = DEMO_SAMPLES.get(sample_id)
    if sample is None:
        valid_ids = ", ".join(sorted(DEMO_SAMPLES.keys()))
        raise HTTPException(
            status_code=404,
            detail=f"Unknown sample_id '{sample_id}'. Available samples: {valid_ids}.",
        )
    return sample.model_copy(deep=True)
