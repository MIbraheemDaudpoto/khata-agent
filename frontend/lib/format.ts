/** Shared display & sanitization helpers for Khata Agent UI. */

import type { ChatTurn, ConfirmedReceipt, Customer, LedgerFeedTransaction, Proposal, Transaction } from "./types";

/** Mask the middle 4 digits of a Pakistani or local phone number for list views. */
export function maskPhone(phone: string | null | undefined): string {
  const raw = (phone || "").trim();
  if (!raw) return "";

  const digits = raw.replace(/\D/g, "");
  // Pakistani E.164 or 03xx numbers: keep country/operator prefix and last 3 digits.
  if (digits.length >= 10) {
    const tail = digits.slice(-3);
    if (digits.startsWith("92") && digits.length >= 12) {
      const op = digits.slice(2, 5);
      return `+92 ${op} ****${tail}`;
    }
    if (digits.startsWith("0") && digits.length >= 11) {
      const op = digits.slice(0, 4);
      return `${op} ****${tail}`;
    }
    return `${digits.slice(0, 3)} ****${tail}`;
  }

  if (raw.length <= 4) return "****";
  return `${raw.slice(0, 2)}****${raw.slice(-2)}`;
}

/** Recursively strip ADK thought signatures from trace args/results before rendering. */
export function stripThoughtSignatures(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripThoughtSignatures(item));
  }
  if (value !== null && typeof value === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (/thought_?signature/i.test(key)) continue;
      cleaned[key] = stripThoughtSignatures(val);
    }
    return cleaned;
  }
  return value;
}

/** Strip inline adk_thought_signature text snippets and <reply>/<spoken>/<heard> + markdown into clean plain text. */
export function stripThoughtSignatureText(text: string | null | undefined): string {
  if (!text) return "";
  return text.replace(/"?adk_thought_signature"?\s*:\s*"[^"]*"\s*,?/gi, "").trim();
}

/** Clean MODEL_REPLY / A2A_REPLY trace text by removing <reply>/<spoken>/<heard> XML tags and Markdown tokens. */
export function cleanTraceReplyText(text: string | null | undefined): string {
  const withoutSig = stripThoughtSignatureText(text);
  if (!withoutSig) return "";

  return withoutSig
    // Strip XML wrapper tags
    .replace(/<\/?(?:reply|spoken|heard)>/gi, "")
    // Convert markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    // Remove heading prefixes (#, ##, ###)
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    // Remove bullet markers (- , * , + ) cleanly
    .replace(/^\s*[-*•+]\s+/gm, "")
    // Remove bold/italic/code wrappers while keeping inner text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    // Normalize excessive blank lines
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Format an ISO timestamp or YYYY-MM-DD string cleanly in Asia/Karachi PKT. */
export function formatPktDateTime(timestamp?: string, dateFallback?: string): string {
  const raw = (timestamp || dateFallback || "").trim();
  if (!raw) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsedDate = new Date(`${raw}T00:00:00+05:00`);
    if (!Number.isNaN(parsedDate.getTime())) {
      return `${parsedDate.toLocaleDateString("en-PK", {
        timeZone: "Asia/Karachi",
        day: "2-digit",
        month: "short",
        year: "numeric",
      })} (PKT)`;
    }
    return raw;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return `${d.toLocaleString("en-PK", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })} PKT`;
}

export interface HistoryTransactionRow {
  tx: Transaction;
  oldBalance: number;
  newBalance: number;
  sourceLabel: string;
  formattedTime: string;
}

/**
 * Sort customer transactions ascending by timestamp, anchor the newest entry's
 * newBalance to currentBalance, and return rows sorted newest-first.
 */
export function computeRunningHistoryRows(
  transactions: Transaction[],
  currentBalance: number
): HistoryTransactionRow[] {
  if (!transactions || transactions.length === 0) return [];

  const withIndex = transactions.map((tx, idx) => {
    const ts = Date.parse(tx.timestamp || tx.date || "");
    return {
      tx,
      idx,
      sortMs: Number.isNaN(ts) ? idx : ts,
    };
  });

  withIndex.sort((a, b) => (a.sortMs !== b.sortMs ? a.sortMs - b.sortMs : a.idx - b.idx));

  let anchor = Math.round(Number(currentBalance || 0) * 100) / 100;
  const rows: HistoryTransactionRow[] = new Array(withIndex.length);

  for (let i = withIndex.length - 1; i >= 0; i -= 1) {
    const { tx } = withIndex[i];
    const amt = Math.round(Number(tx.amount || 0) * 100) / 100;
    const newBalance = anchor;
    const oldBalance =
      tx.type === "payment"
        ? Math.round((newBalance + amt) * 100) / 100
        : Math.round((newBalance - amt) * 100) / 100;
    anchor = oldBalance;

    const rawSource = (tx.source || tx.method || "").trim();
    rows[i] = {
      tx,
      oldBalance,
      newBalance,
      sourceLabel: rawSource || "—",
      formattedTime: formatPktDateTime(tx.timestamp, tx.date),
    };
  }

  return rows.reverse();
}

/**
 * Compute a customer's ledger balance as of the end of `targetDate` (YYYY-MM-DD in PKT)
 * by walking their chronological running-balance rows anchored to currentBalance.
 */
export function computeCustomerBalanceAtDate(
  transactions: Transaction[],
  currentBalance: number,
  targetDate: string
): number {
  const anchored = Math.round(Number(currentBalance || 0) * 100) / 100;
  if (!targetDate) return anchored;

  const ascRows = [...computeRunningHistoryRows(transactions || [], anchored)].reverse();
  if (ascRows.length === 0) {
    return anchored;
  }

  let lastOnOrBefore: HistoryTransactionRow | null = null;
  for (const row of ascRows) {
    const rowDate = row.tx.timestamp
      ? getPktDateKey(row.tx.timestamp)
      : (row.tx.date || "").slice(0, 10);
    if (rowDate && rowDate <= targetDate) {
      lastOnOrBefore = row;
    }
  }

  return lastOnOrBefore ? lastOnOrBefore.newBalance : ascRows[0].oldBalance;
}

/** Normalize customer phone digits for https://wa.me/<digits>; returns empty string if missing. */
export function toWhatsAppDigits(phone: string | null | undefined): string {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0") && digits.length === 11) {
    return `92${digits.slice(1)}`;
  }
  return digits;
}

