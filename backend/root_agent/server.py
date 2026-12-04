"""FastAPI server for Khata Agent (`root_agent` + Firestore + A2A trace).

Endpoints:
- POST /api/agent           (accepts text or audio_base64 + session_id)
- GET  /api/customers       (all khata customers)
- GET  /api/overdue         (overdue accounts + aging buckets)
- GET  /api/closing-summary ("Aaj ka Hisaab" daily closing summary)
- POST /api/reminder        (draft WhatsApp reminder for a customer)
- POST /api/seed            (re-seed demo shop customers)
- GET  /api/health          (health & A2A status)
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import json
import os
import re
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.cloud import texttospeech
from google.genai import types
from pydantic import BaseModel, Field

from backend.db import (
    ProposalAlreadyConfirmedError,
    ProposalExpiredError,
    ProposalNotFoundError,
    claim_proposal_for_confirm,
    delete_customer as db_delete_customer,
    delete_expense as db_delete_expense,
    delete_transaction as db_delete_transaction,
    get_current_shop_id,
    get_customer,
    get_customer_ledger as db_get_customer_ledger,
    list_all_transactions,
    list_chat_turns,
    check_shop_exists,
    list_customers,
    list_expenses,
    mark_proposal_discarded,
    now_pkt,
    reset_current_shop_id,
    save_chat_turn,
    save_proposal,
    set_current_shop_id,
    update_chat_turn_by_proposal,
    update_customer as db_update_customer,
    update_transaction as db_update_transaction,
    using_cloud_firestore,
)
from backend.firestore_seed import seed_customers
from backend.recovery_agent.agent import (
    daily_closing_summary,
    draft_whatsapp_reminder,
    list_overdue,
)
from backend.root_agent.agent import (
    RECOVERY_AGENT_URL,
    add_udhaar,
    begin_proposal_staging,
    create_customer,
    end_proposal_staging,
    format_proposal_items_summary,
    get_staged_proposal,
    log_expense,
    record_payment,
    root_agent,
    to_public_proposal,
)

load_dotenv()

if os.getenv("GEMINI_API_KEY") and not os.getenv("GOOGLE_API_KEY"):
    os.environ["GOOGLE_API_KEY"] = os.environ["GEMINI_API_KEY"]

APP_NAME = "khata_agent_app"
session_service = InMemorySessionService()
runner = Runner(
    app_name=APP_NAME,
    agent=root_agent,
    session_service=session_service,
    auto_create_session=True,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not list_customers():
        seed_customers()
    yield


_is_cloud_run = bool(os.getenv("K_SERVICE"))
_active_model = os.getenv("KHATA_MODEL", "gemini-2.5-flash")

app = FastAPI(
    title="Khata Agent API",
    description=(
        f"AI Munshi for Pakistani Kiryana Shops powered by Google ADK, "
        f"{_active_model}, A2A Protocol, Cloud Text-to-Speech, and Firestore."
    ),
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None if _is_cloud_run else "/docs",
    redoc_url=None if _is_cloud_run else "/redoc",
    openapi_url=None if _is_cloud_run else "/openapi.json",
)


@app.middleware("http")
async def shop_context_and_security_headers(request: Request, call_next):
    tok = set_current_shop_id(request.headers.get("X-Shop-Id"))
    try:
        response = await call_next(request)
    finally:
        reset_current_shop_id(tok)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://khata-frontend-581266852033.asia-south1.run.app",
        "https://khata-frontend-m3hkkgykeq-el.a.run.app",
        "http://localhost:3000",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


class AgentRequest(BaseModel):
    text: str | None = Field(default=None, description="User query in Roman Urdu, Urdu, or English.")
    audio_base64: str | None = Field(default=None, description="Base64 encoded audio (optional data URL prefix allowed).")
    audio_mime_type: str = Field(default="audio/webm", description="MIME type for audio_base64 (e.g. audio/webm, audio/wav, audio/mp4).")
    image_base64: str | None = Field(default=None, description="Base64 encoded bill/parcha photo (optional data URL prefix allowed).")
    image_mime_type: str = Field(default="image/jpeg", description="MIME type for image_base64 (e.g. image/jpeg, image/png, image/webp).")
    session_id: str = Field(default="demo_session", description="Conversation session ID.")
    user_id: str = Field(default="shopkeeper_demo", description="User/shopkeeper ID.")


class ConfirmProposalRequest(BaseModel):
    proposal_id: str = Field(..., min_length=1, description="Staged proposal ID returned by POST /api/agent.")
    session_id: str = Field(..., min_length=1, description="Session ID that owns this proposal.")


class ReminderRequest(BaseModel):
    customer_id: str
    tone: str = "polite"


class CreateCustomerRequest(BaseModel):
    name: str = Field(..., min_length=1, description="Customer full name.")
    area: str = Field(..., min_length=1, description="Locality / neighborhood.")
    phone: str = Field(default="", description="Optional phone number.")
    credit_limit: float = Field(default=5000.0, gt=0, description="Credit limit in PKR.")


class UpdateCustomerRequest(BaseModel):
    name: str | None = Field(default=None, description="Updated customer name.")
    area: str | None = Field(default=None, description="Updated area / locality.")
    phone: str | None = Field(default=None, description="Updated phone number.")
    credit_limit: float | None = Field(default=None, gt=0, description="Updated credit limit in PKR.")


class UpdateTransactionRequest(BaseModel):
    amount: float | None = Field(default=None, gt=0, description="Corrected amount in PKR.")
    items: str | None = Field(default=None, description="Corrected item description.")
    customer_id: str | None = Field(default=None, description="Optional customer ID.")


def _decode_data_url_b64(raw_b64: str, default_mime: str) -> tuple[bytes, str]:
    raw = raw_b64.strip()
    mime = default_mime
    if raw.startswith("data:") and "," in raw:
        header, raw = raw.split(",", 1)
        if ";" in header:
            mime = header[5:].split(";", 1)[0] or mime
    return base64.b64decode(raw), mime


_tts_client: texttospeech.TextToSpeechClient | None = None

_TAG_HEARD_RE = re.compile(r"<heard>(.*?)</heard>", re.DOTALL | re.IGNORECASE)
_TAG_REPLY_RE = re.compile(r"<reply>(.*?)</reply>", re.DOTALL | re.IGNORECASE)
_TAG_SPOKEN_RE = re.compile(r"<spoken>(.*?)</spoken>", re.DOTALL | re.IGNORECASE)
_EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U00002600-\U000027BF"
    "\U0000FE00-\U0000FE0F"
    "\U0000200D"
    "]+",
    flags=re.UNICODE,
)


def _get_tts_client() -> texttospeech.TextToSpeechClient:
    global _tts_client
    if _tts_client is None:
        _tts_client = texttospeech.TextToSpeechClient()
    return _tts_client


def _sanitize_tts_text(text: str) -> str:
    """Strip markdown formatting, bullet markers, and emojis for clean TTS output."""
    cleaned = text or ""
    cleaned = re.sub(r"\[([^\]]+)\]\([^\)]+\)", r"\1", cleaned)
    cleaned = re.sub(r"[#*_`~>|]", " ", cleaned)
    cleaned = re.sub(r"(?m)^\s*[-•]+\s*", "", cleaned)
    cleaned = re.sub(r"\s+-\s+", " ", cleaned)
    cleaned = _EMOJI_RE.sub(" ", cleaned)
    cleaned = re.sub(r"\bRs\.?\s*", "روپے ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _parse_agent_tags(raw_text: str, had_audio: bool) -> tuple[str | None, str, str]:
    """Extract (heard_text, clean_reply, sanitized_spoken_reply) from agent output."""
    heard_match = _TAG_HEARD_RE.search(raw_text)
    reply_match = _TAG_REPLY_RE.search(raw_text)
    spoken_match = _TAG_SPOKEN_RE.search(raw_text)

    heard_text: str | None = None
    if had_audio:
        heard_text = heard_match.group(1).strip() if heard_match else ""

    if reply_match:
        reply_text = reply_match.group(1).strip()
    else:
        reply_text = _TAG_HEARD_RE.sub("", raw_text)
        reply_text = _TAG_SPOKEN_RE.sub("", reply_text)
        reply_text = re.sub(r"</?reply>", "", reply_text, flags=re.IGNORECASE).strip()

    if not reply_text:
        reply_text = "Maaf kijiye, main samajh nahi saka. Dobara boliyega."

    if spoken_match:
        spoken_text = _sanitize_tts_text(spoken_match.group(1).strip())
    else:
        spoken_text = _sanitize_tts_text(reply_text)

    return heard_text, reply_text, spoken_text


def _synthesize_urdu_tts_sync(text: str) -> str | None:
    """Synthesize Urdu MP3 audio via Google Cloud Text-to-Speech and return base64."""
    if not text or not text.strip():
        return None
    voice_name = os.getenv("KHATA_TTS_VOICE", "ur-IN-Chirp3-HD-Aoede")
    lang_code = "-".join(voice_name.split("-")[:2]) if "-" in voice_name else "ur-IN"
    client = _get_tts_client()
    response = client.synthesize_speech(
        input=texttospeech.SynthesisInput(text=text[:1200]),
        voice=texttospeech.VoiceSelectionParams(
            language_code=lang_code,
            name=voice_name,
        ),
        audio_config=texttospeech.AudioConfig(
            audio_encoding=texttospeech.AudioEncoding.MP3,
        ),
    )
    return base64.b64encode(response.audio_content).decode("ascii")


def _extract_text_parts(content: types.Content | None) -> str:
    if not content or not content.parts:
        return ""
    texts: list[str] = []
    for part in content.parts:
        if getattr(part, "text", None):
            texts.append(part.text)
    return "\n".join(texts).strip()


def _has_gemini_auth() -> bool:
    if os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY"):
        return True
    use_vertex = (
        os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "").lower() == "true"
        or os.getenv("GOOGLE_GENAI_USE_ENTERPRISE", "").lower() == "true"
    )
    return bool(use_vertex and os.getenv("GOOGLE_CLOUD_PROJECT"))


@app.get("/api/health")
async def health() -> dict[str, Any]:
    a2a_online = False
    a2a_card_name = None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{RECOVERY_AGENT_URL}/.well-known/agent-card.json")
            if resp.status_code == 200:
                a2a_online = True
                a2a_card_name = resp.json().get("name")
    except Exception:
        a2a_online = False

    return {
        "status": "ok",
        "firestoreMode": "cloud" if using_cloud_firestore() else "local_json",
        "geminiKeyConfigured": _has_gemini_auth(),
        "recoveryAgentUrl": RECOVERY_AGENT_URL,
        "recoveryA2AOnline": a2a_online,
        "recoveryAgentName": a2a_card_name,
    }


def _fmt_rs_num(val: float) -> str:
    return f"{int(val):,}" if float(val).is_integer() else f"{val:,.2f}"


def _build_turn_outcome_label(
    outcome: str,
    *,
    kind: str | None = None,
    total: float | None = None,
    prompt_text: str | None = None,
    reply_text: str = "",
    a2a_delegated: bool = False,
) -> str:
    """Create a concise one-line Roman Urdu outcome label for a persisted chat turn."""
    kind_title = {"udhaar": "Udhaar", "payment": "Wasooli", "expense": "Kharch"}.get(
        str(kind or ""), "Entry"
    )
    amt_str = f"Rs. {_fmt_rs_num(float(total))}" if total is not None else ""

    if outcome == "confirmed":
        return f"{kind_title} {amt_str} — confirm hua".strip()
    if outcome == "discarded":
        return "Discard hua"
    if outcome == "proposed":
        return f"{kind_title} {amt_str} — tasdeeq baqi".strip()
    if outcome == "failed":
        return "Masla aaya — fail hua"

    lower_q = (prompt_text or "").lower()
    rs_match = re.search(r"Rs\.?\s*([\d,]+(?:\.\d+)?)", reply_text)
    if "aaj ka hisaab" in lower_q or "closing" in lower_q:
        return f"Aaj ka Hisaab — Rs. {rs_match.group(1)}" if rs_match else "Aaj ka Hisaab (A2A)"
    if rs_match and any(k in lower_q for k in ("balance", "hisaab", "baqaya", "bakaya")):
        return f"Balance poocha — Rs. {rs_match.group(1)}"
    if a2a_delegated:
        return "Aaj ka Hisaab / Recovery (A2A)"
    first_line = re.sub(r"[#*_`]+", "", (reply_text or "").splitlines()[0] if reply_text else "").strip()
    return first_line[:64] or "Jawab diya"


def _sanitize_trace_for_storage(trace: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return a Firestore/JSON-safe copy of trace steps (recursively stripping thought signatures)."""
    def _strip(obj: Any) -> Any:
        if isinstance(obj, list):
            return [_strip(item) for item in obj]
        if isinstance(obj, dict):
            cleaned: dict[str, Any] = {}
            for k, v in obj.items():
                if "thought_signature" in str(k).lower():
                    continue
                cleaned[str(k)] = _strip(v)
            return cleaned
        if isinstance(obj, (str, int, float, bool)) or obj is None:
            return obj
        return str(obj)

    return _strip(trace)


