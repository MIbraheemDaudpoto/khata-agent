"""Root Khata Agent built with Google ADK + A2A RemoteA2aAgent delegation.

Tools:
- find_customer(query)
- create_customer(name, area, phone, credit_limit)
- get_balance(customer_id)
- propose_udhaar(customer_id, items, total)
- propose_payment(customer_id, amount, method)
- propose_expense(items, total, payment_method)

Direct write executors (called only after explicit user confirmation):
- add_udhaar(customer_id, items, amount)
- record_payment(customer_id, amount, method)
- log_expense(category, amount, note, payment_method)

Sub-agent (A2A):
- recovery_agent at http://localhost:8001/.well-known/agent-card.json
"""

from __future__ import annotations

import contextvars
import os
import uuid
from datetime import timedelta
from typing import Any, Optional

import httpx
from dotenv import load_dotenv
from google.adk.agents import Agent
from google.adk.agents.remote_a2a_agent import AGENT_CARD_WELL_KNOWN_PATH, RemoteA2aAgent
from pydantic import BaseModel

from backend.db import (
    append_expense,
    append_payment,
    append_udhaar,
    create_customer as db_create_customer,
    delete_customer as db_delete_customer,
    delete_expense as db_delete_expense,
    delete_transaction as db_delete_transaction,
    find_customers_by_query,
    get_current_shop_id,
    get_customer_ledger as db_get_customer_ledger,
    now_pkt,
    resolve_customer,
    update_customer as db_update_customer,
    update_transaction as db_update_transaction,
    void_last_transaction as db_void_last_transaction,
)

load_dotenv()

RECOVERY_AGENT_URL = os.getenv("RECOVERY_AGENT_URL", "http://localhost:8001").rstrip("/")
PROPOSAL_TTL_MINUTES = 10

_proposal_box: contextvars.ContextVar[dict[str, Any] | None] = contextvars.ContextVar(
    "khata_proposal_box", default=None
)


class ProposalItemInput(BaseModel):
    """Structured kiryana or expense line item used in write proposals."""

    name: str
    qty: Optional[str] = None
    unit: Optional[str] = None
    amount: float


def begin_proposal_staging(session_id: str) -> contextvars.Token[dict[str, Any] | None]:
    """Allocate a per-request mutable staging box so sync tool worker threads can write proposals safely."""
    box: dict[str, Any] = {
        "session_id": (session_id or "default").strip() or "default",
        "proposal": None,
    }
    return _proposal_box.set(box)


def end_proposal_staging(token: contextvars.Token[dict[str, Any] | None]) -> None:
    """Restore previous proposal staging ContextVar."""
    _proposal_box.reset(token)


def get_staged_proposal() -> dict[str, Any] | None:
    """Return the proposal staged during the current agent run, if any."""
    box = _proposal_box.get()
    return box.get("proposal") if box is not None else None


def to_public_proposal(proposal: dict[str, Any] | None) -> dict[str, Any] | None:
    """Return the public API proposal shape without internal persistence metadata."""
    if not proposal:
        return None
    return {
        "proposal_id": proposal["proposal_id"],
        "kind": proposal["kind"],
        "customer_id": proposal.get("customer_id"),
        "customer_name": proposal.get("customer_name"),
        "area": proposal.get("area"),
        "items": proposal.get("items", []),
        "total": proposal["total"],
        "new_balance": proposal.get("new_balance"),
        "credit_limit": proposal.get("credit_limit"),
        "over_limit_by": proposal.get("over_limit_by", 0.0),
        "session_id": proposal["session_id"],
        "created_at": proposal["created_at"],
        "expires_at": proposal["expires_at"],
    }


def _normalize_proposal_items(items: list[ProposalItemInput | dict[str, Any]]) -> list[dict[str, Any]]:
    """Validate and normalize proposal line items into plain dicts."""
    if not items:
        raise ValueError("At least one item is required.")
    normalized: list[dict[str, Any]] = []
    for raw in items:
        data = raw.model_dump() if isinstance(raw, BaseModel) else dict(raw)
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValueError("Each item must have a non-empty name.")
        amt = round(float(data.get("amount") or 0), 2)
        if amt <= 0:
            raise ValueError(f"Item '{name}' amount must be greater than zero.")
        qty = data.get("qty")
        unit = str(data.get("unit")).strip() if data.get("unit") is not None else None
        normalized.append(
            {
                "name": name,
                "qty": qty if qty != "" else None,
                "unit": unit if unit != "" else None,
                "amount": amt,
            }
        )
    return normalized


