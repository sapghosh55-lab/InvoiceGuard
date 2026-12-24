"use client";

import React from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  AuditFlag,
  AuditResultResponse,
  FlagCategory,
  formatDateIN,
  formatINR,
  formatShortDateIN,
  isDueWithinDays,
} from "@/lib/api";

const CATEGORY_LABELS: Record<FlagCategory, string> = {
  GSTIN_INVALID: "GSTIN Verification Failed",
  GSTIN_CANCELLED: "Cancelled / Suspended GSTIN",
  TAX_SLAB_MISMATCH: "HSN GST Slab Mismatch",
  MATH_ERROR: "Tax / Math Discrepancy",
  DUPLICATE: "Duplicate Invoice Detected",
  PRICE_HIKE: "Price Hike Detected",
  CUMULATIVE_PRICE_CREEP: "Cumulative Price Creep Detected",
  RCM_COMPLIANCE: "GST RCM Self-Invoicing Required",
  MSME_43BH: "MSME Sec. 43B(h) Payment Deadline",
};

function SeverityPill({ severity }: { severity: AuditFlag["severity"] }) {
  if (severity === "HIGH") {
    return (
      <span className="inline-flex items-center rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 border border-rose-200/70">
        HIGH
      </span>
    );
  }
  if (severity === "MEDIUM") {
    return (
      <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 border border-amber-200/70">
        MEDIUM
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 border border-sky-200/80">
      LOW
    </span>
  );
}

export default function AuditReportPane({
  result,
}: {
  result: AuditResultResponse;
}) {
  const { extracted_invoice: inv, invoice_flags, line_item_results } = result;

  const lineFlags = line_item_results.flatMap((row) => row.flags);
  const allFlags = [...invoice_flags, ...lineFlags];
  const hasGstinError = invoice_flags.some(
    (flag) =>
      flag.category === "GSTIN_INVALID" || flag.category === "GSTIN_CANCELLED"
  );
  const verif = result.gstin_verification;
  const gstinBadgeText = verif
    ? verif.verification_mode === "LIVE_API"
      ? `${verif.status}${verif.state ? ` • ${verif.state}` : ""} (Live API)`
      : `${verif.status}${verif.state ? ` • ${verif.state}` : ""}`
    : hasGstinError
      ? "Invalid Checksum"
      : "Mod-36 Valid";

  return (
    <div className="space-y-5 lg:h-[calc(100vh-12rem)] lg:overflow-y-auto lg:pr-1 thin-scrollbar">
      {/* Executive Alert Banner */}
      {allFlags.length === 0 ? (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/80 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div>
            <h3 className="text-sm font-semibold text-emerald-900">
              All Audit Checks Passed — Safe to Pay
            </h3>
            <p className="mt-0.5 text-xs text-emerald-700 leading-relaxed">
              GSTIN Mod-36 checksum verified, line-item and GST math reconcile
              within ₹1.00, no duplicate invoice found, and unit prices match
              historical baseline rates.
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-rose-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="flex items-center justify-between border-b border-rose-200/70 bg-rose-50/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4.5 w-4.5 text-rose-600" />
              <h3 className="text-sm font-semibold text-rose-900">
                {allFlags.length}{" "}
                {allFlags.length === 1 ? "Anomaly" : "Anomalies"} Intercepted
                Before Payment
              </h3>
            </div>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-rose-700 border border-rose-200/70 tabular-nums">
              {formatINR(result.total_flagged_amount)} exposure
            </span>
          </div>

          <ul className="divide-y divide-rose-100 bg-white">
            {allFlags.map((flag, idx) => (
              <li
                key={`${flag.category}-${idx}`}
                className="flex items-start justify-between gap-3 px-4 py-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityPill severity={flag.severity} />
                    <span className="text-xs font-semibold text-[#0F172A]">
                      {CATEGORY_LABELS[flag.category]}
                    </span>
                    {flag.item_name && (
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                        {flag.item_name}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {flag.message}
                  </p>
                </div>
                {flag.financial_impact > 0 && (
                  <span className="shrink-0 rounded-md bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 border border-rose-200/70 tabular-nums">
                    {formatINR(flag.financial_impact)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Vendor & Tax Summary Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col gap-3 border-b border-slate-200/80 pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Vendor &amp; Tax Summary
            </p>
            <h3 className="mt-1 text-base font-semibold text-[#0F172A]">
              {inv.vendor_name}
            </h3>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-slate-600">
                {inv.vendor_gstin || "Missing GSTIN"}
              </span>
              {result.is_rcm_applicable ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 border border-amber-200/70">
                  RCM Required
                </span>
              ) : hasGstinError ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-700 border border-rose-200/70">
                  <XCircle className="h-3 w-3 text-rose-600" />
                  {gstinBadgeText}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200/70">
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  {gstinBadgeText}
                </span>
              )}
              {result.payment_due_date && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums border ${
                    isDueWithinDays(result.payment_due_date, 7)
                      ? "bg-amber-50 text-amber-700 border-amber-200/70"
                      : "bg-slate-50 text-slate-600 border-slate-200/80"
                  }`}
                >
                  <CalendarClock className="h-3 w-3" />
                  43B(h) Due: {formatShortDateIN(result.payment_due_date)}
                </span>
              )}
            </div>
          </div>

          <div className="sm:text-right">
            <div className="text-xs text-slate-500">Invoice #</div>
            <div className="font-mono text-sm font-semibold text-[#0F172A]">
              {inv.invoice_number}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              Dated {formatDateIN(inv.invoice_date)}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3">
            <p className="text-[11px] font-medium text-slate-500">Subtotal</p>
            <p className="mt-1 text-sm font-semibold text-[#0F172A] tabular-nums">
              {formatINR(inv.subtotal)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3">
            <p className="text-[11px] font-medium text-slate-500">CGST</p>
            <p className="mt-1 text-sm font-semibold text-[#0F172A] tabular-nums">
              {formatINR(inv.cgst)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3">
            <p className="text-[11px] font-medium text-slate-500">SGST</p>
            <p className="mt-1 text-sm font-semibold text-[#0F172A] tabular-nums">
              {formatINR(inv.sgst)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3">
            <p className="text-[11px] font-medium text-slate-500">IGST</p>
            <p className="mt-1 text-sm font-semibold text-[#0F172A] tabular-nums">
              {formatINR(inv.igst)}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl bg-[#0F172A] p-3 text-white shadow-xs">
            <p className="text-[11px] font-medium text-slate-300">
              Grand Total
            </p>
            <p className="mt-1 text-sm font-semibold tabular-nums">
              {formatINR(inv.grand_total)}
            </p>
          </div>
        </div>
      </div>

      {/* Line-Item Audit Table */}
      <div className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#0F172A]">
            Line-Item Audit Breakdown
          </h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {line_item_results.length}{" "}
            {line_item_results.length === 1 ? "line item" : "line items"}
          </span>
        </div>

        <div className="overflow-x-auto thin-scrollbar">
          <table className="min-w-full divide-y divide-slate-200/80 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50/90 backdrop-blur text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3">
                  Item Name &amp; HSN
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Qty
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Billed Rate (₹)
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Line Total (₹)
                </th>
                <th scope="col" className="px-4 py-3">
                  Audit Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 bg-white">
              {line_item_results.map((row, idx) => {
                const {
                  item,
                  is_flagged,
                  flags,
                  historical_avg_price,
                  matched_historical_name,
                  last_price,
                  base_price,
                  hike_vs_last_pct,
                  hike_vs_base_pct,
                } = row;
                const priceFlag = flags.find(
                  (f) =>
                    f.category === "PRICE_HIKE" ||
                    f.category === "CUMULATIVE_PRICE_CREEP"
                );
                const mathFlag = flags.find((f) => f.category === "MATH_ERROR");
                const slabFlag = flags.find(
                  (f) => f.category === "TAX_SLAB_MISMATCH"
                );
                const hasHighOrMed = flags.some(
                  (f) => f.severity === "HIGH" || f.severity === "MEDIUM"
                );
                const isLowOnly = is_flagged && !hasHighOrMed;
                const showFuzzyMatch =
                  matched_historical_name &&
                  matched_historical_name.trim().toLowerCase() !==
                    item.item_name.trim().toLowerCase();

                const pillStyle =
                  priceFlag?.severity === "LOW"
                    ? "bg-sky-50 text-sky-700 border-sky-200/80"
                    : priceFlag?.severity === "MEDIUM"
                      ? "bg-amber-50 text-amber-700 border-amber-200/80"
                      : "bg-rose-50 text-rose-700 border-rose-200/70";

                const showCumulativeLine =
                  base_price !== null &&
                  base_price !== undefined &&
                  last_price !== null &&
                  last_price !== undefined &&
                  Math.abs(base_price - last_price) > 0.009 &&
                  hike_vs_base_pct !== null &&
                  hike_vs_base_pct !== undefined;

                return (
                  <tr
                    key={`${item.item_name}-${idx}`}
                    className={
                      hasHighOrMed
                        ? "bg-rose-50/50 border-l-2 border-l-rose-500"
                        : isLowOnly
                          ? "bg-sky-50/40 border-l-2 border-l-sky-400"
                          : "hover:bg-slate-50/70 transition-colors"
                    }
                  >
                    <td className="px-4 py-3.5 align-top">
                      <div className="font-medium text-[#0F172A]">
                        {item.item_name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-500 tabular-nums">
                        <span>
                          HSN {item.hsn_code || "—"} · GST {item.tax_rate}%
                        </span>
                        {showFuzzyMatch && (
                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-indigo-700 border border-indigo-200/70">
                            Matched: {matched_historical_name}
                          </span>
                        )}
                      </div>
                      {is_flagged && flags.length > 0 && (
                        <p
                          className={`mt-1.5 text-xs font-medium ${
                            isLowOnly ? "text-sky-700" : "text-rose-700"
                          }`}
                        >
                          {flags[0].message}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-right align-top text-slate-600 tabular-nums">
                      {item.quantity}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-right align-top font-medium text-[#0F172A] tabular-nums">
                      <div>{formatINR(item.unit_price)}</div>
                      {(last_price ?? historical_avg_price) !== null &&
                        (last_price ?? historical_avg_price) !== undefined && (
                          <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                            Last{" "}
                            {formatINR(
                              (last_price ?? historical_avg_price) as number
                            )}
                          </div>
                        )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-right align-top font-medium text-[#0F172A] tabular-nums">
                      {formatINR(item.line_total)}
                    </td>
                    <td className="px-4 py-3.5 align-top">
                      {!is_flagged ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200/70">
                          <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                          Verified
                        </span>
                      ) : (
                        <div className="flex flex-col items-start gap-1.5">
                          {priceFlag &&
                            hike_vs_last_pct !== null &&
                            hike_vs_last_pct !== undefined &&
                            last_price !== null &&
                            last_price !== undefined && (
                              <div className="space-y-0.5">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${pillStyle}`}
                                >
                                  {hike_vs_last_pct >= 0 ? "+" : ""}
                                  {hike_vs_last_pct.toFixed(2)}% vs last (
                                  {formatINR(last_price)})
                                </span>
                                {showCumulativeLine && (
                                  <div className="pl-1 text-[11px] font-medium text-slate-600 tabular-nums">
                                    Cumulative:{" "}
                                    {hike_vs_base_pct >= 0 ? "+" : ""}
                                    {hike_vs_base_pct.toFixed(2)}% vs base (
                                    {formatINR(base_price)})
                                  </div>
                                )}
                              </div>
                            )}
                          {mathFlag && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 border border-rose-200/70 tabular-nums">
                              <AlertTriangle className="h-3 w-3 text-rose-600" />
                              Math Error ({formatINR(mathFlag.financial_impact)})
                            </span>
                          )}
                          {slabFlag && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 border border-rose-200/70 tabular-nums">
                              <AlertTriangle className="h-3 w-3 text-rose-600" />
                              HSN Tax Slab ({formatINR(slabFlag.financial_impact)})
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
