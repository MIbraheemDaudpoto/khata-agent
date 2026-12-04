# Khata Agent — AI Munshi Workspace (DevFest Pakistan 2026 Buildathon)

```
 _  ___   _    _  _____  _         _    ____ _____ _   _ _____
| |/ / | | |  / \|_   _|/ \       / \  / ___| ____| \ | |_   _|
| ' /| |_| | / _ \ | | / _ \     / _ \| |  _|  _| |  \| | | |
| . \|  _  |/ ___ \| |/ ___ \   / ___ \ |_| | |___| |\  | | |
|_|\_\_| |_/_/   \_\_/_/   \_\_/   \_\____|_____|_| \_| |_|
```

> **"Bol do, likh diya — bas confirm kar lo."**
>
> *A voice-first Roman Urdu udhaar & roznamcha ledger for Pakistani kiryana shopkeepers. The shopkeeper speaks, the AI Munshi listens, and nothing is written until the shopkeeper says "Theek hai".*

[![Live Demo](https://img.shields.io/badge/LIVE_DEMO-khata--frontend-0A513B?style=for-the-badge)](https://khata-frontend-581266852033.asia-south1.run.app)
[![DevFest Pakistan 2026](https://img.shields.io/badge/DEVFEST_PAKISTAN_2026-Buildathon-D97706?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)
[![GDG Live Pakistan](https://img.shields.io/badge/GDG_LIVE_PAKISTAN-Agents_of_Change-4285F4?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)
[![Frontend](https://img.shields.io/badge/FRONTEND-Next.js_+_TypeScript-000000?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)
[![Backend](https://img.shields.io/badge/BACKEND-FastAPI_+_Google_ADK-009688?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)
[![Agents](https://img.shields.io/badge/AGENTS-ADK_+_A2A-7C3AED?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)
[![AI](https://img.shields.io/badge/AI-Gemini_(Vertex_AI)-FF6F00?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)
[![Database](https://img.shields.io/badge/DATABASE-Firestore-FFA000?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)
[![TTS](https://img.shields.io/badge/TTS-Google_Cloud_TTS-0F6B4E?style=for-the-badge)](https://github.com/MIbraheemDaudpoto/khata-agent)

[Live Demo](https://khata-frontend-581266852033.asia-south1.run.app) • [How to Run Locally](#how-to-run-locally) • [Architecture](#adk--a2a-architecture) • [What's New](#whats-new-dec-34-2026)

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
- **AI & Speech:** Google Gemini (Vertex AI) + Google Cloud Text-to-Speech
- **Database:** Cloud Firestore (multi-tenant per-shop isolation via `X-Shop-Id`)

## Key Features

- **Real-Time AI Munshi Workspace (SSE Streaming):** `POST /api/agent/stream` streams live `status`, `tool_call`, `tool_result` (with `ms` latency), `a2a_event`, `action_card`, and `final` events into a split-screen workspace with a live execution timeline.
- **Voice Commands, Parcha Vision & Urdu TTS:** Hold-to-Talk microphone (`MediaRecorder` audio capture), Roman Urdu / Urdu / English text input, handwritten parcha/bill photo scanning, and Urdu spoken TTS replies.
- **Interactive Inline Action Cards & Confirmation Gate:** Every `udhaar`, `payment`, and `expense` write is staged server-side as a time-limited, single-use proposal. Disambiguation choices and confirmation cards render inline in the chat — nothing writes to Firestore until the shopkeeper taps **`Theek hai`** (with extra warnings when exceeding a customer's credit limit).
- **Full CRUD Synced in Real Time:** Create, edit, and delete customers, transactions, and expenses via voice/text tools or inline UI controls, with delete confirmation and CSV export.
- **Per-Customer Khata History & Monthly Statements:** Tapping any customer opens their reconciled ledger and `Mahina ka Hisaab` monthly statement with WhatsApp/clipboard sharing.
- **A2A Recovery Agent & Daily Closing (`Aaj ka Hisaab`):** Live A2A delegation for `0–30d` / `31–60d` / `60+d` overdue aging buckets, polite Roman Urdu WhatsApp reminder drafts, and daily roznamcha summaries.
- **Downloadable Receipt PNG:** Every confirmed entry produces a receipt that can be downloaded as a PNG image.
- **Dukaan Backup:** Every shop gets a backup code. Copy the code once, and the whole khata can be restored on any browser or phone by pasting it — a lost phone or cleared browser no longer loses the shop's ledger. Restoring checks the code against a read-only `GET /api/shop/exists` endpoint first, so a mistyped code never wipes or replaces the current shop.

## What's New (Dec 3–4, 2026)

- **Dukaan Counter Hero:** full-width hero with today's Wasooli / Kharch / Net, Kul Baqaya, customers and overdue totals, and an urgent-first list of customers who need attention.
- **Warm Bazaar theme:** cream and amber palette, high-contrast text, built for a shop counter, not a dashboard.
- **Honest loading states:** skeleton loaders and loading lines that say what the agent is actually doing, with a timer — no fake zeroes, no fake "done".
- **Draft wording fix:** before confirmation the app now says the entry is *not yet saved*. It never claims the money is written before the shopkeeper confirms.
- **Delete confirmation:** deleting an entry names the entry, amount and date, and asks first.
- **Clean traces:** the Agent & A2A Trace shows only the current turn's steps.

## ADK + A2A Architecture

1. **`backend/recovery_agent/agent.py`** (A2A Server, port `8001`) — `list_overdue`, `draft_whatsapp_reminder`, `daily_closing_summary` exposed via `to_a2a`.
2. **`backend/root_agent/agent.py`** (Root ADK Agent) — customer lookup/CRUD, disambiguation, proposal staging, transaction editing/voiding, and A2A delegation to `recovery_agent` via `RemoteA2aAgent`.
3. **`backend/root_agent/server.py`** (FastAPI, port `8000`) — `/api/agent/stream` (SSE), `/api/agent`, `/api/agent/confirm`, `/api/agent/discard`, `/api/customers` (GET/POST/PATCH/DELETE), `/api/customers/{id}/transactions`, `/api/transactions` (GET/PATCH/DELETE), `/api/expenses` (GET/DELETE), `/api/overdue`, `/api/closing-summary`, `/api/chat-history`, `/api/reminder`, `/api/shop/exists`, `/api/health`.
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

## Demo Data

The demo shop ("Bismillah Kiryana Store") uses made-up test data, not a real shopkeeper's khata.

## Team

- **Solo:** Muhammad Ibraheem — Code Slogers, GC University Hyderabad
- **Built for:** DevFest Pakistan 2026 Buildathon (GDG Live Pakistan), theme "Agents of Change"