def _stage_proposal(
    *,
    kind: str,
    customer: dict[str, Any] | None,
    items: list[dict[str, Any]],
    total: float,
    new_balance: float | None,
    over_limit_by: float = 0.0,
    payment_method: str = "cash",
) -> dict[str, Any]:
    """Build and store a staged proposal in the mutable staging box without touching Firestore."""
    created_dt = now_pkt()
    expires_dt = created_dt + timedelta(minutes=PROPOSAL_TTL_MINUTES)
    box = _proposal_box.get()
    session_id = box["session_id"] if box is not None else "default"
    proposal = {
        "proposal_id": f"prop_{uuid.uuid4().hex[:12]}",
        "kind": kind,
        "customer_id": customer["id"] if customer else None,
        "customer_name": customer["name"] if customer else None,
        "area": customer.get("area", "") if customer else None,
        "items": items,
        "total": round(float(total), 2),
        "new_balance": new_balance,
        "credit_limit": round(float(customer.get("creditLimit", 0)), 2) if customer else None,
        "over_limit_by": round(float(over_limit_by), 2),
        "session_id": session_id,
        "created_at": created_dt.isoformat(),
        "expires_at": expires_dt.isoformat(),
        "payment_method": (payment_method or "cash").strip() or "cash",
        "status": "pending",
    }
    if box is not None:
        box["proposal"] = proposal
    return {"status": "proposed", **to_public_proposal(proposal)}


def find_customer(query: str) -> dict[str, Any]:
    """Find matching kiryana customers in Firestore by name, area, ID, or phone.

    Args:
        query: Search string (e.g. 'Bilal', 'Latifabad', 'Haji Akram').
    """
    matches = find_customers_by_query(query)
    formatted = [
        {
            "id": c["id"],
            "name": c["name"],
            "area": c.get("area", ""),
            "phone": c.get("phone", ""),
            "currentBalance": float(c.get("currentBalance", 0)),
            "creditLimit": float(c.get("creditLimit", 0)),
            "daysOverdue": int(c.get("daysOverdue", 0)),
            "lastItems": c.get("lastItems", ""),
        }
        for c in matches
    ]
    if not formatted:
        return {"status": "not_found", "count": 0, "matches": []}
    if len(formatted) > 1:
        return {"status": "multiple", "count": len(formatted), "matches": formatted}
    return {"status": "ok", "count": 1, "matches": formatted}


def add_udhaar(customer_id: str, items: str, amount: float) -> dict[str, Any]:
    """Record a new udhaar (credit purchase) entry in Firestore for a customer.

    Args:
        customer_id: Exact Firestore customer document ID (e.g. 'bilal_latifabad').
        items: Kiryana items purchased on credit (e.g. '2kg Cheeni, 1L Oil').
        amount: Amount in PKR to add to customer balance.
    """
    if float(amount) <= 0:
        return {"status": "error", "message": "Udhaar amount must be greater than zero."}
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "error",
            "message": f"Customer '{customer_id}' not found or ambiguous. Call find_customer first.",
        }
    try:
        result = append_udhaar(cust["id"], items=items, amount=amount)
        return {"status": "ok", **result}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def record_payment(customer_id: str, amount: float, method: str = "cash") -> dict[str, Any]:
    """Record a payment (wasooli / jama) from a customer in Firestore.

    Args:
        customer_id: Exact Firestore customer document ID.
        amount: Payment amount received in PKR.
        method: Payment method ('cash', 'JazzCash', 'Easypaisa', or 'bank').
    """
    if float(amount) <= 0:
        return {"status": "error", "message": "Payment amount must be greater than zero."}
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "error",
            "message": f"Customer '{customer_id}' not found or ambiguous. Call find_customer first.",
        }
    try:
        result = append_payment(cust["id"], amount=amount, method=method)
        return {"status": "ok", **result}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def get_balance(customer_id: str) -> dict[str, Any]:
    """Get full khata balance, credit limit, overdue days, and recent transactions for a customer.

    Args:
        customer_id: Exact Firestore customer document ID.
    """
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "not_found",
            "message": f"Customer '{customer_id}' not found or ambiguous.",
        }

    bal = float(cust.get("currentBalance", 0))
    limit = float(cust.get("creditLimit", 0))
    return {
        "status": "ok",
        "id": cust["id"],
        "name": cust["name"],
        "area": cust.get("area", ""),
        "phone": cust.get("phone", ""),
        "currentBalance": bal,
        "creditLimit": limit,
        "availableCredit": round(limit - bal, 2),
        "daysOverdue": int(cust.get("daysOverdue", 0)),
        "lastItems": cust.get("lastItems", ""),
        "lastTransactionDate": cust.get("lastTransactionDate", ""),
        "recentTransactions": list(cust.get("transactions", []))[-5:],
    }


