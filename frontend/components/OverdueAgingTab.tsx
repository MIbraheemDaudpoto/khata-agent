"use client";

import React, { useState } from "react";
import { Check, Clock, Copy, Loader2, MessageCircle } from "lucide-react";
import { draftReminder } from "@/lib/api";
import { maskPhone } from "@/lib/format";
import type { OverdueResponse } from "@/lib/types";

interface OverdueAgingTabProps {
  overdueData: OverdueResponse | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

type BucketFilter = "all" | "0-30" | "31-60" | "60+";
type Tone = "polite" | "firm" | "urdu";

export default function OverdueAgingTab({
  overdueData,
  loading = false,
  error: loadError = null,
  onRetry,
}: OverdueAgingTabProps) {
  const [bucket, setBucket] = useState<BucketFilter>("all");
  const [tone, setTone] = useState<Tone>("polite");
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewMap, setPreviewMap] = useState<Record<string, string>>({});
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (loadError && !overdueData) {
    return (
      <div
        data-testid="overdue-error-empty"
        className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3"
      >
        <div className="text-sm font-bold text-rose-900">Overdue khata load nahi ho saka</div>
        <p className="text-xs text-rose-800">{loadError}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 active:scale-95 transition"
          >
            Dobara Koshish Karein (Retry)
          </button>
        )}
      </div>
    );
  }

  if (!overdueData || (loading && !overdueData)) {
    return (
      <div data-testid="overdue-skeletons" className="space-y-3.5" aria-label="Loading overdue accounts">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="rounded-2xl border border-[#E8DCC3] bg-[#FFFEF8] p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-3.5 w-16 rounded khata-skeleton" />
                <div className="h-4 w-6 rounded-full khata-skeleton" />
              </div>
              <div className="h-5 w-20 rounded khata-skeleton" />
            </div>
          ))}
        </div>
        <div className="h-9 w-full rounded-xl border border-[#E8DCC3] bg-[#FFFEF8] p-2.5 flex items-center justify-between">
          <div className="h-3.5 w-52 rounded khata-skeleton" />
          <div className="h-3.5 w-24 rounded khata-skeleton" />
        </div>
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="rounded-2xl border border-[#E8DCC3] bg-[#FFFEF8] p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2">
                <div className="h-4 w-32 rounded khata-skeleton" />
                <div className="h-3 w-44 rounded khata-skeleton" />
              </div>
              <div className="h-5 w-20 rounded khata-skeleton" />
            </div>
            <div className="h-9 w-full rounded-xl khata-skeleton" />
          </div>
        ))}
      </div>
    );
  }

  const filtered = overdueData.customers.filter((c) => {
    if (bucket === "all") return true;
    return c.agingBucket === bucket;
  });

  const handleCopyReminder = async (customerId: string) => {
    setLoadingId(customerId);
    setErrMsg(null);
    try {
      const res = await draftReminder(customerId, tone);
      const text = res.whatsappMessage;
      setPreviewMap((prev) => ({ ...prev, [customerId]: text }));
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedId(customerId);
      setTimeout(() => {
        setCopiedId((cur) => (cur === customerId ? null : cur));
      }, 2500);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Could not generate reminder.");
    } finally {
      setLoadingId(null);
    }
  };

  const b030 = overdueData.agingBuckets["0-30"] ?? { count: 0, totalBalance: 0 };
  const b3160 = overdueData.agingBuckets["31-60"] ?? { count: 0, totalBalance: 0 };
  const b60plus = overdueData.agingBuckets["60+"] ?? { count: 0, totalBalance: 0 };
  const bucketTotalSum = Math.round((b030.totalBalance + b3160.totalBalance + b60plus.totalBalance) * 100) / 100;
  const isOver30Only = overdueData.minDays > 30;

  const buckets: { key: BucketFilter; label: string; count: number; total: number }[] = [
    {
      key: "all",
      label: isOver30Only ? ">30d only" : "All Overdue",
      count: overdueData.count,
      total: overdueData.totalOverdueAmount,
    },
    {
      key: "0-30",
      label: "0–30d",
      count: b030.count,
      total: b030.totalBalance,
    },
    {
      key: "31-60",
      label: "31–60d",
      count: b3160.count,
      total: b3160.totalBalance,
    },
    {
      key: "60+",
      label: "60+d",
      count: b60plus.count,
      total: b60plus.totalBalance,
    },
  ];

  return (
    <div className="space-y-3.5">
      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
          <span>Purana overdue data dikhaya ja raha hai — {loadError}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg bg-rose-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-800 active:scale-95 transition"
            >
              Retry
            </button>
          )}
        </div>
      )}
      {/* Aging bucket filter pills */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {buckets.map((b) => {
          const active = bucket === b.key;
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => setBucket(b.key)}
              className={`rounded-2xl border p-2.5 text-left transition ${
                active
                  ? "border-[#0F6B4E] bg-[#0F6B4E] text-white shadow-xs"
                  : "border-[#E8DCC3] bg-[#FFFEF8] text-[#2D1F0E] hover:border-[#0F6B4E]/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">{b.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    active ? "bg-white/20 text-white" : "bg-[#FDF6E9] text-[#44403C]"
                  }`}
                >
                  {b.count}
                </span>
              </div>
              <div
                className={`mt-1 text-sm font-extrabold tabular-nums ${
                  active ? "text-white" : "text-[#2D1F0E]"
                }`}
              >
                Rs. {b.total.toLocaleString("en-PK")}
              </div>
            </button>
          );
        })}
      </div>

      {/* Bucket Reconciliation Summary */}
      <div
        data-testid="aging-reconciliation"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E8DCC3] bg-[#FFFEF8] px-3.5 py-2 text-[11px] text-[#44403C]"
      >
        <span className="tabular-nums">
          {isOver30Only ? (
            <>
              <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900 mr-1.5">
                &gt;30d only
              </span>
              Total:{" "}
              <strong className="text-slate-900">
                Rs. {overdueData.totalOverdueAmount.toLocaleString("en-PK")}
              </strong>
            </>
          ) : (
            <>
              0–30d + 31–60d + 60+d ={" "}
              <strong className="text-slate-900">
                Rs. {bucketTotalSum.toLocaleString("en-PK")}
              </strong>{" "}
              / Total Overdue:{" "}
              <strong className="text-slate-900">
                Rs. {overdueData.totalOverdueAmount.toLocaleString("en-PK")}
              </strong>
            </>
          )}
        </span>
        <span className="tabular-nums">
          {b030.count + b3160.count + b60plus.count} of {overdueData.count} overdue accounts
        </span>
      </div>

      {/* Tone selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5">
        <span className="text-xs font-semibold text-slate-700">
          WhatsApp Reminder Tone:
        </span>
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: "polite", label: "Polite (Naram)" },
              { id: "firm", label: "Firm (Sakht)" },
              { id: "urdu", label: "Urdu Script" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTone(t.id)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                tone === t.id
                  ? "bg-emerald-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {errMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errMsg}
        </div>
      )}

      {/* Overdue customer list */}
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            Is aging bucket mein koi overdue khata nahi hai.
          </div>
        ) : (
          filtered.map((cust) => {
            const isSevere = cust.daysOverdue > 60;
            const isMedium = cust.daysOverdue > 30 && cust.daysOverdue <= 60;
            const isCopied = copiedId === cust.id;
            const isLoading = loadingId === cust.id;
            const preview = previewMap[cust.id];

            return (
              <div
                key={cust.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-slate-900">{cust.name}</h4>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          isSevere
                            ? "bg-rose-100 text-rose-800"
                            : isMedium
                            ? "bg-amber-100 text-amber-800"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {cust.daysOverdue} din overdue
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {cust.area}
                      {cust.phone ? (
                        <>
                          {" · "}
                          <span className="font-mono ltr-isolate">{maskPhone(cust.phone)}</span>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-extrabold text-rose-700 tabular-nums">
                      Rs. {cust.currentBalance.toLocaleString("en-PK")}
                    </div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                      Bucket {cust.agingBucket}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => handleCopyReminder(cust.id)}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                      isCopied
                        ? "bg-emerald-600 text-white"
                        : "bg-[#25D366]/15 text-emerald-950 border border-[#25D366]/40 hover:bg-[#25D366]/25"
                    }`}
                  >
                    {isLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : isCopied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {isCopied ? "WhatsApp Reminder Copied!" : "Copy WhatsApp Reminder"}
                  </button>

                  {preview && cust.phone && (
                    <a
                      href={`https://wa.me/${cust.phone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(
                        preview
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                      Open WA
                    </a>
                  )}
                </div>

                {preview && (
                  <div
                    lang={/[\u0600-\u06FF]/.test(preview) ? "ur" : undefined}
                    className={`rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 text-slate-800 ${
                      /[\u0600-\u06FF]/.test(preview)
                        ? "urdu-nastaliq text-sm"
                        : "text-xs leading-relaxed"
                    }`}
                  >
                    {preview}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
