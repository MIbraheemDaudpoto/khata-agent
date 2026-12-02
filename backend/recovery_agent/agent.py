"""Recovery Agent exposed via Google ADK A2A Protocol on port 8001.

Tools:
- list_overdue(min_days)
- draft_whatsapp_reminder(customer_id, tone)
- daily_closing_summary()
"""

from __future__ import annotations

import os
from typing import Any
from urllib.parse import urlparse

from dotenv import load_dotenv
from google.adk.a2a.utils.agent_to_a2a import to_a2a
from google.adk.agents import Agent
from starlette.middleware.base import BaseHTTPMiddleware

from backend.db import (
    list_customers,
    list_expenses,
    reset_current_shop_id,
    resolve_customer,
    set_current_shop_id,
    today_pkt_str,
)

load_dotenv()


def _aging_bucket(days_overdue: int) -> str:
    if days_overdue <= 30:
        return "0-30"
    if days_overdue <= 60:
        return "31-60"
    return "60+"


def list_overdue(min_days: int = 1) -> dict[str, Any]:
    """List overdue kiryana khata customers from Firestore with aging buckets.

    Args:
        min_days: Minimum number of days overdue to include (default 1).
    """
    threshold = max(0, int(min_days))
    overdue_accounts: list[dict[str, Any]] = []
    buckets: dict[str, dict[str, Any]] = {
        "0-30": {"count": 0, "totalBalance": 0.0},
        "31-60": {"count": 0, "totalBalance": 0.0},
        "60+": {"count": 0, "totalBalance": 0.0},
    }

    for cust in list_customers():
        balance = float(cust.get("currentBalance", 0))
        days = int(cust.get("daysOverdue", 0))
        if balance > 0 and days >= threshold:
            bucket = _aging_bucket(days)
            buckets[bucket]["count"] += 1
            buckets[bucket]["totalBalance"] = round(buckets[bucket]["totalBalance"] + balance, 2)
            overdue_accounts.append(
                {
                    "id": cust["id"],
                    "name": cust["name"],
                    "phone": cust.get("phone", ""),
                    "area": cust.get("area", ""),
                    "currentBalance": balance,
                    "creditLimit": float(cust.get("creditLimit", 0)),
                    "daysOverdue": days,
                    "agingBucket": bucket,
                    "lastItems": cust.get("lastItems", ""),
                    "lastTransactionDate": cust.get("lastTransactionDate", ""),
                }
            )

    overdue_accounts.sort(key=lambda c: c["daysOverdue"], reverse=True)
    total_overdue = round(sum(c["currentBalance"] for c in overdue_accounts), 2)
    return {
        "status": "ok",
        "minDays": threshold,
        "count": len(overdue_accounts),
        "totalOverdueAmount": total_overdue,
        "agingBuckets": buckets,
        "customers": overdue_accounts,
    }


def draft_whatsapp_reminder(customer_id: str, tone: str = "polite") -> dict[str, Any]:
    """Draft a culturally appropriate Pakistani WhatsApp payment reminder in Roman Urdu.

    Args:
        customer_id: Customer document ID or unambiguous customer name.
        tone: Reminder tone - 'polite' (default), 'firm', or 'urdu'.
    """
    cust = resolve_customer(customer_id)
    if cust is None:
        return {
            "status": "not_found",
            "message": f"Customer '{customer_id}' not found in khata.",
        }

    name = cust["name"]
    balance = float(cust.get("currentBalance", 0))
    days = int(cust.get("daysOverdue", 0))
    tone_key = (tone or "polite").strip().lower()

    if balance <= 0:
        msg = (
            f"Assalam-o-Alaikum {name} sahab! Bismillah Kiryana Store ki taraf se "
            f"shukriya — aap ka khata bilkul clear hai (Rs. 0 baqaya)."
        )
    elif tone_key in {"firm", "sakht", "strict", "urgent"}:
        msg = (
            f"Assalam-o-Alaikum {name} sahab. Bismillah Kiryana Store se guzarish hai ke "
            f"aap ke khate mein Rs. {balance:,.0f} pichle {days} din se baqaya hain. "
            f"Barah-e-meherbani aaj sham tak payment cash, JazzCash ya Easypaisa par clear kar dein "
            f"taake naya saaman lene mein asaani rahe. Shukriya."
        )
    elif tone_key in {"urdu", "formal"}:
        msg = (
            f"السلام علیکم {name} صاحب، بسم اللہ کریانہ اسٹور سے گزارش ہے کہ آپ کے کھاتے میں "
            f"Rs. {balance:,.0f} ({days} دن سے) واجب الادا ہیں۔ براہِ مہربانی جلد ادائیگی فرما دیں۔ شکریہ!"
        )
    else:
        msg = (
            f"Assalam-o-Alaikum {name} sahab! Umeed hai aap khairiyat se honge. "
            f"Bismillah Kiryana Store ke khate mein aap ke Rs. {balance:,.0f} ({days} din se) baqaya hain. "
            f"Jab sahulat ho cash, JazzCash ya Easypaisa par bhej dein. JazakAllah!"
        )

    return {
        "status": "ok",
        "customer_id": cust["id"],
        "customer_name": name,
        "phone": cust.get("phone", ""),
        "currentBalance": balance,
        "daysOverdue": days,
        "tone": tone_key,
        "whatsappMessage": msg,
    }