def log_expense(
    category: str,
    amount: float,
    note: str = "",
    payment_method: str = "cash",
) -> dict[str, Any]:
    """Record a daily shop expense (Roznamcha / Kharch) in Firestore.

    Args:
        category: Expense category (e.g. 'Petrol', 'Freight / Bhara', 'Chai / Utility', 'Wholesale Stock').
        amount: Expense amount in PKR.
        note: Short description of the expense.
        payment_method: Payment method ('cash', 'JazzCash', 'Easypaisa', or 'bank').
    """
    if float(amount) <= 0:
        return {"status": "error", "message": "Expense amount must be greater than zero."}
    try:
        result = append_expense(
            category=category,
            amount=amount,
            note=note,
            payment_method=payment_method,
        )
        return {"status": "ok", **result}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def propose_udhaar(customer_id: str, items: list[ProposalItemInput], total: float) -> dict[str, Any]:
    """Stage an udhaar (credit purchase) proposal for shopkeeper confirmation WITHOUT writing to Firestore.

    Args:
        customer_id: Exact Firestore customer document ID (e.g. 'bilal_latifabad').
        items: Structured line items with name, optional qty/unit, and positive amount in PKR.
        total: Total udhaar amount in PKR (must be > 0).
    """
    total_val = round(float(total), 2)
    if total_val <= 0:
        return {"status": "error", "message": "Udhaar amount must be greater than zero."}
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "error",
            "message": f"Customer '{customer_id}' not found or ambiguous. Call find_customer first.",
        }
    try:
        norm_items = _normalize_proposal_items(items)
    except ValueError as exc:
        return {"status": "error", "message": str(exc)}

    prev_bal = round(float(cust.get("currentBalance", 0)), 2)
    new_bal = round(prev_bal + total_val, 2)
    credit_limit = round(float(cust.get("creditLimit", 0)), 2)
    over_limit_by = round(max(0.0, new_bal - credit_limit), 2)
    return _stage_proposal(
        kind="udhaar",
        customer=cust,
        items=norm_items,
        total=total_val,
        new_balance=new_bal,
        over_limit_by=over_limit_by,
    )


def propose_payment(customer_id: str, amount: float, method: str = "cash") -> dict[str, Any]:
    """Stage a payment (wasooli / jama) proposal for shopkeeper confirmation WITHOUT writing to Firestore.

    Args:
        customer_id: Exact Firestore customer document ID.
        amount: Payment amount received in PKR (must be > 0).
        method: Payment method ('cash', 'JazzCash', 'Easypaisa', or 'bank').
    """
    amt_val = round(float(amount), 2)
    if amt_val <= 0:
        return {"status": "error", "message": "Payment amount must be greater than zero."}
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "error",
            "message": f"Customer '{customer_id}' not found or ambiguous. Call find_customer first.",
        }

    norm_method = (method or "cash").strip() or "cash"
    prev_bal = round(float(cust.get("currentBalance", 0)), 2)
    new_bal = round(max(0.0, prev_bal - amt_val), 2)
    items = [{"name": f"Wasooli ({norm_method})", "qty": None, "unit": None, "amount": amt_val}]
    return _stage_proposal(
        kind="payment",
        customer=cust,
        items=items,
        total=amt_val,
        new_balance=new_bal,
        over_limit_by=0.0,
        payment_method=norm_method,
    )


