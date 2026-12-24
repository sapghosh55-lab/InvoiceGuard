"use client";

import React, { useState } from "react";
import Image from "next/image";
import {
  ExternalLink,
  FileText,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ExtractedInvoice, formatDateIN, formatINR } from "@/lib/api";

export interface PreviewSource {
  kind: "image" | "pdf" | "sample";
  url?: string;
  fileName?: string;
  sampleLabel?: string;
}

export default function DocumentPreviewPane({
  source,
  invoice,
}: {
  source: PreviewSource;
  invoice: ExtractedInvoice;
}) {
  const [zoom, setZoom] = useState(1);

  const handleZoomIn = () =>
    setZoom((z) => Math.min(2.25, +(z + 0.25).toFixed(2)));
  const handleZoomOut = () =>
    setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)));
  const handleZoomReset = () => setZoom(1);

  return (
    <div className="flex h-full lg:h-[calc(100vh-12rem)] flex-col rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Pane Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200/80 bg-slate-50/80 px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 shrink-0 text-slate-500" />
          <span className="truncate text-xs font-semibold uppercase tracking-wider text-slate-600">
            {source.kind === "sample"
              ? `Paper Preview · ${source.sampleLabel || "Demo Bill"}`
              : source.fileName || "Uploaded Document"}
          </span>
        </div>

        {source.kind === "image" && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= 0.75}
              className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-[#0F172A] disabled:opacity-40"
              aria-label="Zoom out"
              title="Zoom out"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <span className="w-11 text-center font-mono text-xs font-medium text-slate-600 tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= 2.25}
              className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-[#0F172A] disabled:opacity-40"
              aria-label="Zoom in"
              title="Zoom in"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleZoomReset}
              className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-[#0F172A]"
              aria-label="Reset zoom"
              title="Reset zoom"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {source.kind === "pdf" && source.url && (
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            <span>Open PDF</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      {/* Pane Body (Independent Scrollbar) */}
      <div className="flex-1 overflow-auto thin-scrollbar bg-slate-100/70 p-4">
        {source.kind === "image" && source.url && (
          <div className="flex min-h-[420px] items-start justify-center overflow-auto thin-scrollbar rounded-xl border border-slate-200/80 bg-white p-3">
            <div
              className="origin-top transition-transform duration-150"
              style={{ transform: `scale(${zoom})` }}
            >
              <Image
                src={source.url}
                alt={source.fileName || "Uploaded invoice preview"}
                width={800}
                height={1100}
                unoptimized
                className="h-auto max-w-full rounded object-contain"
              />
            </div>
          </div>
        )}

        {source.kind === "pdf" && source.url && (
          <div className="h-[580px] lg:h-full w-full overflow-hidden rounded-xl border border-slate-200/80 bg-white">
            <iframe
              src={source.url}
              title={source.fileName || "Uploaded invoice PDF"}
              className="h-full w-full"
            />
          </div>
        )}

        {source.kind === "sample" && (
          <div className="mx-auto max-w-lg rounded-lg border border-slate-300/90 bg-white p-6 shadow-sm text-[#0F172A]">
            {/* Indian GST Tax Invoice Paper Stamp */}
            <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
              <div>
                <div className="inline-block rounded border border-slate-300 bg-slate-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-700">
                  Tax Invoice
                </div>
                <h3 className="mt-2 text-base font-bold text-[#0F172A]">
                  {invoice.vendor_name}
                </h3>
                <p className="mt-0.5 font-mono text-xs text-slate-600">
                  GSTIN: {invoice.vendor_gstin || "UNREGISTERED"}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Original for Recipient
                </p>
                <p className="mt-2 text-[11px] font-medium text-slate-500">
                  Invoice No.
                </p>
                <p className="font-mono text-xs font-semibold text-[#0F172A]">
                  {invoice.invoice_number}
                </p>
                <p className="mt-1.5 text-[11px] font-medium text-slate-500">
                  Date
                </p>
                <p className="text-xs font-medium text-[#0F172A] tabular-nums">
                  {formatDateIN(invoice.invoice_date)}
                </p>
              </div>
            </div>

            {/* Itemized Grid */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2 px-2">Item &amp; HSN</th>
                    <th className="py-2 px-2 text-right">Qty</th>
                    <th className="py-2 px-2 text-right">Rate</th>
                    <th className="py-2 px-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoice.items.map((item, idx) => (
                    <tr key={`${item.item_name}-${idx}`}>
                      <td className="py-2.5 px-2">
                        <div className="font-medium text-[#0F172A]">
                          {item.item_name}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                          HSN {item.hsn_code || "—"} · GST {item.tax_rate}%
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-700 tabular-nums">
                        {item.quantity}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-700 tabular-nums">
                        {formatINR(item.unit_price)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-medium text-[#0F172A] tabular-nums">
                        {formatINR(item.line_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals Footer */}
            <div className="mt-5 border-t border-dashed border-slate-300 pt-4">
              <div className="ml-auto max-w-[235px] space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Taxable Subtotal</span>
                  <span className="tabular-nums">
                    {formatINR(invoice.subtotal)}
                  </span>
                </div>
                {invoice.cgst > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>CGST</span>
                    <span className="tabular-nums">
                      {formatINR(invoice.cgst)}
                    </span>
                  </div>
                )}
                {invoice.sgst > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>SGST</span>
                    <span className="tabular-nums">
                      {formatINR(invoice.sgst)}
                    </span>
                  </div>
                )}
                {invoice.igst > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>IGST</span>
                    <span className="tabular-nums">
                      {formatINR(invoice.igst)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-[#0F172A]">
                  <span>Grand Total</span>
                  <span className="tabular-nums">
                    {formatINR(invoice.grand_total)}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-3 text-[10px] text-slate-400">
              <span>E. &amp; O.E. · Subject to local jurisdiction</span>
              <span className="font-medium text-slate-500">
                Authorised Signatory
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