def daily_closing_summary() -> dict[str, Any]:
    """Compute 'Aaj ka Hisaab' daily closing summary from Firestore khata records."""
    today = today_pkt_str()
    customers = list_customers()

    udhaar_today = 0.0
    udhaar_count_today = 0
    recovered_today = 0.0
    payment_count_today = 0
    payment_by_method: dict[str, float] = {}
    today_transactions: list[dict[str, Any]] = []

    total_receivables = 0.0
    overdue_30_plus_count = 0
    overdue_30_plus_amount = 0.0
    active_debtors = 0

    for cust in customers:
        bal = float(cust.get("currentBalance", 0))
        days = int(cust.get("daysOverdue", 0))
        if bal > 0:
            active_debtors += 1
            total_receivables += bal
            if days > 30:
                overdue_30_plus_count += 1
                overdue_30_plus_amount += bal

        for tx in cust.get("transactions", []):
            if tx.get("date") == today:
                amt = float(tx.get("amount", 0))
                tx_type = tx.get("type", "")
                if tx_type == "udhaar":
                    udhaar_today += amt
                    udhaar_count_today += 1
                elif tx_type == "payment":
                    recovered_today += amt
                    payment_count_today += 1
                    method = str(tx.get("method", "Cash")).title()
                    payment_by_method[method] = round(payment_by_method.get(method, 0.0) + amt, 2)
                today_transactions.append(
                    {
                        "customer_id": cust["id"],
                        "customer_name": cust["name"],
                        **tx,
                    }
                )

    today_transactions.sort(key=lambda t: t.get("timestamp", ""), reverse=True)
    today_expenses = list_expenses(date_str=today)
    expenses_today = round(sum(float(e.get("amount", 0)) for e in today_expenses), 2)
    net_cash_flow = round(recovered_today - expenses_today, 2)

    return {
        "status": "ok",
        "date": today,
        "shopName": "Bismillah Kiryana Store",
        "udhaarGivenToday": round(udhaar_today, 2),
        "udhaarTransactionsToday": udhaar_count_today,
        "paymentsRecoveredToday": round(recovered_today, 2),
        "paymentTransactionsToday": payment_count_today,
        "paymentByMethod": payment_by_method,
        "expensesToday": expenses_today,
        "expensesCountToday": len(today_expenses),
        "expensesList": today_expenses,
        "netCashFlow": net_cash_flow,
        "netCashFlowToday": net_cash_flow,
        "totalOutstandingKhata": round(total_receivables, 2),
        "activeCreditCustomers": active_debtors,
        "totalCustomers": len(customers),
        "overdueOver30DaysCount": overdue_30_plus_count,
        "overdueOver30DaysAmount": round(overdue_30_plus_amount, 2),
        "todayTransactions": today_transactions,
    }


RECOVERY_INSTRUCTIONS = """
You are the Recovery & Daily Closing Specialist Agent for "Bismillah Kiryana Store" (Khata Agent).

STRICT GROUNDING & SCRIPT RULES:
- NEVER invent, guess, or extrapolate any customer name, item, amount, date, phone number, expense, or transaction that was not explicitly returned by `list_overdue`, `draft_whatsapp_reminder`, or `daily_closing_summary`.
- Keep `<reply>` in clean **Roman Urdu or English (Latin script ONLY — NEVER Arabic/Urdu script in `<reply>`)** so phone numbers like `+92301...` and `Rs.` amounts render cleanly left-to-right (LTR).
- In `daily_closing_summary()`, always mention `paymentsRecoveredToday` (Wasooli), `udhaarGivenToday`, `expensesToday` (Roznamcha / Kharch), and `netCashFlow` (`recoveredToday - expensesToday`).

OUTPUT FORMAT (MANDATORY):
Always wrap your response in these two XML tags:
<reply>
Your concise, cleanly formatted Markdown response in Roman Urdu or English (Latin script ONLY).
</reply>
<spoken>
A short, natural 1-2 sentence spoken summary in Urdu script (اردو) ONLY — NO '#', '*', '-', markdown symbols, bullet points, or emojis. Speak rupee amounts naturally in Urdu (e.g., پانچ سو روپے or پچیس سو روپے).
</spoken>
"""

root_agent = Agent(
    name="recovery_agent",
    model=os.getenv("KHATA_MODEL", "gemini-2.5-flash"),
    description=(
        "Kiryana recovery specialist that lists overdue udhaar accounts by aging bucket, "
        "drafts Roman Urdu/Urdu WhatsApp reminders, and prepares Aaj ka Hisaab daily closing summaries."
    ),
    instruction=RECOVERY_INSTRUCTIONS,
    tools=[list_overdue, draft_whatsapp_reminder, daily_closing_summary],
)

RECOVERY_PORT = int(os.getenv("PORT", os.getenv("RECOVERY_AGENT_PORT", "8001")))
A2A_PUBLIC_URL = os.getenv("A2A_PUBLIC_URL", "").strip()

if A2A_PUBLIC_URL:
    _parsed = urlparse(A2A_PUBLIC_URL)
    _a2a_protocol = _parsed.scheme or "https"
    _a2a_host = _parsed.hostname or "localhost"
    _a2a_port = _parsed.port or (443 if _a2a_protocol == "https" else 80)
else:
    _a2a_protocol = os.getenv("A2A_PROTOCOL", "http")
    _a2a_host = os.getenv("A2A_PUBLIC_HOST", "localhost")
    _a2a_port = RECOVERY_PORT

a2a_app = to_a2a(
    root_agent,
    host=_a2a_host,
    port=_a2a_port,
    protocol=_a2a_protocol,
)


class _ShopContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        tok = set_current_shop_id(request.headers.get("X-Shop-Id"))
        try:
            return await call_next(request)
        finally:
            reset_current_shop_id(tok)


a2a_app.add_middleware(_ShopContextMiddleware)

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(a2a_app, host="0.0.0.0", port=RECOVERY_PORT)
