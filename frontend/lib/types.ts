export interface Transaction {
  txId: string;
  type: "udhaar" | "payment" | "expense";
  items: string;
  amount: number;
  method?: string;
  source?: string;
  date: string;
  timestamp: string;
  customer_id?: string;
  customer_name?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  area: string;
  currentBalance: number;
  creditLimit: number;
  daysOverdue: number;
  agingBucket?: "0-30" | "31-60" | "60+";
  lastTransactionDate: string;
  lastItems: string;
  transactions?: Transaction[];
}

export interface AgingBucketSummary {
  count: number;
  totalBalance: number;
}

export interface OverdueResponse {
  status: string;
  minDays: number;
  count: number;
  totalOverdueAmount: number;
  agingBuckets: {
    "0-30": AgingBucketSummary;
    "31-60": AgingBucketSummary;
    "60+": AgingBucketSummary;
  };
  customers: Customer[];
}

export interface Expense {
  id: string;
  category: string;
  amount: number;
  note: string;
  paymentMethod: string;
  date: string;
  createdAt: string;
}

export interface ClosingSummaryResponse {
  status: string;
  date: string;
  shopName: string;
  udhaarGivenToday: number;
  udhaarTransactionsToday: number;
  paymentsRecoveredToday: number;
  paymentTransactionsToday: number;
  paymentByMethod: Record<string, number>;
  expensesToday: number;
  expensesCountToday: number;
  expensesList: Expense[];
  netCashFlow: number;
  netCashFlowToday: number;
  totalOutstandingKhata: number;
  activeCreditCustomers: number;
  totalCustomers: number;
  overdueOver30DaysCount: number;
  overdueOver30DaysAmount: number;
  todayTransactions: Transaction[];
}

export interface TraceStep {
  step: number;
  agent: string;
  type: "tool_call" | "tool_response" | "a2a_delegation" | "a2a_response" | "a2a_reply" | "model_reply";
  name: string;
  args?: Record<string, unknown>;
  result?: unknown;
  text?: string;
  timestamp: string;
  elapsedMs?: number;
  durationMs?: number;
}

export type TransactionState =
  | "preparing"
  | "awaiting_approval"
  | "saving"
  | "saved"
  | "failed"
  | "expired";

export interface ProposalItem {
  name: string;
  qty?: number | string | null;
  unit?: string | null;
  amount: number;
}

export interface Proposal {
  proposal_id: string;
  kind: "udhaar" | "payment" | "expense";
  customer_id: string | null;
  customer_name: string | null;
  area: string | null;
  items: ProposalItem[];
  total: number;
  new_balance: number | null;
  credit_limit: number | null;
  over_limit_by: number;
  session_id: string;
  created_at: string;
  expires_at: string;
}

export interface ConfirmProposalResponse {
  status: "saved";
  txId?: string;
  proposal_id: string;
  kind: "udhaar" | "payment" | "expense";
  customer_id: string | null;
  customer_name: string | null;
  total: number;
  new_balance: number | null;
  result?: Record<string, unknown>;
  reply: string;
  spoken_reply?: string;
  tts_audio_base64?: string | null;
  tts_mime_type?: string;
}

export interface ConfirmedReceipt extends ConfirmProposalResponse {
  txId: string;
  shortId: string;
  area: string | null;
  phone: string | null;
  items: ProposalItem[];
  oldBalance: number | null;
  timestamp: string;
}

export type ChatTurnOutcome =
  | "proposed"
  | "confirmed"
  | "discarded"
  | "read_only"
  | "failed";

export interface ChatTraceSummary {
  step_count: number;
  total_duration_ms: number;
  a2a_delegated: boolean;
}

export interface ChatTurn {
  turn_id: string;
  shop_id?: string;
  session_id: string;
  prompt_text?: string | null;
  heard_text?: string | null;
  reply: string;
  spoken_reply?: string;
  proposal_id?: string | null;
  proposal_kind?: "udhaar" | "payment" | "expense" | null;
  proposal_total?: number | null;
  outcome: ChatTurnOutcome;
  outcome_label?: string;
  receipt?: ConfirmedReceipt | null;
  trace?: TraceStep[];
  trace_summary?: ChatTraceSummary;
  created_at: string;
  updated_at?: string;
}

export interface AgentResponse {
  turn_id?: string;
  session_id: string;
  heard_text?: string | null;
  reply: string;
  spoken_reply?: string;
  tts_audio_base64?: string | null;
  tts_mime_type?: string;
  a2a_delegated: boolean;
  mutated?: boolean;
  trace: TraceStep[];
  proposal?: Proposal | null;
}

export interface LiveExecutionStep {
  id: string;
  step: number;
  agent: string;
  tool: string;
  args?: Record<string, unknown>;
  result?: unknown;
  status: "running" | "done" | "a2a";
  durationMs?: number;
  timestamp: string;
  detail?: string;
}

export interface DisambiguationChoice {
  id: string;
  label: string;
  name: string;
  area: string;
  balance: number;
}

export type ActionCard =
  | {
      type: "disambiguation";
      choices: DisambiguationChoice[];
    }
  | {
      type: "confirm_delete_customer";
      customer_id: string;
      customer_name: string;
      area?: string;
      balance: number;
    }
  | {
      type: "proposal";
      proposal_id: string;
      kind: "udhaar" | "payment" | "expense";
      customer_id: string | null;
      customer_name: string | null;
      area: string | null;
      items: ProposalItem[];
      amount: number;
      total: number;
      new_balance: number | null;
      credit_limit: number | null;
      over_limit: boolean;
      over_limit_by: number;
      expires_at: string;
    };

export interface LedgerFeedTransaction extends Transaction {
  customer_id?: string;
  customer_name?: string;
  area?: string;
  category?: string;
}

export interface HealthResponse {
  status: string;
  firestoreMode: string;
  geminiKeyConfigured: boolean;
  recoveryAgentUrl: string;
  recoveryA2AOnline: boolean;
  recoveryAgentName: string | null;
}