/** Short human-friendly receipt number derived from stable ledger txId. */
export function toShortReceiptId(txId: string): string {
  const stripped = (txId || "").replace(/^(tx_|seed_|exp_)/i, "").trim();
  return (stripped || txId || "0000").slice(0, 8).toUpperCase();
}

/** Build shareable WhatsApp / clipboard parcha receipt text. */
export function buildShareableReceiptText(receipt: ConfirmedReceipt): string {
  const pktTime = formatPktDateTime(receipt.timestamp);
  const kindLabel =
    receipt.kind === "udhaar" ? "Udhaar" : receipt.kind === "payment" ? "Wasooli" : "Kharch";

  const lines: string[] = [
    "Bismillah Kiryana Store",
    `Receipt #${receipt.shortId} — ${pktTime}`,
  ];

  if (receipt.customer_name) {
    lines.push(
      `Customer: ${receipt.customer_name}${receipt.area ? ` (${receipt.area})` : ""}`
    );
  } else {
    lines.push("Roznamcha: Dukaan Kharch");
  }

  for (const item of receipt.items) {
    const qtyPart =
      item.qty !== null && item.qty !== undefined && item.qty !== ""
        ? `${item.qty}${item.unit ? ` ${item.unit}` : ""} `
        : "";
    lines.push(
      `- ${qtyPart}${item.name}: Rs. ${Number(item.amount || 0).toLocaleString("en-PK")}`
    );
  }

  lines.push(
    `Total: Rs. ${Number(receipt.total || 0).toLocaleString("en-PK")} (${kindLabel})`
  );

  if (
    (receipt.kind === "udhaar" || receipt.kind === "payment") &&
    receipt.oldBalance !== null &&
    receipt.new_balance !== null
  ) {
    lines.push(
      `Purana baqaya: Rs. ${Number(receipt.oldBalance).toLocaleString("en-PK")} → Naya baqaya: Rs. ${Number(
        receipt.new_balance
      ).toLocaleString("en-PK")}`
    );
  }

  lines.push(`Receipt ID: ${receipt.txId}`);
  lines.push("Shukriya!");
  return lines.join("\n");
}

