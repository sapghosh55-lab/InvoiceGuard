"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Calculator,
  CalendarClock,
  FileCheck2,
  Landmark,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import {
  DashboardStatsResponse,
  formatDateIN,
  formatINR,
  getDashboardStats,
  simulateWebhookIngest,
} from "@/lib/api";
import { useRealtimeAudit } from "@/hooks/useRealtimeAudit";
import { RiskScorePill, StatusBadge } from "@/components/StatusBadges";

function KpiSkeletonCard() {
  return (
    <div className="h-full rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] animate-pulse">
      <div className="flex items-center justify-between">
        <div className="h-3.5 w-32 rounded bg-slate-200" />
        <div className="h-9 w-9 rounded-full bg-slate-100" />
      </div>
      <div className="mt-4 h-8 w-28 rounded bg-slate-200" />
      <div className="mt-2 h-3 w-36 rounded bg-slate-100" />
    </div>
  );
}

function TableRowSkeleton() {
  return (
    <tr className="animate-pulse border-b border-slate-200/70 last:border-b-0">
      <td className="px-4 py-3.5">
        <div className="h-4 w-24 rounded bg-slate-200" />
      </td>
      <td className="px-4 py-3.5">
        <div className="h-4 w-28 rounded bg-slate-200" />
      </td>
      <td className="px-4 py-3.5">
        <div className="h-4 w-44 rounded bg-slate-200" />
      </td>
      <td className="px-4 py-3.5 text-right">
        <div className="ml-auto h-4 w-20 rounded bg-slate-200" />
      </td>
      <td className="px-4 py-3.5 text-right">
        <div className="ml-auto h-4 w-16 rounded bg-slate-200" />
      </td>
      <td className="px-4 py-3.5">
        <div className="h-5 w-16 rounded-full bg-slate-100" />
      </td>
      <td className="px-4 py-3.5">
        <div className="h-5 w-20 rounded-full bg-slate-100" />
      </td>
    </tr>
  );
}

const ANNUAL_SAAS_COST = 399 * 12;