def _build_trace_summary(
    trace: list[dict[str, Any]],
    turn_start: float,
    a2a_delegated: bool,
) -> dict[str, Any]:
    total_ms = (
        int(trace[-1]["elapsedMs"])
        if trace and isinstance(trace[-1].get("elapsedMs"), (int, float))
        else round((time.perf_counter() - turn_start) * 1000)
    )
    return {
        "step_count": len(trace),
        "total_duration_ms": total_ms,
        "a2a_delegated": bool(a2a_delegated),
    }


_MUTATING_TOOLS = {
    "create_customer",
    "update_customer",
    "void_last_transaction",
    "delete_transaction",
    "update_transaction",
    "delete_expense",
    "add_udhaar",
    "record_payment",
    "log_expense",
}


def _build_user_message(payload: AgentRequest) -> types.Content:
    """Validate AgentRequest and build a Gemini Content message with audio/image/text parts."""
    if not payload.text and not payload.audio_base64 and not payload.image_base64:
        raise HTTPException(
            status_code=400,
            detail="Provide at least one of 'text', 'audio_base64', or 'image_base64'.",
        )

    if not _has_gemini_auth():
        raise HTTPException(
            status_code=400,
            detail=(
                "Gemini auth is not configured. Set GOOGLE_API_KEY/GEMINI_API_KEY, "
                "or set GOOGLE_GENAI_USE_VERTEXAI=true with GOOGLE_CLOUD_PROJECT and ADC."
            ),
        )

    parts: list[types.Part] = []
    if payload.audio_base64:
        try:
            audio_bytes, mime_type = _decode_data_url_b64(
                payload.audio_base64, payload.audio_mime_type or "audio/webm"
            )
            parts.append(types.Part.from_bytes(data=audio_bytes, mime_type=mime_type))
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid base64 audio payload: {exc}") from exc

    if payload.image_base64:
        try:
            img_bytes, img_mime = _decode_data_url_b64(
                payload.image_base64, payload.image_mime_type or "image/jpeg"
            )
            parts.append(types.Part.from_bytes(data=img_bytes, mime_type=img_mime))
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid base64 image payload: {exc}") from exc

    if payload.text:
        parts.append(types.Part.from_text(text=payload.text.strip()))
    elif payload.audio_base64:
        parts.append(
            types.Part.from_text(
                text=(
                    "First transcribe what the shopkeeper actually said inside <heard>...</heard>. "
                    "If the audio is silent, noise-only, unclear, or ambiguous, do NOT guess or invent an entry, "
                    "do NOT call propose_udhaar, propose_payment, or propose_expense, and reply exactly: "
                    "<heard></heard>"
                    "<reply>Awaaz saaf nahi aayi, meherbani karke dobara bolein.</reply>"
                    "<spoken>آواز صاف نہیں آئی، مہربانی کرکے دوبارہ بولیں۔</spoken>"
                )
            )
        )
    elif payload.image_base64:
        parts.append(
            types.Part.from_text(
                text=(
                    "Read this handwritten parcha, kiryana list, or supplier bill carefully. "
                    "Extract only clearly legible items, quantities, and total amount. "
                    "State whether it looks like a customer udhaar or a shop expense (Roznamcha). "
                    "If legible and target is clear, call propose_udhaar or propose_expense (never auto-write); "
                    "if anything is blurry or missing, ask the shopkeeper to clarify before proposing."
                )
            )
        )

    return types.Content(role="user", parts=parts)


