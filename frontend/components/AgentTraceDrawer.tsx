"use client";

import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Clock, Terminal, Waypoints, Wrench } from "lucide-react";
import {
  cleanTraceReplyText,
  stripThoughtSignatures,
  stripThoughtSignatureText,
} from "@/lib/format";
import type { TraceStep } from "@/lib/types";

interface AgentTraceDrawerProps {
  trace: TraceStep[];
  a2aDelegated: boolean;
  turnId?: string | null;
}

function formatStepTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-PK", {
    timeZone: "Asia/Karachi",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function buildOneLineTrail(trace: TraceStep[]): string {
  const labels: string[] = [];
  let totalMs = 0;
  for (const step of trace) {
    if (typeof step.durationMs === "number") {
      totalMs += step.durationMs;
    }
    const label =
      step.type === "model_reply" || step.type === "a2a_reply"
        ? step.agent
        : step.name;
    if (!label) continue;
    if (labels[labels.length - 1] !== label) {
      labels.push(label);
    }
  }
  const trail = labels.join(" → ");
  if (!trail) return "";
  return totalMs > 0 ? `${trail} (${(totalMs / 1000).toFixed(1)}s)` : trail;
}

export default function AgentTraceDrawer({
  trace,
  a2aDelegated,
  turnId,
}: AgentTraceDrawerProps) {
  const [userOpenState, setUserOpenState] = useState<{
    turnKey: string;
    open: boolean;
  } | null>(null);
  const currentTurnKey = turnId || `len-${trace.length}`;
  const open =
    userOpenState && userOpenState.turnKey === currentTurnKey
      ? userOpenState.open
      : trace.length > 0;
  const oneLineTrail = useMemo(() => buildOneLineTrail(trace), [trace]);

  return (
    <section
      data-testid="agent-trace-drawer"
      data-open={open ? "true" : "false"}
      className="rounded-2xl border border-slate-200 bg-slate-900 text-slate-100 shadow-sm overflow-hidden"
    >
      <div className="flex w-full items-center justify-between gap-2 px-4 py-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Terminal className="h-4 w-4 text-emerald-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold tracking-tight">
              Agent &amp; A2A Trace
            </span>
            {trace.length > 0 ? (
              <span
                data-testid="trace-step-count"
                className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-mono tabular-nums text-slate-300"
              >
                {trace.length} {trace.length === 1 ? "step" : "steps"}
              </span>
            ) : (
              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-mono text-slate-400">
                No steps yet
              </span>
            )}
            {a2aDelegated && (
              <span
                data-testid="trace-a2a-badge"
                className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 px-2 py-0.5 text-[10px] font-semibold text-indigo-300"
              >
                <Waypoints className="h-3 w-3" />
                A2A Delegated
              </span>
            )}
          </div>
          {!open && oneLineTrail && (
            <div
              data-testid="trace-one-line-trail"
              className="truncate text-[11px] font-mono text-slate-400"
            >
              {oneLineTrail}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setUserOpenState({ turnKey: currentTurnKey, open: !open })}
          aria-expanded={open}
          data-testid="trace-toggle-btn"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 active:scale-95 transition"
        >
          <span>{open ? "Hide Trace" : "Show Trace"}</span>
          {open ? (
            <ChevronUp className="h-3.5 w-3.5 text-slate-300" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-slate-300" />
          )}
        </button>
      </div>

      {open && (
        <div className="border-t border-slate-800 px-4 py-3 space-y-2.5 max-h-80 overflow-y-auto">
          {trace.length === 0 ? (
            <p className="text-xs text-slate-400 font-mono">
              No ADK tool calls yet. Speak or send a command above to inspect live ADK tool calls and A2A handoffs.
            </p>
          ) : (
            trace.map((item, idx) => {
              const isA2A =
                item.type === "a2a_delegation" ||
                item.type === "a2a_response" ||
                item.type === "a2a_reply" ||
                item.agent === "recovery_agent";
              const timeLabel = formatStepTime(item.timestamp);
              const cleanArgs = item.args
                ? (stripThoughtSignatures(item.args) as Record<string, unknown>)
                : undefined;
              const cleanResult =
                item.result !== undefined ? stripThoughtSignatures(item.result) : undefined;
              const cleanText = item.text
                ? item.type === "model_reply" || item.type === "a2a_reply"
                  ? cleanTraceReplyText(item.text)
                  : stripThoughtSignatureText(item.text)
                : "";

              return (
                <div
                  key={`${currentTurnKey}-${item.step}-${item.name}-${item.type}-${idx}`}
                  className={`rounded-xl border p-2.5 text-xs font-mono ${
                    isA2A
                      ? "border-indigo-500/40 bg-indigo-950/40"
                      : "border-slate-700/80 bg-slate-950/70"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-400 tabular-nums">#{item.step}</span>
                      {isA2A ? (
                        <Waypoints className="h-3.5 w-3.5 text-indigo-400" />
                      ) : (
                        <Wrench className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      <span className="font-semibold text-white">{item.name}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {timeLabel && (
                        <span className="inline-flex items-center gap-1 text-[10px] tabular-nums text-slate-400">
                          <Clock className="h-2.5 w-2.5" />
                          {timeLabel} PKT
                        </span>
                      )}
                      {typeof item.durationMs === "number" && (
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] tabular-nums text-sky-300">
                          +{item.durationMs}ms
                        </span>
                      )}
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {item.agent}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                          isA2A
                            ? "bg-indigo-500/20 text-indigo-300"
                            : "bg-emerald-500/20 text-emerald-300"
                        }`}
                      >
                        {item.type}
                      </span>
                    </div>
                  </div>

                  {cleanArgs && Object.keys(cleanArgs).length > 0 && (
                    <pre className="mt-1 overflow-x-auto text-[11px] text-amber-200/90 whitespace-pre-wrap">
                      args: {JSON.stringify(cleanArgs, null, 2)}
                    </pre>
                  )}

                  {cleanResult !== undefined && (
                    <pre className="mt-1 overflow-x-auto text-[11px] text-emerald-200/90 whitespace-pre-wrap">
                      result: {JSON.stringify(cleanResult, null, 2)}
                    </pre>
                  )}

                  {cleanText && (
                    <p className="mt-1 text-[11px] text-slate-200 whitespace-pre-wrap">
                      {cleanText}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
