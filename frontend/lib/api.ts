import type {
  ActionCard,
  AgentResponse,
  ChatTurn,
  ClosingSummaryResponse,
  ConfirmProposalResponse,
  Customer,
  Expense,
  HealthResponse,
  LedgerFeedTransaction,
  OverdueResponse,
  Transaction,
  TransactionState,
} from "./types";

export type { TransactionState };

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:8000";

const SHOP_ID_KEY = "khata_shop_id";
const SESSION_ID_KEY = "khata_session_id";
const BACKUP_COPIED_KEY = "khata_backup_copied";
const AGENT_TIMEOUT_MS = 50000;

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidShopUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

export function setShopId(shopId: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SHOP_ID_KEY, shopId.trim());
}

export function getBackupCopied(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(BACKUP_COPIED_KEY) === "true";
  } catch {
    return false;
  }
}

export function markBackupCopied(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BACKUP_COPIED_KEY, "true");
  } catch {
    // ignore storage errors
  }
}

export async function checkShopExists(
  shopId: string
): Promise<{ exists: boolean; customer_count: number }> {
  const res = await fetch(
    `${API_BASE}/api/shop/exists?shop_id=${encodeURIComponent(shopId.trim())}`
  );
  if (!res.ok) {
    throw new ApiError(`Shop check failed (${res.status})`, res.status);
  }
  return res.json() as Promise<{ exists: boolean; customer_count: number }>;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function getShopId(): string {
  if (typeof window === "undefined") return "demo_shop";
  try {
    const existing = window.localStorage.getItem(SHOP_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{3,64}$/.test(existing)) {
      return existing;
    }
    const created = generateUuid();
    window.localStorage.setItem(SHOP_ID_KEY, created);
    return created;
  } catch {
    return "demo_shop";
  }
}

export function getSessionId(): string {
  if (typeof window === "undefined") return "demo_session";
  try {
    const existing = window.localStorage.getItem(SESSION_ID_KEY);
    if (existing && existing.length >= 4) {
      return existing;
    }
    const created = generateUuid();
    window.localStorage.setItem(SESSION_ID_KEY, created);
    return created;
  } catch {
    return "demo_session";
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Shop-Id": getShopId(),
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = body.detail;
    } catch {
      // ignore non-JSON error
    }
    throw new ApiError(detail, res.status);
  }
  return res.json() as Promise<T>;
}

export function fetchHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/api/health");
}

export function fetchCustomers(): Promise<{
  status: string;
  count: number;
  totalReceivable: number;
  customers: Customer[];
}> {
  return requestJson("/api/customers");
}

