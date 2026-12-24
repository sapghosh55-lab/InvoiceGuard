"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Award,
  Minus,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  formatDateIN,
  formatINR,
  getPriceHikeLog,
  getPriceTrends,
  getVendorScorecards,
  PriceChangeLogOut,
  VendorItemPriceTrend,
  VendorScorecardOut,
} from "@/lib/api";

interface ChartDatum {
  dateLabel: string;
  invoiceDate: string;
  invoiceNumber: string;
  unitPrice: number;
  quantity: number;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
}

function CustomPriceTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;

  return (
    <div className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg border border-slate-800">
      <p className="font-semibold text-white tabular-nums">
        {formatINR(point.unitPrice)}
      </p>
      <p className="mt-1 text-slate-300 tabular-nums">
        {formatDateIN(point.invoiceDate)} ·{" "}
        <span className="font-mono">{point.invoiceNumber}</span>
      </p>
      <p className="mt-0.5 text-slate-400 tabular-nums">
        Qty billed: {point.quantity}
      </p>
    </div>
  );
}

function gradeBadgeStyle(grade: VendorScorecardOut["grade"]) {
  if (grade === "A") {
    return "bg-emerald-50 text-emerald-700 border border-emerald-200/70";
  }
  if (grade === "B") {
    return "bg-indigo-50 text-indigo-700 border border-indigo-200/70";
  }
  if (grade === "C") {
    return "bg-amber-50 text-amber-700 border border-amber-200/70";
  }
  return "bg-rose-50 text-rose-700 border border-rose-200/70";
}

function scoreBarColor(ratio: number) {
  if (ratio >= 0.85) return "bg-emerald-500";
  if (ratio >= 0.65) return "bg-indigo-500";
  if (ratio >= 0.45) return "bg-amber-500";
  return "bg-rose-500";
}

function pickInitialSelection(trends: VendorItemPriceTrend[]) {
  if (trends.length === 0) return { vendor: "", item: "" };

  const preferred = trends.find(
    (t) =>
      t.vendor_name === "MedPlus Pharma Distributors" &&
      t.item_name === "Paracetamol 500mg Strip" &&
      t.points.length > 1
  );
  if (preferred) {
    return { vendor: preferred.vendor_name, item: preferred.item_name };
  }

  const firstMulti = trends.find((t) => t.points.length > 1) || trends[0];
  return { vendor: firstMulti.vendor_name, item: firstMulti.item_name };
}