def _sse_event(event_type: str, data: dict[str, Any]) -> str:
    """Format a single Server-Sent Event frame."""
    return f"event: {event_type}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n"


@app.post("/api/agent/stream")
async def stream_khata_agent(payload: AgentRequest) -> StreamingResponse:
    """Real-time SSE streaming endpoint for AI Munshi workspace."""
    user_message = _build_user_message(payload)
    shop_id = get_current_shop_id()
    scoped_session_id = f"{shop_id}:{payload.session_id}"

    async def event_generator():
        shop_tok = set_current_shop_id(shop_id)
        staging_tokens = begin_proposal_staging(payload.session_id)
        trace: list[dict[str, Any]] = []
        final_reply_chunks: list[str] = []
        seen_reply_keys: set[tuple[str, str, str]] = set()
        a2a_delegated = False
        mutated = False
        step_counter = 0
        turn_start = time.perf_counter()
        last_step_time = turn_start
        tool_starts: dict[str, float] = {}
        disambiguation_choices: list[dict[str, Any]] | None = None
        pending_delete_card: dict[str, Any] | None = None

        def _add_trace(entry: dict[str, Any]) -> dict[str, Any]:
            nonlocal last_step_time
            now_perf = time.perf_counter()
            entry["elapsedMs"] = round((now_perf - turn_start) * 1000)
            entry["durationMs"] = round((now_perf - last_step_time) * 1000)
            last_step_time = now_perf
            trace.append(entry)
            return entry

        try:
            yield _sse_event("status", {"message": "Samajh raha hoon..."})

            async for event in runner.run_async(
                user_id=f"{shop_id}:{payload.user_id}",
                session_id=scoped_session_id,
                new_message=user_message,
            ):
                author = getattr(event, "author", "unknown") or "unknown"
                ts = now_pkt().isoformat()

                if author == "recovery_agent":
                    a2a_delegated = True

                for fc in event.get_function_calls():
                    step_counter += 1
                    is_transfer = fc.name == "transfer_to_agent"
                    args_dict = _sanitize_trace_for_storage(dict(fc.args or {}))
                    tool_starts[fc.name] = time.perf_counter()

                    if is_transfer and (fc.args or {}).get("agent_name") == "recovery_agent":
                        a2a_delegated = True
                        yield _sse_event("status", {"message": "A2A → recovery_agent ko bhej raha hoon..."})
                        yield _sse_event(
                            "a2a_event",
                            {
                                "target": "recovery_agent",
                                "status": "delegated",
                                "detail": "Overdue / Recovery / Closing specialist ko bheja",
                                "step": step_counter,
                                "timestamp": ts,
                            },
                        )
                    else:
                        yield _sse_event("status", {"message": "Firestore check ho raha hai..."})

                    _add_trace(
                        {
                            "step": step_counter,
                            "agent": author,
                            "type": "a2a_delegation" if is_transfer else "tool_call",
                            "name": fc.name,
                            "args": args_dict,
                            "timestamp": ts,
                        }
                    )
                    yield _sse_event(
                        "tool_call",
                        {
                            "step": step_counter,
                            "agent": author,
                            "tool": fc.name,
                            "args": args_dict,
                            "timestamp": ts,
                        },
                    )

                for fr in event.get_function_responses():
                    step_counter += 1
                    started_at = tool_starts.pop(fr.name, None)
                    clean_res = _sanitize_trace_for_storage(fr.response)
                    entry = _add_trace(
                        {
                            "step": step_counter,
                            "agent": author,
                            "type": "a2a_response" if fr.name == "transfer_to_agent" else "tool_response",
                            "name": fr.name,
                            "result": clean_res,
                            "timestamp": ts,
                        }
                    )
                    duration_ms = (
                        round((time.perf_counter() - started_at) * 1000)
                        if started_at is not None
                        else entry["durationMs"]
                    )
                    yield _sse_event(
                        "tool_result",
                        {
                            "step": step_counter,
                            "agent": author,
                            "tool": fr.name,
                            "result": clean_res,
                            "duration_ms": duration_ms,
                            "timestamp": ts,
                        },
                    )

                    if isinstance(clean_res, dict):
                        res_status = clean_res.get("status")
                        if fr.name in _MUTATING_TOOLS and res_status == "ok":
                            mutated = True
                        if fr.name == "delete_customer":
                            if res_status == "ok":
                                mutated = True
                            elif res_status == "confirmation_required":
                                pending_delete_card = {
                                    "type": "confirm_delete_customer",
                                    "customer_id": clean_res.get("customer_id"),
                                    "customer_name": clean_res.get("customer_name"),
                                    "area": clean_res.get("area"),
                                    "balance": clean_res.get("currentBalance", 0),
                                }
                        if fr.name == "find_customer" and res_status == "multiple":
                            matches = clean_res.get("matches") or []
                            disambiguation_choices = [
                                {
                                    "id": m["id"],
                                    "label": f"{m['name']} ({m.get('area', '')}) — Rs. {int(float(m.get('currentBalance', 0))):,}",
                                    "name": m["name"],
                                    "area": m.get("area", ""),
                                    "balance": float(m.get("currentBalance", 0)),
                                }
                                for m in matches[:6]
                            ]

                actions = getattr(event, "actions", None)
                transfer_target = getattr(actions, "transfer_to_agent", None) if actions else None
                if transfer_target:
                    if transfer_target == "recovery_agent":
                        a2a_delegated = True
                    step_counter += 1
                    _add_trace(
                        {
                            "step": step_counter,
                            "agent": author,
                            "type": "a2a_delegation",
                            "name": f"transfer_to_agent:{transfer_target}",
                            "args": {"target_agent": transfer_target},
                            "timestamp": ts,
                        }
                    )
                    yield _sse_event(
                        "a2a_event",
                        {
                            "target": transfer_target,
                            "status": "delegated",
                            "detail": f"Transferred to {transfer_target}",
                            "step": step_counter,
                            "timestamp": ts,
                        },
                    )

                event_text = _extract_text_parts(event.content)
                if event_text and event.is_final_response():
                    if event_text not in final_reply_chunks:
                        final_reply_chunks.append(event_text)
                    step_type = "a2a_reply" if author == "recovery_agent" else "model_reply"
                    dedupe_key = (step_type, author, event_text.strip())
                    if dedupe_key not in seen_reply_keys:
                        seen_reply_keys.add(dedupe_key)
                        step_counter += 1
                        _add_trace(
                            {
                                "step": step_counter,
                                "agent": author,
                                "type": step_type,
                                "name": author,
                                "text": event_text,
                                "timestamp": ts,
                            }
                        )
                        if author == "recovery_agent":
                            yield _sse_event(
                                "a2a_event",
                                {
                                    "target": "recovery_agent",
                                    "status": "completed",
                                    "detail": "Recovery agent se jawab aa gaya",
                                    "step": step_counter,
                                    "timestamp": ts,
                                },
                            )

            staged_proposal = get_staged_proposal()
            public_proposal: dict[str, Any] | None = None
            if staged_proposal is not None:
                save_proposal(staged_proposal["proposal_id"], staged_proposal)
                public_proposal = to_public_proposal(staged_proposal)
                yield _sse_event(
                    "action_card",
                    {
                        "type": "proposal",
                        "proposal_id": public_proposal["proposal_id"],
                        "kind": public_proposal["kind"],
                        "customer_id": public_proposal.get("customer_id"),
                        "customer_name": public_proposal.get("customer_name"),
                        "area": public_proposal.get("area"),
                        "items": public_proposal.get("items", []),
                        "amount": public_proposal["total"],
                        "total": public_proposal["total"],
                        "new_balance": public_proposal.get("new_balance"),
                        "credit_limit": public_proposal.get("credit_limit"),
                        "over_limit": bool((public_proposal.get("over_limit_by") or 0) > 0),
                        "over_limit_by": public_proposal.get("over_limit_by", 0),
                        "expires_at": public_proposal.get("expires_at"),
                    },
                )
            elif pending_delete_card is not None:
                yield _sse_event("action_card", pending_delete_card)
            elif disambiguation_choices:
                yield _sse_event(
                    "action_card",
                    {
                        "type": "disambiguation",
                        "choices": disambiguation_choices,
                    },
                )

            raw_reply = "\n".join(final_reply_chunks).strip()
            heard_text, reply_text, spoken_reply = _parse_agent_tags(
                raw_reply, had_audio=bool(payload.audio_base64)
            )

            yield _sse_event("status", {"message": "Urdu awaaz ban rahi hai..."})
            tts_audio_base64: str | None = None
            try:
                tts_audio_base64 = await asyncio.to_thread(_synthesize_urdu_tts_sync, spoken_reply)
            except Exception as tts_exc:
                print(f"[tts] Cloud TTS synthesis skipped: {tts_exc}")

            prompt_clean = (payload.text or "").strip() or None
            initial_outcome = "proposed" if public_proposal is not None else "read_only"
            saved_turn = save_chat_turn(
                {
                    "turn_id": f"turn_{uuid.uuid4().hex[:12]}",
                    "session_id": payload.session_id,
                    "prompt_text": prompt_clean,
                    "heard_text": heard_text,
                    "reply": reply_text,
                    "spoken_reply": spoken_reply,
                    "proposal_id": public_proposal["proposal_id"] if public_proposal else None,
                    "proposal_kind": public_proposal["kind"] if public_proposal else None,
                    "proposal_total": public_proposal["total"] if public_proposal else None,
                    "outcome": initial_outcome,
                    "outcome_label": _build_turn_outcome_label(
                        initial_outcome,
                        kind=public_proposal["kind"] if public_proposal else None,
                        total=public_proposal["total"] if public_proposal else None,
                        prompt_text=prompt_clean or heard_text,
                        reply_text=reply_text,
                        a2a_delegated=a2a_delegated,
                    ),
                    "receipt": None,
                    "trace": _sanitize_trace_for_storage(trace),
                    "trace_summary": _build_trace_summary(trace, turn_start, a2a_delegated),
                    "created_at": now_pkt().isoformat(),
                }
            )

            yield _sse_event(
                "final",
                {
                    "turn_id": saved_turn["turn_id"],
                    "session_id": payload.session_id,
                    "heard_text": heard_text,
                    "reply": reply_text,
                    "spoken_reply": spoken_reply,
                    "tts_audio_base64": tts_audio_base64,
                    "tts_mime_type": "audio/mpeg",
                    "a2a_delegated": a2a_delegated,
                    "mutated": mutated,
                    "trace": trace,
                    "proposal": public_proposal,
                },
            )
        except Exception as exc:
            try:
                save_chat_turn(
                    {
                        "turn_id": f"turn_{uuid.uuid4().hex[:12]}",
                        "session_id": payload.session_id,
                        "prompt_text": (payload.text or "").strip() or None,
                        "heard_text": None,
                        "reply": f"Agent execution failed: {exc}",
                        "spoken_reply": "",
                        "proposal_id": None,
                        "outcome": "failed",
                        "outcome_label": _build_turn_outcome_label("failed"),
                        "receipt": None,
                        "trace": _sanitize_trace_for_storage(trace),
                        "trace_summary": _build_trace_summary(trace, turn_start, a2a_delegated),
                        "created_at": now_pkt().isoformat(),
                    }
                )
            except Exception:
                pass
            yield _sse_event("error", {"detail": f"Agent execution failed: {exc}"})
        finally:
            end_proposal_staging(staging_tokens)
            reset_current_shop_id(shop_tok)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/agent")
