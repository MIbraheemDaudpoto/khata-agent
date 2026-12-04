"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  MapPin,
  MessageCircle,
  Phone,
  Receipt,
  X,
} from "lucide-react";
import {
  buildShareableMonthlyStatementText,
  computeMonthlyStatement,
  computeRunningHistoryRows,
  formatMonthYearLabel,
  getCurrentPktMonthKey,
  maskPhone,
  shiftMonthKey,
  toWhatsAppDigits,
  type HistoryTransactionRow,
} from "@/lib/format";
import type { Customer } from "@/lib/types";

interface CustomerHistoryModalProps {
  customer: Customer | null;
  onClose: () => void;
  onAskBalance: (customer: Customer) => void;
}

function HistoryRowCard({
  row,
  testId = "history-row",
}: {
  row: HistoryTransactionRow;
  testId?: string;
}) {
  const isPayment = row.tx.type === "payment";
  const isExpense = row.tx.type === "expense";

  return (
    <div
      data-testid={testId}
      className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                isPayment
                  ? "bg-emerald-100 text-emerald-900"
                  : isExpense
                  ? "bg-sky-100 text-sky-900"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              {row.tx.type}
            </span>
            <span className="text-[11px] font-medium text-slate-500 tabular-nums">
              {row.formattedTime}
            </span>
          </div>
          <div className="text-sm font-bold text-slate-900 break-words">
            {row.tx.items || "Khata Entry"}
          </div>
        </div>

        <div
          className={`text-base font-extrabold shrink-0 tabular-nums ${
            isPayment ? "text-emerald-700" : "text-amber-800"
          }`}
        >
          {isPayment ? "−" : "+"} Rs. {row.tx.amount.toLocaleString("en-PK")}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs text-slate-600">
        <span className="font-semibold text-slate-800 tabular-nums">
          Rs. {row.oldBalance.toLocaleString("en-PK")} &rarr; Rs.{" "}
          {row.newBalance.toLocaleString("en-PK")}
        </span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
          <span>
            Source: <strong className="text-slate-700">{row.sourceLabel}</strong>
          </span>
          <span className="font-mono">
            Receipt: <strong className="text-slate-700">{row.tx.txId}</strong>
          </span>
        </div>
      </div>
    </div>
  );
}

