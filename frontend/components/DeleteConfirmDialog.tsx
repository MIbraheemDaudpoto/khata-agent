"use client";

import React, { useEffect, useRef } from "react";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";

interface DeleteConfirmDialogProps {
  open: boolean;
  title?: string;
  entrySummary: string;
  deleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

/**
 * Confirmation dialog for destructive deletes (customers, transactions, expenses).
 * Places [Cancel] as default focus and keeps both >=48px buttons in the bottom thumb zone.
 */
export default function DeleteConfirmDialog({
  open,
  title = "Delete karein?",
  entrySummary,
  deleting,
  error,
  onCancel,
  onConfirm,
}: DeleteConfirmDialogProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      cancelBtnRef.current?.focus();
    }, 10);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deleting) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, deleting, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[1px] p-3 sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (!deleting) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-confirm-title"
        data-testid="delete-confirm-dialog"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border-2 border-[#DC2626]/40 bg-[#FFFEF8] p-4 sm:p-5 shadow-2xl space-y-4 mb-2 sm:mb-0"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <h2
              id="delete-confirm-title"
              className="text-base font-extrabold text-[#2D1F0E]"
            >
              {title}
            </h2>
            <p
              data-testid="delete-confirm-entry"
              className="text-sm font-semibold text-[#2D1F0E] break-words tabular-nums"
            >
              {entrySummary}?
            </p>
            <p className="text-xs text-[#44403C]">
              Ye entry khata se hat jayegi aur totals foran update ho jayenge.
            </p>
          </div>
        </div>

        {error && (
          <div
            data-testid="delete-confirm-error"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
          >
            Delete nahi ho saka: {error}. Dobara koshish karein ya Cancel karein.
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            ref={cancelBtnRef}
            type="button"
            disabled={deleting}
            onClick={onCancel}
            data-testid="delete-confirm-cancel"
            className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl border-2 border-[#E8DCC3] bg-[#FDF6E9] px-4 py-2.5 text-sm font-bold text-[#2D1F0E] hover:bg-[#F5EBDC] active:scale-95 transition disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            data-testid="delete-confirm-submit"
            className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-rose-700 active:scale-95 transition disabled:opacity-70"
          >
            {deleting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Delete ho raha hai…
              </>
            ) : (
              <>
                <Trash2 className="h-4 w-4" />
                Delete
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