async def run_khata_agent(payload: AgentRequest) -> dict[str, Any]:
    user_message = _build_user_message(payload)
    trace: list[dict[str, Any]] = []
    final_reply_chunks: list[str] = []
    seen_reply_keys: set[tuple[str, str, str]] = set()
    a2a_delegated = False
    step_counter = 0
    shop_id = get_current_shop_id()
    scoped_session_id = f"{shop_id}:{payload.session_id}"
    turn_start = time.perf_counter()
    last_step_time = turn_start

    def _add_trace(entry: dict[str, Any]) -> None:
        nonlocal last_step_time
        now_perf = time.perf_counter()
        entry["elapsedMs"] = round((now_perf - turn_start) * 1000)
        entry["durationMs"] = round((now_perf - last_step_time) * 1000)
        last_step_time = now_perf
        trace.append(entry)

    staging_tokens = begin_proposal_staging(payload.session_id)
    staged_proposal: dict[str, Any] | None = None
    try:
        async for event in runner.run_async(
            user_id=f"{shop_id}:{payload.user_id}",
            session_id=scoped_session_id,
            new_message=user_message,
        ):
            author = getattr(event, "author", "unknown") or "unknown"
            ts = now_pkt().isoformat()

            if author == "recovery_agent":
                a2a_delegated = True

            for fc in event.get_function_calls():
                step_counter += 1
                is_transfer = fc.name == "transfer_to_agent"
                if is_transfer and (fc.args or {}).get("agent_name") == "recovery_agent":
                    a2a_delegated = True
                _add_trace(
                    {
                        "step": step_counter,
                        "agent": author,
                        "type": "a2a_delegation" if is_transfer else "tool_call",
                        "name": fc.name,
                        "args": dict(fc.args or {}),
                        "timestamp": ts,
                    }
                )

            for fr in event.get_function_responses():
                step_counter += 1
                _add_trace(
                    {
                        "step": step_counter,
                        "agent": author,
                        "type": "a2a_response" if fr.name == "transfer_to_agent" else "tool_response",
                        "name": fr.name,
                        "result": fr.response,
                        "timestamp": ts,
                    }
                )

            actions = getattr(event, "actions", None)
            transfer_target = getattr(actions, "transfer_to_agent", None) if actions else None
            if transfer_target:
                if transfer_target == "recovery_agent":
                    a2a_delegated = True
                step_counter += 1
                _add_trace(
                    {
                        "step": step_counter,
                        "agent": author,
                        "type": "a2a_delegation",
                        "name": f"transfer_to_agent:{transfer_target}",
                        "args": {"target_agent": transfer_target},
                        "timestamp": ts,
                    }
                )

            event_text = _extract_text_parts(event.content)
            if event_text and event.is_final_response():
                if event_text not in final_reply_chunks:
                    final_reply_chunks.append(event_text)
                step_type = "a2a_reply" if author == "recovery_agent" else "model_reply"
                dedupe_key = (step_type, author, event_text.strip())
                if dedupe_key not in seen_reply_keys:
                    seen_reply_keys.add(dedupe_key)
                    step_counter += 1
                    _add_trace(
                        {
                            "step": step_counter,
                            "agent": author,
                            "type": step_type,
                            "name": author,
                            "text": event_text,
                            "timestamp": ts,
                        }
                    )
        staged_proposal = get_staged_proposal()
    except Exception as exc:
        try:
            save_chat_turn(
                {
                    "turn_id": f"turn_{uuid.uuid4().hex[:12]}",
                    "session_id": payload.session_id,
                    "prompt_text": (payload.text or "").strip() or None,
                    "heard_text": None,
                    "reply": f"Agent execution failed: {exc}",
                    "spoken_reply": "",
                    "proposal_id": None,
                    "outcome": "failed",
                    "outcome_label": _build_turn_outcome_label("failed"),
                    "receipt": None,
                    "trace": _sanitize_trace_for_storage(trace),
                    "trace_summary": _build_trace_summary(trace, turn_start, a2a_delegated),
                    "created_at": now_pkt().isoformat(),
                }
            )
        except Exception:
            pass
        raise HTTPException(status_code=502, detail=f"Agent execution failed: {exc}") from exc
    finally:
        end_proposal_staging(staging_tokens)

    public_proposal: dict[str, Any] | None = None
    if staged_proposal is not None:
        save_proposal(staged_proposal["proposal_id"], staged_proposal)
        public_proposal = to_public_proposal(staged_proposal)

    raw_reply = "\n".join(final_reply_chunks).strip()
    heard_text, reply_text, spoken_reply = _parse_agent_tags(
        raw_reply, had_audio=bool(payload.audio_base64)
    )

    tts_audio_base64: str | None = None
    try:
        tts_audio_base64 = await asyncio.to_thread(_synthesize_urdu_tts_sync, spoken_reply)
    except Exception as tts_exc:
        print(f"[tts] Cloud TTS synthesis skipped: {tts_exc}")

    prompt_clean = (payload.text or "").strip() or None
    initial_outcome = "proposed" if public_proposal is not None else "read_only"
    saved_turn = save_chat_turn(
        {
            "turn_id": f"turn_{uuid.uuid4().hex[:12]}",
            "session_id": payload.session_id,
            "prompt_text": prompt_clean,
            "heard_text": heard_text,
            "reply": reply_text,
            "spoken_reply": spoken_reply,
            "proposal_id": public_proposal["proposal_id"] if public_proposal else None,
            "proposal_kind": public_proposal["kind"] if public_proposal else None,
            "proposal_total": public_proposal["total"] if public_proposal else None,
            "outcome": initial_outcome,
            "outcome_label": _build_turn_outcome_label(
                initial_outcome,
                kind=public_proposal["kind"] if public_proposal else None,
                total=public_proposal["total"] if public_proposal else None,
                prompt_text=prompt_clean or heard_text,
                reply_text=reply_text,
                a2a_delegated=a2a_delegated,
            ),
            "receipt": None,
            "trace": _sanitize_trace_for_storage(trace),
            "trace_summary": _build_trace_summary(trace, turn_start, a2a_delegated),
            "created_at": now_pkt().isoformat(),
        }
    )

    return {
        "turn_id": saved_turn["turn_id"],
        "session_id": payload.session_id,
        "heard_text": heard_text,
        "reply": reply_text,
        "spoken_reply": spoken_reply,
        "tts_audio_base64": tts_audio_base64,
        "tts_mime_type": "audio/mpeg",
        "a2a_delegated": a2a_delegated,
        "trace": trace,
        "proposal": public_proposal,
    }


