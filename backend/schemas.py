"""Strict Pydantic v2 schemas for invoice extraction, auditing, and REST API responses."""

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class ExtractedLineItem(BaseModel):
    """Structured line item extracted from an invoice document."""

    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)

    item_name: str = Field(..., min_length=1, description="Product or service name")
    hsn_code: Optional[str] = Field(default=None, description="HSN/SAC code if present")
    quantity: float = Field(..., ge=0, description="Billed quantity")
    unit_price: float = Field(..., ge=0, description="Pre-tax price per unit")
    tax_rate: float = Field(default=0.0, ge=0, le=100, description="GST rate percentage")
    line_total: float = Field(..., ge=0, description="Pre-tax line total (quantity * unit_price)")


class ExtractedInvoice(BaseModel):
    """Structured invoice payload produced by the AI extractor."""

    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)

    vendor_name: str = Field(..., min_length=1, description="Legal or trade name of the vendor")
    vendor_gstin: Optional[str] = Field(default=None, description="15-character Indian GSTIN")
    invoice_number: str = Field(..., min_length=1, description="Vendor invoice number")
    invoice_date: str = Field(..., min_length=1, description="Invoice date (YYYY-MM-DD preferred)")
    subtotal: float = Field(..., ge=0, description="Pre-tax invoice subtotal")
    cgst: float = Field(default=0.0, ge=0, description="Central GST amount")
    sgst: float = Field(default=0.0, ge=0, description="State GST amount")
    igst: float = Field(default=0.0, ge=0, description="Integrated GST amount")
    grand_total: float = Field(..., ge=0, description="Final payable invoice total")
    items: list[ExtractedLineItem] = Field(default_factory=list, description="Invoice line items")


class AuditFlag(BaseModel):
    """Single deterministic audit finding produced by the audit engine."""

    model_config = ConfigDict(from_attributes=True)

    severity: Literal["HIGH", "MEDIUM", "LOW"]
    category: Literal[
        "PRICE_HIKE",
        "CUMULATIVE_PRICE_CREEP",
        "MATH_ERROR",
        "GSTIN_INVALID",
        "GSTIN_CANCELLED",
        "TAX_SLAB_MISMATCH",
        "DUPLICATE",
        "RCM_COMPLIANCE",
        "MSME_43BH",
    ]
    message: str
    financial_impact: float = Field(default=0.0, ge=0.0)
    item_name: Optional[str] = Field(default=None, description="Affected line item name, if any")
    previous_rate: Optional[float] = Field(
        default=None, description="Historical average unit price for price-hike display"
    )
    new_rate: Optional[float] = Field(
        default=None, description="Billed unit price on current invoice"
    )
    percentage_increase: Optional[float] = Field(
        default=None, description="Percentage increase over historical average unit price"
    )


class LineItemAuditResult(BaseModel):
    """Audit outcome for an individual extracted line item."""

    model_config = ConfigDict(from_attributes=True)

    item: ExtractedLineItem
    is_flagged: bool = False
    flags: list[AuditFlag] = Field(default_factory=list)
    historical_avg_price: Optional[float] = None
    price_hike_pct: Optional[float] = None
    matched_historical_name: Optional[str] = None
    last_price: Optional[float] = None
    avg_price: Optional[float] = None
    base_price: Optional[float] = None
    hike_vs_last_pct: Optional[float] = None
    hike_vs_base_pct: Optional[float] = None
    extra_cost: float = 0.0


class GstinVerificationInfo(BaseModel):
    """Metadata describing how the vendor GSTIN was verified."""

    gstin: Optional[str] = None
    is_valid_checksum: bool = False
    status: str = "Missing"
    legal_name: Optional[str] = None
    state: Optional[str] = None
    verification_mode: Literal["LIVE_API", "OFFLINE_CHECKSUM", "MISSING"] = "MISSING"


class AuditResultResponse(BaseModel):
    """Complete pre-payment audit response combining extracted data and all flags."""

    model_config = ConfigDict(from_attributes=True)

    extracted_invoice: ExtractedInvoice
    invoice_flags: list[AuditFlag] = Field(default_factory=list)
    line_item_results: list[LineItemAuditResult] = Field(default_factory=list)
    risk_score: int = Field(..., ge=0, le=100)
    total_flagged_amount: float = Field(..., ge=0.0)
    status: Literal["PENDING", "APPROVED", "FLAGGED"]
    is_rcm_applicable: bool = False
    payment_due_date: Optional[str] = None
    gstin_verification: Optional[GstinVerificationInfo] = None


class ApproveInvoiceRequest(BaseModel):
    """Payload to persist an audited invoice and its line items."""

    model_config = ConfigDict(str_strip_whitespace=True)

    extracted_invoice: ExtractedInvoice
    status: Literal["APPROVED", "FLAGGED"]
    invoice_flags: list[AuditFlag] = Field(default_factory=list)
    line_item_results: list[LineItemAuditResult] = Field(default_factory=list)
    risk_score: Optional[int] = Field(default=None, ge=0, le=100)
    total_flagged_amount: Optional[float] = Field(default=None, ge=0.0)
    is_rcm_applicable: Optional[bool] = None
    payment_due_date: Optional[str] = None


