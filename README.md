# Khata Agent — AI Munshi Workspace (DevFest Pakistan 2026 Buildathon)

Voice-first Roman Urdu **udhaar & roznamcha ledger** built for Pakistani kiryana shopkeepers — featuring a real-time **AI Munshi Workspace** with live SSE tool streaming, interactive inline action cards, full CRUD synced to Cloud Firestore, and A2A multi-agent delegation.

## The Problem

Millions of Pakistani kiryana and neighborhood stores still track credit (*udhaar*), recoveries (*wasooli*), and daily shop expenses (*roznamcha*) in paper registers (*khata*). Paper registers are slow during rush hours, vulnerable to calculation errors and forgotten entries, lack overdue aging visibility, and make sending polite payment reminders awkward.

**Khata Agent** replaces the paper register with a Roman Urdu / Urdu voice-and-parcha AI Munshi that stages every financial write for explicit shopkeeper confirmation before touching the ledger.

## Live Demo URLs

- **Frontend (Web App):** https://khata-frontend-581266852033.asia-south1.run.app
- **Root Agent API (FastAPI + ADK + SSE):** https://khata-root-agent-581266852033.asia-south1.run.app
- **Recovery Agent (A2A Server):** https://khata-recovery-agent-581266852033.asia-south1.run.app

## Tech Stack

- **Frontend:** Next.js (App Router, React, TypeScript, Tailwind CSS) on Cloud Run
- **Backend API & Orchestrator:** FastAPI + Google ADK (`root_agent`) on Cloud Run
- **Multi-Agent Delegation:** Agent2Agent (A2A) Protocol (`recovery_agent` exposed via `to_a2a`)
- **AI & Speech:** Google Gemini (`gemini-2.5-flash` / Vertex AI) + Google Cloud Text-to-Speech
- **Database:** Cloud Firestore (multi-tenant per-shop isolation via `X-Shop-Id`)

## Key Features

- **Real-Time AI Munshi Workspace (SSE Streaming):** `POST /api/agent/stream` streams live `status`, `tool_call`, `tool_result` (with `ms` latency), `a2a_event`, `action_card`, and `final` events into a split-screen workspace with a live execution timeline.
- **Voice Commands, Parcha Vision & Urdu TTS:** Hold-to-Talk microphone (`MediaRecorder` audio capture), Roman Urdu / Urdu / English text input, handwritten parcha/bill photo scanning, and Urdu spoken TTS replies (`ur-IN-Wavenet-A`).
- **Interactive Inline Action Cards & Confirmation Gate:** Every `udhaar`, `payment`, and `expense` write is staged server-side as a time-limited, single-use proposal. Disambiguation choices and confirmation cards render inline in the chat — nothing writes to Firestore until the shopkeeper taps **`Theek hai`** (with extra warnings when exceeding a customer's credit limit).
- **Full CRUD Synced in Real Time:** Create, edit, and delete customers, transactions, and expenses via voice/text tools (`update_customer`, `delete_customer`, `void_last_transaction`, `update_transaction`, `delete_transaction`, `delete_expense`) or inline UI controls with 2-step delete confirmation and CSV export.
- **Per-Customer Khata History & Monthly Statements:** Tapping any customer opens their reconciled ledger and `Mahina ka Hisaab` monthly statement with WhatsApp/clipboard sharing.
- **A2A Recovery Agent & Daily Closing (`Aaj ka Hisaab`):** Live A2A delegation for `0–30d` / `31–60d` / `60+d` overdue aging buckets, polite Roman Urdu WhatsApp reminder drafts, and daily roznamcha summaries.

## ADK + A2A Architecture

1. **`backend/recovery_agent/agent.py`** (A2A Server, port `8001`) — `list_overdue`, `draft_whatsapp_reminder`, `daily_closing_summary` exposed via `to_a2a`.
2. **`backend/root_agent/agent.py`** (Root ADK Agent) — customer lookup/CRUD, disambiguation, proposal staging, transaction editing/voiding, and A2A delegation to `recovery_agent` via `RemoteA2aAgent`.
3. **`backend/root_agent/server.py`** (FastAPI, port `8000`) — `/api/agent/stream` (SSE), `/api/agent`, `/api/agent/confirm`, `/api/agent/discard`, `/api/customers` (GET/POST/PATCH/DELETE), `/api/customers/{id}/transactions`, `/api/transactions` (GET/PATCH/DELETE), `/api/expenses` (GET/DELETE), `/api/overdue`, `/api/closing-summary`, `/api/chat-history`, `/api/reminder`, `/api/health`.
4. **`frontend/`** (Next.js, port `3000`) — Split-screen desktop / tabbed mobile AI Munshi Workspace with live execution timeline, inline action cards, Roznamcha feed, and `Agent & A2A Trace` inspector.

## How to Run Locally

### 1. Backend Setup
```bash
python -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt

cp backend/.env.example backend/.env
# Configure Gemini (GEMINI_API_KEY) or Vertex AI + Firestore ADC in backend/.env

# Optional: seed demo data for local testing
backend/.venv/bin/python -m backend.firestore_seed

# Terminal 1: Start A2A Recovery Agent (port 8001)
backend/.venv/bin/uvicorn backend.recovery_agent.agent:a2a_app --host 0.0.0.0 --port 8001

# Terminal 2: Start Root Agent FastAPI Server (port 8000)
backend/.venv/bin/uvicorn backend.root_agent.server:app --host 0.0.0.0 --port 8000
```

### 2. Frontend Setup
```bash
cd frontend
npm install
cp .env.example .env.local
# NEXT_PUBLIC_API_URL=http://localhost:8000

npm run dev
```
Open `http://localhost:3000`.

## Team

- **Solo:** Muhammad Ibraheem