export default function PriceAnalyticsPage() {
  const [trends, setTrends] = useState<VendorItemPriceTrend[]>([]);
  const [scorecards, setScorecards] = useState<VendorScorecardOut[]>([]);
  const [hikeLog, setHikeLog] = useState<PriceChangeLogOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedVendor, setSelectedVendor] = useState("");
  const [selectedItem, setSelectedItem] = useState("");

  const applyData = useCallback(
    (
      trendsData: VendorItemPriceTrend[],
      cardsData: VendorScorecardOut[],
      logData: PriceChangeLogOut[]
    ) => {
      setTrends(trendsData);
      setScorecards(cardsData);
      setHikeLog(logData);
      const initial = pickInitialSelection(trendsData);
      setSelectedVendor((prev) =>
        prev && trendsData.some((t) => t.vendor_name === prev)
          ? prev
          : initial.vendor
      );
      setSelectedItem((prev) =>
        prev && trendsData.some((t) => t.item_name === prev)
          ? prev
          : initial.item
      );
    },
    []
  );

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [trendsData, cardsData, logData] = await Promise.all([
        getPriceTrends(),
        getVendorScorecards(),
        getPriceHikeLog(),
      ]);
      applyData(trendsData, cardsData, logData);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load vendor analytics."
      );
    } finally {
      setLoading(false);
    }
  }, [applyData]);

  useEffect(() => {
    let active = true;
    Promise.all([getPriceTrends(), getVendorScorecards(), getPriceHikeLog()])
      .then(([trendsData, cardsData, logData]) => {
        if (active) {
          applyData(trendsData, cardsData, logData);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load vendor analytics."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applyData]);

  const vendors = useMemo(() => {
    return Array.from(new Set(trends.map((t) => t.vendor_name))).sort((a, b) =>
      a.localeCompare(b)
    );
  }, [trends]);

  const itemsForVendor = useMemo(() => {
    return trends.filter((t) => t.vendor_name === selectedVendor);
  }, [trends, selectedVendor]);

  const selectedTrend = useMemo(() => {
    return (
      itemsForVendor.find((t) => t.item_name === selectedItem) ||
      itemsForVendor[0] ||
      null
    );
  }, [itemsForVendor, selectedItem]);

  const chartData: ChartDatum[] = useMemo(() => {
    if (!selectedTrend) return [];
    return selectedTrend.points.map((pt) => ({
      dateLabel: formatDateIN(pt.invoice_date),
      invoiceDate: pt.invoice_date,
      invoiceNumber: pt.invoice_number,
      unitPrice: pt.unit_price,
      quantity: pt.quantity,
    }));
  }, [selectedTrend]);

  const yDomain = useMemo<[number, number]>(() => {
    if (!selectedTrend) return [0, 100];
    const minVal = Math.min(selectedTrend.min_price, selectedTrend.average_price);
    const maxVal = Math.max(selectedTrend.max_price, selectedTrend.average_price);
    const padding = Math.max(1, (maxVal - minVal) * 0.35 || maxVal * 0.08);
    return [
      Math.max(0, Math.floor((minVal - padding) * 100) / 100),
      Math.ceil((maxVal + padding) * 100) / 100,
    ];
  }, [selectedTrend]);

  const watchlist = useMemo(() => {
    return trends
      .map((series) => {
        const earliest = series.points[0]?.unit_price ?? 0;
        const latest =
          series.points[series.points.length - 1]?.unit_price ?? 0;
        const driftPct =
          earliest > 0 ? ((latest - earliest) / earliest) * 100 : 0;
        return {
          series,
          earliest,
          latest,
          driftPct,
        };
      })
      .sort((a, b) => {
        if (b.driftPct !== a.driftPct) return b.driftPct - a.driftPct;
        return b.series.points.length - a.series.points.length;
      });
  }, [trends]);

  const handleVendorChange = (vendorName: string) => {
    setSelectedVendor(vendorName);
    const vendorSeries = trends.filter((t) => t.vendor_name === vendorName);
    const best =
      vendorSeries.find((t) => t.points.length > 1) || vendorSeries[0];
    if (best) {
      setSelectedItem(best.item_name);
    }
  };

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            Vendor Trust &amp; Price-Creep Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Supplier reliability scorecards &amp; historical unit-rate drift
            across bills
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm font-medium text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:border-slate-300/80 hover:bg-slate-50 disabled:opacity-50 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 text-slate-500 ${loading ? "animate-spin" : ""}`}
          />
          <span>Refresh Analytics</span>
        </button>
      </div>

      {/* Error State */}
      {error && (
        <div className="flex flex-col gap-3 rounded-xl border border-rose-200/80 bg-rose-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="text-sm font-medium text-rose-900">
                Failed to load vendor analytics
              </p>
              <p className="mt-0.5 text-xs text-rose-700">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            className="self-start rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {/* Vendor Trust Scorecards (3-column grid) */}
      <section aria-label="Vendor Trust Scorecards" className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="h-4.5 w-4.5 text-indigo-600" />
            <h2 className="text-base font-semibold text-[#0F172A]">
              Vendor Trust Scorecards
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Price Stability (40) · Math Accuracy (30) · GST Compliance (30)
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {loading ? (
            Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="h-56 animate-pulse rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
              />
            ))
          ) : (
            scorecards.map((card) => {
              const priceRatio = card.price_stability_score / 40;
              const mathRatio = card.math_accuracy_score / 30;
              const gstRatio = card.gst_compliance_score / 30;
              const isSelected = selectedVendor === card.vendor_name;

              return (
                <div
                  key={card.vendor_id}
                  onClick={() => handleVendorChange(card.vendor_name)}
                  className={`cursor-pointer rounded-xl border bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:shadow-md hover:border-slate-300/80 ${
                    isSelected
                      ? "border-indigo-400/80 ring-2 ring-indigo-500/10"
                      : "border-slate-200/80"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-[#0F172A]">
                        {card.vendor_name}
                      </h3>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {card.gstin || "UNREGISTERED (NO GSTIN)"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${gradeBadgeStyle(
                          card.grade
                        )}`}
                      >
                        {card.trust_score} · {card.grade}
                      </span>
                    </div>
                  </div>

                  {/* 3 Slim Labeled Horizontal Progress Bars */}
                  <div className="mt-4 space-y-2.5 text-[11px]">
                    <div>
                      <div className="flex justify-between text-slate-600">
                        <span className="font-medium">Price Stability</span>
                        <span className="font-semibold text-[#0F172A] tabular-nums">
                          {card.price_stability_score}/40
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${scoreBarColor(priceRatio)}`}
                          style={{ width: `${Math.round(priceRatio * 100)}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-slate-600">
                        <span className="font-medium">Math Accuracy</span>
                        <span className="font-semibold text-[#0F172A] tabular-nums">
                          {card.math_accuracy_score}/30
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${scoreBarColor(mathRatio)}`}
                          style={{ width: `${Math.round(mathRatio * 100)}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-slate-600">
                        <span className="font-medium">GST Compliance</span>
                        <span className="font-semibold text-[#0F172A] tabular-nums">
                          {card.gst_compliance_score}/30
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${scoreBarColor(gstRatio)}`}
                          style={{ width: `${Math.round(gstRatio * 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
                    <span className="text-slate-500 tabular-nums">
                      {card.total_invoices} bills · {card.flagged_invoices}{" "}
                      flagged
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        card.total_at_risk_amount > 0
                          ? "text-rose-600"
                          : "text-emerald-600"
                      }`}
                    >
                      {formatINR(card.total_at_risk_amount)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Selectors + Price-Creep Chart Card */}
      <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-5">
        <div className="flex flex-col gap-4 border-b border-slate-200/80 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:items-end lg:gap-4">
            <div className="min-w-[230px]">
              <label
                htmlFor="vendor-select"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Vendor
              </label>
              <select
                id="vendor-select"
                value={selectedVendor}
                onChange={(e) => handleVendorChange(e.target.value)}
                disabled={loading || vendors.length === 0}
                className="mt-1.5 w-full rounded-xl border border-slate-200/90 bg-slate-50 px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-[#4F46E5] focus:bg-white focus:outline-none disabled:opacity-50"
              >
                {vendors.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[240px]">
              <label
                htmlFor="item-select"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Item SKU
              </label>
              <select
                id="item-select"
                value={selectedTrend?.item_name ?? selectedItem}
                onChange={(e) => setSelectedItem(e.target.value)}
                disabled={loading || itemsForVendor.length === 0}
                className="mt-1.5 w-full rounded-xl border border-slate-200/90 bg-slate-50 px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-[#4F46E5] focus:bg-white focus:outline-none disabled:opacity-50"
              >
                {itemsForVendor.map((series) => (
                  <option key={series.item_name} value={series.item_name}>
                    {series.item_name} ({series.points.length}{" "}
                    {series.points.length === 1 ? "bill" : "bills"})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedTrend && (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2">
                <span className="text-slate-500">Historical Avg</span>
                <p className="mt-0.5 text-sm font-semibold text-[#0F172A] tabular-nums">
                  {formatINR(selectedTrend.average_price)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2">
                <span className="text-slate-500">Latest Rate</span>
                <p className="mt-0.5 text-sm font-semibold text-[#0F172A] tabular-nums">
                  {formatINR(selectedTrend.latest_price)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2">
                <span className="text-slate-500">Range</span>
                <p className="mt-0.5 text-sm font-semibold text-[#0F172A] tabular-nums">
                  {formatINR(selectedTrend.min_price)} –{" "}
                  {formatINR(selectedTrend.max_price)}
                </p>
              </div>
            </div>
          )}
        </div>

        {loading ? (
          <div className="h-[320px] w-full animate-pulse rounded-xl bg-slate-50" />
        ) : !selectedTrend || chartData.length === 0 ? (
          <div className="flex h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 text-center p-6">
            <TrendingUp className="h-7 w-7 text-slate-400" />
            <p className="mt-2 text-sm font-medium text-[#0F172A]">
              No price history available
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Save audited invoices to start tracking supplier unit-price drift.
            </p>
          </div>
        ) : (
          <div className="h-[330px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={chartData}
                margin={{ top: 18, right: 20, left: 6, bottom: 8 }}
              >
                <defs>
                  <linearGradient
                    id="indigoPriceArea"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="4 4"
                  vertical={false}
                  stroke="#E2E8F0"
                />
                <XAxis
                  dataKey="dateLabel"
                  tick={{ fill: "#64748B", fontSize: 12 }}
                  axisLine={{ stroke: "#E2E8F0" }}
                  tickLine={false}
                />
                <YAxis
                  domain={yDomain}
                  tickFormatter={(val: number) => `₹${val}`}
                  tick={{ fill: "#64748B", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip content={<CustomPriceTooltip />} />
                <ReferenceLine
                  y={selectedTrend.average_price}
                  stroke="#F59E0B"
                  strokeDasharray="5 5"
                  strokeWidth={1.5}
                  label={{
                    value: `Avg ${formatINR(selectedTrend.average_price)}`,
                    position: "insideTopRight",
                    fill: "#B45309",
                    fontSize: 11,
                    fontWeight: 600,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="unitPrice"
                  stroke="#4F46E5"
                  strokeWidth={2}
                  fill="url(#indigoPriceArea)"
                  dot={{
                    r: 4,
                    fill: "#4F46E5",
                    stroke: "#FFFFFF",
                    strokeWidth: 1.75,
                  }}
                  activeDot={{
                    r: 6,
                    fill: "#4F46E5",
                    stroke: "#FFFFFF",
                    strokeWidth: 2,
                  }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Top Price-Creep Watchlist Table */}
      <section className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Top Price-Creep Watchlist
            </h2>
            <p className="text-xs text-slate-500">
              Items sorted by highest percentage increase from earliest to
              latest invoice rate · Click any row to inspect
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {watchlist.length} tracked SKUs
          </span>
        </div>

        <div className="overflow-x-auto thin-scrollbar">
          <table className="min-w-full divide-y divide-slate-200/80 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50/90 backdrop-blur text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3.5">
                  Item &amp; Vendor
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Bills
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Earliest Rate
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Latest Rate
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Historical Avg
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Price Drift
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 bg-white">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={6} className="px-4 py-3.5">
                      <div className="h-4 w-full rounded bg-slate-100" />
                    </td>
                  </tr>
                ))
              ) : (
                watchlist.map(({ series, earliest, latest, driftPct }) => {
                  const isSelected =
                    selectedTrend?.vendor_name === series.vendor_name &&
                    selectedTrend?.item_name === series.item_name;

                  return (
                    <tr
                      key={`${series.vendor_name}-${series.item_name}`}
                      onClick={() => {
                        setSelectedVendor(series.vendor_name);
                        setSelectedItem(series.item_name);
                      }}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-indigo-50/40"
                          : "hover:bg-slate-50/80"
                      }`}
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-[#0F172A]">
                          {series.item_name}
                        </div>
                        <div className="text-xs text-slate-500">
                          {series.vendor_name}
                          {series.hsn_code && (
                            <span className="font-mono">
                              {" "}
                              · HSN {series.hsn_code}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right text-slate-600 tabular-nums">
                        {series.points.length}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right text-slate-600 tabular-nums">
                        {formatINR(earliest)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-medium text-[#0F172A] tabular-nums">
                        {formatINR(latest)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right text-slate-500 tabular-nums">
                        {formatINR(series.average_price)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right">
                        {driftPct > 5 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 border border-rose-200/70 tabular-nums">
                            <ArrowUpRight className="h-3.5 w-3.5 text-rose-600" />
                            +{driftPct.toFixed(2)}%
                          </span>
                        ) : driftPct > 0.01 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 border border-amber-200/70 tabular-nums">
                            <ArrowUpRight className="h-3.5 w-3.5 text-amber-600" />
                            +{driftPct.toFixed(2)}%
                          </span>
                        ) : driftPct < -0.01 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200/70 tabular-nums">
                            <ArrowDownRight className="h-3.5 w-3.5 text-emerald-600" />
                            {driftPct.toFixed(2)}%
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 border border-slate-200/80 tabular-nums">
                            <Minus className="h-3 w-3 text-slate-500" />
                            0.00%
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Price-Hike Audit Log Table */}
      <section className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Live Price-Hike Audit Log
            </h2>
            <p className="text-xs text-slate-500">
              Chronological record of every supplier unit-price increase tracked
              across invoices
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {hikeLog.length} logged hikes
          </span>
        </div>

        <div className="overflow-x-auto thin-scrollbar">
          <table className="min-w-full divide-y divide-slate-200/80 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50/90 backdrop-blur text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3.5">
                  Date
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Vendor
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Item
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Old Rate &rarr; New Rate
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  % Hike
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Cumulative vs Base
                </th>
                <th scope="col" className="px-4 py-3.5 text-right">
                  Extra Cost (₹)
                </th>
                <th scope="col" className="px-4 py-3.5">
                  Severity
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 bg-white">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={8} className="px-4 py-3.5">
                      <div className="h-4 w-full rounded bg-slate-100" />
                    </td>
                  </tr>
                ))
              ) : hikeLog.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-5 py-10 text-center text-xs text-slate-500"
                  >
                    No price increases recorded yet.
                  </td>
                </tr>
              ) : (
                hikeLog.map((entry) => {
                  const sevClass =
                    entry.severity === "HIGH"
                      ? "bg-rose-50 text-rose-700 border-rose-200/70"
                      : entry.severity === "MEDIUM"
                        ? "bg-amber-50 text-amber-700 border-amber-200/70"
                        : "bg-sky-50 text-sky-700 border-sky-200/80";

                  return (
                    <tr
                      key={entry.id}
                      className="transition-colors hover:bg-slate-50/80"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 text-slate-500 tabular-nums">
                        <div>{formatDateIN(entry.invoice_date)}</div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {entry.invoice_number}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-medium text-[#0F172A]">
                        {entry.vendor_name}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-[#0F172A]">
                          {entry.canonical_item_name}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {entry.hsn_code ? `HSN ${entry.hsn_code} · ` : ""}
                          Qty {entry.quantity}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right text-[#0F172A] tabular-nums">
                        <span className="text-slate-500">
                          {formatINR(entry.previous_price)}
                        </span>{" "}
                        <span className="text-slate-400">&rarr;</span>{" "}
                        <span className="font-semibold">
                          {formatINR(entry.new_price)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-semibold text-[#0F172A] tabular-nums">
                        +{entry.hike_vs_last_pct.toFixed(2)}%
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right text-slate-600 tabular-nums">
                        <div>+{entry.hike_vs_base_pct.toFixed(2)}%</div>
                        <div className="text-[11px] text-slate-400">
                          Base {formatINR(entry.base_price)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-semibold text-rose-600 tabular-nums">
                        {formatINR(entry.extra_cost)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${sevClass}`}
                        >
                          {entry.severity}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