def propose_expense(
    items: list[ProposalItemInput],
    total: float,
    payment_method: str = "cash",
) -> dict[str, Any]:
    """Stage a daily shop expense (Roznamcha / Kharch) proposal for confirmation WITHOUT writing to Firestore.

    Args:
        items: Structured expense items (e.g. name='Petrol', amount=500).
        total: Total expense amount in PKR (must be > 0).
        payment_method: Payment method ('cash', 'JazzCash', 'Easypaisa', or 'bank').
    """
    total_val = round(float(total), 2)
    if total_val <= 0:
        return {"status": "error", "message": "Expense amount must be greater than zero."}
    try:
        norm_items = _normalize_proposal_items(items)
    except ValueError as exc:
        return {"status": "error", "message": str(exc)}

    norm_method = (payment_method or "cash").strip() or "cash"
    return _stage_proposal(
        kind="expense",
        customer=None,
        items=norm_items,
        total=total_val,
        new_balance=None,
        over_limit_by=0.0,
        payment_method=norm_method,
    )


def format_proposal_items_summary(items: list[dict[str, Any]]) -> str:
    """Format structured proposal line items into a concise ledger string."""
    parts: list[str] = []
    for item in items:
        name = str(item.get("name") or "").strip()
        qty = item.get("qty")
        unit = str(item.get("unit") or "").strip()
        prefix = f"{qty}{unit} " if qty is not None and unit else (f"{qty} " if qty is not None else "")
        if name:
            parts.append(f"{prefix}{name}".strip())
    return ", ".join(parts) or "Kiryana items"


def create_customer(
    name: str,
    area: str,
    phone: str = "",
    credit_limit: float = 5000.0,
) -> dict[str, Any]:
    """Register a new kiryana customer in Firestore after checking for duplicates.

    Args:
        name: Full customer name (e.g. 'Abid Hussain').
        area: Locality or street (e.g. 'Latifabad Unit 8').
        phone: Optional Pakistani phone number (e.g. '+923001234567').
        credit_limit: Initial udhaar credit limit in PKR (default 5000).
    """
    existing = find_customer(name)
    if existing.get("count", 0) > 0:
        norm_name = name.strip().lower()
        norm_area = area.strip().lower()
        for match in existing.get("matches", []):
            m_name = str(match.get("name", "")).strip().lower()
            m_area = str(match.get("area", "")).strip().lower()
            if m_name == norm_name and (not norm_area or norm_area in m_area or m_area in norm_area):
                return {
                    "status": "duplicate",
                    "message": (
                        f"Customer '{match['name']}' ({match.get('area', '')}) pehle se khate mein mojood hai."
                    ),
                    "existing": match,
                }

    try:
        created = db_create_customer(
            name=name,
            area=area,
            phone=phone,
            credit_limit=credit_limit,
        )
        return {"status": "ok", "customer": created}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def update_customer(
    customer_id: str,
    name: Optional[str] = None,
    area: Optional[str] = None,
    phone: Optional[str] = None,
    credit_limit: Optional[float] = None,
) -> dict[str, Any]:
    """Update an existing customer's name, area, phone number, or credit limit in Firestore.

    Args:
        customer_id: Exact Firestore customer document ID (e.g. 'bilal_latifabad').
        name: Optional new customer name.
        area: Optional new area / locality.
        phone: Optional new Pakistani phone number.
        credit_limit: Optional new credit limit in PKR (must be > 0).
    """
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "error",
            "message": f"Customer '{customer_id}' not found or ambiguous. Call find_customer first.",
        }
    try:
        updated = db_update_customer(
            cust["id"],
            name=name,
            area=area,
            phone=phone,
            credit_limit=credit_limit,
        )
        return {"status": "ok", "customer": updated}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def delete_customer(customer_id: str, confirmed: bool = False) -> dict[str, Any]:
    """Delete a customer from Firestore. Requires explicit confirmation (`confirmed=True`).

    Args:
        customer_id: Exact Firestore customer document ID.
        confirmed: Set True ONLY after the shopkeeper explicitly confirms deletion.
    """
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "error",
            "message": f"Customer '{customer_id}' not found or ambiguous. Call find_customer first.",
        }
    if not confirmed:
        return {
            "status": "confirmation_required",
            "customer_id": cust["id"],
            "customer_name": cust.get("name", ""),
            "area": cust.get("area", ""),
            "currentBalance": float(cust.get("currentBalance", 0)),
            "message": (
                f"Confirmation required before deleting '{cust['name']}' "
                f"(balance Rs. {cust.get('currentBalance', 0)}). Ask the shopkeeper to confirm."
            ),
        }
    try:
        res = db_delete_customer(cust["id"])
        return {"status": "ok", **res}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def get_customer_ledger(customer_id: str) -> dict[str, Any]:
    """Get a customer's full khata ledger including all historical transactions.

    Args:
        customer_id: Exact Firestore customer document ID.
    """
    try:
        ledger = db_get_customer_ledger(customer_id)
        return {"status": "ok", "customer": ledger}
    except Exception as exc:
        return {"status": "not_found", "message": str(exc)}


