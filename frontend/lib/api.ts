const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export type Severity = "HIGH" | "MEDIUM" | "LOW";
export type FlagCategory =
  | "PRICE_HIKE"
  | "CUMULATIVE_PRICE_CREEP"
  | "MATH_ERROR"
  | "GSTIN_INVALID"
  | "GSTIN_CANCELLED"
  | "TAX_SLAB_MISMATCH"
  | "DUPLICATE"
  | "RCM_COMPLIANCE"
  | "MSME_43BH";
export type InvoiceStatus = "PENDING" | "APPROVED" | "FLAGGED";
export type DisputeLanguage = "en" | "hi" | "bn";

export interface ExtractedLineItem {
  item_name: string;
  hsn_code: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  line_total: number;
}

export interface ExtractedInvoice {
  vendor_name: string;
  vendor_gstin: string | null;
  invoice_number: string;
  invoice_date: string;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  grand_total: number;
  items: ExtractedLineItem[];
}

export interface AuditFlag {
  severity: Severity;
  category: FlagCategory;
  message: string;
  financial_impact: number;
  item_name?: string | null;
  previous_rate?: number | null;
  new_rate?: number | null;
  percentage_increase?: number | null;
}

export interface LineItemAuditResult {
  item: ExtractedLineItem;
  is_flagged: boolean;
  flags: AuditFlag[];
  historical_avg_price: number | null;
  price_hike_pct: number | null;
  matched_historical_name?: string | null;
  last_price?: number | null;
  avg_price?: number | null;
  base_price?: number | null;
  hike_vs_last_pct?: number | null;
  hike_vs_base_pct?: number | null;
  extra_cost?: number;
}

export interface GstinVerificationInfo {
  gstin: string | null;
  is_valid_checksum: boolean;
  status: string;
  legal_name: string | null;
  state: string | null;
  verification_mode: "LIVE_API" | "OFFLINE_CHECKSUM" | "MISSING";
}

export interface AuditResultResponse {
  extracted_invoice: ExtractedInvoice;
  invoice_flags: AuditFlag[];
  line_item_results: LineItemAuditResult[];
  risk_score: number;
  total_flagged_amount: number;
  status: InvoiceStatus;
  is_rcm_applicable: boolean;
  payment_due_date: string | null;
  gstin_verification?: GstinVerificationInfo | null;
}

export interface WebhookIngestResponse {
  invoice_id: number;
  source: string;
  audit_result: AuditResultResponse;
}

export type RealtimeEventType =
  | "INVOICE_RECEIVED"
  | "INVOICE_AUDITED"
  | "INVOICE_SAVED";

export interface RealtimeAuditEventData {
  invoice_id?: number;
  source?: string;
  filename?: string;
  vendor_name?: string;
  invoice_number?: string;
  grand_total?: number;
  risk_score?: number;
  total_flagged_amount?: number;
  status?: string;
  audit_result?: AuditResultResponse;
}

export interface RealtimeAuditEvent {
  id: string;
  type: RealtimeEventType;
  timestamp: string;
  data: RealtimeAuditEventData;
}

export interface ApproveInvoiceRequest {
  extracted_invoice: ExtractedInvoice;
  status: "APPROVED" | "FLAGGED";
  invoice_flags?: AuditFlag[];
  line_item_results?: LineItemAuditResult[];
  risk_score?: number;
  total_flagged_amount?: number;
  is_rcm_applicable?: boolean;
  payment_due_date?: string | null;
}

export interface ApproveInvoiceResponse {
  id: number;
  vendor_id: number;
  vendor_name: string;
  invoice_number: string;
  status: "APPROVED" | "FLAGGED";
  risk_score: number;
  total_flagged_amount: number;
  message: string;
}

export interface InvoiceItemOut {
  id: number;
  item_name: string;
  hsn_code: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  line_total: number;
  is_flagged: boolean;
  flag_reason: string | null;
}