class ApproveInvoiceResponse(BaseModel):
    """Confirmation returned after saving an audited invoice."""

    id: int
    vendor_id: int
    vendor_name: str
    invoice_number: str
    status: Literal["APPROVED", "FLAGGED"]
    risk_score: int
    total_flagged_amount: float
    message: str


class InvoiceItemOut(BaseModel):
    """Serialized historical invoice line item."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    item_name: str
    hsn_code: Optional[str] = None
    quantity: float
    unit_price: float
    tax_rate: float
    line_total: float
    is_flagged: bool
    flag_reason: Optional[str] = None


class InvoiceSummaryOut(BaseModel):
    """Invoice summary row enriched with vendor metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    vendor_id: int
    vendor_name: str
    vendor_gstin: Optional[str] = None
    invoice_number: str
    invoice_date: str
    subtotal: float
    cgst: float
    sgst: float
    igst: float
    grand_total: float
    status: str
    risk_score: int
    total_flagged_amount: float
    is_rcm_applicable: bool = False
    payment_due_date: Optional[str] = None
    created_at: datetime


class InvoiceDetailOut(InvoiceSummaryOut):
    """Full saved invoice including line items and parsed audit summary."""

    items: list[InvoiceItemOut] = Field(default_factory=list)
    audit_summary: Optional[dict[str, Any]] = None


class DashboardStatsResponse(BaseModel):
    """Dashboard KPI aggregates and recent invoices list."""

    total_invoices_scanned: int
    total_money_flagged: float
    price_hikes_caught: int
    flagged_invoices_count: int
    direct_cash_saved: float = 0.0
    itc_protected: float = 0.0
    upcoming_43bh_count: int = 0
    recent_invoices: list[InvoiceSummaryOut] = Field(default_factory=list)


class PriceTrendPoint(BaseModel):
    """Single historical price observation for an item."""

    invoice_date: str
    invoice_number: str
    unit_price: float
    quantity: float


class VendorItemPriceTrend(BaseModel):
    """Historical price trend series grouped by vendor and item."""

    vendor_name: str
    item_name: str
    hsn_code: Optional[str] = None
    average_price: float
    latest_price: float
    min_price: float
    max_price: float
    points: list[PriceTrendPoint] = Field(default_factory=list)


class DisputeGenerateRequest(BaseModel):
    """Request payload for 1-click multilingual supplier dispute drafting."""

    vendor_name: str = Field(..., min_length=1)
    invoice_number: str = Field(..., min_length=1)
    grand_total: float = Field(..., ge=0.0)
    flags: list[AuditFlag] = Field(default_factory=list)
    line_items: list[ExtractedLineItem] = Field(default_factory=list)
    language: Literal["en", "hi", "bn"] = "en"


class DisputeGenerateResponse(BaseModel):
    """Generated dispute copy with pre-filled WhatsApp and email action URLs."""

    message: str
    whatsapp_url: str
    email_subject: str
    mailto_url: str


class VendorScorecardOut(BaseModel):
    """Deterministic 0-100 supplier trust scorecard."""

    vendor_id: int
    vendor_name: str
    gstin: Optional[str] = None
    trust_score: int = Field(..., ge=0, le=100)
    grade: Literal["A", "B", "C", "D"]
    price_stability_score: float = Field(..., ge=0.0, le=40.0)
    math_accuracy_score: float = Field(..., ge=0.0, le=30.0)
    gst_compliance_score: float = Field(..., ge=0.0, le=30.0)
    total_invoices: int
    flagged_invoices: int
    total_at_risk_amount: float


class BatchAuditItemResult(BaseModel):
    """Single file/sample outcome within a batch audit response."""

    filename: str
    status: Literal["AUDITED", "FAILED"]
    audit_result: Optional[AuditResultResponse] = None
    error: Optional[str] = None


class BatchAuditResponse(BaseModel):
    """Aggregated summary and per-bill outcomes for a batch audit run."""

    total_scanned: int
    clean_count: int
    flagged_count: int
    failed_count: int
    total_amount_at_risk: float
    results: list[BatchAuditItemResult] = Field(default_factory=list)


class WebhookIngestResponse(BaseModel):
    """Response returned after ingesting and auditing an invoice via webhook."""

    invoice_id: int
    source: str
    audit_result: AuditResultResponse


class PriceChangeLogOut(BaseModel):
    """Serialized chronological price-hike audit log entry."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    vendor_id: int
    vendor_name: str
    invoice_id: int
    invoice_number: str
    invoice_date: str
    canonical_item_name: str
    hsn_code: Optional[str] = None
    previous_price: float
    new_price: float
    base_price: float
    hike_vs_last_pct: float
    hike_vs_base_pct: float
    quantity: float
    extra_cost: float
    severity: Literal["LOW", "MEDIUM", "HIGH"]
    recorded_at: datetime