/** Return PKT YYYY-MM-DD date key for an ISO timestamp. */
export function getPktDateKey(iso: string | null | undefined): string {
  if (!iso) return "Unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || "Unknown";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const year = parts.find((p) => p.type === "year")?.value || "0000";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

/** Format a PKT date key into a friendly Roman Urdu date group label. */
export function formatChatDateHeading(dateKey: string): string {
  const todayKey = getPktDateKey(new Date().toISOString());
  if (dateKey === todayKey) {
    return `Aaj — ${dateKey}`;
  }
  const d = new Date(`${dateKey}T00:00:00+05:00`);
  if (Number.isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString("en-PK", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Group newest-first chat turns by PKT calendar date while preserving order. */
export function groupChatTurnsByDate(
  turns: ChatTurn[]
): { dateKey: string; label: string; turns: ChatTurn[] }[] {
  const groups: { dateKey: string; label: string; turns: ChatTurn[] }[] = [];
  const byKey = new Map<string, { dateKey: string; label: string; turns: ChatTurn[] }>();
  for (const t of turns) {
    const key = getPktDateKey(t.created_at);
    let grp = byKey.get(key);
    if (!grp) {
      grp = { dateKey: key, label: formatChatDateHeading(key), turns: [] };
      byKey.set(key, grp);
      groups.push(grp);
    }
    grp.turns.push(t);
  }
  return groups;
}

/** One-line outcome summary for a persisted chat turn row. */
export function getTurnOutcomeText(turn: ChatTurn): string {
  if (turn.outcome_label) return turn.outcome_label;
  if (turn.outcome === "discarded") return "Discard hua";
  if (turn.outcome === "failed") return "Masla aaya — fail hua";
  if (turn.outcome === "confirmed") {
    const kindWord =
      turn.proposal_kind === "payment"
        ? "Wasooli"
        : turn.proposal_kind === "expense"
        ? "Kharch"
        : "Udhaar";
    const amt =
      typeof turn.proposal_total === "number"
        ? ` Rs. ${turn.proposal_total.toLocaleString("en-PK")}`
        : "";
    return `${kindWord}${amt} — confirm hua`;
  }
  if (turn.outcome === "proposed") {
    const amt =
      typeof turn.proposal_total === "number"
        ? `Rs. ${turn.proposal_total.toLocaleString("en-PK")}`
        : "";
    return `Tasdeeq baqi${amt ? ` — ${amt}` : ""}`;
  }
  return "Jawab diya";
}

function roundRs(val: number): number {
  return Math.round(Number(val || 0) * 100) / 100;
}

/** Return current calendar month key (YYYY-MM) in PKT timezone. */
export function getCurrentPktMonthKey(): string {
  const key = getPktDateKey(new Date().toISOString());
  return /^\d{4}-\d{2}/.test(key) ? key.slice(0, 7) : "2026-12";
}

/** Return PKT calendar month key (YYYY-MM) for a customer transaction, or empty string. */
export function getTransactionPktMonthKey(tx: Transaction): string {
  if (tx.timestamp) {
    const k = getPktDateKey(tx.timestamp);
    if (/^\d{4}-\d{2}/.test(k)) return k.slice(0, 7);
  }
  if (tx.date && /^\d{4}-\d{2}/.test(tx.date)) {
    return tx.date.slice(0, 7);
  }
  return "";
}

/** Format YYYY-MM month key as '<Month> <Year>' (e.g. 'December 2026'). */
export function formatMonthYearLabel(monthKey: string): string {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return monthKey;
  const d = new Date(`${monthKey}-01T12:00:00+05:00`);
  if (Number.isNaN(d.getTime())) return monthKey;
  return d.toLocaleDateString("en-US", {
    timeZone: "Asia/Karachi",
    month: "long",
    year: "numeric",
  });
}

/** Shift a YYYY-MM month key by delta months (-1 for previous, +1 for next). */
export function shiftMonthKey(monthKey: string, delta: number): string {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return getCurrentPktMonthKey();
  const [y, m] = monthKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  return `${yy}-${mm}`;
}

export interface MonthlyStatementSummary {
  monthKey: string;
  monthLabel: string;
  openingBalance: number;
  totalUdhaar: number;
  totalPayments: number;
  closingBalance: number;
  rows: HistoryTransactionRow[];
  availableMonths: string[];
}

/**
 * Compute reconciled monthly statement totals for a customer using transactions[].
 * Guarantees: openingBalance + totalUdhaar - totalPayments === closingBalance,
 * and closingBalance equals currentBalance for the current month.
 */
export function computeMonthlyStatement(
  transactions: Transaction[],
  currentBalance: number,
  monthKey: string
): MonthlyStatementSummary {
  const targetMonth = /^\d{4}-\d{2}$/.test(monthKey) ? monthKey : getCurrentPktMonthKey();
  const currentMonth = getCurrentPktMonthKey();
  const anchoredBalance = roundRs(currentBalance);

  // computeRunningHistoryRows returns newest-first; reverse to chronological order.
  const ascRows = [...computeRunningHistoryRows(transactions || [], anchoredBalance)].reverse();

  const monthSet = new Set<string>([currentMonth, targetMonth]);
  const beforeMonth: HistoryTransactionRow[] = [];
  const inMonth: HistoryTransactionRow[] = [];
  const afterMonth: HistoryTransactionRow[] = [];

  for (const row of ascRows) {
    const mk = getTransactionPktMonthKey(row.tx);
    if (!mk) continue;
    monthSet.add(mk);
    if (mk < targetMonth) {
      beforeMonth.push(row);
    } else if (mk === targetMonth) {
      inMonth.push(row);
    } else {
      afterMonth.push(row);
    }
  }

  let openingBalance = anchoredBalance;
  let totalUdhaar = 0;
  let totalPayments = 0;
  let closingBalance = anchoredBalance;

  if (inMonth.length > 0) {
    openingBalance = roundRs(inMonth[0].oldBalance);
    closingBalance = roundRs(inMonth[inMonth.length - 1].newBalance);
    for (const row of inMonth) {
      const amt = roundRs(row.tx.amount);
      if (row.tx.type === "payment") {
        totalPayments = roundRs(totalPayments + amt);
      } else {
        totalUdhaar = roundRs(totalUdhaar + amt);
      }
    }
  } else {
    if (beforeMonth.length > 0) {
      openingBalance = roundRs(beforeMonth[beforeMonth.length - 1].newBalance);
    } else if (afterMonth.length > 0) {
      openingBalance = roundRs(afterMonth[0].oldBalance);
    } else {
      openingBalance = anchoredBalance;
    }
    closingBalance = openingBalance;
  }

  const availableMonths = Array.from(monthSet).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));

  return {
    monthKey: targetMonth,
    monthLabel: formatMonthYearLabel(targetMonth),
    openingBalance,
    totalUdhaar,
    totalPayments,
    closingBalance,
    rows: [...inMonth].reverse(),
    availableMonths,
  };
}

/** Build short (<30 words) draft-only pre-confirmation read-back for UI & TTS. */
export function buildPreConfirmDraftText(proposal: Proposal): string {
  const amt = Number(proposal.total || 0).toLocaleString("en-PK");
  const itemNames = (proposal.items || [])
    .map((i) => i.name)
    .filter(Boolean)
    .slice(0, 3)
    .join(", ");
  const itemsPart = itemNames ? ` (${itemNames})` : "";
  const who = [proposal.customer_name, proposal.area].filter(Boolean).join(" ").trim();

  if (proposal.kind === "payment") {
    return `Ye entry abhi save NAHI hui. ${who || "Customer"} se ${amt} rupay wasooli${itemsPart}. Confirm karein to likh doon?`;
  }
  if (proposal.kind === "expense") {
    return `Ye entry abhi save NAHI hui. ${amt} rupay dukaan kharch${itemsPart}. Confirm karein to likh doon?`;
  }
  return `Ye entry abhi save NAHI hui. ${who || "Customer"} ko ${amt} rupay udhaar${itemsPart}. Confirm karein to likh doon?`;
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? "");
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Export Roznamcha / full khata transactions as a CSV download. */
export function exportRoznamchaCsv(transactions: LedgerFeedTransaction[]): void {
  const headers = [
    "TxId",
    "Type",
    "Customer/Account",
    "Area/Category",
    "Items/Note",
    "Amount (PKR)",
    "Method",
    "Timestamp",
  ];
  const rows = transactions.map((t) => [
    escapeCsvCell(t.txId),
    escapeCsvCell(t.type),
    escapeCsvCell(t.customer_name || "Shop"),
    escapeCsvCell(t.area || t.category || ""),
    escapeCsvCell(t.items),
    escapeCsvCell(t.amount),
    escapeCsvCell(t.method || ""),
    escapeCsvCell(t.timestamp || t.date),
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
}

/** Build shareable WhatsApp / clipboard text for a customer's monthly statement (5.3 style). */
export function buildShareableMonthlyStatementText(
  customer: Pick<Customer, "name" | "area">,
  statement: MonthlyStatementSummary
): string {
  const lines: string[] = [
    "Bismillah Kiryana Store",
    `Mahina ka hisaab — ${statement.monthLabel}`,
    `Customer: ${customer.name}${customer.area ? ` (${customer.area})` : ""}`,
    `Opening baqaya: Rs. ${statement.openingBalance.toLocaleString("en-PK")}`,
    `Kul Udhaar: Rs. ${statement.totalUdhaar.toLocaleString("en-PK")}`,
    `Kul Wasooli: Rs. ${statement.totalPayments.toLocaleString("en-PK")}`,
    `Closing baqaya: Rs. ${statement.closingBalance.toLocaleString("en-PK")}`,
  ];

  if (statement.rows.length > 0) {
    lines.push("---");
    lines.push(`Tafseel (${statement.rows.length} entries):`);
    for (const row of statement.rows) {
      const typeLabel = row.tx.type === "payment" ? "Wasooli" : "Udhaar";
      lines.push(
        `- ${row.formattedTime} | ${typeLabel}: ${row.tx.items || "Khata Entry"} — Rs. ${Number(
          row.tx.amount || 0
        ).toLocaleString("en-PK")}`
      );
    }
  } else {
    lines.push("---");
    lines.push("Is mahine mein koi entry nahi.");
  }

  lines.push("Shukriya!");
  return lines.join("\n");
}
