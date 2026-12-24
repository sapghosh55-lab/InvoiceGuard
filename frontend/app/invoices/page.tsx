"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Plus,
  Search,
} from "lucide-react";
import {
  formatDateIN,
  formatINR,
  formatShortDateIN,
  getExportCsvUrl,
  getInvoices,
  InvoiceDetailOut,
  isDueWithinDays,
} from "@/lib/api";
import { RiskScorePill, StatusBadge } from "@/components/StatusBadges";

type StatusFilter = "ALL" | "APPROVED" | "FLAGGED" | "43BH";

function InvoiceLedgerContent() {
  const searchParams = useSearchParams();
  const initialFilter: StatusFilter =
    searchParams.get("filter") === "43bh" ? "43BH" : "ALL";

  const [invoices, setInvoices] = useState<InvoiceDetailOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialFilter);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getInvoices();
      setInvoices(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load invoice ledger."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getInvoices()
      .then((data) => {
        if (active) {
          setInvoices(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load invoice ledger."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const counts = useMemo(() => {
    let approved = 0;
    let flagged = 0;
    let due43bh = 0;
    for (const inv of invoices) {
      const upper = inv.status.toUpperCase();
      if (upper === "APPROVED") approved += 1;
      else if (upper === "FLAGGED") flagged += 1;
      if (upper !== "APPROVED" && isDueWithinDays(inv.payment_due_date, 7)) {
        due43bh += 1;
      }
    }
    return { all: invoices.length, approved, flagged, due43bh };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      const upper = inv.status.toUpperCase();
      if (statusFilter === "43BH") {
        if (
          upper === "APPROVED" ||
          !isDueWithinDays(inv.payment_due_date, 7)
        ) {
          return false;
        }
      } else if (statusFilter !== "ALL" && upper !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        inv.invoice_number.toLowerCase().includes(q) ||
        inv.vendor_name.toLowerCase().includes(q) ||
        (inv.vendor_gstin ?? "").toLowerCase().includes(q)
      );
    });
  }, [invoices, searchQuery, statusFilter]);

  const toggleExpand = (id: number) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            Invoice Ledger
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Searchable audit trail of all verified, flagged, and compliance-tracked
            invoices
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <a
            href={getExportCsvUrl()}
            download="invoiceguard_ca_export.csv"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-2 text-sm font-medium text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:border-slate-300/80 hover:bg-slate-50"
          >
            <Download className="h-4 w-4 text-slate-500" />
            <span>Download Tally/CA CSV</span>
          </a>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="flex flex-col gap-3 rounded-xl border border-rose-200/80 bg-rose-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="text-sm font-medium text-rose-900">
                Could not load invoices
              </p>
              <p className="mt-0.5 text-xs text-rose-700">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadInvoices}
            className="self-start rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by invoice #, vendor name, or GSTIN..."
            className="w-full rounded-xl border border-slate-200/90 bg-slate-50/70 py-2 pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#4F46E5] focus:bg-white focus:outline-none"
          />
        </div>

        <div
          className="inline-flex flex-wrap rounded-xl border border-slate-200/80 bg-slate-100/70 p-1"
          role="group"
          aria-label="Filter invoices by status"
        >
          {(
            [
              { key: "ALL", label: "ALL", count: counts.all },
              { key: "APPROVED", label: "APPROVED", count: counts.approved },
              { key: "FLAGGED", label: "FLAGGED", count: counts.flagged },
              { key: "43BH", label: "43B(H) DUE", count: counts.due43bh },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? "bg-white font-semibold text-[#0F172A] shadow-xs ring-1 ring-slate-200/80"
                    : "text-slate-600 hover:text-[#0F172A]"
                }`}
              >
                <span>{tab.label}</span>
                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Ledger Table */}
      <div className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="overflow-x-auto thin-scrollbar">
          <table className="min-w-full divide-y divide-slate-200/80 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50/90 backdrop-blur text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th scope="col" className="w-8 px-3 py-3.5" />
                <th scope="col" className="px-4 py-3.5">
                  Invoice Date
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Invoice #
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Vendor &amp; GSTIN
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Compliance
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Grand Total
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Flagged
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Risk
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 bg-white">
              {loading ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={9} className="px-4 py-4">
                      <div className="h-4 w-full rounded bg-slate-100" />
                    </td>
                  </tr>
                ))
              ) : filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-12 text-center">
                    <div className="mx-auto max-w-sm space-y-2.5">
                      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                        <FileSpreadsheet className="h-5 w-5" />
                      </div>
                      <p className="text-sm font-medium text-[#0F172A]">
                        {invoices.length === 0
                          ? "No invoices recorded yet"
                          : "No matching invoices found"}
                      </p>
                      <p className="text-xs text-slate-500">
                        {invoices.length === 0
                          ? "Scan your first invoice to populate the audit ledger."
                          : "Try clearing your search query or changing the status filter."}
                      </p>
                      {invoices.length === 0 && (
                        <div className="pt-1">
                          <Link
                            href="/audit"
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Scan New Invoice</span>
                          </Link>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => {
                  const isExpanded = expandedId === inv.id;
                  const dueSoon =
                    inv.status !== "APPROVED" &&
                    isDueWithinDays(inv.payment_due_date, 7);

                  return (
                    <React.Fragment key={inv.id}>
                      <tr
                        onClick={() => toggleExpand(inv.id)}
                        className="cursor-pointer transition-colors hover:bg-slate-50/80"
                      >
                        <td className="px-3 py-3.5 text-slate-400">
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-slate-500 tabular-nums">
                          {formatDateIN(inv.invoice_date)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs font-medium text-[#0F172A] tabular-nums">
                          {inv.invoice_number}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-medium text-[#0F172A]">
                            {inv.vendor_name}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {inv.vendor_gstin || "NO GSTIN"} ·{" "}
                            <span className="font-sans">
                              {inv.items.length}{" "}
                              {inv.items.length === 1 ? "item" : "items"}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {inv.is_rcm_applicable && (
                              <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 border border-amber-200/70">
                                RCM
                              </span>
                            )}
                            {dueSoon && inv.payment_due_date && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 border border-amber-200/70 tabular-nums">
                                <CalendarClock className="h-3 w-3" />
                                43B(h) Due{" "}
                                {formatShortDateIN(inv.payment_due_date)}
                              </span>
                            )}
                            {!inv.is_rcm_applicable && !dueSoon && (
                              <span className="text-xs text-slate-400">
                                Standard
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right font-medium text-[#0F172A] tabular-nums">
                          {formatINR(inv.grand_total)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3.5 text-right font-medium tabular-nums ${
                            inv.total_flagged_amount > 0
                              ? "text-rose-600"
                              : "text-slate-400"
                          }`}
                        >
                          {formatINR(inv.total_flagged_amount)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <RiskScorePill score={inv.risk_score} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <StatusBadge status={inv.status} />
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={9} className="px-6 py-4">
                            <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                                  Line Items ({inv.items.length})
                                </h3>
                                <div className="text-xs text-slate-500 tabular-nums">
                                  Subtotal {formatINR(inv.subtotal)} · CGST{" "}
                                  {formatINR(inv.cgst)} · SGST{" "}
                                  {formatINR(inv.sgst)} · IGST{" "}
                                  {formatINR(inv.igst)}
                                  {inv.payment_due_date
                                    ? ` · 43B(h) Deadline ${formatDateIN(inv.payment_due_date)}`
                                    : ""}
                                </div>
                              </div>
                              <div className="overflow-x-auto thin-scrollbar">
                                <table className="min-w-full divide-y divide-slate-200/80 text-xs">
                                  <thead className="text-slate-500">
                                    <tr>
                                      <th className="py-2 pr-4 text-left font-medium">
                                        Item Name
                                      </th>
                                      <th className="py-2 px-3 text-left font-medium">
                                        HSN
                                      </th>
                                      <th className="py-2 px-3 text-right font-medium">
                                        Qty
                                      </th>
                                      <th className="py-2 px-3 text-right font-medium">
                                        Unit Price
                                      </th>
                                      <th className="py-2 px-3 text-right font-medium">
                                        GST %
                                      </th>
                                      <th className="py-2 pl-3 text-right font-medium">
                                        Line Total
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {inv.items.map((item) => (
                                      <tr
                                        key={item.id}
                                        className={
                                          item.is_flagged
                                            ? "bg-rose-50/50 border-l-2 border-l-rose-500"
                                            : ""
                                        }
                                      >
                                        <td className="py-2 pr-4 font-medium text-[#0F172A]">
                                          <div>{item.item_name}</div>
                                          {item.flag_reason && (
                                            <div className="mt-0.5 text-[11px] font-normal text-rose-700">
                                              {item.flag_reason}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-2 px-3 font-mono text-slate-500 tabular-nums">
                                          {item.hsn_code || "—"}
                                        </td>
                                        <td className="py-2 px-3 text-right text-slate-600 tabular-nums">
                                          {item.quantity}
                                        </td>
                                        <td className="py-2 px-3 text-right text-slate-600 tabular-nums">
                                          {formatINR(item.unit_price)}
                                        </td>
                                        <td className="py-2 px-3 text-right text-slate-600 tabular-nums">
                                          {item.tax_rate}%
                                        </td>
                                        <td className="py-2 pl-3 text-right font-medium text-[#0F172A] tabular-nums">
                                          {formatINR(item.line_total)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function InvoiceLedgerPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-48 animate-pulse rounded-lg bg-slate-200" />
          <div className="h-64 w-full animate-pulse rounded-xl bg-white border border-slate-200/80" />
        </div>
      }
    >
      <InvoiceLedgerContent />
    </Suspense>
  );
}