def _execute_claimed_proposal(proposal: dict[str, Any]) -> tuple[dict[str, Any], float | None, str, str]:
    """Execute the single Firestore write for a verified proposal and return (result, new_balance, reply, spoken)."""
    kind = proposal.get("kind")
    total = float(proposal.get("total") or 0)
    if total <= 0:
        raise HTTPException(status_code=400, detail="Proposal amount must be greater than zero.")

    items = proposal.get("items") or []
    summary_str = format_proposal_items_summary(items)
    amt_str = f"{int(total) if total.is_integer() else total}"

    if kind == "udhaar":
        res = add_udhaar(proposal["customer_id"], items=summary_str, amount=total)
        if res.get("status") != "ok":
            raise HTTPException(status_code=400, detail=res.get("message", "Udhaar save failed."))
        new_bal = float(res["currentBalance"])
        name = res.get("customer_name") or proposal.get("customer_name") or ""
        bal_str = f"{int(new_bal) if new_bal.is_integer() else new_bal}"
        reply = f"Save ho gaya: {name} ke khate mein Rs. {amt_str} ({summary_str}) likh diya. Naya baqaya Rs. {bal_str}."
        spoken = f"{name} کے کھاتے میں {amt_str} روپے لکھ دیے گئے ہیں۔ نیا بقایا {bal_str} روپے ہے۔"
        return res, new_bal, reply, spoken

    if kind == "payment":
        method = str(proposal.get("payment_method") or "cash")
        res = record_payment(proposal["customer_id"], amount=total, method=method)
        if res.get("status") != "ok":
            raise HTTPException(status_code=400, detail=res.get("message", "Payment save failed."))
        new_bal = float(res["currentBalance"])
        name = res.get("customer_name") or proposal.get("customer_name") or ""
        bal_str = f"{int(new_bal) if new_bal.is_integer() else new_bal}"
        reply = f"Wasooli save ho gayi: {name} se Rs. {amt_str} ({method}) jama. Naya baqaya Rs. {bal_str}."
        spoken = f"{name} سے {amt_str} روپے وصولی درج ہوگئی ہے۔ نیا بقایا {bal_str} روپے ہے۔"
        return res, new_bal, reply, spoken

    if kind == "expense":
        method = str(proposal.get("payment_method") or "cash")
        recorded: list[dict[str, Any]] = []
        for item in items:
            item_amt = float(item.get("amount") or 0)
            if item_amt <= 0:
                raise HTTPException(status_code=400, detail="Expense item amount must be greater than zero.")
            note = format_proposal_items_summary([item])
            res = log_expense(
                category=str(item.get("name") or "Shop Expense"),
                amount=item_amt,
                note=note,
                payment_method=method,
            )
            if res.get("status") != "ok":
                raise HTTPException(status_code=400, detail=res.get("message", "Expense save failed."))
            recorded.append(res)
        reply = f"Roznamcha save ho gaya: Rs. {amt_str} kharch ({summary_str}) likh diya."
        spoken = f"روزنامچہ میں {amt_str} روپے خرچ درج ہوگیا ہے۔"
        return {"expenses": recorded}, None, reply, spoken

    raise HTTPException(status_code=400, detail=f"Unsupported proposal kind: {kind}")