export function createCustomer(payload: {
  name: string;
  area: string;
  phone?: string;
  credit_limit?: number;
}): Promise<{ status: string; customer: Customer }> {
  return requestJson("/api/customers", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchOverdue(minDays = 1): Promise<OverdueResponse> {
  return requestJson(`/api/overdue?min_days=${minDays}`);
}

export function fetchClosingSummary(): Promise<ClosingSummaryResponse> {
  return requestJson("/api/closing-summary");
}

export function fetchExpenses(date?: string): Promise<{
  status: string;
  count: number;
  totalAmount: number;
  expenses: Expense[];
}> {
  const qs = date ? `?date=${encodeURIComponent(date)}` : "";
  return requestJson(`/api/expenses${qs}`);
}

export function draftReminder(
  customerId: string,
  tone: "polite" | "firm" | "urdu" = "polite"
): Promise<{
  status: string;
  customer_id: string;
  customer_name: string;
  phone: string;
  currentBalance: number;
  daysOverdue: number;
  tone: string;
  whatsappMessage: string;
}> {
  return requestJson("/api/reminder", {
    method: "POST",
    body: JSON.stringify({ customer_id: customerId, tone }),
  });
}

export async function sendToAgent(
  payload: {
    text?: string;
    audio_base64?: string;
    audio_mime_type?: string;
    image_base64?: string;
    image_mime_type?: string;
    session_id: string;
  },
  externalSignal?: AbortSignal
): Promise<AgentResponse> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException("Cancelled by user", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timeoutId = setTimeout(() => controller.abort(), AGENT_TIMEOUT_MS);
  try {
    return await requestJson<AgentResponse>("/api/agent", {
      method: "POST",
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      if (externalSignal?.aborted) {
        throw err;
      }
      throw new Error(
        "Jawab aane mein zyada waqt lag gaya (50s timeout). Meherbani karke dobara koshish karein."
      );
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function confirmProposal(
  proposalId: string,
  sessionId: string
): Promise<ConfirmProposalResponse> {
  return requestJson<ConfirmProposalResponse>("/api/agent/confirm", {
    method: "POST",
    body: JSON.stringify({
      proposal_id: proposalId,
      session_id: sessionId,
    }),
  });
}

export async function discardProposal(
  proposalId: string,
  sessionId: string
): Promise<{ status: string; proposal_id: string }> {
  return requestJson("/api/agent/discard", {
    method: "POST",
    body: JSON.stringify({
      proposal_id: proposalId,
      session_id: sessionId,
    }),
  });
}

export function fetchChatHistory(limit = 50): Promise<{
  status: string;
  count: number;
  turns: ChatTurn[];
}> {
  return requestJson(`/api/chat-history?limit=${limit}`);
}

export function updateCustomer(
  customerId: string,
  payload: {
    name?: string;
    area?: string;
    phone?: string;
    credit_limit?: number;
  }
): Promise<{ status: string; customer: Customer }> {
  return requestJson(`/api/customers/${encodeURIComponent(customerId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteCustomer(
  customerId: string
): Promise<{ status: string; deleted: boolean; customer_id: string }> {
  return requestJson(`/api/customers/${encodeURIComponent(customerId)}`, {
    method: "DELETE",
  });
}

export function fetchCustomerTransactions(customerId: string): Promise<{
  status: string;
  customer: Customer;
  transactions: Transaction[];
}> {
  return requestJson(`/api/customers/${encodeURIComponent(customerId)}/transactions`);
}

export function fetchAllTransactions(limit = 100): Promise<{
  status: string;
  count: number;
  transactions: LedgerFeedTransaction[];
}> {
  return requestJson(`/api/transactions?limit=${limit}`);
}

export function updateTransaction(
  txId: string,
  payload: { amount?: number; items?: string; customer_id?: string }
): Promise<{ status: string; updated: boolean; txId: string; currentBalance: number }> {
  return requestJson(`/api/transactions/${encodeURIComponent(txId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteTransaction(
  txId: string,
  customerId?: string
): Promise<{ status: string; deleted: boolean; txId: string; currentBalance: number }> {
  const qs = customerId ? `?customer_id=${encodeURIComponent(customerId)}` : "";
  return requestJson(`/api/transactions/${encodeURIComponent(txId)}${qs}`, {
    method: "DELETE",
  });
}

export function deleteExpense(
  expenseId: string
): Promise<{ status: string; deleted: boolean; expense_id: string }> {
  return requestJson(`/api/expenses/${encodeURIComponent(expenseId)}`, {
    method: "DELETE",
  });
}

export interface StreamAgentCallbacks {
  onStatus?: (message: string) => void;
  onToolCall?: (ev: {
    step: number;
    agent: string;
    tool: string;
    args?: Record<string, unknown>;
    timestamp: string;
  }) => void;
  onToolResult?: (ev: {
    step: number;
    agent: string;
    tool: string;
    result?: unknown;
    duration_ms?: number;
    timestamp: string;
  }) => void;
  onA2aEvent?: (ev: {
    target: string;
    status: string;
    detail?: string;
    step?: number;
    timestamp?: string;
  }) => void;
  onActionCard?: (card: ActionCard) => void;
}

export async function streamAgent(
  payload: {
    text?: string;
    audio_base64?: string;
    audio_mime_type?: string;
    image_base64?: string;
    image_mime_type?: string;
    session_id: string;
  },
  callbacks: StreamAgentCallbacks,
  externalSignal?: AbortSignal
): Promise<AgentResponse> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException("Cancelled by user", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timeoutId = setTimeout(() => controller.abort(), AGENT_TIMEOUT_MS);

  try {
    const res = await fetch(`${API_BASE}/api/agent/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shop-Id": getShopId(),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (res.status === 404 || res.status === 405) {
      clearTimeout(timeoutId);
      return await sendToAgent(payload, externalSignal);
    }

    if (!res.ok) {
      let detail = `Request failed (${res.status})`;
      try {
        const body = await res.json();
        if (body?.detail) detail = body.detail;
      } catch {
        // ignore
      }
      throw new ApiError(detail, res.status);
    }

    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream") || !res.body) {
      return (await res.json()) as AgentResponse;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let finalResponse: AgentResponse | null = null;

    const processFrame = (frame: string) => {
      const lines = frame.split(/\r?\n/);
      let eventType = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) return;
      const rawData = dataLines.join("\n");
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawData) as Record<string, unknown>;
      } catch {
        return;
      }

      if (eventType === "status" && typeof parsed.message === "string") {
        callbacks.onStatus?.(parsed.message);
      } else if (eventType === "tool_call") {
        callbacks.onToolCall?.(
          parsed as {
            step: number;
            agent: string;
            tool: string;
            args?: Record<string, unknown>;
            timestamp: string;
          }
        );
      } else if (eventType === "tool_result") {
        callbacks.onToolResult?.(
          parsed as {
            step: number;
            agent: string;
            tool: string;
            result?: unknown;
            duration_ms?: number;
            timestamp: string;
          }
        );
      } else if (eventType === "a2a_event") {
        callbacks.onA2aEvent?.(
          parsed as {
            target: string;
            status: string;
            detail?: string;
            step?: number;
            timestamp?: string;
          }
        );
      } else if (eventType === "action_card") {
        callbacks.onActionCard?.(parsed as unknown as ActionCard);
      } else if (eventType === "error") {
        throw new Error(String(parsed.detail || "Agent streaming error"));
      } else if (eventType === "final") {
        finalResponse = parsed as unknown as AgentResponse;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        if (frame.trim()) {
          processFrame(frame);
        }
      }
    }
    if (buffer.trim()) {
      processFrame(buffer);
    }

    if (!finalResponse) {
      throw new Error("Stream ended without final agent response.");
    }
    return finalResponse;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      if (externalSignal?.aborted) {
        throw err;
      }
      throw new Error(
        "Jawab aane mein zyada waqt lag gaya (50s timeout). Meherbani karke dobara koshish karein."
      );
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}