export interface InvoiceSummaryOut {
  id: number;
  vendor_id: number;
  vendor_name: string;
  vendor_gstin: string | null;
  invoice_number: string;
  invoice_date: string;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  grand_total: number;
  status: InvoiceStatus | string;
  risk_score: number;
  total_flagged_amount: number;
  is_rcm_applicable: boolean;
  payment_due_date: string | null;
  created_at: string;
}

export interface InvoiceDetailOut extends InvoiceSummaryOut {
  items: InvoiceItemOut[];
  audit_summary: Record<string, unknown> | null;
}

export interface DashboardStatsResponse {
  total_invoices_scanned: number;
  total_money_flagged: number;
  price_hikes_caught: number;
  flagged_invoices_count: number;
  direct_cash_saved: number;
  itc_protected: number;
  upcoming_43bh_count: number;
  recent_invoices: InvoiceSummaryOut[];
}

export interface PriceTrendPoint {
  invoice_date: string;
  invoice_number: string;
  unit_price: number;
  quantity: number;
}

export interface VendorItemPriceTrend {
  vendor_name: string;
  item_name: string;
  hsn_code: string | null;
  average_price: number;
  latest_price: number;
  min_price: number;
  max_price: number;
  points: PriceTrendPoint[];
}

export interface VendorScorecardOut {
  vendor_id: number;
  vendor_name: string;
  gstin: string | null;
  trust_score: number;
  grade: "A" | "B" | "C" | "D";
  price_stability_score: number;
  math_accuracy_score: number;
  gst_compliance_score: number;
  total_invoices: number;
  flagged_invoices: number;
  total_at_risk_amount: number;
}

export interface PriceChangeLogOut {
  id: number;
  vendor_id: number;
  vendor_name: string;
  invoice_id: number;
  invoice_number: string;
  invoice_date: string;
  canonical_item_name: string;
  hsn_code: string | null;
  previous_price: number;
  new_price: number;
  base_price: number;
  hike_vs_last_pct: number;
  hike_vs_base_pct: number;
  quantity: number;
  extra_cost: number;
  severity: Severity;
  recorded_at: string;
}

export interface DisputeGenerateRequest {
  vendor_name: string;
  invoice_number: string;
  grand_total: number;
  flags: AuditFlag[];
  line_items: ExtractedLineItem[];
  language: DisputeLanguage;
}

export interface DisputeGenerateResponse {
  message: string;
  whatsapp_url: string;
  email_subject: string;
  mailto_url: string;
}

export interface BatchAuditItemResult {
  filename: string;
  status: "AUDITED" | "FAILED";
  audit_result: AuditResultResponse | null;
  error: string | null;
}

export interface BatchAuditResponse {
  total_scanned: number;
  clean_count: number;
  flagged_count: number;
  failed_count: number;
  total_amount_at_risk: number;
  results: BatchAuditItemResult[];
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(amount: number): string {
  return inrFormatter.format(Number.isFinite(amount) ? amount : 0);
}

export function formatDateIN(dateStr: string): string {
  if (!dateStr) return "—";
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

export function formatShortDateIN(dateStr: string): string {
  if (!dateStr) return "—";
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
  }).format(parsed);
}

export function isDueWithinDays(dateStr: string | null, days: number): boolean {
  if (!dateStr) return false;
  const due = new Date(dateStr);
  if (Number.isNaN(due.getTime())) return false;
  const now = new Date();
  const cutoff = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + days
  );
  return due <= cutoff;
}

type ApiErrorListener = (message: string) => void;
const apiErrorListeners = new Set<ApiErrorListener>();

export function subscribeApiErrors(listener: ApiErrorListener): () => void {
  apiErrorListeners.add(listener);
  return () => {
    apiErrorListeners.delete(listener);
  };
}

function notifyApiError(message: string): void {
  apiErrorListeners.forEach((listener) => listener(message));
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      cache: "no-store",
    });
  } catch {
    const message =
      "Unable to reach InvoiceGuard API. If deployed on Render free tier, the backend may be waking up—please retry in a few seconds.";
    notifyApiError(message);
    throw new Error(message);
  }

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const errorBody = await response.json();
      if (typeof errorBody?.detail === "string") {
        detail = errorBody.detail;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    notifyApiError(detail);
    throw new Error(detail);
  }

  return (await response.json()) as T;
}