@app.post("/api/agent/confirm")
async def confirm_proposal(payload: ConfirmProposalRequest) -> dict[str, Any]:
    """Verify single-use + TTL + session ownership, then execute the staged Firestore write once."""
    try:
        proposal = claim_proposal_for_confirm(payload.proposal_id, payload.session_id)
    except ProposalNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ProposalAlreadyConfirmedError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ProposalExpiredError as exc:
        raise HTTPException(status_code=410, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    result, new_balance, reply_text, spoken_reply = _execute_claimed_proposal(proposal)

    tx_id: str = proposal["proposal_id"]
    tx_timestamp: str = proposal.get("confirmed_at") or now_pkt().isoformat()
    old_balance: float | None = None
    if isinstance(result, dict):
        if isinstance(result.get("previousBalance"), (int, float)):
            old_balance = float(result["previousBalance"])
        tx_obj = result.get("transaction")
        if isinstance(tx_obj, dict) and tx_obj.get("txId"):
            tx_id = str(tx_obj["txId"])
            if tx_obj.get("timestamp"):
                tx_timestamp = str(tx_obj["timestamp"])
        elif isinstance(result.get("expenses"), list) and result["expenses"]:
            first_exp = result["expenses"][0]
            if isinstance(first_exp, dict) and first_exp.get("id"):
                tx_id = str(first_exp["id"])
                if first_exp.get("createdAt"):
                    tx_timestamp = str(first_exp["createdAt"])

    cust_phone: str | None = None
    if proposal.get("customer_id"):
        cust_doc = get_customer(str(proposal["customer_id"]))
        if cust_doc:
            cust_phone = str(cust_doc.get("phone") or "") or None

    stripped_id = re.sub(r"^(tx_|seed_|exp_)", "", tx_id, flags=re.IGNORECASE).strip()
    short_id = (stripped_id or tx_id)[:8].upper()
    receipt_snapshot = {
        "status": "saved",
        "txId": tx_id,
        "shortId": short_id,
        "proposal_id": proposal["proposal_id"],
        "kind": proposal["kind"],
        "customer_id": proposal.get("customer_id"),
        "customer_name": proposal.get("customer_name"),
        "area": proposal.get("area"),
        "phone": cust_phone,
        "items": proposal.get("items") or [],
        "total": proposal["total"],
        "oldBalance": old_balance,
        "new_balance": new_balance,
        "timestamp": tx_timestamp,
        "reply": reply_text,
        "spoken_reply": spoken_reply,
    }
    update_chat_turn_by_proposal(
        proposal["proposal_id"],
        {
            "outcome": "confirmed",
            "outcome_label": _build_turn_outcome_label(
                "confirmed",
                kind=proposal["kind"],
                total=float(proposal["total"]),
                reply_text=reply_text,
            ),
            "reply": reply_text,
            "spoken_reply": spoken_reply,
            "receipt": receipt_snapshot,
        },
    )

    tts_audio_base64: str | None = None
    try:
        tts_audio_base64 = await asyncio.to_thread(_synthesize_urdu_tts_sync, spoken_reply)
    except Exception as tts_exc:
        print(f"[tts] Cloud TTS confirmation synthesis skipped: {tts_exc}")

    return {
        "status": "saved",
        "txId": tx_id,
        "proposal_id": proposal["proposal_id"],
        "kind": proposal["kind"],
        "customer_id": proposal.get("customer_id"),
        "customer_name": proposal.get("customer_name"),
        "total": proposal["total"],
        "new_balance": new_balance,
        "result": result,
        "reply": reply_text,
        "spoken_reply": spoken_reply,
        "tts_audio_base64": tts_audio_base64,
        "tts_mime_type": "audio/mpeg",
    }


@app.post("/api/agent/discard")
async def discard_proposal(payload: ConfirmProposalRequest) -> dict[str, Any]:
    """Mark a staged proposal and its persisted chat turn as discarded (no duplicate turn)."""
    mark_proposal_discarded(payload.proposal_id, payload.session_id)
    update_chat_turn_by_proposal(
        payload.proposal_id,
        {
            "outcome": "discarded",
            "outcome_label": _build_turn_outcome_label("discarded"),
        },
    )
    return {
        "status": "discarded",
        "proposal_id": payload.proposal_id,
    }


@app.get("/api/chat-history")
async def get_chat_history(limit: int = Query(default=50, ge=1, le=50)) -> dict[str, Any]:
    """Return persisted chat turns for the active X-Shop-Id, newest first."""
    turns = list_chat_turns(limit=limit)
    return {
        "status": "ok",
        "count": len(turns),
        "turns": turns,
    }


@app.get("/api/shop/exists")
async def shop_exists(shop_id: str = Query(..., min_length=3, max_length=64)) -> dict[str, Any]:
    """Read-only shop existence check; never creates or seeds a shop."""
    return check_shop_exists(shop_id)


@app.get("/api/customers")
async def get_customers() -> dict[str, Any]:
    customers = list_customers()
    total_receivable = round(sum(float(c.get("currentBalance", 0)) for c in customers), 2)
    return {
        "status": "ok",
        "count": len(customers),
        "totalReceivable": total_receivable,
        "customers": customers,
    }


@app.post("/api/customers", status_code=201)
async def add_customer(payload: CreateCustomerRequest) -> dict[str, Any]:
    result = create_customer(
        name=payload.name,
        area=payload.area,
        phone=payload.phone,
        credit_limit=payload.credit_limit,
    )
    if result.get("status") == "duplicate":
        raise HTTPException(status_code=409, detail=result.get("message", "Customer already exists."))
    if result.get("status") == "error":
        raise HTTPException(status_code=400, detail=result.get("message", "Could not create customer."))
    return result


@app.patch("/api/customers/{customer_id}")
async def patch_customer(customer_id: str, payload: UpdateCustomerRequest) -> dict[str, Any]:
    try:
        updated = db_update_customer(
            customer_id,
            name=payload.name,
            area=payload.area,
            phone=payload.phone,
            credit_limit=payload.credit_limit,
        )
        return {"status": "ok", "customer": updated}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/customers/{customer_id}")
async def remove_customer(customer_id: str) -> dict[str, Any]:
    try:
        res = db_delete_customer(customer_id)
        return {"status": "ok", **res}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/customers/{customer_id}/transactions")
async def get_customer_transactions(customer_id: str) -> dict[str, Any]:
    try:
        ledger = db_get_customer_ledger(customer_id)
        return {
            "status": "ok",
            "customer": ledger,
            "transactions": ledger.get("transactions", []),
        }
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/transactions")
async def get_all_transactions(limit: int = Query(default=100, ge=1, le=500)) -> dict[str, Any]:
    feed = list_all_transactions(limit=limit)
    return {
        "status": "ok",
        "count": len(feed),
        "transactions": feed,
    }


@app.patch("/api/transactions/{tx_id}")
async def patch_transaction(tx_id: str, payload: UpdateTransactionRequest) -> dict[str, Any]:
    try:
        res = db_update_transaction(
            tx_id,
            amount=payload.amount,
            items=payload.items,
            customer_id=payload.customer_id,
        )
        return {"status": "ok", **res}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/transactions/{tx_id}")
async def remove_transaction(tx_id: str, customer_id: str | None = Query(default=None)) -> dict[str, Any]:
    try:
        res = db_delete_transaction(tx_id, customer_id=customer_id)
        return {"status": "ok", **res}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/expenses/{expense_id}")
async def remove_expense(expense_id: str) -> dict[str, Any]:
    try:
        res = db_delete_expense(expense_id)
        return {"status": "ok", **res}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/overdue")
async def get_overdue(min_days: int = Query(default=1, ge=0)) -> dict[str, Any]:
    return list_overdue(min_days=min_days)


@app.get("/api/closing-summary")
async def get_closing_summary() -> dict[str, Any]:
    return daily_closing_summary()


@app.get("/api/expenses")
async def get_expenses(date: str | None = Query(default=None)) -> dict[str, Any]:
    expenses = list_expenses(date_str=date)
    total = round(sum(float(e.get("amount", 0)) for e in expenses), 2)
    return {
        "status": "ok",
        "count": len(expenses),
        "totalAmount": total,
        "expenses": expenses,
    }


@app.post("/api/reminder")
async def create_reminder(payload: ReminderRequest) -> dict[str, Any]:
    result = draft_whatsapp_reminder(customer_id=payload.customer_id, tone=payload.tone)
    if result.get("status") == "not_found":
        raise HTTPException(status_code=404, detail=result.get("message", "Customer not found"))
    return result


@app.post("/api/seed")
async def reseed_demo(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    expected_token = os.getenv("SEED_TOKEN", "").strip()
    if expected_token:
        provided = ""
        if authorization and authorization.lower().startswith("bearer "):
            provided = authorization[7:].strip()
        if not provided or not hmac.compare_digest(provided, expected_token):
            raise HTTPException(status_code=401, detail="Invalid or missing SEED_TOKEN.")
    customers = seed_customers()
    return {"status": "ok", "shop_id": get_current_shop_id(), "seededCount": len(customers)}


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", os.getenv("ROOT_AGENT_PORT", "8000")))
    uvicorn.run(app, host="0.0.0.0", port=port)
