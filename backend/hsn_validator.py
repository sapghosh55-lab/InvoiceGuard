"""Deterministic Indian GST HSN tax-slab lookup and validation."""

from typing import Optional

# Official GST slabs (%) for common Indian MSME HSN 4-digit prefixes
HSN_GST_SLABS: dict[str, tuple[float, str]] = {
    "0713": (5.0, "Dried leguminous vegetables / pulses"),
    "1101": (5.0, "Wheat or meslin flour (packaged)"),
    "1507": (5.0, "Soya-bean oil"),
    "1511": (5.0, "Palm oil"),
    "1512": (5.0, "Sunflower / safflower oil"),
    "1514": (5.0, "Mustard / rapeseed / colza oil"),
    "2501": (0.0, "Common salt"),
    "2710": (18.0, "Petroleum oils & industrial lubricants"),
    "3003": (12.0, "Medicaments (unbranded / bulk)"),
    "3004": (12.0, "Pharmaceutical medicaments (retail)"),
    "3209": (28.0, "Paints and varnishes"),
    "4819": (18.0, "Corrugated paperboard cartons & boxes"),
    "4820": (12.0, "Stationery registers, notebooks & account books"),
    "7318": (18.0, "Screws, bolts, nuts & metal fasteners"),
    "8471": (18.0, "Computers, laptops & ADP hardware"),
    "8536": (18.0, "Electrical switches, sockets & relays"),
    "8539": (18.0, "LED bulbs & electrical lamps"),
    "8544": (18.0, "Insulated electrical wires & cables"),
    "9403": (18.0, "Office & commercial furniture"),
}


def lookup_hsn_slab(hsn_code: Optional[str]) -> Optional[tuple[str, float, str]]:
    """Return (matched_prefix, official_gst_rate, description) for a given HSN code."""
    if not hsn_code:
        return None
    digits = "".join(ch for ch in hsn_code.strip() if ch.isdigit())
    if len(digits) < 4:
        return None

    prefix_4 = digits[:4]
    if prefix_4 in HSN_GST_SLABS:
        rate, desc = HSN_GST_SLABS[prefix_4]
        return prefix_4, rate, desc
    return None
