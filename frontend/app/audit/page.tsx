"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileWarning,
  Layers,
  Loader2,
  MessageSquareWarning,
  Save,
  ScanLine,
  ShieldAlert,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import {
  approveInvoice,
  auditBatchFiles,
  auditDemoBatch,
  AuditResultResponse,
  BatchAuditResponse,
  consumeAuditForInspection,
  formatINR,
  runSampleAudit,
  uploadInvoiceForAudit,
} from "@/lib/api";
import DocumentPreviewPane, {
  PreviewSource,
} from "@/components/audit/DocumentPreviewPane";
import AuditReportPane from "@/components/audit/AuditReportPane";
import DisputeModal from "@/components/audit/DisputeModal";
import { RiskScorePill, StatusBadge } from "@/components/StatusBadges";

type AuditMode = "single" | "batch";
type ViewState = "idle" | "scanning" | "result";

const SCAN_STEPS = [
  "Extracting line items with Multimodal AI...",
  "Validating GSTIN Mod-36 checksum & tax math...",
  "Cross-checking vendor historical unit prices...",
];

const FORMAT_BADGES = ["JPG", "PNG", "WEBP", "PDF"] as const;

const DEMO_CARDS = [
  {
    id: "pharma_hike",
    title: "Pharma Price-Hike & GST Error",
    subtitle: "MedPlus Pharma Distributors · Silent +15% hike",
    badge: "3 Anomalies",
    badgeTone: "bg-rose-50 text-rose-700 border border-rose-200/70",
    icon: ShieldAlert,
  },
  {
    id: "duplicate_bill",
    title: "Duplicate Wholesale Bill",
    subtitle: "Shree Ganesh Wholesale Mart · Already paid",
    badge: "Duplicate Risk",
    badgeTone: "bg-amber-50 text-amber-700 border border-amber-200/70",
    icon: Copy,
  },
  {
    id: "clean_bill",
    title: "Clean Hardware Invoice",
    subtitle: "Bengal Hardware & Electricals · Baseline rates",
    badge: "Verified Clean",
    badgeTone: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
    icon: CheckCircle2,
  },
] as const;

function getRiskMeterStyle(score: number) {
  if (score <= 20) {
    return {
      pill: "bg-emerald-50 text-emerald-700 border-emerald-200/70",
      bar: "bg-emerald-500",
      label: "Low Risk",
    };
  }
  if (score <= 60) {
    return {
      pill: "bg-amber-50 text-amber-700 border-amber-200/70",
      bar: "bg-amber-500",
      label: "Medium Risk",
    };
  }
  return {
    pill: "bg-rose-50 text-rose-700 border-rose-200/70",
    bar: "bg-rose-500",
    label: "High Risk",
  };
}

