"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RotateCcw,
} from "lucide-react";
import {
  checkShopExists,
  getBackupCopied,
  getShopId,
  isValidShopUuid,
  markBackupCopied,
  setShopId,
} from "@/lib/api";
import { exportRoznamchaCsv } from "@/lib/format";
import type { LedgerFeedTransaction } from "@/lib/types";

interface DukaanBackupCardProps {
  transactions: LedgerFeedTransaction[];
}

function maskShopCode(code: string): string {
  const s = code.trim();
  if (s.length <= 10) return "••••••••";
  return `${s.slice(0, 4)}••••-••••-${s.slice(-4)}`;
}

export default function DukaanBackupCard({ transactions }: DukaanBackupCardProps) {
  const [shopId, setLocalShopId] = useState<string>("");
  const [revealCode, setRevealCode] = useState(false);
  const [backupCopied, setBackupCopied] = useState(true);
  const [copySuccessMsg, setCopySuccessMsg] = useState<string | null>(null);

  const [restoreInput, setRestoreInput] = useState("");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const cancelRestoreRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setLocalShopId(getShopId());
      setBackupCopied(getBackupCopied());
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!confirmOpen) return;
    const timer = setTimeout(() => {
      cancelRestoreRef.current?.focus();
    }, 10);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !restoring) {
        e.preventDefault();
        setConfirmOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [confirmOpen, restoring]);

  const handleCopyCode = async () => {
    const fullCode = shopId || getShopId();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullCode);
      } else {
        const ta = document.createElement("textarea");
        ta.value = fullCode;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
    } catch {
      // fallback: still mark copied if user interacted
    }
    markBackupCopied();
    setBackupCopied(true);
    setCopySuccessMsg(
      "Copy ho gaya — code kisi safe jagah likh lein / WhatsApp pe khud ko bhej lein"
    );
  };

  const handleRequestRestore = () => {
    setRestoreError(null);
    const trimmed = restoreInput.trim();
    if (!isValidShopUuid(trimmed)) {
      setRestoreError("Ye code sahi nahi lag raha — poora code paste karein");
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmRestore = async () => {
    const candidate = restoreInput.trim();
    if (!isValidShopUuid(candidate)) {
      setConfirmOpen(false);
      setRestoreError("Ye code sahi nahi lag raha — poora code paste karein");
      return;
    }
    setRestoring(true);
    setRestoreError(null);
    try {
      const check = await checkShopExists(candidate);
      if (!check.exists) {
        setConfirmOpen(false);
        setRestoreError(
          "Ye code kisi dukaan se match nahi karta — code dobara check karein"
        );
        return;
      }
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem("khata_restored_notice", "1");
      }
      setShopId(candidate);
      window.location.reload();
    } catch (err) {
      setConfirmOpen(false);
      setRestoreError(
        err instanceof Error
          ? `Dukaan check nahi ho saki: ${err.message}`
          : "Network masla — aapki mojooda dukaan mehfooz hai."
      );
    } finally {
      setRestoring(false);
    }
  };

  return (
    <section
      data-testid="dukaan-backup-card"
      className="rounded-2xl border border-[#E8DCC3] bg-[#FFFEF8] p-4 shadow-2xs space-y-4"
    >
      {/* Header */}
      <div className="flex items-start gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0A513B] text-white">
          <KeyRound className="h-4 w-4" />
        </div>
        <div className="min-w-0 space-y-1">
          <h2 className="text-sm sm:text-base font-extrabold text-[#2D1F0E]">
            Dukaan Backup — Apni dukaan sambhal ke rakhein
          </h2>
          <p className="text-xs leading-relaxed text-[#44403C]">
            Ye code aapki dukaan ki chabi hai. Browser ya phone badla to ye code daal ke dukaan wapas milegi. Code kisi ko mat dein — jiske paas code hai, uske paas aapka khata hai.
          </p>
        </div>
      </div>

      {/* Gentle non-blocking reminder if never copied */}
      {!backupCopied && (
        <div
          data-testid="backup-amber-reminder"
          className="flex items-center gap-2 rounded-xl border border-[#D97706]/40 bg-[#FEF3C7] px-3 py-2 text-xs font-bold text-[#2D1F0E]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
          <span>Backup abhi tak nahi liya — Code Copy Karein</span>
        </div>
      )}

      {/* Shop Code Display + Actions */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E8DCC3] bg-[#FDF6E9] px-3 py-2">
          <code
            data-testid="shop-code-display"
            className="min-w-0 truncate font-mono text-xs font-bold text-[#2D1F0E] select-all"
          >
            {shopId ? (revealCode ? shopId : maskShopCode(shopId)) : "••••••••-••••-••••"}
          </code>
          <button
            type="button"
            onClick={() => setRevealCode((v) => !v)}
            data-testid="toggle-reveal-code"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E8DCC3] bg-[#FFFEF8] px-2.5 py-1.5 text-[11px] font-bold text-[#2D1F0E] hover:bg-[#F5EBDC]"
          >
            {revealCode ? (
              <>
                <EyeOff className="h-3.5 w-3.5" />
                Chhupayein
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" />
                Poora dekhein
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            data-testid="copy-shop-code-btn"
            onClick={handleCopyCode}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0A513B] px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white hover:bg-[#0F6B4E] active:scale-95 transition"
          >
            <Copy className="h-4 w-4 shrink-0" />
            Code Copy Karein
          </button>

          <button
            type="button"
            data-testid="backup-csv-btn"
            onClick={() => exportRoznamchaCsv(transactions)}
            disabled={transactions.length === 0}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-[#0A513B] bg-[#FFFEF8] px-4 py-2.5 text-xs sm:text-sm font-extrabold text-[#0A513B] hover:bg-[#FDF6E9] active:scale-95 transition disabled:opacity-50"
          >
            <Download className="h-4 w-4 shrink-0" />
            Backup Download Karein (CSV)
          </button>
        </div>

        {copySuccessMsg && (
          <div
            data-testid="copy-code-success"
            className="flex items-start gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-950"
          >
            <Check className="h-4 w-4 shrink-0 text-[#15803D] mt-0.5" />
            <span>{copySuccessMsg}</span>
          </div>
        )}
      </div>

      {/* Restore Section */}
      <div className="border-t border-[#E8DCC3] pt-3.5 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[#2D1F0E]">
          <RotateCcw className="h-3.5 w-3.5 text-[#0F6B4E]" />
          Dukaan Wapas Lao
        </div>
        <label
          htmlFor="restore-shop-code-input"
          className="block text-xs font-semibold text-[#44403C]"
        >
          Dukaan Code yahan paste karein
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="restore-shop-code-input"
            data-testid="restore-shop-input"
            type="text"
            value={restoreInput}
            onChange={(e) => {
              setRestoreInput(e.target.value);
              if (restoreError) setRestoreError(null);
            }}
            placeholder="e.g. 8f3a1c2d-..."
            className="min-h-[48px] flex-1 rounded-xl border border-[#E8DCC3] bg-[#FDF6E9] px-3 py-2 font-mono text-xs text-[#2D1F0E] placeholder:text-[#78716C] focus:border-[#0F6B4E] focus:outline-none"
          />
          <button
            type="button"
            data-testid="restore-shop-btn"
            onClick={handleRequestRestore}
            className="min-h-[48px] inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0F6B4E] px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white hover:bg-[#0A513B] active:scale-95 transition"
          >
            <RotateCcw className="h-4 w-4 shrink-0" />
            Dukaan Load Karein
          </button>
        </div>

        {restoreError && (
          <div
            data-testid="restore-error-msg"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#DC2626]"
          >
            {restoreError}
          </div>
        )}
      </div>

      {/* Restore Confirmation Dialog */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[1px] p-3 sm:p-4"
          onClick={() => {
            if (!restoring) setConfirmOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="restore-confirm-dialog"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border-2 border-[#0A513B] bg-[#FFFEF8] p-4 sm:p-5 shadow-2xl space-y-4 mb-2 sm:mb-0"
          >
            <div className="space-y-1.5">
              <h3 className="text-base font-extrabold text-[#2D1F0E]">
                Dukaan Load Karein?
              </h3>
              <p className="text-sm leading-relaxed text-[#44403C]">
                Ye dukaan load hogi: is browser mein ab ye dukaan dikhegi. Pehle apni current dukaan ka CSV backup le lein, phir aage barhein.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <button
                ref={cancelRestoreRef}
                type="button"
                disabled={restoring}
                onClick={() => setConfirmOpen(false)}
                data-testid="restore-confirm-cancel"
                className="min-h-[48px] flex-1 rounded-xl border-2 border-[#E8DCC3] bg-[#FDF6E9] px-4 py-2.5 text-xs sm:text-sm font-bold text-[#2D1F0E] hover:bg-[#F5EBDC] active:scale-95 transition disabled:opacity-50"
              >
                Pehle Backup Lein / Cancel
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={handleConfirmRestore}
                data-testid="restore-confirm-submit"
                className="min-h-[48px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0A513B] px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white hover:bg-[#0F6B4E] active:scale-95 transition disabled:opacity-70"
              >
                {restoring ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Check ho raha hai…
                  </>
                ) : (
                  "Haan, Dukaan Load Karein"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
