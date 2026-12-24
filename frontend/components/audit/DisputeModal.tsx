"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquareText,
  X,
} from "lucide-react";
import {
  AuditFlag,
  AuditResultResponse,
  DisputeLanguage,
  generateDispute,
} from "@/lib/api";

const LANGUAGE_TABS: Array<{ id: DisputeLanguage; label: string }> = [
  { id: "en", label: "English" },
  { id: "hi", label: "हिन्दी" },
  { id: "bn", label: "বাংলা" },
];

export default function DisputeModal({
  open,
  onClose,
  auditResult,
}: {
  open: boolean;
  onClose: () => void;
  auditResult: AuditResultResponse;
}) {
  const [language, setLanguage] = useState<DisputeLanguage>("en");
  const [message, setMessage] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const ext = auditResult.extracted_invoice;
    const allFlags: AuditFlag[] = [
      ...auditResult.invoice_flags,
      ...auditResult.line_item_results.flatMap((r) => r.flags),
    ];

    let active = true;
    generateDispute({
      vendor_name: ext.vendor_name,
      invoice_number: ext.invoice_number,
      grand_total: ext.grand_total,
      flags: allFlags,
      line_items: ext.items,
      language,
    })
      .then((res) => {
        if (active) {
          setMessage(res.message);
          setEmailSubject(res.email_subject);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to generate dispute message."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, auditResult, language]);

  if (!open) return null;

  const handleLanguageChange = (nextLang: DisputeLanguage) => {
    if (nextLang === language) return;
    setLoading(true);
    setCopied(false);
    setLanguage(nextLang);
  };

  const handleCopy = async () => {
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Clipboard access denied in this browser.");
    }
  };

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
  const mailtoUrl = `mailto:?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(message)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dispute-modal-title"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200/80 bg-white shadow-2xl overflow-hidden animate-modal-in">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F172A] text-white shadow-xs">
              <MessageSquareText className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="dispute-modal-title"
                className="text-base font-semibold text-[#0F172A]"
              >
                Draft Supplier Dispute
              </h2>
              <p className="text-xs text-slate-500">
                {auditResult.extracted_invoice.vendor_name} ·{" "}
                <span className="font-mono">
                  {auditResult.extracted_invoice.invoice_number}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/60 hover:text-[#0F172A]"
            aria-label="Close dispute modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Language Pill Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/70 p-1"
              role="tablist"
              aria-label="Dispute message language"
            >
              {LANGUAGE_TABS.map((tab) => {
                const active = language === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleLanguageChange(tab.id)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all ${
                      active
                        ? "bg-white text-[#0F172A] shadow-xs ring-1 ring-slate-200/80"
                        : "text-slate-600 hover:text-[#0F172A]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            {loading && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Translating template...
              </span>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="dispute-textarea"
              className="block text-xs font-medium uppercase tracking-wider text-slate-500 mb-1.5"
            >
              Dispute Preview (Editable)
            </label>
            <textarea
              id="dispute-textarea"
              rows={10}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full thin-scrollbar rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 font-sans text-sm text-[#0F172A] leading-relaxed focus:border-[#4F46E5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/80 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!message}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                  <span>Copy Message</span>
                </>
              )}
            </button>

            <a
              href={mailtoUrl}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:bg-slate-50 hover:text-[#0F172A]"
            >
              <Mail className="h-3.5 w-3.5 text-slate-500" />
              <span>Open Email</span>
            </a>
          </div>

          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            <span>Send on WhatsApp</span>
          </a>
        </div>
      </div>
    </div>
  );
}