export default function AuditWorkbenchPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const batchFileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingInspect] = useState(() => consumeAuditForInspection());

  const [mode, setMode] = useState<AuditMode>("single");

  const [viewState, setViewState] = useState<ViewState>(
    pendingInspect ? "result" : "idle"
  );
  const [scanStep, setScanStep] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const [auditResult, setAuditResult] = useState<AuditResultResponse | null>(
    pendingInspect ? pendingInspect.result : null
  );
  const [previewSource, setPreviewSource] = useState<PreviewSource | null>(
    pendingInspect
      ? { kind: "sample", sampleLabel: pendingInspect.label }
      : null
  );
  const [error, setError] = useState<string | null>(null);

  const [savingStatus, setSavingStatus] = useState<
    "APPROVED" | "FLAGGED" | null
  >(null);
  const [savedStatus, setSavedStatus] = useState<"APPROVED" | "FLAGGED" | null>(
    null
  );
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);

  const [batchDragging, setBatchDragging] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchAuditResponse | null>(
    null
  );
  const [batchFileMap, setBatchFileMap] = useState<Record<string, File>>({});
  const [batchExpandedIdx, setBatchExpandedIdx] = useState<number | null>(null);
  const [batchSavingIdx, setBatchSavingIdx] = useState<number | null>(null);
  const [batchSavedMap, setBatchSavedMap] = useState<
    Record<number, "APPROVED" | "FLAGGED">
  >({});

  const [toast, setToast] = useState<{
    message: string;
    tone: "emerald" | "rose";
  } | null>(null);

  useEffect(() => {
    const onInspect = (event: Event) => {
      const custom = event as CustomEvent<{
        result: AuditResultResponse;
        label: string;
      }>;
      if (custom.detail?.result) {
        setMode("single");
        setAuditResult(custom.detail.result);
        setPreviewSource({
          kind: "sample",
          sampleLabel: custom.detail.label || "Live Stream Bill",
        });
        setSavedStatus(null);
        setViewState("result");
      }
    };
    window.addEventListener("invoiceguard:inspect", onInspect);
    return () => window.removeEventListener("invoiceguard:inspect", onInspect);
  }, []);

  useEffect(() => {
    const currentUrl = previewSource?.url;
    return () => {
      if (currentUrl) {
        URL.revokeObjectURL(currentUrl);
      }
    };
  }, [previewSource]);

  useEffect(() => {
    if (viewState !== "scanning") return;
    const interval = setInterval(() => {
      setScanStep((prev) => (prev < SCAN_STEPS.length - 1 ? prev + 1 : prev));
    }, 650);
    return () => clearInterval(interval);
  }, [viewState]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleReset = () => {
    setViewState("idle");
    setScanStep(0);
    setAuditResult(null);
    setPreviewSource(null);
    setError(null);
    setSavingStatus(null);
    setSavedStatus(null);
    setDisputeModalOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleFileUpload = async (file: File) => {
    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");
    const isImage =
      file.type.startsWith("image/") ||
      /\.(jpe?g|png|webp)$/i.test(file.name);

    if (!isPdf && !isImage) {
      setError(
        "Unsupported file type. Please upload a JPG, PNG, WEBP, or PDF invoice."
      );
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setError(null);
    setSavedStatus(null);
    setScanStep(0);
    setViewState("scanning");
    setPreviewSource({
      kind: isPdf ? "pdf" : "image",
      url: objectUrl,
      fileName: file.name,
    });

    try {
      const response = await uploadInvoiceForAudit(file);
      setAuditResult(response);
      setViewState("result");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "AI invoice extraction failed. Try a Demo Sample below."
      );
      setPreviewSource(null);
      setViewState("idle");
    }
  };

  const handleSampleClick = async (sampleId: string, sampleTitle: string) => {
    setError(null);
    setSavedStatus(null);
    setScanStep(0);
    setViewState("scanning");
    setPreviewSource({
      kind: "sample",
      sampleLabel: sampleTitle,
    });

    try {
      const [response] = await Promise.all([
        runSampleAudit(sampleId),
        new Promise((resolve) => setTimeout(resolve, 950)),
      ]);
      setAuditResult(response);
      setViewState("result");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to run sample audit against backend."
      );
      setPreviewSource(null);
      setViewState("idle");
    }
  };

  const handleSaveDecision = async (decision: "APPROVED" | "FLAGGED") => {
    if (!auditResult || savingStatus || savedStatus) return;
    setSavingStatus(decision);
    setError(null);
    try {
      const res = await approveInvoice({
        extracted_invoice: auditResult.extracted_invoice,
        status: decision,
        invoice_flags: auditResult.invoice_flags,
        line_item_results: auditResult.line_item_results,
        risk_score: auditResult.risk_score,
        total_flagged_amount: auditResult.total_flagged_amount,
        is_rcm_applicable: auditResult.is_rcm_applicable,
        payment_due_date: auditResult.payment_due_date,
      });
      setSavedStatus(decision);
      setToast({
        message: res.message,
        tone: decision === "APPROVED" ? "emerald" : "rose",
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to save invoice decision to ledger."
      );
    } finally {
      setSavingStatus(null);
    }
  };

  const handleBatchFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).slice(0, 10);
    if (files.length === 0) return;

    const map: Record<string, File> = {};
    for (const f of files) {
      map[f.name] = f;
    }

    setError(null);
    setBatchLoading(true);
    setBatchResult(null);
    setBatchExpandedIdx(null);
    setBatchSavedMap({});
    setBatchFileMap(map);

    try {
      const res = await auditBatchFiles(files);
      setBatchResult(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Batch audit failed. Please retry."
      );
    } finally {
      setBatchLoading(false);
    }
  };

  const handleBatchDemo = async () => {
    setError(null);
    setBatchLoading(true);
    setBatchResult(null);
    setBatchExpandedIdx(null);
    setBatchSavedMap({});
    setBatchFileMap({});

    try {
      const [res] = await Promise.all([
        auditDemoBatch(),
        new Promise((resolve) => setTimeout(resolve, 800)),
      ]);
      setBatchResult(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to run 3-bill demo batch."
      );
    } finally {
      setBatchLoading(false);
    }
  };

  const handleInspectBatchItem = (
    filename: string,
    result: AuditResultResponse
  ) => {
    const uploaded = batchFileMap[filename];
    if (uploaded) {
      const isPdf =
        uploaded.type === "application/pdf" ||
        uploaded.name.toLowerCase().endsWith(".pdf");
      setPreviewSource({
        kind: isPdf ? "pdf" : "image",
        url: URL.createObjectURL(uploaded),
        fileName: uploaded.name,
      });
    } else {
      setPreviewSource({
        kind: "sample",
        sampleLabel: filename.replace(/\.pdf$/i, ""),
      });
    }
    setAuditResult(result);
    setSavedStatus(null);
    setViewState("result");
    setMode("single");
  };

  const handleSaveBatchItem = async (
    idx: number,
    result: AuditResultResponse
  ) => {
    if (batchSavingIdx !== null || batchSavedMap[idx]) return;
    const decision: "APPROVED" | "FLAGGED" =
      result.status === "APPROVED" ? "APPROVED" : "FLAGGED";
    setBatchSavingIdx(idx);
    try {
      const res = await approveInvoice({
        extracted_invoice: result.extracted_invoice,
        status: decision,
        invoice_flags: result.invoice_flags,
        line_item_results: result.line_item_results,
        risk_score: result.risk_score,
        total_flagged_amount: result.total_flagged_amount,
        is_rcm_applicable: result.is_rcm_applicable,
        payment_due_date: result.payment_due_date,
      });
      setBatchSavedMap((prev) => ({ ...prev, [idx]: decision }));
      setToast({
        message: res.message,
        tone: decision === "APPROVED" ? "emerald" : "rose",
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save batch invoice."
      );
    } finally {
      setBatchSavingIdx(null);
    }
  };

  const singleFlagsCount = auditResult
    ? auditResult.invoice_flags.length +
      auditResult.line_item_results.reduce((acc, r) => acc + r.flags.length, 0)
    : 0;

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg animate-modal-in ${
            toast.tone === "emerald"
              ? "border-emerald-200/80 bg-emerald-50 text-emerald-800"
              : "border-rose-200/80 bg-rose-50 text-rose-800"
          }`}
        >
          <CheckCircle2
            className={`h-4.5 w-4.5 shrink-0 ${
              toast.tone === "emerald" ? "text-emerald-600" : "text-rose-600"
            }`}
          />
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header + Pill Segmented Mode Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            Pre-Payment Audit Workspace
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Verify GSTIN checksums, invoice math, duplicates, price hikes, RCM,
            and Sec. 43B(h) deadlines before paying.
          </p>
        </div>

        <div
          className="inline-flex self-start rounded-full border border-slate-200/80 bg-white p-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:self-auto"
          role="tablist"
          aria-label="Audit workspace mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "single"}
            onClick={() => setMode("single")}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
              mode === "single"
                ? "bg-[#0F172A] text-white shadow-xs"
                : "text-slate-600 hover:text-[#0F172A]"
            }`}
          >
            <ScanLine className="h-3.5 w-3.5" />
            <span>Single Invoice</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "batch"}
            onClick={() => setMode("batch")}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
              mode === "batch"
                ? "bg-[#0F172A] text-white shadow-xs"
                : "text-slate-600 hover:text-[#0F172A]"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Batch Queue</span>
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-200/80 bg-rose-50/80 p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="text-sm font-medium text-rose-900">
                Audit Workspace Alert
              </p>
              <p className="mt-0.5 text-xs text-rose-700">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded-md px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-white/70"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ==================== SINGLE INVOICE MODE ==================== */}
      {mode === "single" && (
        <>
          {viewState === "idle" && (
            <div className="mx-auto max-w-4xl space-y-8 py-2">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleFileUpload(file);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`group cursor-pointer rounded-2xl border-2 border-dashed px-6 py-14 text-center transition-colors ${
                  isDragging
                    ? "border-indigo-500 bg-indigo-50/30 ring-4 ring-indigo-500/10"
                    : "border-slate-300 bg-white hover:border-indigo-400 hover:bg-indigo-50/20"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileUpload(file);
                  }}
                  className="hidden"
                />
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-[#0F172A] transition-all group-hover:scale-105 group-hover:bg-indigo-50 group-hover:text-indigo-600">
                  <UploadCloud className="h-7 w-7" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-[#0F172A]">
                  Drop supplier invoice here, or click to browse
                </h2>
                <p className="mt-1.5 text-sm text-slate-500">
                  Multimodal AI extraction + deterministic GST &amp; price-hike
                  audit
                </p>

                <div className="mt-4 flex items-center justify-center gap-1.5">
                  {FORMAT_BADGES.map((fmt) => (
                    <span
                      key={fmt}
                      className="rounded-md border border-slate-200/80 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600"
                    >
                      {fmt}
                    </span>
                  ))}
                </div>

                <div className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-medium text-white shadow-xs transition-colors group-hover:bg-slate-800">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Select Invoice File</span>
                </div>
              </div>

              {/* Instant Live Demo Strip */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Instant Live Demo (No Upload Needed)
                  </h3>
                  <span className="text-xs text-slate-400">
                    Runs real audit engine against SQLite
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                  {DEMO_CARDS.map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => handleSampleClick(card.id, card.title)}
                        className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:border-slate-300/80 hover:shadow-md"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-50 border border-slate-200/80 text-[#0F172A]">
                              <Icon className="h-4 w-4" />
                            </div>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${card.badgeTone}`}
                            >
                              {card.badge}
                            </span>
                          </div>
                          <h4 className="mt-3 text-sm font-semibold text-[#0F172A]">
                            {card.title}
                          </h4>
                          <p className="mt-1 text-xs text-slate-500">
                            {card.subtitle}
                          </p>
                        </div>
                        <div className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600">
                          <span>Run 5-Point Audit</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {viewState === "scanning" && (
            <div className="mx-auto max-w-xl py-12">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-8 shadow-sm">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0F172A] text-white shadow-xs">
                    <Loader2 className="h-5 w-5 animate-spin text-indigo-300" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[#0F172A]">
                      Auditing Invoice Before Payout
                    </h2>
                    <p className="text-xs text-slate-500">
                      {previewSource?.fileName || previewSource?.sampleLabel}
                    </p>
                  </div>
                </div>

                <ol className="relative mt-7 space-y-3">
                  {SCAN_STEPS.map((label, idx) => {
                    const isDone = idx < scanStep;
                    const isCurrent = idx === scanStep;
                    return (
                      <li
                        key={label}
                        className={`flex items-center gap-3.5 rounded-xl border px-4 py-3.5 text-sm transition-all duration-300 ${
                          isCurrent
                            ? "border-indigo-200 bg-indigo-50/40 font-medium text-[#0F172A] shadow-2xs"
                            : isDone
                              ? "border-emerald-200/80 bg-emerald-50/60 font-medium text-emerald-800"
                              : "border-slate-200/70 bg-slate-50/40 text-slate-400"
                        }`}
                      >
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full">
                          {isDone ? (
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white transition-transform scale-100">
                              <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                            </span>
                          ) : isCurrent ? (
                            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
                          ) : (
                            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                          )}
                        </div>
                        <span>{label}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          )}

          {viewState === "result" && auditResult && previewSource && (
            <div className="space-y-5">
              {/* Top Action Bar */}
              <div className="flex flex-col gap-4 rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] xl:flex-row xl:items-center xl:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-slate-50 px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-slate-100"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-slate-500" />
                    <span>Audit Another Bill</span>
                  </button>

                  {(() => {
                    const meter = getRiskMeterStyle(auditResult.risk_score);
                    return (
                      <div
                        className={`inline-flex items-center gap-2.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${meter.pill}`}
                      >
                        <span className="tabular-nums font-semibold">
                          Risk {auditResult.risk_score}/100
                        </span>
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-white/90">
                          <div
                            className={`h-full rounded-full ${meter.bar}`}
                            style={{ width: `${auditResult.risk_score}%` }}
                          />
                        </div>
                        <span>{meter.label}</span>
                      </div>
                    );
                  })()}

                  <div
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums ${
                      auditResult.total_flagged_amount > 0
                        ? "bg-rose-50 text-rose-700 border-rose-200/70"
                        : "bg-emerald-50 text-emerald-700 border-emerald-200/70"
                    }`}
                  >
                    <FileWarning className="h-3.5 w-3.5" />
                    <span>
                      {formatINR(auditResult.total_flagged_amount)} at risk
                    </span>
                  </div>
                </div>

                {/* Decision & Dispute Buttons */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {singleFlagsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDisputeModalOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100/80"
                    >
                      <MessageSquareWarning className="h-3.5 w-3.5 text-amber-600" />
                      <span>Draft Supplier Dispute</span>
                    </button>
                  )}

                  {savedStatus ? (
                    <div
                      className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold ${
                        savedStatus === "APPROVED"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200/70"
                          : "bg-rose-50 text-rose-700 border-rose-200/70"
                      }`}
                    >
                      <Check className="h-4 w-4" />
                      <span>Saved ({savedStatus})</span>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={savingStatus !== null}
                        onClick={() => handleSaveDecision("FLAGGED")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200/80 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                      >
                        {savingStatus === "FLAGGED" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        )}
                        <span>Hold &amp; Flag Payment</span>
                      </button>

                      <button
                        type="button"
                        disabled={savingStatus !== null}
                        onClick={() => handleSaveDecision("APPROVED")}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:opacity-50"
                      >
                        {savingStatus === "APPROVED" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                        <span>Approve &amp; Save to Ledger</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* 40 / 60 Split-Screen Panes with Independent Scrolling */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-10 items-start">
                <div className="lg:col-span-4">
                  <DocumentPreviewPane
                    source={previewSource}
                    invoice={auditResult.extracted_invoice}
                  />
                </div>
                <div className="lg:col-span-6">
                  <AuditReportPane result={auditResult} />
                </div>
              </div>

              <DisputeModal
                open={disputeModalOpen}
                onClose={() => setDisputeModalOpen(false)}
                auditResult={auditResult}
              />
            </div>
          )}
        </>
      )}

      {/* ==================== BATCH QUEUE MODE ==================== */}
      {mode === "batch" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setBatchDragging(true);
              }}
              onDragLeave={() => setBatchDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setBatchDragging(false);
                if (e.dataTransfer.files?.length) {
                  void handleBatchFiles(e.dataTransfer.files);
                }
              }}
              onClick={() => batchFileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  batchFileInputRef.current?.click();
                }
              }}
              className={`lg:col-span-2 cursor-pointer rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                batchDragging
                  ? "border-indigo-500 bg-indigo-50/30"
                  : "border-slate-300 bg-white hover:border-indigo-400 hover:bg-indigo-50/20"
              }`}
            >
              <input
                ref={batchFileInputRef}
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void handleBatchFiles(e.target.files);
                  }
                }}
                className="hidden"
              />
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-[#0F172A]">
                <UploadCloud className="h-6 w-6" />
              </div>
              <h2 className="mt-3 text-sm font-semibold text-[#0F172A]">
                Drop up to 10 supplier invoices for parallel auditing
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Per-file error isolation ensures unreadable files never block
                the queue
              </p>
              <div className="mt-3 flex items-center justify-center gap-1.5">
                {FORMAT_BADGES.map((fmt) => (
                  <span
                    key={fmt}
                    className="rounded border border-slate-200/80 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500"
                  >
                    {fmt}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div>
                <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 border border-indigo-200/70">
                  Instant Live Demo
                </span>
                <h3 className="mt-3 text-sm font-semibold text-[#0F172A]">
                  3-Bill MSME Demo Batch
                </h3>
                <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                  Runs Pharma Price-Hike, Duplicate Wholesale Bill, and Clean
                  Hardware Invoice simultaneously through the audit engine.
                </p>
              </div>
              <button
                type="button"
                disabled={batchLoading}
                onClick={handleBatchDemo}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {batchLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Auditing Batch...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Run 3-Bill Demo Batch</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {batchLoading && (
            <div className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">
                  Running Multi-Invoice Audit Queue...
                </p>
                <p className="text-xs text-slate-500">
                  Checking GSTINs, line-item math, duplicates, price hikes, RCM,
                  and Sec. 43B(h) deadlines across all bills.
                </p>
              </div>
            </div>
          )}

          {batchResult && !batchLoading && (
            <div className="space-y-4">
              {/* Batch Summary KPI Strip */}
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Scanned
                  </span>
                  <p className="mt-1.5 text-2xl font-semibold text-[#0F172A] tabular-nums">
                    {batchResult.total_scanned}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-4">
                  <span className="text-xs font-medium uppercase tracking-wider text-emerald-700">
                    Clean
                  </span>
                  <p className="mt-1.5 text-2xl font-semibold text-emerald-800 tabular-nums">
                    {batchResult.clean_count}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-200/80 bg-rose-50/60 p-4">
                  <span className="text-xs font-medium uppercase tracking-wider text-rose-700">
                    Flagged
                  </span>
                  <p className="mt-1.5 text-2xl font-semibold text-rose-800 tabular-nums">
                    {batchResult.flagged_count}
                    {batchResult.failed_count > 0 && (
                      <span className="ml-1.5 text-xs font-normal text-slate-500">
                        ({batchResult.failed_count} failed)
                      </span>
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Total at Risk
                  </span>
                  <p className="mt-1.5 text-2xl font-semibold text-rose-600 tabular-nums">
                    {formatINR(batchResult.total_amount_at_risk)}
                  </p>
                </div>
              </div>

              {/* Queue Table */}
              <div className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
                <div className="overflow-x-auto thin-scrollbar">
                  <table className="min-w-full divide-y divide-slate-200/80 text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-slate-50/90 backdrop-blur text-xs font-medium uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="w-8 px-3 py-3.5" />
                        <th className="px-4 py-3.5">File / Vendor</th>
                        <th className="px-4 py-3.5">Invoice #</th>
                        <th className="px-4 py-3.5 text-right">Grand Total</th>
                        <th className="px-4 py-3.5">Risk</th>
                        <th className="px-4 py-3.5 text-right">Flagged</th>
                        <th className="px-4 py-3.5">Status</th>
                        <th className="px-4 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 bg-white">
                      {batchResult.results.map((item, idx) => {
                        const res = item.audit_result;
                        const isExpanded = batchExpandedIdx === idx;
                        const savedDecision = batchSavedMap[idx];
                        const allFlags = res
                          ? [
                              ...res.invoice_flags,
                              ...res.line_item_results.flatMap((r) => r.flags),
                            ]
                          : [];

                        if (item.status === "FAILED" || !res) {
                          return (
                            <tr
                              key={`${item.filename}-${idx}`}
                              className="bg-rose-50/40"
                            >
                              <td className="px-3 py-3.5" />
                              <td className="px-4 py-3.5">
                                <div className="font-medium text-[#0F172A]">
                                  {item.filename}
                                </div>
                                <div className="text-xs text-rose-700">
                                  {item.error || "Extraction failed"}
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-slate-400">—</td>
                              <td className="px-4 py-3.5 text-right text-slate-400">
                                —
                              </td>
                              <td className="px-4 py-3.5 text-slate-400">—</td>
                              <td className="px-4 py-3.5 text-right text-slate-400">
                                —
                              </td>
                              <td className="px-4 py-3.5">
                                <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 border border-rose-200/70">
                                  FAILED
                                </span>
                              </td>
                              <td className="px-4 py-3.5 text-right text-xs text-slate-400">
                                Isolated
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <React.Fragment key={`${item.filename}-${idx}`}>
                            <tr className="hover:bg-slate-50/80 transition-colors">
                              <td className="px-3 py-3.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchExpandedIdx((p) =>
                                      p === idx ? null : idx
                                    )
                                  }
                                  className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
                                  aria-label="Toggle anomaly summary"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-4 w-4" />
                                  ) : (
                                    <ChevronRight className="h-4 w-4" />
                                  )}
                                </button>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="font-medium text-[#0F172A]">
                                  {res.extracted_invoice.vendor_name}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500">
                                  {item.filename}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs font-medium text-[#0F172A]">
                                {res.extracted_invoice.invoice_number}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right font-medium text-[#0F172A] tabular-nums">
                                {formatINR(res.extracted_invoice.grand_total)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5">
                                <RiskScorePill score={res.risk_score} />
                              </td>
                              <td
                                className={`whitespace-nowrap px-4 py-3.5 text-right font-medium tabular-nums ${
                                  res.total_flagged_amount > 0
                                    ? "text-rose-600"
                                    : "text-slate-400"
                                }`}
                              >
                                {formatINR(res.total_flagged_amount)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5">
                                <StatusBadge status={res.status} />
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleInspectBatchItem(item.filename, res)
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
                                  >
                                    <span>Inspect</span>
                                    <ArrowRight className="h-3 w-3 text-indigo-600" />
                                  </button>

                                  {savedDecision ? (
                                    <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-200/70">
                                      <Check className="h-3.5 w-3.5" />
                                      Saved
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={batchSavingIdx !== null}
                                      onClick={() =>
                                        handleSaveBatchItem(idx, res)
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                                    >
                                      {batchSavingIdx === idx ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Save className="h-3 w-3" />
                                      )}
                                      <span>Save</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-slate-50/70">
                                <td colSpan={8} className="px-6 py-3.5">
                                  {allFlags.length === 0 ? (
                                    <p className="text-xs font-medium text-emerald-700">
                                      All 5 deterministic checks passed — no
                                      anomalies detected.
                                    </p>
                                  ) : (
                                    <ul className="space-y-1.5 text-xs text-slate-600">
                                      {allFlags.map((flag, fIdx) => (
                                        <li
                                          key={fIdx}
                                          className="flex items-start justify-between gap-3"
                                        >
                                          <span>
                                            <strong className="font-semibold text-rose-700">
                                              [{flag.category}]
                                            </strong>{" "}
                                            {flag.message}
                                          </span>
                                          {flag.financial_impact > 0 && (
                                            <span className="shrink-0 font-semibold text-rose-700 tabular-nums">
                                              {formatINR(flag.financial_impact)}
                                            </span>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
