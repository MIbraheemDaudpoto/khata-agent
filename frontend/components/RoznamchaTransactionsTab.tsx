"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Download,
  Loader2,
  Pencil,
  Receipt,
  Trash2,
  X,
} from "lucide-react";
import DeleteConfirmDialog from "@/components/DeleteConfirmDialog";
import { deleteExpense, deleteTransaction, updateTransaction } from "@/lib/api";
import { exportRoznamchaCsv, formatPktDateTime } from "@/lib/format";
import type { LedgerFeedTransaction } from "@/lib/types";

interface RoznamchaTransactionsTabProps {
  transactions: LedgerFeedTransaction[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  highlightedId?: string | null;
  highlightedIds?: string[];
  onMutated: (txId?: string) => Promise<void> | void;
  onDeletedToast?: (message: string) => void;
}

type FeedFilter = "all" | "udhaar" | "payment" | "expense";

export default function RoznamchaTransactionsTab({
  transactions,
  loading = false,
  error: loadError = null,
  onRetry,
  highlightedId,
  highlightedIds = [],
  onMutated,
  onDeletedToast,
}: RoznamchaTransactionsTabProps) {
  const highlightedRowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (highlightedRowRef.current) {
      highlightedRowRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [highlightedId, highlightedIds]);
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LedgerFeedTransaction | null>(null);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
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
    exportRoznamchaCsv(filtered);
  };

  const handleDelete = async (tx: LedgerFeedTransaction) => {
    setBusyId(tx.txId);
    setDeleteErr(null);
    setError(null);
    try {
      if (tx.type === "expense") {
        await deleteExpense(tx.txId);
      } else {
        await deleteTransaction(tx.txId, tx.customer_id || undefined);
      }
      setDeleteTarget(null);
      await onMutated();
      const labelName = tx.customer_name || (tx.type === "expense" ? "Shop Kharch" : "Shop");
      onDeletedToast?.(
        `Delete ho gaya — ${labelName}, Rs. ${Number(tx.amount || 0).toLocaleString("en-PK")}`
      );
    } catch (err) {
      setDeleteErr(err instanceof Error ? err.message : "Delete failed.");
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

  if (loading && transactions.length === 0) {
    return (
      <div data-testid="roznamcha-skeletons" className="space-y-3" aria-label="Loading roznamcha">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5 rounded-xl border border-[#E8DCC3] bg-[#FFFEF8] p-1.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-6 w-16 rounded-lg khata-skeleton" />
            ))}
          </div>
          <div className="h-8 w-24 rounded-xl khata-skeleton" />
        </div>
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="rounded-2xl border border-[#E8DCC3] bg-[#FFFEF8] p-3.5 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2 flex-1">
                <div className="flex items-center gap-2">
                  <div className="h-4 w-14 rounded-full khata-skeleton" />
                  <div className="h-4 w-28 rounded khata-skeleton" />
                </div>
                <div className="h-4 w-48 rounded khata-skeleton" />
                <div className="h-3 w-36 rounded khata-skeleton" />
              </div>
              <div className="space-y-2 text-right">
                <div className="h-5 w-20 rounded khata-skeleton ml-auto" />
                <div className="h-6 w-14 rounded khata-skeleton ml-auto" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (loadError && transactions.length === 0) {
    return (
      <div
        data-testid="roznamcha-error-empty"
        className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3"
      >
        <div className="text-sm font-bold text-rose-900">Roznamcha load nahi ho saka</div>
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

  return (
    <div className="space-y-3">
      {loadError && transactions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
          <span>Purana data dikhaya ja raha hai — {loadError}</span>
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
      {/* Filter + CSV Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[#E8DCC3] bg-[#FFFEF8] p-1">
          {filterPills.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setFilter(p.key)}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                filter === p.key
                  ? "bg-[#0F6B4E] text-white"
                  : "text-[#44403C] hover:bg-[#FDF6E9] hover:text-[#2D1F0E]"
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
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8DCC3] bg-[#FFFEF8] px-3 py-1.5 text-xs font-bold text-[#2D1F0E] hover:bg-[#FDF6E9] disabled:opacity-50"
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

      {transactions.length === 0 ? (
        <div
          data-testid="roznamcha-first-use-empty"
          className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-6 text-center space-y-2"
        >
          <Receipt className="h-6 w-6 text-[#0F6B4E] mx-auto" />
          <div className="text-sm font-bold text-emerald-950">Abhi roznamcha mein koi entry nahi hai</div>
          <p className="text-xs text-emerald-800">
            Voice ya text se pehla udhaar, wasooli, ya kharch likhwayein.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div
          data-testid="roznamcha-filter-empty"
          className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2.5"
        >
          <Receipt className="h-6 w-6 text-slate-400 mx-auto" />
          <div className="text-sm font-bold text-slate-800">Is filter mein koi entry nahi mili</div>
          <p className="text-xs text-slate-500">
            Doosra filter dekhein ya sab entries dekhne ke liye filter clear karein.
          </p>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 active:scale-95 transition"
          >
            Sab Entries Dikhaein
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((tx) => {
            const isPayment = tx.type === "payment";
            const isExpense = tx.type === "expense";
            const isHighlighted =
              highlightedId === tx.txId || highlightedIds.includes(tx.txId);
            const isEditing = editingId === tx.txId;
            const isBusy = busyId === tx.txId;

            return (
              <div
                key={`${tx.txId}-${tx.customer_id || "shop"}`}
                ref={isHighlighted ? highlightedRowRef : undefined}
                data-highlighted={isHighlighted ? "true" : undefined}
                className={`rounded-2xl border p-3.5 shadow-2xs transition-all duration-500 ${
                  isHighlighted
                    ? "border-emerald-500 bg-emerald-50/90 ring-2 ring-emerald-400/70"
                    : "border-[#E8DCC3] bg-[#FFFEF8]"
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
                      <span className="text-xs font-bold text-[#2D1F0E] truncate">
                        {tx.customer_name || "Shop"}
                      </span>
                      {tx.area && (
                        <span className="text-[11px] text-[#44403C]">({tx.area})</span>
                      )}
                    </div>
                    <div className="text-sm font-medium text-[#2D1F0E] break-words">
                      {tx.items}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#44403C] tabular-nums">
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
                            setDeleteTarget(null);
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
                          setDeleteErr(null);
                          setDeleteTarget(tx);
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

      <DeleteConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete karein?"
        entrySummary={
          deleteTarget
            ? `${
                deleteTarget.customer_name ||
                (deleteTarget.type === "expense" ? "Shop Kharch" : "Shop")
              } — Rs. ${Number(deleteTarget.amount || 0).toLocaleString("en-PK")} ${
                deleteTarget.type === "payment"
                  ? "wasooli"
                  : deleteTarget.type === "expense"
                  ? "kharch"
                  : "udhaar"
              }${deleteTarget.items ? ` (${deleteTarget.items})` : ""}, ${formatPktDateTime(
                deleteTarget.timestamp || deleteTarget.date
              )}`
            : ""
        }
        deleting={Boolean(deleteTarget && busyId === deleteTarget.txId)}
        error={deleteErr}
        onCancel={() => {
          if (!busyId) {
            setDeleteTarget(null);
            setDeleteErr(null);
          }
        }}
        onConfirm={() => {
          if (deleteTarget) return handleDelete(deleteTarget);
        }}
      />
    </div>
  );
}
