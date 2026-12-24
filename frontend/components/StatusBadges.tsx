import React from "react";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toUpperCase();

  if (normalized === "APPROVED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200/70">
        <CheckCircle2 className="h-3 w-3 text-emerald-600" />
        APPROVED
      </span>
    );
  }

  if (normalized === "FLAGGED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 border border-rose-200/70">
        <AlertTriangle className="h-3 w-3 text-rose-600" />
        FLAGGED
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 border border-amber-200/70">
      <Clock className="h-3 w-3 text-amber-600" />
      {normalized}
    </span>
  );
}

export function RiskScorePill({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));

  let colorClass =
    "bg-emerald-50 text-emerald-700 border border-emerald-200/70";
  let dotClass = "bg-emerald-500";

  if (clamped >= 50) {
    colorClass = "bg-rose-50 text-rose-700 border border-rose-200/70";
    dotClass = "bg-rose-500";
  } else if (clamped > 0) {
    colorClass = "bg-amber-50 text-amber-700 border border-amber-200/70";
    dotClass = "bg-amber-500";
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${colorClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
      {clamped}/100
    </span>
  );
}
