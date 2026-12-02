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
import { toShortReceiptId } from "@/lib/format";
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
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [allTransactions, setAllTransactions] = useState<LedgerFeedTransaction[]>([]);
  const [totalReceivable, setTotalReceivable] = useState(0);
  const [overdueData, setOverdueData] = useState<OverdueResponse | null>(null);
  const [closingSummary, setClosingSummary] = useState<ClosingSummaryResponse | null>(null);
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [addCustomerModalOpen, setAddCustomerModalOpen] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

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

  const triggerHighlight = useCallback((id?: string | null) => {
    if (!id) return;
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setHighlightedId(id);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedId(null);
    }, 3500);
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
  }, []);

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
    } finally {
      setRefreshing(false);
    }
  }, [loadLedger]);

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
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof Error
            ? `Backend se rabta nahi ho saka: ${err.message}`
            : "Backend se rabta nahi ho saka.";
        setLedgerLoadError(msg);
        setError(msg);
      } finally {
        if (active) setInitialLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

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
          onStatus: (msg) => setLiveStatus(msg),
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
      setAgentReply(res.reply);
      setSpokenReply(res.spoken_reply ?? null);
      setTtsAudioBase64(res.tts_audio_base64 ?? null);
      setTtsMimeType(res.tts_mime_type || "audio/mpeg");
      setA2aDelegated(res.a2a_delegated);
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
      triggerHighlight(activeProposal.customer_id || stableTxId);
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
                <span className="inline-flex items-center gap-1 shrink-0">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      health?.recoveryA2AOnline ? "bg-emerald-300" : "bg-amber-300"
                    }`}
                  />
                  {health?.recoveryA2AOnline ? "A2A Ready" : "API"}
                </span>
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
      <div className="lg:hidden sticky top-[61px] z-20 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-3.5 py-2">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMobilePane("munshi")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
              mobilePane === "munshi"
                ? "bg-[#0F6B4E] text-white shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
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
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Shop Ledger ({customers.length})
          </button>
        </div>
      </div>

      {/* Main Split-Screen Workspace Container */}
      <main className="mx-auto max-w-7xl px-3.5 sm:px-5 pt-4 space-y-4">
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
                  setA2aDelegated(Boolean(turn.trace_summary?.a2a_delegated));
                }
              }}
              onOpenAddCustomer={() => setAddCustomerModalOpen(true)}
              onRefreshLedger={refreshData}
            />

            {/* Collapsible Agent & A2A Trace Drawer */}
            <AgentTraceDrawer trace={trace} a2aDelegated={a2aDelegated} />
          </div>

          {/* RIGHT PANE: Live Auto-Syncing Shop Ledger */}
          <div
            className={`lg:col-span-7 space-y-4 ${
              mobilePane === "ledger" ? "block" : "hidden lg:block"
            }`}
          >

        {/* Quick KPI Strip — never show Rs. 0 while fetching or when initial load failed */}
        {initialLoading || (!hasLoadedLedger && !ledgerLoadError) ? (
          <section
            data-testid="kpi-skeletons"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
            aria-label="Loading metrics"
          >
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-slate-200 bg-white p-3 animate-pulse space-y-2"
              >
                <div className="h-3 w-20 rounded bg-slate-200" />
                <div className="h-5 w-24 rounded bg-slate-200" />
              </div>
            ))}
          </section>
        ) : ledgerLoadError && !hasLoadedLedger ? null : (
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] font-medium text-slate-500">Total Khata</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold text-slate-900 tabular-nums">
                Rs. {totalReceivable.toLocaleString("en-PK")}
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200/80 bg-amber-50/50 p-3">
              <div className="text-[11px] font-medium text-amber-800">Today Expenses</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold text-amber-950 tabular-nums">
                Rs. {(closingSummary?.expensesToday ?? 0).toLocaleString("en-PK")}
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-3">
              <div className="text-[11px] font-medium text-emerald-800">Net Cash Flow</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold text-emerald-900 tabular-nums">
                {((closingSummary?.paymentsRecoveredToday ?? 0) -
                  (closingSummary?.expensesToday ?? 0)) >= 0
                  ? "+"
                  : "-"}
                Rs.{" "}
                {Math.abs(
                  (closingSummary?.paymentsRecoveredToday ?? 0) -
                    (closingSummary?.expensesToday ?? 0)
                ).toLocaleString("en-PK")}
              </div>
            </div>
            <div className="rounded-2xl border border-rose-200/80 bg-rose-50/70 p-3">
              <div className="text-[11px] font-medium text-rose-700">&gt;30d Overdue</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold text-rose-800 tabular-nums">
                {over30Count} Urgent
              </div>
            </div>
          </section>
        )}

        {/* Tab Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-2xl border border-slate-200 bg-white p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setActiveTab("customers")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                activeTab === "customers"
                  ? "bg-[#0F6B4E] text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Customers ({initialLoading && !hasLoadedLedger ? "..." : customers.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("transactions")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                activeTab === "transactions"
                  ? "bg-[#0F6B4E] text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              Roznamcha ({initialLoading && !hasLoadedLedger ? "..." : allTransactions.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("overdue")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                activeTab === "overdue"
                  ? "bg-[#0F6B4E] text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Overdue ({initialLoading && !overdueData ? "..." : overdueData?.count ?? 0})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAddCustomerModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-[#0F6B4E] px-3 py-2 text-xs font-bold text-white shadow-2xs hover:bg-[#0B553D] active:scale-95 transition"
            >
              <UserPlus className="h-3.5 w-3.5" />
              + Naya Customer
            </button>
            <button
              type="button"
              onClick={refreshData}
              disabled={refreshing}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              title="Refresh khata data"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Tab Content */}
        {activeTab === "customers" ? (
          <section className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Customer dhoondein (Bilal, Latifabad, Haji Akram)..."
                className="w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F6B4E] focus:outline-none"
              />
            </div>

            <div className="space-y-3">
              {/* 1. Loading Skeletons */}
              {initialLoading || (!hasLoadedLedger && !ledgerLoadError) ? (
                <div data-testid="customer-skeletons" className="space-y-3">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl border border-slate-200 bg-white p-4 animate-pulse space-y-3"
                    >
                      <div className="flex justify-between">
                        <div className="space-y-2">
                          <div className="h-4 w-36 rounded bg-slate-200" />
                          <div className="h-3 w-48 rounded bg-slate-100" />
                        </div>
                        <div className="h-5 w-20 rounded bg-slate-200" />
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100" />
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
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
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
                  {filteredCustomers.map((customer) => (
                    <CustomerCard
                      key={customer.id}
                      customer={customer}
                      highlighted={highlightedId === customer.id}
                      onAskBalance={(c) => handleSendTurn({ text: `${c.name} ka hisaab batao` })}
                      onSelectCustomer={(c) => setSelectedCustomerId(c.id)}
                      onMutated={async (id) => {
                        await refreshData();
                        if (id) triggerHighlight(id);
                      }}
                    />
                  ))}
                </>
              )}
            </div>
          </section>
        ) : activeTab === "transactions" ? (
          <RoznamchaTransactionsTab
            transactions={allTransactions}
            highlightedId={highlightedId}
            onMutated={async (id) => {
              await refreshData();
              if (id) triggerHighlight(id);
            }}
          />
        ) : (
          <OverdueAgingTab overdueData={overdueData} />
        )}
          </div>
        </div>

        {/* Footer Architecture Badge */}
        <footer className="pt-2 text-center text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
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
    </div>
  );
}