export default function DashboardPage() {
  const { connectionState, latestEvent, liveFeed } = useRealtimeAudit();

  const [stats, setStats] = useState<DashboardStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [monthlyBills, setMonthlyBills] = useState(120);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [simulatingWebhook, setSimulatingWebhook] = useState(false);
  const [simCount, setSimCount] = useState(0);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDashboardStats();
      setStats(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to InvoiceGuard API."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getDashboardStats()
      .then((data) => {
        if (active) {
          setStats(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to connect to InvoiceGuard API."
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

  // Auto-refresh dashboard stats silently whenever SSE emits INVOICE_AUDITED or INVOICE_SAVED
  useEffect(() => {
    if (!latestEvent) return;
    if (
      latestEvent.type !== "INVOICE_AUDITED" &&
      latestEvent.type !== "INVOICE_SAVED"
    ) {
      return;
    }

    let active = true;
    getDashboardStats()
      .then((data) => {
        if (active) {
          setStats(data);
          setError(null);
        }
      })
      .catch(() => {
        // Keep current view if background refresh fails momentarily
      });
    return () => {
      active = false;
    };
  }, [latestEvent]);

  const handleSimulateWebhook = async () => {
    if (simulatingWebhook) return;
    setSimulatingWebhook(true);
    const samples = ["pharma_hike", "clean_bill", "duplicate_bill"] as const;
    const sampleId = samples[simCount % samples.length];
    try {
      await simulateWebhookIngest({
        source: "TELEGRAM",
        sample_id: sampleId,
      });
      setSimCount((c) => c + 1);
    } catch {
      // Global error toast handles display
    } finally {
      setSimulatingWebhook(false);
    }
  };

  const hasFlaggedMoney = (stats?.total_money_flagged ?? 0) > 0;
  const observedPerBillLeak =
    stats && stats.total_invoices_scanned > 0
      ? Math.max(
          250,
          (stats.direct_cash_saved + stats.itc_protected) /
            stats.total_invoices_scanned
        )
      : 320;
  const projectedAnnualSavings = Math.round(
    monthlyBills * 12 * observedPerBillLeak
  );
  const roiMultiple = Math.max(
    1,
    Math.round(projectedAnnualSavings / ANNUAL_SAAS_COST)
  );
  const sliderPct = ((monthlyBills - 20) / (500 - 20)) * 100;

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            Financial Guard Overview
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Pre-payment invoice auditing &amp; margin protection
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={loadStats}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm font-medium text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:border-slate-300/80 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 text-slate-500 ${loading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
          <Link
            href="/audit"
            className="inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2 text-sm font-medium text-white shadow-[0_1px_2px_rgba(15,23,42,0.12)] transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
          >
            <Plus className="h-4 w-4" />
            <span>Scan New Invoice</span>
          </Link>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex flex-col gap-3 rounded-xl border border-rose-200/80 bg-rose-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="text-sm font-medium text-rose-900">
                Failed to load dashboard metrics
              </p>
              <p className="mt-0.5 text-xs text-rose-700">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadStats}
            className="self-start rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {/* Live Ingestion Feed Strip */}
      <section
        aria-label="Live Ingestion Feed"
        className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`inline-flex shrink-0 items-center gap-2 rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
                connectionState === "LIVE"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200/70"
                  : "bg-amber-50 text-amber-700 border-amber-200/70"
              }`}
            >
              <span className="relative flex h-2 w-2">
                {connectionState === "LIVE" && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full ${
                    connectionState === "LIVE"
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  }`}
                />
              </span>
              <span>Live Ingestion Feed</span>
            </div>

            <div className="min-w-0 flex-1 truncate text-xs text-slate-600">
              {liveFeed.length === 0 ? (
                <span className="text-slate-500">
                  Listening for real-time bills via Telegram, WhatsApp, Email,
                  or Webhook...
                </span>
              ) : (
                (() => {
                  const latest = liveFeed[0];
                  return (
                    <span className="inline-flex items-center gap-1.5">
                      <Radio className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                      <strong className="font-semibold text-[#0F172A]">
                        [{latest.type}]
                      </strong>{" "}
                      {latest.data.vendor_name
                        ? `${latest.data.vendor_name} (${latest.data.invoice_number || ""})`
                        : latest.data.filename || "Incoming bill"}
                      {typeof latest.data.total_flagged_amount === "number" && (
                        <span
                          className={`font-semibold tabular-nums ${
                            latest.data.total_flagged_amount > 0
                              ? "text-rose-600"
                              : "text-emerald-600"
                          }`}
                        >
                          ·{" "}
                          {latest.data.total_flagged_amount > 0
                            ? `${formatINR(latest.data.total_flagged_amount)} at risk`
                            : "Clean"}
                        </span>
                      )}
                    </span>
                  );
                })()
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleSimulateWebhook}
            disabled={simulatingWebhook}
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-indigo-200/80 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100/70 disabled:opacity-50 sm:self-auto"
          >
            {simulatingWebhook ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>Simulate Live Webhook Bill</span>
          </button>
        </div>
      </section>

      {/* 4 KPI Stat Cards */}
      <section aria-label="Key Performance Indicators">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {loading ? (
            <>
              <KpiSkeletonCard />
              <KpiSkeletonCard />
              <KpiSkeletonCard />
              <KpiSkeletonCard />
            </>
          ) : (
            <>
              <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:border-slate-300/80 hover:shadow-md">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Total Money Protected
                  </span>
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                      hasFlaggedMoney
                        ? "bg-rose-50 text-rose-600 border border-rose-200/60"
                        : "bg-emerald-50 text-emerald-600 border border-emerald-200/60"
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-3">
                  <p
                    className={`text-2xl font-semibold tracking-tight tabular-nums ${
                      hasFlaggedMoney ? "text-rose-600" : "text-emerald-600"
                    }`}
                  >
                    {formatINR(stats?.total_money_flagged ?? 0)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {hasFlaggedMoney
                      ? "Overcharges & tax risks intercepted"
                      : "All baseline bills verified clean"}
                  </p>
                </div>
              </div>

              <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:border-slate-300/80 hover:shadow-md">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Silent Price Hikes Caught
                  </span>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600 border border-amber-200/60">
                    <TrendingUp className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-3">
                  <p className="text-2xl font-semibold tracking-tight text-[#0F172A] tabular-nums">
                    {stats?.price_hikes_caught ?? 0}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Line items &gt;5% above vendor avg
                  </p>
                </div>
              </div>

              <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:border-slate-300/80 hover:shadow-md">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Invoices Audited
                  </span>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200/60">
                    <FileCheck2 className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-3">
                  <p className="text-2xl font-semibold tracking-tight text-[#0F172A] tabular-nums">
                    {stats?.total_invoices_scanned ?? 0}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Saved in audit history ledger
                  </p>
                </div>
              </div>

              <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:border-slate-300/80 hover:shadow-md">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Flagged Invoices
                  </span>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 border border-rose-200/60">
                    <ShieldAlert className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-3">
                  <p className="text-2xl font-semibold tracking-tight text-[#0F172A] tabular-nums">
                    {stats?.flagged_invoices_count ?? 0}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Held prior to payout release
                  </p>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Margin & ITC Impact Calculator Card */}
      <section className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-gradient-to-r from-slate-50 via-white to-indigo-50/40 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F172A] text-white">
              <Calculator className="h-3.5 w-3.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Margin &amp; GST ITC Protection Calculator
              </h2>
            </div>
          </div>
          <span className="hidden sm:inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 border border-indigo-200/70">
            Live MSME ROI Model
          </span>
        </div>

        <div className="grid grid-cols-1 divide-y divide-slate-200/80 lg:grid-cols-2 lg:divide-y-0 lg:divide-x">
          {/* Left Side: Direct Cash vs GST ITC Protected */}
          <div className="grid grid-cols-1 divide-y divide-slate-200/70 sm:grid-cols-2 sm:divide-y-0 sm:divide-x p-5 gap-4 sm:gap-0">
            <div className="sm:pr-5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Direct Cash Protected
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <Wallet className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatINR(stats?.direct_cash_saved ?? 0)}
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Price hikes, arithmetic errors &amp; duplicates prevented
              </p>
            </div>

            <div className="pt-4 sm:pt-0 sm:pl-5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  GST ITC Protected
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                  <Landmark className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatINR(stats?.itc_protected ?? 0)}
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Input tax credit saved from invalid GSTINs &amp; splits
              </p>
            </div>
          </div>

          {/* Right Side: Interactive Range Slider */}
          <div className="bg-slate-50/50 p-5 flex flex-col justify-center space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="monthly-bills-slider"
                className="text-xs font-medium uppercase tracking-wider text-slate-600"
              >
                Monthly Supplier Bills
              </label>
              <span className="rounded-lg bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#0F172A] border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] tabular-nums">
                {monthlyBills} bills/mo
              </span>
            </div>

            <input
              id="monthly-bills-slider"
              type="range"
              min={20}
              max={500}
              step={10}
              value={monthlyBills}
              onChange={(e) => setMonthlyBills(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, #4F46E5 ${sliderPct}%, #E2E8F0 ${sliderPct}%)`,
              }}
              className="h-1.5 w-full appearance-none rounded-full cursor-pointer accent-[#4F46E5]"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div>
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Projected Annual Savings
                </span>
                <p className="mt-0.5 text-xl font-bold text-emerald-700 tabular-nums">
                  {formatINR(projectedAnnualSavings)}
                </p>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 border border-emerald-200/70 tabular-nums">
                {roiMultiple}x ROI vs ₹399/mo
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Sec. 43B(h) Compliance Alert Banner */}
      {!loading &&
        !bannerDismissed &&
        (stats?.upcoming_43bh_count ?? 0) > 0 && (
          <div className="flex flex-col gap-3 rounded-xl border border-amber-200/80 bg-amber-50/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <CalendarClock className="h-4 w-4" />
              </div>
              <p className="text-xs sm:text-sm font-medium text-amber-900">
                <strong className="font-semibold tabular-nums">
                  {stats?.upcoming_43bh_count} MSME{" "}
                  {stats?.upcoming_43bh_count === 1 ? "invoice is" : "invoices are"}
                </strong>{" "}
                within 7 days of the Section 43B(h) 45-day payment deadline.
              </p>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <Link
                href="/invoices?filter=43bh"
                className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 border border-amber-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:bg-amber-50"
              >
                <span>Filter in Ledger</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setBannerDismissed(true)}
                className="rounded-lg p-1 text-amber-700/70 hover:bg-amber-100/80 hover:text-amber-900"
                aria-label="Dismiss Section 43B(h) alert"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

      {/* Recent Audited Invoices Table */}
      <section className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Recent Audited Invoices
            </h2>
            <p className="text-xs text-slate-500">
              Latest 10 pre-payment audit records across vendors
            </p>
          </div>
          <Link
            href="/invoices"
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            <span>View full ledger</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto thin-scrollbar">
          <table className="min-w-full divide-y divide-slate-200/80 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50/90 backdrop-blur text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3.5">
                  Invoice Date
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Invoice #
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Vendor Name
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Grand Total
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Flagged Amount
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Risk Score
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 bg-white">
              {loading ? (
                <>
                  <TableRowSkeleton />
                  <TableRowSkeleton />
                  <TableRowSkeleton />
                  <TableRowSkeleton />
                  <TableRowSkeleton />
                </>
              ) : !stats || stats.recent_invoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center">
                    <div className="mx-auto max-w-sm space-y-3">
                      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                        <FileCheck2 className="h-5 w-5" />
                      </div>
                      <p className="text-sm font-medium text-[#0F172A]">
                        No audited invoices yet
                      </p>
                      <p className="text-xs text-slate-500">
                        Upload an invoice PDF or image, or run a demo sample to
                        start protecting margins.
                      </p>
                      <div className="pt-1">
                        <Link
                          href="/audit"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Scan New Invoice</span>
                        </Link>
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                stats.recent_invoices.map((inv) => (
                  <tr
                    key={inv.id}
                    className="transition-colors hover:bg-slate-50/80"
                  >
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
                        {inv.vendor_gstin || "Unregistered (RCM)"}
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