function CustomerHistoryModalContent({
  customer,
  onClose,
  onAskBalance,
}: {
  customer: Customer;
  onClose: () => void;
  onAskBalance: (customer: Customer) => void;
}) {
  const [activeTab, setActiveTab] = useState<"history" | "statement">("history");
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentPktMonthKey());
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  const rows = useMemo(
    () => computeRunningHistoryRows(customer.transactions || [], customer.currentBalance),
    [customer]
  );

  const statement = useMemo(
    () =>
      computeMonthlyStatement(
        customer.transactions || [],
        customer.currentBalance,
        selectedMonth
      ),
    [customer, selectedMonth]
  );

  const shareText = useMemo(
    () => buildShareableMonthlyStatementText(customer, statement),
    [customer, statement]
  );

  const waDigits = toWhatsAppDigits(customer.phone);

  const handleCopyStatement = async (fallbackNotice?: string) => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopiedNotice(fallbackNotice || "Copy ho gaya!");
      window.setTimeout(() => setCopiedNotice(null), 2500);
    } catch {
      setCopiedNotice("Clipboard access nahi mila — text neeche se copy karein.");
      window.setTimeout(() => setCopiedNotice(null), 3000);
    }
  };

  return (
    <div
      data-testid="customer-history-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-stretch justify-center bg-slate-950/50 p-0 backdrop-blur-xs"
    >
      <div className="flex w-full sm:h-full sm:w-full flex-col rounded-t-3xl sm:rounded-none bg-[#FDF6E9] sm:bg-[#FFFEF8] shadow-2xl border-t sm:border-0 border-[#E8DCC3] max-h-[92vh] sm:max-h-none overflow-hidden">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-4 sm:px-6 py-3.5">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                aria-label="Wapas khate par jayein"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-950 truncate">
                  {customer.name} — Khata History
                </h2>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3 text-slate-400" />
                    {customer.area}
                  </span>
                  {customer.phone && (
                    <span className="inline-flex items-center gap-1 font-mono ltr-isolate">
                      <Phone className="h-3 w-3 text-slate-400" />
                      {maskPhone(customer.phone)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
            >
              <X className="h-4 w-4" />
              Band Karein
            </button>
          </div>
        </div>

        {/* Summary Banner + Mode Tabs */}
        <div className="border-b border-[#E8DCC3] bg-[#FFFEF8] px-4 sm:px-6 py-3">
          <div className="mx-auto max-w-2xl space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Mojooda Baqaya
                </div>
                <div className="text-xl font-black text-slate-950 tabular-nums">
                  Rs. {customer.currentBalance.toLocaleString("en-PK")}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] font-medium text-slate-500 tabular-nums">
                  Credit Limit: Rs. {customer.creditLimit.toLocaleString("en-PK")}
                </div>
                <div className="text-xs font-semibold text-slate-600 tabular-nums">
                  {rows.length} {rows.length === 1 ? "entry" : "entries"}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-200/70 p-1">
              <button
                type="button"
                data-testid="customer-history-tab"
                onClick={() => setActiveTab("history")}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  activeTab === "history"
                    ? "bg-white text-slate-950 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Khata History
              </button>
              <button
                type="button"
                data-testid="monthly-statement-tab"
                onClick={() => setActiveTab("statement")}
                className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  activeTab === "statement"
                    ? "bg-[#0F6B4E] text-white shadow-2xs"
                    : "text-slate-700 hover:text-slate-950"
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                Mahina ka Hisaab
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
          <div className="mx-auto max-w-2xl space-y-3">
            {activeTab === "history" ? (
              rows.length === 0 ? (
                <div
                  data-testid="customer-history-empty"
                  className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-2"
                >
                  <Receipt className="mx-auto h-7 w-7 text-slate-400" />
                  <div className="text-sm font-bold text-slate-800">Abhi tak koi entry nahi.</div>
                  <p className="text-xs text-slate-500">
                    Is customer ka pehla udhaar ya wasooli darj karne par tafseel yahan nazar aayegi.
                  </p>
                </div>
              ) : (
                rows.map((row) => <HistoryRowCard key={row.tx.txId} row={row} testId="history-row" />)
              )
            ) : (
              <div data-testid="monthly-statement-view" className="space-y-3">
                {/* Month Picker */}
                <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">Mahina chunein</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="stmt-prev-month"
                        aria-label="Pichla mahina"
                        onClick={() => setSelectedMonth((m) => shiftMonthKey(m, -1))}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <input
                        type="month"
                        data-testid="stmt-month-input"
                        value={statement.monthKey}
                        onChange={(e) => {
                          if (e.target.value) setSelectedMonth(e.target.value);
                        }}
                        className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-900 tabular-nums focus:border-[#0F6B4E] focus:bg-white focus:outline-none"
                      />
                      <button
                        type="button"
                        data-testid="stmt-next-month"
                        aria-label="Agla mahina"
                        onClick={() => setSelectedMonth((m) => shiftMonthKey(m, 1))}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {statement.availableMonths.length > 1 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {statement.availableMonths.slice(0, 6).map((mk) => (
                        <button
                          key={mk}
                          type="button"
                          onClick={() => setSelectedMonth(mk)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                            mk === statement.monthKey
                              ? "bg-[#0F6B4E] text-white"
                              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                          }`}
                        >
                          {formatMonthYearLabel(mk)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Statement Summary Card (5.3 parcha style) */}
                <div className="rounded-2xl border-2 border-emerald-700/35 bg-white p-4 shadow-2xs space-y-3">
                  <div className="text-center border-b border-dashed border-slate-300 pb-2.5">
                    <div className="urdu-nastaliq text-sm font-bold text-emerald-950" dir="rtl" lang="ur">
                      بسم اللہ کریانہ اسٹور — ماہانہ حساب
                    </div>
                    <div className="text-xs font-extrabold text-slate-900 mt-0.5">
                      Mahina ka hisaab — {statement.monthLabel}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Customer: {customer.name}
                      {customer.area ? ` (${customer.area})` : ""}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                      <div className="text-[11px] font-medium text-slate-500">Opening Baqaya</div>
                      <div
                        data-testid="stmt-opening"
                        className="text-sm font-extrabold text-slate-900 tabular-nums"
                      >
                        Rs. {statement.openingBalance.toLocaleString("en-PK")}
                      </div>
                    </div>

                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5">
                      <div className="text-[11px] font-medium text-amber-800">Is Mahine ka Udhaar</div>
                      <div
                        data-testid="stmt-udhaar"
                        className="text-sm font-extrabold text-amber-900 tabular-nums"
                      >
                        + Rs. {statement.totalUdhaar.toLocaleString("en-PK")}
                      </div>
                    </div>

                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5">
                      <div className="text-[11px] font-medium text-emerald-800">Is Mahine ki Wasooli</div>
                      <div
                        data-testid="stmt-payments"
                        className="text-sm font-extrabold text-emerald-900 tabular-nums"
                      >
                        − Rs. {statement.totalPayments.toLocaleString("en-PK")}
                      </div>
                    </div>

                    <div className="rounded-xl border border-emerald-700/30 bg-emerald-50 p-2.5">
                      <div className="text-[11px] font-medium text-emerald-900">Closing Baqaya</div>
                      <div
                        data-testid="stmt-closing"
                        className="text-sm font-black text-emerald-950 tabular-nums"
                      >
                        Rs. {statement.closingBalance.toLocaleString("en-PK")}
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-500 text-center tabular-nums">
                    Opening ({statement.openingBalance.toLocaleString("en-PK")}) + Udhaar (
                    {statement.totalUdhaar.toLocaleString("en-PK")}) − Wasooli (
                    {statement.totalPayments.toLocaleString("en-PK")}) ={" "}
                    <strong className="text-slate-800">
                      Rs. {statement.closingBalance.toLocaleString("en-PK")}
                    </strong>
                  </div>

                  {/* Share Actions matching 5.3 */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {waDigits ? (
                      <a
                        data-testid="stmt-whatsapp-share-link"
                        href={`https://wa.me/${waDigits}?text=${encodeURIComponent(shareText)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2.5 text-xs font-extrabold text-slate-950 shadow-2xs hover:bg-[#1EBE5D] active:scale-95 transition"
                      >
                        <MessageCircle className="h-4 w-4" />
                        WhatsApp par bhejo
                      </a>
                    ) : (
                      <button
                        type="button"
                        data-testid="stmt-whatsapp-share-fallback"
                        onClick={() =>
                          handleCopyStatement("Phone nahi — statement copy ho gaya, WhatsApp par paste karein")
                        }
                        className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#25D366]/20 border border-[#25D366]/50 px-4 py-2.5 text-xs font-extrabold text-emerald-950 hover:bg-[#25D366]/30 active:scale-95 transition"
                      >
                        <MessageCircle className="h-4 w-4 text-emerald-700" />
                        WhatsApp par bhejo
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid="stmt-copy-button"
                      onClick={() => handleCopyStatement()}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-700/30 bg-white px-4 py-2.5 text-xs font-bold text-emerald-950 hover:bg-emerald-50 active:scale-95 transition"
                    >
                      {copiedNotice ? (
                        <Check className="h-4 w-4 text-emerald-700" />
                      ) : (
                        <Copy className="h-4 w-4 text-emerald-700" />
                      )}
                      {copiedNotice ? "Copy ho gaya!" : "Copy karein"}
                    </button>
                  </div>

                  {copiedNotice && (
                    <div className="text-[11px] font-semibold text-emerald-800 text-center">
                      {copiedNotice}
                    </div>
                  )}
                </div>

                {/* Itemised list for the selected month */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700 px-0.5">
                    <span>{statement.monthLabel} ki Entries</span>
                    <span className="tabular-nums text-slate-500">
                      {statement.rows.length} {statement.rows.length === 1 ? "entry" : "entries"}
                    </span>
                  </div>

                  {statement.rows.length === 0 ? (
                    <div
                      data-testid="monthly-statement-empty"
                      className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-1.5"
                    >
                      <Receipt className="mx-auto h-6 w-6 text-slate-400" />
                      <div className="text-sm font-bold text-slate-800">
                        Is mahine mein koi entry nahi.
                      </div>
                      <p className="text-xs text-slate-500">
                        Upar mahina badal kar pichle mahino ka hisaab dekh sakte hain.
                      </p>
                    </div>
                  ) : (
                    statement.rows.map((row) => (
                      <HistoryRowCard key={row.tx.txId} row={row} testId="stmt-row" />
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer Actions */}
        <div className="border-t border-slate-200 bg-white px-4 sm:px-6 py-3">
          <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onAskBalance(customer);
              }}
              className="flex-1 min-h-[44px] rounded-xl border border-emerald-800/20 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-950 hover:bg-emerald-100"
            >
              AI Munshi se Poochein
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] rounded-xl bg-[#0F6B4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B553D]"
            >
              Wapas Khate Par Jayein
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CustomerHistoryModal({
  customer,
  onClose,
  onAskBalance,
}: CustomerHistoryModalProps) {
  if (!customer) return null;
  return (
    <CustomerHistoryModalContent
      key={customer.id}
      customer={customer}
      onClose={onClose}
      onAskBalance={onAskBalance}
    />
  );
}
