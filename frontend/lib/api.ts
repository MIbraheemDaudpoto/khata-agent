import type {
  AgentResponse,
  ChatTurn,
  ClosingSummaryResponse,
  ConfirmProposalResponse,
  Customer,
  Expense,
  HealthResponse,
  OverdueResponse,
  TransactionState,
} from "./types";

export type { TransactionState };

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:8000";

const SHOP_ID_KEY = "khata_shop_id";
const SESSION_ID_KEY = "khata_session_id";
const AGENT_TIMEOUT_MS = 50000;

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
