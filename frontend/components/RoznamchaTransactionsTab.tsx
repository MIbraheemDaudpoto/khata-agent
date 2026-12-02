"use client";

import React, { useMemo, useState } from "react";
import {
  Check,
  Download,
  Loader2,
  Pencil,
  Receipt,
  Trash2,
  X,
} from "lucide-react";
import { deleteExpense, deleteTransaction, updateTransaction } from "@/lib/api";
import { formatPktDateTime } from "@/lib/format";
import type { LedgerFeedTransaction } from "@/lib/types";

interface RoznamchaTransactionsTabProps {
  transactions: LedgerFeedTransaction[];
  highlightedId?: string | null;
  onMutated: (txId?: string) => Promise<void> | void;
}

type FeedFilter = "all" | "udhaar" | "payment" | "expense";

function escapeCsv(value: unknown): string {
  const s = String(value ?? "");
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function RoznamchaTransactionsTab({
  transactions,
  highlightedId,
  onMutated,
}: RoznamchaTransactionsTabProps) {
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editItems, setEditItems] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === "all") return transactions;
    return transactions.filter((t) => t.type === filter);
  }, [transactions, filter]);

  const counts = useMemo(() => {
    let udhaar = 0;
    let payment = 0;
    let expense = 0;
    for (const t of transactions) {
      if (t.type === "udhaar") udhaar += 1;
      else if (t.type === "payment") payment += 1;
      else if (t.type === "expense") expense += 1;
    }
    return { all: transactions.length, udhaar, payment, expense };
  }, [transactions]);

  const handleExportCsv = () => {
    const headers = ["TxId", "Type", "Customer/Account", "Area/Category", "Items/Note", "Amount (PKR)", "Method", "Timestamp"];
    const rows = filtered.map((t) => [
      escapeCsv(t.txId),
      escapeCsv(t.type),
      escapeCsv(t.customer_name || "Shop"),
      escapeCsv(t.area || t.category || ""),
      escapeCsv(t.items),
      escapeCsv(t.amount),
      escapeCsv(t.method || ""),
      escapeCsv(t.timestamp || t.date),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `khata-roznamcha-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDelete = async (tx: LedgerFeedTransaction) => {
    setBusyId(tx.txId);
    setError(null);
    try {
      if (tx.type === "expense") {
        await deleteExpense(tx.txId);
      } else {
        await deleteTransaction(tx.txId, tx.customer_id || undefined);
      }
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (tx: LedgerFeedTransaction) => {
    const parsedAmt = Number(editAmount);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setError("Amount 0 se zyada honi chahiye.");
      return;
    }
    setBusyId(tx.txId);
    setError(null);
    try {
      await updateTransaction(tx.txId, {
        amount: parsedAmt,
        items: editItems.trim() || undefined,
        customer_id: tx.customer_id || undefined,
      });
      setEditingId(null);
      await onMutated(tx.txId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusyId(null);
    }
  };

  const filterPills: { key: FeedFilter; label: string; count: number }[] = [
    { key: "all", label: "All", count: counts.all },
    { key: "udhaar", label: "Udhaar", count: counts.udhaar },
    { key: "payment", label: "Wasooli", count: counts.payment },
    { key: "expense", label: "Kharch", count: counts.expense },
  ];

  return (
    <div className="space-y-3">
      {/* Filter + CSV Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {filterPills.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setFilter(p.key)}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                filter === p.key
                  ? "bg-[#0F6B4E] text-white"
                  : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              {p.label} ({p.count})
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filtered.length === 0}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5 text-emerald-700" />
          CSV Export
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-1.5">
          <Receipt className="h-6 w-6 text-slate-400 mx-auto" />
          <div className="text-sm font-bold text-slate-800">Koi entry nahi mili</div>
          <p className="text-xs text-slate-500">
            Voice ya text se udhaar, wasooli, ya roznamcha kharch likhwayein.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((tx) => {
            const isPayment = tx.type === "payment";
            const isExpense = tx.type === "expense";
            const isHighlighted = highlightedId === tx.txId;
            const isEditing = editingId === tx.txId;
            const isConfirmingDelete = confirmDeleteId === tx.txId;
            const isBusy = busyId === tx.txId;

            return (
              <div
                key={`${tx.txId}-${tx.customer_id || "shop"}`}
                className={`rounded-2xl border p-3.5 shadow-2xs transition-all duration-500 ${
                  isHighlighted
                    ? "border-emerald-500 bg-emerald-50/80 ring-2 ring-emerald-400/70"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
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
                        {tx.type}
                      </span>
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {tx.customer_name || "Shop"}
                      </span>
                      {tx.area && (
                        <span className="text-[11px] text-slate-500">({tx.area})</span>
                      )}
                    </div>
                    <div className="text-sm font-medium text-slate-800 break-words">
                      {tx.items}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                      <span>{formatPktDateTime(tx.timestamp || tx.date)}</span>
                      {tx.method && <span>· {tx.method}</span>}
                      <span className="font-mono">· {tx.txId}</span>
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-1.5">
                    <div
                      className={`text-sm sm:text-base font-extrabold tabular-nums ${
                        isPayment
                          ? "text-emerald-700"
                          : isExpense
                          ? "text-sky-800"
                          : "text-amber-800"
                      }`}
                    >
                      {isPayment ? "−" : "+"} Rs. {Number(tx.amount || 0).toLocaleString("en-PK")}
                    </div>
                    <div className="flex items-center justify-end gap-1">
                      {!isExpense && (
                        <button
                          type="button"
                          title="Edit entry"
                          disabled={isBusy}
                          onClick={() => {
                            setEditAmount(String(tx.amount));
                            setEditItems(tx.items || "");
                            setConfirmDeleteId(null);
                            setEditingId(isEditing ? null : tx.txId);
                            setError(null);
                          }}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Delete entry"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingId(null);
                          setConfirmDeleteId(isConfirmingDelete ? null : tx.txId);
                          setError(null);
                        }}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-1 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {isConfirmingDelete && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs">
                    <span className="font-semibold text-rose-900">
                      Hataein? ({tx.items} — Rs. {Number(tx.amount || 0).toLocaleString("en-PK")})
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          await handleDelete(tx);
                          setConfirmDeleteId(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                        Confirm Delete
                      </button>
                    </div>
                  </div>
                )}

                {isEditing && (
                  <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-2.5 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                          Items / Tafseel
                        </label>
                        <input
                          type="text"
                          value={editItems}
                          onChange={(e) => setEditItems(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6B4E] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                          Amount (Rs.)
                        </label>
                        <input
                          type="number"
                          min={1}
                          step="any"
                          value={editAmount}
                          onChange={(e) => setEditAmount(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6B4E] focus:outline-none"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        <X className="h-3 w-3" /> Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveEdit(tx)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0F6B4E] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0B553D] disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Check className="h-3 w-3" />
                        )}
                        Save
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