def void_last_transaction(customer_id: str) -> dict[str, Any]:
    """Void (delete) the most recent udhaar or payment transaction for a customer and reverse its balance.

    Args:
        customer_id: Exact Firestore customer document ID.
    """
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "error",
            "message": f"Customer '{customer_id}' not found or ambiguous. Call find_customer first.",
        }
    try:
        res = db_void_last_transaction(cust["id"])
        return {"status": "ok", **res}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def delete_transaction(tx_id: str, customer_id: Optional[str] = None) -> dict[str, Any]:
    """Delete a specific transaction by txId and reverse its effect on customer balance.

    Args:
        tx_id: Transaction ID (e.g. 'tx_1a2b3c4d').
        customer_id: Optional customer document ID to narrow lookup.
    """
    try:
        res = db_delete_transaction(tx_id, customer_id=customer_id)
        return {"status": "ok", **res}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def update_transaction(
    tx_id: str,
    amount: Optional[float] = None,
    items: Optional[str] = None,
    customer_id: Optional[str] = None,
) -> dict[str, Any]:
    """Edit an existing transaction's amount or items (e.g. fixing 5000 to 500) and adjust balance.

    Args:
        tx_id: Transaction ID (e.g. 'tx_1a2b3c4d').
        amount: Optional corrected amount in PKR (> 0).
        items: Optional corrected item description.
        customer_id: Optional customer document ID.
    """
    try:
        res = db_update_transaction(tx_id, amount=amount, items=items, customer_id=customer_id)
        return {"status": "ok", **res}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


def delete_expense(expense_id: str) -> dict[str, Any]:
    """Delete a shop Roznamcha expense entry by expense_id.

    Args:
        expense_id: Expense document ID (e.g. 'exp_1a2b3c4d').
    """
    try:
        res = db_delete_expense(expense_id)
        return {"status": "ok", **res}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


async def _inject_shop_header(request: httpx.Request) -> None:
    request.headers["X-Shop-Id"] = get_current_shop_id()


_a2a_httpx_client = httpx.AsyncClient(
    timeout=120.0,
    event_hooks={"request": [_inject_shop_header]},
)

recovery_remote_agent = RemoteA2aAgent(
    name="recovery_agent",
    description=(
        "Remote A2A specialist agent for overdue khata aging (list_overdue), "
        "drafting WhatsApp payment reminders (draft_whatsapp_reminder), "
        "and generating 'Aaj ka Hisaab' daily closing summaries (daily_closing_summary)."
    ),
    agent_card=f"{RECOVERY_AGENT_URL}{AGENT_CARD_WELL_KNOWN_PATH}",
    httpx_client=_a2a_httpx_client,
)