export async function getDashboardStats(): Promise<DashboardStatsResponse> {
  return apiFetch<DashboardStatsResponse>("/api/dashboard/stats");
}

export async function getInvoices(): Promise<InvoiceDetailOut[]> {
  return apiFetch<InvoiceDetailOut[]>("/api/invoices");
}

export async function uploadInvoiceForAudit(
  file: File
): Promise<AuditResultResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<AuditResultResponse>("/api/audit/upload", {
    method: "POST",
    body: formData,
  });
}

export async function runSampleAudit(
  sampleId: string
): Promise<AuditResultResponse> {
  return apiFetch<AuditResultResponse>(
    `/api/audit/sample/${encodeURIComponent(sampleId)}`,
    { method: "POST" }
  );
}

export async function auditBatchFiles(
  files: File[]
): Promise<BatchAuditResponse> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file);
  }
  return apiFetch<BatchAuditResponse>("/api/audit/batch", {
    method: "POST",
    body: formData,
  });
}

export async function auditDemoBatch(): Promise<BatchAuditResponse> {
  return apiFetch<BatchAuditResponse>("/api/audit/batch/demo", {
    method: "POST",
  });
}

export async function approveInvoice(
  payload: ApproveInvoiceRequest
): Promise<ApproveInvoiceResponse> {
  return apiFetch<ApproveInvoiceResponse>("/api/invoices/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function generateDispute(
  payload: DisputeGenerateRequest
): Promise<DisputeGenerateResponse> {
  return apiFetch<DisputeGenerateResponse>("/api/disputes/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function getPriceTrends(params?: {
  vendor_name?: string;
  item_name?: string;
}): Promise<VendorItemPriceTrend[]> {
  const search = new URLSearchParams();
  if (params?.vendor_name) search.set("vendor_name", params.vendor_name);
  if (params?.item_name) search.set("item_name", params.item_name);
  const qs = search.toString();
  return apiFetch<VendorItemPriceTrend[]>(
    `/api/analytics/price-trends${qs ? `?${qs}` : ""}`
  );
}

export async function getVendorScorecards(): Promise<VendorScorecardOut[]> {
  return apiFetch<VendorScorecardOut[]>("/api/analytics/vendor-scorecards");
}

export async function getPriceHikeLog(): Promise<PriceChangeLogOut[]> {
  return apiFetch<PriceChangeLogOut[]>("/api/analytics/price-hike-log");
}

export function getExportCsvUrl(): string {
  return `${API_BASE_URL}/api/export/csv`;
}

export function getEventsStreamUrl(): string {
  return `${API_BASE_URL}/api/events/stream`;
}

export async function simulateWebhookIngest(params?: {
  source?: "TELEGRAM" | "WHATSAPP" | "EMAIL" | "MOBILE";
  sample_id?: "pharma_hike" | "duplicate_bill" | "clean_bill";
}): Promise<WebhookIngestResponse> {
  return apiFetch<WebhookIngestResponse>("/api/webhooks/ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: params?.source ?? "TELEGRAM",
      sample_id: params?.sample_id ?? "pharma_hike",
    }),
  });
}

const INSPECT_STORAGE_KEY = "invoiceguard_pending_inspect";

export function storeAuditForInspection(
  result: AuditResultResponse,
  label?: string
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      INSPECT_STORAGE_KEY,
      JSON.stringify({ result, label: label || "Live Stream Bill" })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function consumeAuditForInspection(): {
  result: AuditResultResponse;
  label: string;
} | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(INSPECT_STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(INSPECT_STORAGE_KEY);
    const parsed = JSON.parse(raw);
    if (parsed && parsed.result) {
      return parsed as { result: AuditResultResponse; label: string };
    }
  } catch {
    // Ignore invalid JSON
  }
  return null;
}
