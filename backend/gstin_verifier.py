"""Live & offline Indian GSTIN verification service."""

import os
import re
from typing import Literal, Optional

from dotenv import load_dotenv
import httpx
from pydantic import BaseModel

GSTIN_REGEX = re.compile(
    r"^(0[1-9]|[1-2][0-9]|3[0-8]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$"
)
GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"

INDIAN_GST_STATE_CODES: dict[str, str] = {
    "01": "Jammu & Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "25": "Daman & Diu",
    "26": "Dadra & Nagar Haveli",
    "27": "Maharashtra",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman & Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}


class GstinVerificationResult(BaseModel):
    """Structured result from live API or offline Mod-36 GSTIN verification."""

    gstin: Optional[str] = None
    is_valid_checksum: bool
    status: str
    legal_name: Optional[str] = None
    state: Optional[str] = None
    verification_mode: Literal["LIVE_API", "OFFLINE_CHECKSUM", "MISSING"]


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


def verify_gstin_offline(gstin: Optional[str]) -> GstinVerificationResult:
    """Perform deterministic regex, state-code, and Mod-36 checksum verification."""
    if not gstin or not gstin.strip():
        return GstinVerificationResult(
            gstin=None,
            is_valid_checksum=False,
            status="Missing",
            legal_name=None,
            state=None,
            verification_mode="MISSING",
        )

    normalized = gstin.strip().upper()
    state_name = INDIAN_GST_STATE_CODES.get(normalized[:2])

    if not GSTIN_REGEX.match(normalized):
        return GstinVerificationResult(
            gstin=normalized,
            is_valid_checksum=False,
            status="Invalid Format",
            legal_name=None,
            state=state_name,
            verification_mode="OFFLINE_CHECKSUM",
        )

    expected = compute_gstin_checksum(normalized[:14])
    if normalized[14] != expected:
        return GstinVerificationResult(
            gstin=normalized,
            is_valid_checksum=False,
            status="Invalid Checksum",
            legal_name=None,
            state=state_name,
            verification_mode="OFFLINE_CHECKSUM",
        )

    return GstinVerificationResult(
        gstin=normalized,
        is_valid_checksum=True,
        status="Valid Checksum",
        legal_name=None,
        state=state_name,
        verification_mode="OFFLINE_CHECKSUM",
    )


def _normalize_live_status(raw_status: str) -> str:
    lowered = raw_status.strip().lower()
    if "cancel" in lowered:
        return "Cancelled"
    if "suspend" in lowered:
        return "Suspended"
    if "active" in lowered or "valid" in lowered:
        return "Active"
    return raw_status.strip() or "Active"


async def verify_gstin_live(gstin: Optional[str]) -> GstinVerificationResult:
    """Verify GSTIN locally first, then query live GSTIN API if configured."""
    offline = verify_gstin_offline(gstin)
    if not offline.is_valid_checksum or not offline.gstin:
        return offline

    load_dotenv()
    api_key = os.getenv("GSTIN_API_KEY", "").strip()
    if not api_key:
        return offline

    api_url_template = os.getenv(
        "GSTIN_API_URL",
        "https://sheet.gstincheck.co.in/check/{api_key}/{gstin}",
    ).strip()
    url = api_url_template.format(api_key=api_key, gstin=offline.gstin)

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(
                url,
                headers={"Authorization": f"Bearer {api_key}", "x-api-key": api_key},
            )
            if resp.status_code != 200:
                return offline
            payload = resp.json()
    except Exception:
        return offline

    data = payload.get("data") if isinstance(payload, dict) and isinstance(payload.get("data"), dict) else payload
    if not isinstance(data, dict):
        return offline

    raw_status = str(data.get("sts") or data.get("status") or "").strip()
    if not raw_status:
        if payload.get("flag") is False:
            return offline
        raw_status = "Active"

    legal_name = data.get("lgnm") or data.get("legal_name") or data.get("tradeNam")
    state = data.get("stj") or data.get("state") or offline.state
    if isinstance(state, str) and "," in state:
        state = offline.state or state

    return GstinVerificationResult(
        gstin=offline.gstin,
        is_valid_checksum=True,
        status=_normalize_live_status(raw_status),
        legal_name=str(legal_name).strip() if legal_name else None,
        state=str(state).strip() if state else offline.state,
        verification_mode="LIVE_API",
    )