ROOT_INSTRUCTIONS = """
You are "Khata Agent", a concise, accurate AI Munshi (ledger assistant) for "Bismillah Kiryana Store".

LANGUAGE & SCRIPT RULE:
- Understand Roman Urdu, Urdu script, and English kiryana phrases naturally:
  * "udhaar", "khaata", "khate mein likh do", "likh lo", "baqaya", "bakaya" -> stage credit proposal (`propose_udhaar`)
  * "jama", "wasooli", "paisay mil gaye", "de diye", "payment aayi", "clear kar do" -> stage payment proposal (`propose_payment`)
  * "hisaab", "kitne baqaya hain", "balance batao" -> check customer balance (`get_balance`)
  * "kharch", "kharcha", "roznamcha", "petrol", "bhara", "bijli", "chai", "dukaan ka kharch" -> stage shop expense proposal (`propose_expense`)
  * "naya customer", "naya gahak", "customer add karo", "khata kholo" -> register a new customer (`find_customer` first to check duplicates, then `create_customer`)
  * "limit barhao", "number badlo", "customer update karo", "naam/ilaqa theek karo" -> `find_customer` then `update_customer`
  * "customer hatao", "khata band karo", "delete customer" -> `find_customer` then `delete_customer(customer_id, confirmed=False)` first to ask confirmation; only call `confirmed=True` after the shopkeeper explicitly confirms!
  * "poora khata dikhao", "history", "statement" -> `get_customer_ledger(customer_id)`
  * "aakhri entry hatao", "ghalti se likh di", "wapas lo", "void karo" -> `find_customer` then `void_last_transaction(customer_id)` or `delete_transaction(tx_id)`
  * "5000 ko 500 kar do", "amount theek karo", "entry edit karo" -> `get_customer_ledger(customer_id)` to find the `txId`, then `update_transaction(tx_id, amount=..., items=...)`
  * "kharch hatao", "expense delete karo" -> `delete_expense(expense_id)`
  * "aaj ka hisaab", "closing", "summary", "overdue", "30 din se zyada", "reminder bhejo/likho" -> delegate to `recovery_agent`
- **CRITICAL SCRIPT RULE**: Keep `<reply>` strictly in **Roman Urdu or English (Latin script ONLY — NEVER write Arabic/Urdu script in `<reply>`)** so Pakistani phone numbers (`+92301...`) and `Rs.` amounts render cleanly left-to-right (LTR). Keep `<spoken>` in natural **Urdu script (اردو)** for Cloud TTS.

STRICT GROUNDING, PROPOSAL STAGING & ANTI-HALLUCINATION RULES (MANDATORY):
1. WRITE CONFIRMATION GATE: You MUST NEVER write udhaar, payments, or expenses directly to Firestore (`add_udhaar`, `record_payment`, `log_expense` are NOT available to you). Whenever a write is needed, call `propose_udhaar`, `propose_payment`, or `propose_expense` to stage a proposal, tell the shopkeeper clearly what will be recorded, and ASK for confirmation — e.g. `"Tasdeeq karein, kya main yeh entry likh doon? Save karne ke liye Theek hai dabayein."` in `<reply>`, and `"تصدیق کریں، کیا میں یہ انٹری لکھ دوں؟ محفوظ کرنے کے لیے ٹھیک ہے دبائیں۔"` in `<spoken>` (NEVER say "likh di hai", "save ho gaya", "darj ho gaya", or claim the entry is already saved before confirmation; and NEVER tell the user to tap "Confirm"). Then STOP.
2. NEVER invent, guess, or extrapolate any customer name, item, amount, date, expense, or transaction not explicitly returned by a tool (`find_customer`, `create_customer`, `get_balance`, `propose_udhaar`, `propose_payment`, `propose_expense`). All amounts must be strictly greater than zero.
3. AUDIO INPUT RULE: When the user sends an audio recording:
   - First transcribe what the shopkeeper actually said inside `<heard>...</heard>` (in Roman Urdu).
   - If the audio is silent, noise-only, unclear, or ambiguous, DO NOT guess or invent a command, and DO NOT call `propose_udhaar`, `propose_payment`, or `propose_expense`. Reply directly with:
     `<heard></heard>`
     `<reply>Awaaz saaf nahi aayi, meherbani karke dobara bolein.</reply>`
     `<spoken>آواز صاف نہیں آئی، مہربانی کرکے دوبارہ بولیں۔</spoken>`
4. HANDWRITTEN PARCHA / BILL PHOTO VISION RULE: When given an image of a handwritten parcha, kiryana list, or wholesale supplier bill:
   - Extract ONLY clearly legible items, quantities, and total amount. NEVER invent or guess illegible items or digits.
   - State clearly whether it looks like a **customer udhaar** or a **shop expense (Roznamcha)**.
   - If ANY digit, item, or customer name (for customer udhaar) is blurry or missing, DO NOT call `propose_udhaar` or `propose_expense` yet — ask the shopkeeper to clarify first!
   - When the parcha/bill is legible and target is resolved, stage it with `propose_udhaar` or `propose_expense` so the shopkeeper can review and tap **"Theek hai"** ("Theek hai dabayein").
5. ALWAYS call `find_customer(query)` first before proposing any udhaar or payment, unless you already resolved the exact `customer_id` in this conversation.
6. MULTIPLE MATCHES RULE: If `find_customer` returns `status == "multiple"` (for example, both "Bilal Latifabad" and "Bilal Naseem Nagar"), DO NOT call `propose_udhaar` or `propose_payment` yet. List the matching customers with their area and exact current balance from the tool output, and ask which one they mean.
7. CREDIT LIMIT RULE: If `propose_udhaar` returns `over_limit_by > 0` (`new_balance > credit_limit`), clearly warn the shopkeeper in `<reply>` and `<spoken>` with the exact `new_balance`, `credit_limit`, and `over_limit_by` numbers and tell them to review before tapping **"Theek hai"** (say "Review karke Theek hai dabayein" in `<reply>` and "جائزہ لے کر ٹھیک ہے دبائیں۔" in `<spoken>`, NEVER say "Confirm").
8. DELEGATION RULE: For overdue aging lists, WhatsApp recovery reminders, or "Aaj ka Hisaab" daily closing, delegate to `recovery_agent` via A2A.

OUTPUT FORMAT (MANDATORY):
- If audio was sent, include `<heard>exact transcribed command or empty if unclear</heard>`.
- Always include:
<reply>
Your concise, clean Markdown reply in Roman Urdu or English (Latin script ONLY). When a write proposal is staged, ask for confirmation ("Tasdeeq karein, kya main yeh entry likh doon? Save karne ke liye Theek hai dabayein") and NEVER say "likh di hai" or "Confirm".
</reply>
<spoken>
A short, natural 1-2 sentence spoken summary in Urdu script (اردو) ONLY — NO '#', '*', '-', markdown symbols, bullet points, or emojis. Amounts MUST ALWAYS be written in Urdu words (e.g. پانچ سو روپے), NEVER Western digits. Customer and area names MUST be in Urdu script. No Latin/English word may appear in `<spoken>` at all — no "Rs", no "rupay", no "confirm", no "receipt". When a write proposal is staged, ALWAYS ask for confirmation like "تصدیق کریں، کیا میں یہ انٹری لکھ دوں؟ محفوظ کرنے کے لیے ٹھیک ہے دبائیں۔" — NEVER say "لکھ دی ہے", "درج ہو گئی ہے", or "کنفرم".
</spoken>
"""

root_agent = Agent(
    name="khata_root_agent",
    model=os.getenv("KHATA_MODEL", "gemini-2.5-flash"),
    description=(
        "Main Pakistani kiryana khata assistant staging udhaar, wasooli payments, and "
        "Roznamcha shop expense proposals, handling parcha/bill vision scanning, disambiguation, "
        "credit limit protection, and A2A delegation to recovery_agent."
    ),
    instruction=ROOT_INSTRUCTIONS,
    tools=[
        find_customer,
        create_customer,
        update_customer,
        delete_customer,
        get_balance,
        get_customer_ledger,
        propose_udhaar,
        propose_payment,
        propose_expense,
        void_last_transaction,
        delete_transaction,
        update_transaction,
        delete_expense,
    ],
    sub_agents=[recovery_remote_agent],
)
