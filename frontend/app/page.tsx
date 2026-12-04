"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Clock,
  ListOrdered,
  Mic,
  Receipt,
  RefreshCw,
  Search,
  Store,
  UserPlus,
  Users,
  Waypoints,
} from "lucide-react";
import AddCustomerModal from "@/components/AddCustomerModal";
import AgentTraceDrawer from "@/components/AgentTraceDrawer";
import ClosingSummaryModal from "@/components/ClosingSummaryModal";
import CustomerCard from "@/components/CustomerCard";
import CustomerHistoryModal from "@/components/CustomerHistoryModal";
import DukaanBackupCard from "@/components/DukaanBackupCard";
import OverdueAgingTab from "@/components/OverdueAgingTab";
import RoznamchaTransactionsTab from "@/components/RoznamchaTransactionsTab";
import VoiceAssistantPanel, { type AgentTurnInput } from "@/components/VoiceAssistantPanel";
import {
  ApiError,
  confirmProposal,
  discardProposal,
  fetchAllTransactions,
  fetchChatHistory,
  fetchClosingSummary,
  fetchCustomers,
  fetchHealth,
  fetchOverdue,
  getSessionId,
  streamAgent,
} from "@/lib/api";
import { buildPreConfirmDraftText, toShortReceiptId } from "@/lib/format";
import type {
  ActionCard,
  ChatTurn,
  ClosingSummaryResponse,
  ConfirmedReceipt,
  Customer,
  HealthResponse,
  LedgerFeedTransaction,
  LiveExecutionStep,
  OverdueResponse,
  Proposal,
  TraceStep,
  TransactionState,
} from "@/lib/types";

