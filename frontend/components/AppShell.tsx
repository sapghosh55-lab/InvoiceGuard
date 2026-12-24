"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  Menu,
  Radio,
  ScanLine,
  ShieldCheck,
  TrendingUp,
  X,
} from "lucide-react";
import {
  formatINR,
  getExportCsvUrl,
  storeAuditForInspection,
  subscribeApiErrors,
} from "@/lib/api";
import {
  SseConnectionState,
  useRealtimeAudit,
} from "@/hooks/useRealtimeAudit";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  isPrimaryCta?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard },
  {
    label: "Audit Invoice",
    href: "/audit",
    icon: ScanLine,
    isPrimaryCta: true,
  },
  { label: "Price Analytics", href: "/analytics", icon: TrendingUp },
  { label: "Invoice Ledger", href: "/invoices", icon: FileSpreadsheet },
];

function LiveFeedPill({ state }: { state: SseConnectionState }) {
  const isLive = state === "LIVE";
  return (
    <div
      className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
        isLive
          ? "bg-emerald-50 text-emerald-700 border-emerald-200/70"
          : "bg-amber-50 text-amber-700 border-amber-200/70"
      }`}
      title={
        isLive
          ? "Connected to real-time SSE audit stream"
          : "Reconnecting to real-time SSE audit stream"
      }
    >
      <span className="relative flex h-2 w-2">
        {isLive && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        )}
        <span
          className={`relative inline-flex h-2 w-2 rounded-full ${
            isLive ? "bg-emerald-500" : "bg-amber-500"
          }`}
        />
      </span>
      <span>{isLive ? "Live Feed" : "Connecting"}</span>
    </div>
  );
}

function SidebarContent({
  pathname,
  connectionState,
  onNavigate,
  onCloseMobile,
}: {
  pathname: string;
  connectionState: SseConnectionState;
  onNavigate: () => void;
  onCloseMobile?: () => void;
}) {
  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname.startsWith(href);
  };

  return (
    <div className="flex h-full flex-col justify-between bg-white border-r border-slate-200/80">
      <div>
        {/* Brand Header */}
        <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200/80">
          <Link
            href="/"
            onClick={onNavigate}
            className="flex items-center gap-2.5 group"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F172A] text-white shadow-[0_1px_2px_rgba(15,23,42,0.12)] transition-colors group-hover:bg-slate-800">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-1.5">
                <span className="text-[15px] font-semibold tracking-tight text-[#0F172A] leading-none">
                  InvoiceGuard
                </span>
                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-indigo-700 border border-indigo-200/70">
                  MSME
                </span>
              </div>
              <span className="mt-1 text-[11px] font-medium text-slate-500 leading-none">
                Pre-Payment Shield
              </span>
            </div>
          </Link>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close navigation menu"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Live Feed Status Strip */}
        <div className="px-4 pt-4 pb-1 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Stream Status
          </span>
          <LiveFeedPill state={connectionState} />
        </div>

        {/* Navigation Links */}
        <nav className="px-3.5 py-3 space-y-1.5" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);

            if (item.isPrimaryCta) {
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all ${
                    active
                      ? "bg-[#0F172A] text-white ring-2 ring-indigo-500/40 shadow-sm"
                      : "bg-[#0F172A] text-white hover:bg-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            }

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={`relative flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm transition-colors ${
                  active
                    ? "bg-slate-100 font-semibold text-[#0F172A]"
                    : "font-medium text-slate-600 hover:bg-slate-50 hover:text-[#0F172A]"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-indigo-600"
                  />
                )}
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-indigo-600" : "text-slate-400"
                  }`}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Bottom CA / Tally Export Card */}
      <div className="p-3.5 border-t border-slate-200/80">
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2.5">
          <div>
            <p className="text-xs font-semibold text-[#0F172A]">
              CA / Tally Export
            </p>
            <p className="text-[11px] text-slate-500">GSTR-ready CSV</p>
          </div>
          <a
            href={getExportCsvUrl()}
            download="invoiceguard_ca_export.csv"
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200/90 bg-white px-3 py-2 text-xs font-medium text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:border-slate-300 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-slate-500" />
            <span>Export CA CSV</span>
          </a>
        </div>
      </div>
    </div>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { connectionState, latestEvent } = useRealtimeAudit();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalErrorToast, setGlobalErrorToast] = useState<string | null>(null);
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeApiErrors((message) => {
      setGlobalErrorToast(message);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!globalErrorToast) return;
    const timer = setTimeout(() => setGlobalErrorToast(null), 6000);
    return () => clearTimeout(timer);
  }, [globalErrorToast]);

  const activeRealtimeToast =
    latestEvent &&
    latestEvent.type === "INVOICE_AUDITED" &&
    latestEvent.id !== dismissedEventId
      ? latestEvent
      : null;

  const handleInspectRealtime = () => {
    if (!activeRealtimeToast) return;
    const auditResult = activeRealtimeToast.data.audit_result;
    const sourceLabel = activeRealtimeToast.data.source || "WEBHOOK";
    if (auditResult) {
      storeAuditForInspection(auditResult, `${sourceLabel} Live Bill`);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("invoiceguard:inspect", {
            detail: {
              result: auditResult,
              label: `${sourceLabel} Live Bill`,
            },
          })
        );
      }
    }
    setDismissedEventId(activeRealtimeToast.id);
    router.push("/audit?inspect=realtime");
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {globalErrorToast && (
        <div
          role="alert"
          className="fixed top-4 right-4 z-50 flex max-w-md items-start gap-2.5 rounded-xl border border-rose-200/80 bg-white px-4 py-3 shadow-lg animate-modal-in"
        >
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-rose-800">
              API Connection Notice
            </p>
            <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
              {globalErrorToast}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGlobalErrorToast(null)}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Dismiss notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Real-time Incoming Bill Slide-In Toast */}
      {activeRealtimeToast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xl animate-modal-in"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                  (activeRealtimeToast.data.total_flagged_amount ?? 0) > 0
                    ? "bg-rose-50 text-rose-600 border border-rose-200/70"
                    : "bg-emerald-50 text-emerald-600 border border-emerald-200/70"
                }`}
              >
                <Radio className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#0F172A]">
                  New bill received via{" "}
                  {activeRealtimeToast.data.source || "Webhook"}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                  {activeRealtimeToast.data.vendor_name || "Vendor"} —{" "}
                  <span
                    className={`font-semibold tabular-nums ${
                      (activeRealtimeToast.data.total_flagged_amount ?? 0) > 0
                        ? "text-rose-600"
                        : "text-emerald-600"
                    }`}
                  >
                    {(activeRealtimeToast.data.total_flagged_amount ?? 0) > 0
                      ? `${formatINR(
                          activeRealtimeToast.data.total_flagged_amount ?? 0
                        )} at risk`
                      : "Verified clean"}
                  </span>
                </p>
                {activeRealtimeToast.data.audit_result && (
                  <button
                    type="button"
                    onClick={handleInspectRealtime}
                    className="mt-2.5 inline-flex items-center gap-1 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                  >
                    <span>Inspect Now</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedEventId(activeRealtimeToast.id)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-[#0F172A]"
              aria-label="Dismiss live bill notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Desktop Fixed Sidebar (w-64 = 256px) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-64">
        <SidebarContent
          pathname={pathname}
          connectionState={connectionState}
          onNavigate={() => setMobileOpen(false)}
        />
      </aside>

      {/* Mobile Top Utility Bar */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200/80 bg-white/90 backdrop-blur-md px-4 lg:hidden">
        <Link href="/" className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F172A] text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-[#0F172A]">
            InvoiceGuard
          </span>
          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-indigo-700 border border-indigo-200/70">
            MSME
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <LiveFeedPill state={connectionState} />
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-[#0F172A]"
            aria-label="Open navigation menu"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 w-64 max-w-[82vw] shadow-2xl">
            <SidebarContent
              pathname={pathname}
              connectionState={connectionState}
              onNavigate={() => setMobileOpen(false)}
              onCloseMobile={() => setMobileOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Main Content Canvas */}
      <main className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8">{children}</div>
      </main>
    </div>
  );
}
