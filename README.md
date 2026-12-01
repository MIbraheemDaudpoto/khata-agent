# Khata Agent — DevFest Pakistan 2026 Buildathon

Voice-first Roman Urdu **udhaar & roznamcha ledger** built for Pakistani kiryana shopkeepers — designed for one-handed mobile use with patchy data, bright sunlight, and WhatsApp-style voice interaction.

## Live Demo URLs

- **Frontend (Web App):** https://khata-frontend-581266852033.asia-south1.run.app
- **Root Agent API (FastAPI + ADK):** https://khata-root-agent-581266852033.asia-south1.run.app
- **Recovery Agent (A2A Server):** https://khata-recovery-agent-581266852033.asia-south1.run.app

## Tech Stack

- **Frontend:** Next.js (App Router, React, TypeScript, Tailwind CSS) on Cloud Run
- **Backend API & Orchestrator:** FastAPI + Google ADK (`root_agent`) on Cloud Run
- **Multi-Agent Delegation:** Agent2Agent (A2A) Protocol (`recovery_agent` exposed via `to_a2a`)
- **AI & Speech:** Google Gemini (`gemini-3.8-flash` / Vertex AI) + Google Cloud Text-to-Speech
- **Database:** Cloud Firestore (multi-tenant per-shop isolation via `X-Shop-Id`)

## Key Features

- **Voice Commands & Multimodal Input:** Hold-to-Talk microphone (`MediaRecorder` audio capture), Roman Urdu / Urdu / English text fallback, parcha photo upload, and Urdu spoken TTS replies.
- **Confirmation Gate Before Money Writes:** Every `udhaar`, `payment`, and `expense` write is staged server-side as a time-limited, single-use proposal. Nothing touches the ledger until the shopkeeper taps **`Theek hai`** (with extra double-confirmation when exceeding a customer's credit limit).
- **WhatsApp Receipts (Parcha / Cash Memo):** Confirmed entries generate an Urdu Nastaliq & Roman Urdu receipt with a stable `txId`, one-tap **`WhatsApp par bhejo`** (`wa.me`) link, and **`Copy karein`**.
- **Per-Customer Khata History & Conversation Memory:** Tapping any customer opens their reconciled transaction ledger (`old → new` running balances, receipt IDs, masked phones), while **`Guzishta Baatein`** persists the shop's last 50 AI conversation turns across reloads.
- **Monthly Statements (`Mahina ka Hisaab`):** Per-customer month picker showing reconciled `Opening + Udhaar − Wasooli = Closing` totals, itemised monthly entries, and WhatsApp/clipboard statement sharing.
- **A2A Recovery Agent & Daily Closing (`Aaj ka Hisaab`):** Live A2A delegation for `0–30d` / `31–60d` / `60+d` overdue aging buckets, polite Roman Urdu WhatsApp reminder drafts, and date-filtered daily roznamcha summaries.

## Architecture

1. **`backend/recovery_agent/agent.py`** (A2A Server, port `8001`) — `list_overdue`, `draft_whatsapp_reminder`, `daily_closing_summary`
2. **`backend/root_agent/agent.py`** (Root ADK Agent) — customer lookup, disambiguation, proposal staging, and A2A delegation to `recovery_agent`
3. **`backend/root_agent/server.py`** (FastAPI, port `8000`) — `/api/agent`, `/api/agent/confirm`, `/api/agent/discard`, `/api/customers`, `/api/expenses`, `/api/overdue`, `/api/closing-summary`, `/api/chat-history`, `/api/reminder`, `/api/health`
4. **`frontend/`** (Next.js, port `3000`) — mobile-first kiryana UI with `Agent & A2A Trace` inspector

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