export default function KhataHomePage() {
  const [mobilePane, setMobilePane] = useState<"munshi" | "ledger">("munshi");
  const [activeTab, setActiveTab] = useState<"customers" | "transactions" | "overdue">("customers");
  const [search, setSearch] = useState("");
  const [initialLoading, setInitialLoading] = useState(true);
  const [lastTurn, setLastTurn] = useState<AgentTurnInput | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<
    "checking" | "a2a_ready" | "connected" | "offline"
  >("checking");
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [todayPktDate, setTodayPktDate] = useState<string>("");
  const lastA2ASuccessRef = useRef<number | null>(null);

  const formatNowHHMM = useCallback(() => {
    return new Date().toLocaleTimeString("en-PK", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Karachi",
    });
  }, []);

  const markStatusFromHealth = useCallback(
    (h: HealthResponse | null, a2aObserved = false) => {
      const now = Date.now();
      setLastCheckedAt(formatNowHHMM());
      setTodayPktDate(
        new Date().toLocaleDateString("en-PK", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Karachi",
        })
      );
      if (a2aObserved || h?.recoveryA2AOnline) {
        lastA2ASuccessRef.current = now;
        setConnectionStatus("a2a_ready");
        return;
      }
      if (lastA2ASuccessRef.current && now - lastA2ASuccessRef.current < 5 * 60 * 1000) {
        setConnectionStatus("a2a_ready");
        return;
      }
      setConnectionStatus("connected");
    },
    [formatNowHHMM]
  );
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [allTransactions, setAllTransactions] = useState<LedgerFeedTransaction[]>([]);
  const [totalReceivable, setTotalReceivable] = useState(0);
  const [overdueData, setOverdueData] = useState<OverdueResponse | null>(null);
  const [closingSummary, setClosingSummary] = useState<ClosingSummaryResponse | null>(null);
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [addCustomerModalOpen, setAddCustomerModalOpen] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<string[]>([]);
  const [deleteToast, setDeleteToast] = useState<string | null>(null);
  const deleteToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showDeleteToast = useCallback((msg: string) => {
    if (deleteToastTimerRef.current) clearTimeout(deleteToastTimerRef.current);
    setDeleteToast(msg);
    deleteToastTimerRef.current = setTimeout(() => {
      setDeleteToast(null);
    }, 5500);
  }, []);

  const [lastUserPrompt, setLastUserPrompt] = useState<string | null>(null);
  const [agentReply, setAgentReply] = useState<string | null>(null);
  const [spokenReply, setSpokenReply] = useState<string | null>(null);
  const [ttsAudioBase64, setTtsAudioBase64] = useState<string | null>(null);
  const [ttsMimeType, setTtsMimeType] = useState<string>("audio/mpeg");
  const [a2aDelegated, setA2aDelegated] = useState(false);
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [hasLoadedLedger, setHasLoadedLedger] = useState(false);
  const [ledgerLoadError, setLedgerLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [activeProposal, setActiveProposal] = useState<Proposal | null>(null);
  const [transactionState, setTransactionState] = useState<TransactionState | null>(null);
  const [confirmedReceipt, setConfirmedReceipt] = useState<ConfirmedReceipt | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<LiveExecutionStep[]>([]);
  const [activeActionCard, setActiveActionCard] = useState<ActionCard | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const traceCountRef = useRef(0);
  useEffect(() => {
    traceCountRef.current = trace.length;
  }, [trace]);

  const triggerHighlight = useCallback((ids?: string | string[] | null) => {
    const list = Array.isArray(ids) ? ids.filter(Boolean) : ids ? [ids] : [];
    if (list.length === 0) return;
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setHighlightedIds(list);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedIds([]);
    }, 4000);
  }, []);

  const loadLedger = useCallback(async () => {
    const [h, custRes, ovRes, summaryRes, historyRes, txRes] = await Promise.all([
      fetchHealth().catch(() => null),
      fetchCustomers(),
      fetchOverdue(1),
      fetchClosingSummary().catch(() => null),
      fetchChatHistory(50)
        .catch(() => fetchChatHistory(50))
        .catch(() => null),
      fetchAllTransactions(100).catch(() => null),
    ]);
    if (h) setHealth(h);
    markStatusFromHealth(h);
    setCustomers(custRes.customers);
    setTotalReceivable(custRes.totalReceivable);
    setOverdueData(ovRes);
    if (summaryRes) setClosingSummary(summaryRes);
    if (txRes) setAllTransactions(txRes.transactions || []);
    if (historyRes) {
      setChatHistory(historyRes.turns || []);
    }
    setHasLoadedLedger(true);
    setLedgerLoadError(null);
  }, [markStatusFromHealth]);

  const refreshData = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadLedger();
      setError(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Backend se rabta nahi ho saka: ${err.message}`
          : "Backend se rabta nahi ho saka.";
      setLedgerLoadError(msg);
      setError(msg);
      setConnectionStatus("offline");
      setLastCheckedAt(formatNowHHMM());
    } finally {
      setRefreshing(false);
    }
  }, [loadLedger, formatNowHHMM]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [h, custRes, ovRes, summaryRes, historyRes, txRes] = await Promise.all([
          fetchHealth().catch(() => null),
          fetchCustomers(),
          fetchOverdue(1),
          fetchClosingSummary().catch(() => null),
          fetchChatHistory(50)
            .catch(() => fetchChatHistory(50))
            .catch(() => null),
          fetchAllTransactions(100).catch(() => null),
        ]);
        if (!active) return;
        if (h) setHealth(h);
        markStatusFromHealth(h);
        setCustomers(custRes.customers);
        setTotalReceivable(custRes.totalReceivable);
        setOverdueData(ovRes);
        if (summaryRes) setClosingSummary(summaryRes);
        if (txRes) setAllTransactions(txRes.transactions || []);
        if (historyRes) {
          const turns = historyRes.turns || [];
          setChatHistory(turns);
          if (traceCountRef.current === 0) {
            const withTrace = turns.find((t) => Array.isArray(t.trace) && t.trace.length > 0);
            if (withTrace?.trace) {
              setTrace(withTrace.trace);
              setA2aDelegated(Boolean(withTrace.trace_summary?.a2a_delegated));
            }
          }
        }
        setHasLoadedLedger(true);
        setLedgerLoadError(null);
        if (
          typeof window !== "undefined" &&
          window.sessionStorage.getItem("khata_restored_notice") === "1"
        ) {
          window.sessionStorage.removeItem("khata_restored_notice");
          showDeleteToast(
            `Dukaan load ho gayi — Bismillah Kiryana Store, Kul Baqaya Rs. ${Number(
              custRes.totalReceivable || 0
            ).toLocaleString("en-PK")}`
          );
        }
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof Error
            ? `Backend se rabta nahi ho saka: ${err.message}`
            : "Backend se rabta nahi ho saka.";
        setLedgerLoadError(msg);
        setError(msg);
        setConnectionStatus("offline");
        setLastCheckedAt(formatNowHHMM());
      } finally {
        if (active) setInitialLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [formatNowHHMM, markStatusFromHealth, showDeleteToast]);

  const handleCancelTurn = () => {
    if (agentAbortRef.current) {
      agentAbortRef.current.abort();
      agentAbortRef.current = null;
    }
    setIsLoading(false);
    setTransactionState(null);
    setAgentReply("Request cancel kar di gayi. Dobara bolein ya likhein.");
    setSpokenReply(null);
    setTtsAudioBase64(null);
  };

  const handleSendTurn = async (input: AgentTurnInput) => {
    if (agentAbortRef.current) {
      agentAbortRef.current.abort();
    }
    const controller = new AbortController();
    agentAbortRef.current = controller;

    setLastTurn(input);
    setIsLoading(true);
    setError(null);
    setActiveProposal(null);
    setActiveActionCard(null);
    setTrace([]);
    setActiveTurnId(null);
    setA2aDelegated(false);
    setLiveStatus("Samajh raha hoon...");
    setLiveSteps([]);
    setConfirmError(null);
    setTransactionState("preparing");

    if (input.imageBase64 && input.text) {
      setLastUserPrompt(`📄 [Parcha/Bill] ${input.text}`);
    } else if (input.imageBase64) {
      setLastUserPrompt("📄 Scanned Parcha / Bill bhej diya...");
    } else if (input.audioBase64) {
      setLastUserPrompt("Voice Note sun raha hoon...");
    } else if (input.text) {
      setLastUserPrompt(input.text);
    }

    let mutatedTargetId: string | null = null;

    try {
      const res = await streamAgent(
        {
          text: input.text,
          audio_base64: input.audioBase64,
          audio_mime_type: input.audioMimeType,
          image_base64: input.imageBase64,
          image_mime_type: input.imageMimeType,
          session_id: getSessionId(),
        },
        {
          onStatus: (msg) => {
            setLiveStatus(msg);
            setLastCheckedAt(formatNowHHMM());
            setConnectionStatus((cur) => (cur === "offline" || cur === "checking" ? "connected" : cur));
          },
          onToolCall: (ev) => {
            setLiveSteps((prev) => [
              ...prev,
              {
                id: `${ev.tool}-${ev.step}`,
                step: ev.step,
                agent: ev.agent,
                tool: ev.tool,
                args: ev.args,
                status: ev.tool === "transfer_to_agent" ? "a2a" : "running",
                timestamp: ev.timestamp,
              },
            ]);
          },
          onToolResult: (ev) => {
            if (ev.result && typeof ev.result === "object") {
              const r = ev.result as Record<string, unknown>;
              if (typeof r.txId === "string") mutatedTargetId = r.txId;
              else if (typeof r.customer_id === "string") mutatedTargetId = r.customer_id;
              else if (r.customer && typeof r.customer === "object") {
                const c = r.customer as Record<string, unknown>;
                if (typeof c.id === "string") mutatedTargetId = c.id;
              }
            }
            setLiveSteps((prev) => {
              const idx = [...prev]
                .reverse()
                .findIndex((s) => s.tool === ev.tool && s.status === "running");
              if (idx === -1) return prev;
              const targetIdx = prev.length - 1 - idx;
              const next = [...prev];
              next[targetIdx] = {
                ...next[targetIdx],
                status: ev.tool === "transfer_to_agent" ? "a2a" : "done",
                result: ev.result,
                durationMs: ev.duration_ms,
              };
              return next;
            });
          },
          onA2aEvent: (ev) => {
            setA2aDelegated(true);
            markStatusFromHealth(health, true);
            if (ev.status === "delegated") {
              setLiveSteps((prev) => [
                ...prev,
                {
                  id: `a2a-${ev.target}-${Date.now()}`,
                  step: ev.step || prev.length + 1,
                  agent: "khata_root_agent",
                  tool: `A2A → ${ev.target}`,
                  status: "a2a",
                  timestamp: ev.timestamp || new Date().toISOString(),
                  detail: ev.detail,
                },
              ]);
            }
          },
          onActionCard: (card) => {
            if (card.type !== "proposal") {
              setActiveActionCard(card);
            }
          },
        },
        controller.signal
      );
      if (input.audioBase64 && !input.text) {
        const heard = (res.heard_text || "").trim();
        setLastUserPrompt(heard ? `🎤 "${heard}"` : "🎤 (Awaaz saaf nahi aayi)");
      }
      if (res.proposal) {
        const draftText = buildPreConfirmDraftText(res.proposal);
        setAgentReply(draftText);
        setSpokenReply(draftText);
        setTtsAudioBase64(null);
      } else {
        setAgentReply(res.reply);
        setSpokenReply(res.spoken_reply ?? null);
        setTtsAudioBase64(res.tts_audio_base64 ?? null);
      }
      setTtsMimeType(res.tts_mime_type || "audio/mpeg");
      setA2aDelegated(res.a2a_delegated);
      if (res.a2a_delegated) {
        markStatusFromHealth(health, true);
      } else {
        setLastCheckedAt(formatNowHHMM());
        setConnectionStatus((cur) => (cur === "offline" || cur === "checking" ? "connected" : cur));
      }
      setTrace(res.trace || []);
      setActiveTurnId(res.turn_id ?? null);
      setConsecutiveFailures(0);

      if (res.proposal) {
        const expMs = Date.parse(res.proposal.expires_at);
        const isExpired = !Number.isNaN(expMs) && Date.now() > expMs;
        setActiveProposal(res.proposal);
        setTransactionState(isExpired ? "expired" : "awaiting_approval");
        fetchChatHistory(50)
          .then((hist) => setChatHistory(hist.turns || []))
          .catch(() => null);
      } else {
        setActiveProposal(null);
        setTransactionState(null);
        await refreshData();
        if (res.mutated && mutatedTargetId) {
          triggerHighlight(mutatedTargetId);
        }
      }
    } catch (err) {
      setTransactionState(null);
      if (err instanceof DOMException && err.name === "AbortError" && controller.signal.aborted) {
        return;
      }
      setConsecutiveFailures((n) => n + 1);
      setError(err instanceof Error ? err.message : "Agent request failed.");
    } finally {
      if (agentAbortRef.current === controller) {
        agentAbortRef.current = null;
      }
      setIsLoading(false);
    }
  };

  const handleConfirmProposal = async () => {
    if (!activeProposal || transactionState === "saving") return;

    const expMs = Date.parse(activeProposal.expires_at);
    if (!Number.isNaN(expMs) && Date.now() > expMs) {
      setTransactionState("expired");
      setConfirmError(
        "Is proposal ka waqt khatam ho gaya (10 min expiry). Dobara bolein ya bhejein."
      );
      return;
    }

    setTransactionState("saving");
    setConfirmError(null);
    try {
      const res = await confirmProposal(
        activeProposal.proposal_id,
        activeProposal.session_id || getSessionId()
      );
      const custRecord = activeProposal.customer_id
        ? customers.find((c) => c.id === activeProposal.customer_id) || null
        : null;
      const resResult = (res.result || {}) as Record<string, unknown>;
      const resTx = (resResult.transaction || {}) as Record<string, unknown>;
      const resExpenses = Array.isArray(resResult.expenses)
        ? (resResult.expenses as Record<string, unknown>[])
        : [];
      const firstExp = resExpenses[0] || {};
      const stableTxId = String(
        res.txId || resTx.txId || firstExp.id || res.proposal_id
      );
      const oldBalance =
        typeof resResult.previousBalance === "number"
          ? resResult.previousBalance
          : custRecord
          ? Number(custRecord.currentBalance)
          : null;
      const txTimestamp =
        typeof resTx.timestamp === "string"
          ? resTx.timestamp
          : typeof firstExp.createdAt === "string"
          ? firstExp.createdAt
          : activeProposal.created_at;

      const receiptSnapshot: ConfirmedReceipt = {
        ...res,
        txId: stableTxId,
        shortId: toShortReceiptId(stableTxId),
        area: activeProposal.area ?? custRecord?.area ?? null,
        phone: custRecord?.phone ?? null,
        items: activeProposal.items,
        oldBalance,
        timestamp: txTimestamp,
      };

      setConfirmedReceipt(receiptSnapshot);
      setActiveProposal(null);
      setTransactionState("saved");
      setConsecutiveFailures(0);
      setAgentReply(res.reply);
      setSpokenReply(res.spoken_reply ?? null);
      setTtsAudioBase64(res.tts_audio_base64 ?? null);
      setTtsMimeType(res.tts_mime_type || "audio/mpeg");
      await refreshData();
      triggerHighlight(
        [activeProposal.customer_id, stableTxId].filter((v): v is string => Boolean(v))
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        setTransactionState("expired");
        setConfirmError(err.message);
      } else {
        setConsecutiveFailures((n) => n + 1);
        setTransactionState("failed");
        setConfirmError(
          err instanceof Error
            ? err.message
            : "Entry mehfooz karne mein masla aaya. Dobara koshish karein."
        );
      }
    }
  };

  const handleDiscardProposal = () => {
    const proposalToDiscard = activeProposal;
    setActiveProposal(null);
    setConfirmError(null);
    setTransactionState(null);
    setConsecutiveFailures(0);
    setAgentReply("Theek hai, entry radd kar di gayi. Sahi tafseel bolein ya likhein.");
    setSpokenReply(null);
    setTtsAudioBase64(null);
    if (proposalToDiscard) {
      discardProposal(
        proposalToDiscard.proposal_id,
        proposalToDiscard.session_id || getSessionId()
      )
        .then(() => fetchChatHistory(50))
        .then((hist) => setChatHistory(hist.turns || []))
        .catch(() => null);
    }
  };

  const handleDismissReceipt = () => {
    setConfirmedReceipt(null);
    setTransactionState((cur) => (cur === "saved" ? null : cur));
  };

  const handleOpenClosingSummary = async () => {
    setSummaryModalOpen(true);
    try {
      const data = await fetchClosingSummary();
      setClosingSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Aaj ka Hisaab.");
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.area.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const over30Count =
    (overdueData?.agingBuckets["31-60"].count || 0) +
    (overdueData?.agingBuckets["60+"].count || 0);

  const urgentCustomers = useMemo(
    () =>
      customers
        .filter((c) => c.daysOverdue > 30)
        .sort((a, b) => b.daysOverdue - a.daysOverdue),
    [customers]
  );

  const displayedTabCustomers = useMemo(() => {
    if (search.trim()) return filteredCustomers;
    return urgentCustomers.length > 0
      ? customers.filter((c) => c.daysOverdue <= 30)
      : customers;
  }, [customers, filteredCustomers, search, urgentCustomers.length]);

  const latestPaymentSub = useMemo(() => {
    const p = allTransactions.find((t) => t.type === "payment");
    if (!p) return "Aaj ki wasooli";
    const who = p.customer_name || "Customer";
    return p.method ? `${who} — ${p.method}` : who;
  }, [allTransactions]);

  const latestExpenseSub = useMemo(() => {
    const e = allTransactions.find((t) => t.type === "expense");
    return e?.items || "Aaj ka roznamcha";
  }, [allTransactions]);

  return (
    <div className="min-h-screen pb-10">
      {/* Sticky Top Bar */}
      <header className="sticky top-0 z-30 border-b border-emerald-950/10 bg-[#0A513B] text-white shadow-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/15 border border-white/15">
              <Store className="h-5 w-5 text-emerald-100" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-extrabold tracking-tight truncate">
                  Khata Agent
                </h1>
                <span className="hidden sm:inline-flex items-center rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold">
                  DevFest PK &apos;26
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-emerald-100/90">
                <span className="truncate">Bismillah Kiryana Store</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenClosingSummary}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl bg-amber-400 px-3.5 py-2 text-xs font-extrabold text-slate-950 shadow-xs transition hover:bg-amber-300 active:scale-95"
          >
            <Receipt className="h-3.5 w-3.5" />
            Aaj ka Hisaab
          </button>
        </div>
      </header>

      {/* Mobile Pane Switcher (< lg) */}
      <div className="lg:hidden sticky top-[61px] z-20 border-b border-[#E8DCC3] bg-[#FFFEF8]/95 backdrop-blur-xs px-3.5 py-2">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#FDF6E9] border border-[#E8DCC3] p-1">
          <button
            type="button"
            onClick={() => setMobilePane("munshi")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
              mobilePane === "munshi"
                ? "bg-[#0F6B4E] text-white shadow-2xs"
                : "text-[#44403C] hover:text-[#2D1F0E]"
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            AI Munshi
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("ledger")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
              mobilePane === "ledger"
                ? "bg-[#0F6B4E] text-white shadow-2xs"
                : "text-[#44403C] hover:text-[#2D1F0E]"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Shop Ledger ({customers.length})
          </button>
        </div>
      </div>

      {/* Main Split-Screen Workspace Container */}
      <main className="mx-auto max-w-7xl px-3.5 sm:px-5 pt-4 space-y-5">
        {/* HERO CARD — "Aaj ka Hisaab" (full-width, above everything else) */}
        {initialLoading || (!hasLoadedLedger && !ledgerLoadError) ? (
          <section
            data-testid="kpi-skeletons"
            aria-label="Loading Aaj ka Hisaab"
            className="rounded-2xl border-[2.5px] border-[#2D1F0E] bg-[#0A513B] p-4 sm:p-5 text-white shadow-[4px_4px_0px_#2D1F0E] space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C9A227]/45 pb-3">
              <div className="h-4 w-44 rounded bg-white/15 animate-pulse" />
              <div className="h-5 w-28 rounded-full bg-white/15 animate-pulse" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="rounded-xl bg-white/10 p-3 space-y-2">
                  <div className="h-3 w-20 rounded bg-white/20 animate-pulse" />
                  <div className="h-7 w-28 rounded bg-white/25 animate-pulse" />
                  <div className="h-3 w-32 rounded bg-white/15 animate-pulse" />
                </div>
              ))}
            </div>
            <div className="h-4 w-72 max-w-full rounded bg-white/15 animate-pulse" />
          </section>
        ) : ledgerLoadError && !hasLoadedLedger ? null : (() => {
          const recoveredToday = closingSummary?.paymentsRecoveredToday ?? 0;
          const expensesToday = closingSummary?.expensesToday ?? 0;
          const netCashFlow = recoveredToday - expensesToday;

          return (
            <section
              data-testid="dukaan-counter-hero"
              className="rounded-2xl border-[2.5px] border-[#2D1F0E] bg-[#0A513B] p-4 sm:p-5 text-white shadow-[4px_4px_0px_#2D1F0E] space-y-3.5"
            >
              {/* Hero Header Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C9A227]/45 pb-2.5">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                  <span className="text-xs sm:text-sm font-extrabold tracking-tight text-white">
                    Bismillah Kiryana Store
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-100/80 tabular-nums">
                    · {todayPktDate} (PKT)
                  </span>
                </div>
                <span
                  data-testid="header-status-pill"
                  title={lastCheckedAt ? `Last checked ${lastCheckedAt} PKT` : "Checking connection…"}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-white shrink-0"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      connectionStatus === "a2a_ready"
                        ? "bg-emerald-300"
                        : connectionStatus === "connected"
                        ? "bg-emerald-200"
                        : connectionStatus === "checking"
                        ? "bg-amber-300 animate-pulse"
                        : "bg-rose-400"
                    }`}
                  />
                  <span>
                    {connectionStatus === "a2a_ready"
                      ? "A2A Ready"
                      : connectionStatus === "connected"
                      ? "Connected"
                      : connectionStatus === "checking"
                      ? "Checking…"
                      : "Offline — dobara connect ho raha hai…"}
                  </span>
                  {lastCheckedAt && (
                    <span className="text-emerald-100/80 tabular-nums">
                      · {lastCheckedAt}
                    </span>
                  )}
                </span>
              </div>

              {/* Hero Primary Story: Aaj Wasooli (biggest) -> Aaj Kharch -> Net */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                <div className="rounded-xl border border-white/15 bg-white/10 px-3.5 py-3">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-100">
                    Aaj Wasooli
                  </div>
                  <div className="mt-1 text-2xl sm:text-3xl font-black text-white tabular-nums leading-tight">
                    Rs. {recoveredToday.toLocaleString("en-PK")}
                  </div>
                  <div className="mt-1 text-xs font-medium text-emerald-100/90 truncate">
                    {latestPaymentSub}
                  </div>
                </div>

                <div className="rounded-xl border border-amber-300/30 bg-white/8 px-3.5 py-3">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-amber-200">
                    Aaj Kharch
                  </div>
                  <div className="mt-1 text-xl sm:text-2xl font-extrabold text-amber-300 tabular-nums leading-tight">
                    Rs. {expensesToday.toLocaleString("en-PK")}
                  </div>
                  <div className="mt-1 text-xs font-medium text-amber-100/90 truncate">
                    {latestExpenseSub}
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-300/30 bg-white/8 px-3.5 py-3">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-100">
                    Net
                  </div>
                  <div className="mt-1 text-xl sm:text-2xl font-extrabold text-emerald-200 tabular-nums leading-tight">
                    {netCashFlow >= 0 ? "+" : "-"}Rs.{" "}
                    {Math.abs(netCashFlow).toLocaleString("en-PK")}
                  </div>
                  <div className="mt-1 text-xs font-medium text-emerald-100/85 truncate">
                    Wasooli − Kharch (aaj)
                  </div>
                </div>
              </div>

              {/* Hero Secondary Summary Line (exact ledger totals) */}
              <div
                data-testid="hero-ledger-summary"
                className="border-t border-[#C9A227]/35 pt-2.5 text-xs sm:text-sm font-semibold text-[#FEF3C7] tabular-nums leading-relaxed"
              >
                Kul Baqaya Rs. {totalReceivable.toLocaleString("en-PK")} · {customers.length} customers · Overdue Rs.{" "}
                {(overdueData?.totalOverdueAmount ?? 0).toLocaleString("en-PK")} ({overdueData?.count ?? 0} khate,{" "}
                {over30Count} urgent &gt;30d)
              </div>
            </section>
          );
        })()}
        {/* Status Banner if Gemini Key not yet set */}
        {health && !health.geminiKeyConfigured && (
          <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <div>
              <strong>Gemini API Key missing on backend:</strong> Set{" "}
              <code className="font-mono bg-amber-100 px-1 rounded">GOOGLE_API_KEY</code> in{" "}
              <code className="font-mono bg-amber-100 px-1 rounded">backend/.env</code> for live
              ADK voice/chat replies. Customer ledger, overdue aging &amp; WhatsApp reminders are
              live right now.
            </div>
          </div>
        )}

        <div className="lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start">
          {/* LEFT PANE: AI Munshi Command Center */}
          <div
            className={`lg:col-span-5 lg:sticky lg:top-20 space-y-4 ${
              mobilePane === "munshi" ? "block" : "hidden lg:block"
            }`}
          >
            <VoiceAssistantPanel
              lastUserPrompt={lastUserPrompt}
              agentReply={agentReply}
              spokenReply={spokenReply}
              ttsAudioBase64={ttsAudioBase64}
              ttsMimeType={ttsMimeType}
              a2aDelegated={a2aDelegated}
              isLoading={isLoading}
              error={error}
              consecutiveFailures={consecutiveFailures}
              pastTurns={chatHistory.filter((t) => t.turn_id !== activeTurnId)}
              activeProposal={activeProposal}
              activeActionCard={activeActionCard}
              liveStatus={liveStatus}
              liveSteps={liveSteps}
              transactionState={transactionState}
              confirmedReceipt={confirmedReceipt}
              confirmError={confirmError}
              onDismissActionCard={() => setActiveActionCard(null)}
              onSendTurn={handleSendTurn}
              onCancelTurn={handleCancelTurn}
              onRetryLastTurn={lastTurn ? () => handleSendTurn(lastTurn) : undefined}
              onConfirmProposal={handleConfirmProposal}
              onDiscardProposal={handleDiscardProposal}
              onDismissReceipt={handleDismissReceipt}
              onOpenTurnReceipt={(receipt) => setConfirmedReceipt(receipt)}
              onSelectTurnTrace={(turn) => {
                if (turn.trace && turn.trace.length > 0) {
                  setTrace(turn.trace);
                  setActiveTurnId(turn.turn_id);
                  setA2aDelegated(Boolean(turn.trace_summary?.a2a_delegated));
                }
              }}
              onOpenAddCustomer={() => setAddCustomerModalOpen(true)}
              onRefreshLedger={refreshData}
            />

            {/* Collapsible Agent & A2A Trace Drawer */}
            <AgentTraceDrawer trace={trace} a2aDelegated={a2aDelegated} turnId={activeTurnId} />
          </div>

          {/* RIGHT PANE: Live Auto-Syncing Shop Ledger */}
          <div
            className={`lg:col-span-7 space-y-5 ${
              mobilePane === "ledger" ? "block" : "hidden lg:block"
            }`}
          >
            {/* (a) Aaj Dhyaan Dene Wale — Urgent >30d customers first */}
            {hasLoadedLedger && urgentCustomers.length > 0 && (
              <section
                data-testid="urgent-customers-section"
                className="rounded-2xl border border-[#E8DCC3] bg-[#FEF3C7]/65 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm sm:text-base font-extrabold text-[#2D1F0E] flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-[#DC2626] shrink-0" />
                    Aaj Dhyaan Dene Wale
                  </h2>
                  <span className="rounded-full bg-[#FEE2E2] border border-[#DC2626]/30 px-2.5 py-0.5 text-[11px] font-bold text-[#991B1B] tabular-nums">
                    {urgentCustomers.length} urgent &gt;30d
                  </span>
                </div>
                <div className="space-y-3">
                  {urgentCustomers.map((customer) => (
                    <CustomerCard
                      key={`urgent-${customer.id}`}
                      customer={customer}
                      highlighted={highlightedIds.includes(customer.id)}
                      onAskBalance={(c) => handleSendTurn({ text: `${c.name} ka hisaab batao` })}
                      onSelectCustomer={(c) => setSelectedCustomerId(c.id)}
                      onMutated={async (id) => {
                        await refreshData();
                        if (id) triggerHighlight(id);
                      }}
                      onDeletedToast={showDeleteToast}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Dukaan Backup & Restore Card (under hero/urgent, above tabs) */}
            <DukaanBackupCard transactions={allTransactions} />

        {/* Tab Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex rounded-2xl border border-[#E8DCC3] bg-[#FFFEF8] p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setActiveTab("customers")}
              className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-bold transition ${
                activeTab === "customers"
                  ? "bg-[#0F6B4E] text-white"
                  : "text-[#44403C] hover:text-[#2D1F0E]"
              }`}
            >
              <Users className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Customers ({initialLoading && !hasLoadedLedger ? "..." : customers.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("transactions")}
              className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-bold transition ${
                activeTab === "transactions"
                  ? "bg-[#0F6B4E] text-white"
                  : "text-[#44403C] hover:text-[#2D1F0E]"
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Roznamcha ({initialLoading && !hasLoadedLedger ? "..." : allTransactions.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("overdue")}
              className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-bold transition ${
                activeTab === "overdue"
                  ? "bg-[#0F6B4E] text-white"
                  : "text-[#44403C] hover:text-[#2D1F0E]"
              }`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Overdue ({initialLoading && !overdueData ? "..." : overdueData?.count ?? 0})</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAddCustomerModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-[#0F6B4E] px-3 py-2 text-xs font-bold text-white shadow-2xs hover:bg-[#0A513B] active:scale-95 transition"
            >
              <UserPlus className="h-3.5 w-3.5" />
              + Naya Customer
            </button>
            <button
              type="button"
              onClick={refreshData}
              disabled={refreshing}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E8DCC3] bg-[#FFFEF8] px-2.5 py-2 text-xs font-semibold text-[#44403C] hover:bg-[#FDF6E9]"
              title="Refresh khata data"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Tab Content */}
        {activeTab === "customers" ? (
          <section className="space-y-3 pt-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-extrabold text-[#2D1F0E]">
                Sab Customers
              </h2>
              {hasLoadedLedger && (
                <span className="text-xs font-semibold text-[#44403C] tabular-nums">
                  {displayedTabCustomers.length} dikhaye ja rahe hain
                </span>
              )}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#44403C]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Customer dhoondein (Bilal, Latifabad, Haji Akram)..."
                className="w-full rounded-2xl border border-[#E8DCC3] bg-[#FFFEF8] pl-10 pr-4 py-2.5 text-sm text-[#2D1F0E] placeholder:text-[#78716C] focus:border-[#0F6B4E] focus:outline-none"
              />
            </div>

            <div className="space-y-3">
              {/* 1. Loading Skeletons */}
              {initialLoading || (!hasLoadedLedger && !ledgerLoadError) ? (
                <div data-testid="customer-skeletons" className="space-y-3" aria-label="Loading customers">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl border border-[#E8DCC3] bg-[#FFFEF8] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-2 flex-1">
                          <div className="flex items-center gap-2">
                            <div className="h-5 w-32 rounded khata-skeleton" />
                            <div className="h-5 w-20 rounded-full khata-skeleton" />
                          </div>
                          <div className="h-3.5 w-44 rounded khata-skeleton" />
                        </div>
                        <div className="space-y-1.5 text-right shrink-0">
                          <div className="h-6 w-24 rounded khata-skeleton ml-auto" />
                          <div className="h-3 w-20 rounded khata-skeleton ml-auto" />
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-full khata-skeleton" />
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E8DCC3]">
                        <div className="h-3.5 w-40 rounded khata-skeleton" />
                        <div className="h-7 w-16 rounded-lg khata-skeleton" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : ledgerLoadError && customers.length === 0 ? (
                /* 2. Error-Empty + Retry */
                <div
                  data-testid="ledger-error-empty"
                  className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3"
                >
                  <div className="text-sm font-bold text-rose-900">
                    Khata load nahi ho saka
                  </div>
                  <p className="text-xs text-rose-800">{ledgerLoadError}</p>
                  <button
                    type="button"
                    onClick={refreshData}
                    disabled={refreshing}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 active:scale-95 transition disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                    Retry
                  </button>
                </div>
              ) : customers.length === 0 ? (
                /* 3. First-Use Empty State */
                <div
                  data-testid="first-use-empty"
                  className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-6 text-center space-y-3"
                >
                  <div className="text-sm font-bold text-emerald-950">
                    Abhi khata mein koi customer nahi hai
                  </div>
                  <p className="text-xs text-emerald-800">
                    Naya customer add karein ya mic daba kar bolein: &ldquo;Naya customer Abid Hussain, Latifabad, limit 5000 add karo&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={() => setAddCustomerModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F6B4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B553D]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Pehla Customer Add Karein
                  </button>
                </div>
              ) : filteredCustomers.length === 0 ? (
                /* 4. Search No-Results State */
                <div
                  data-testid="search-empty"
                  className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-3"
                >
                  <div className="text-sm font-bold text-slate-800">
                    &ldquo;{search}&rdquo; se koi customer nahi mila
                  </div>
                  <p className="text-xs text-slate-500">
                    Naam, ilaqa, ya phone dubara check karein.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
                  >
                    Search Clear Karein
                  </button>
                </div>
              ) : (
                <>
                  {ledgerLoadError && (
                    <div
                      data-testid="ledger-stale-error-banner"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
                    >
                      <span>Purana khata dikhaya ja raha hai — {ledgerLoadError}</span>
                      <button
                        type="button"
                        onClick={refreshData}
                        disabled={refreshing}
                        className="rounded-lg bg-rose-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-800 active:scale-95 transition disabled:opacity-50"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                  {displayedTabCustomers.map((customer) => (
                    <CustomerCard
                      key={customer.id}
                      customer={customer}
                      highlighted={highlightedIds.includes(customer.id)}
                      onAskBalance={(c) => handleSendTurn({ text: `${c.name} ka hisaab batao` })}
                      onSelectCustomer={(c) => setSelectedCustomerId(c.id)}
                      onMutated={async (id) => {
                        await refreshData();
                        if (id) triggerHighlight(id);
                      }}
                      onDeletedToast={showDeleteToast}
                    />
                  ))}
                </>
              )}
            </div>
          </section>
        ) : activeTab === "transactions" ? (
          <RoznamchaTransactionsTab
            transactions={allTransactions}
            loading={initialLoading || (!hasLoadedLedger && !ledgerLoadError)}
            error={ledgerLoadError}
            onRetry={refreshData}
            highlightedIds={highlightedIds}
            onMutated={async (id) => {
              await refreshData();
              if (id) triggerHighlight(id);
            }}
            onDeletedToast={showDeleteToast}
          />
        ) : (
          <OverdueAgingTab
            overdueData={overdueData}
            loading={initialLoading || (!hasLoadedLedger && !ledgerLoadError)}
            error={ledgerLoadError}
            onRetry={refreshData}
          />
        )}
          </div>
        </div>

        {/* Footer Architecture Badge */}
        <footer className="pt-2 text-center text-[11px] font-medium text-[#44403C] flex items-center justify-center gap-1.5">
          <Waypoints className="h-3.5 w-3.5" />
          Google ADK · Google Gemini · A2A Protocol · Cloud Firestore
        </footer>
      </main>

      <ClosingSummaryModal
        open={summaryModalOpen}
        summary={closingSummary}
        customers={customers}
        onClose={() => setSummaryModalOpen(false)}
        onRunViaA2A={() => handleSendTurn({ text: "Aaj ka hisaab batao" })}
      />

      <CustomerHistoryModal
        customer={selectedCustomer}
        onClose={() => setSelectedCustomerId(null)}
        onAskBalance={(c) => handleSendTurn({ text: `${c.name} ka hisaab batao` })}
      />

      <AddCustomerModal
        open={addCustomerModalOpen}
        onClose={() => setAddCustomerModalOpen(false)}
        onCreated={refreshData}
      />

      {deleteToast && (
        <div
          data-testid="delete-toast"
          role="status"
          aria-live="polite"
          className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:right-6 z-40 mx-auto max-w-md flex items-center justify-between gap-3 rounded-2xl border-2 border-emerald-700 bg-[#0A513B] px-4 py-3 text-xs sm:text-sm font-bold text-white shadow-xl"
        >
          <span className="truncate">{deleteToast}</span>
          <button
            type="button"
            onClick={() => setDeleteToast(null)}
            className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-bold text-white hover:bg-white/25"
          >
            Band karein
          </button>
        </div>
      )}
    </div>
  );
}
