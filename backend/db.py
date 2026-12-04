"""Firestore data layer for Khata Agent (`shops/demo_shop/customers`).

Uses `firebase-admin` Firestore when credentials (`GOOGLE_APPLICATION_CREDENTIALS`,
`FIREBASE_SERVICE_ACCOUNT_JSON`, or `FIRESTORE_EMULATOR_HOST`) are configured,
and falls back to a local JSON-persisted Firestore-compatible store so the app
and hackathon demos work immediately even without cloud credentials.
"""

from __future__ import annotations

import contextvars
import json
import os
import re
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import firebase_admin
from dotenv import load_dotenv
from firebase_admin import credentials, firestore

load_dotenv(Path(__file__).resolve().parent / ".env")

PKT = timezone(timedelta(hours=5))
DEFAULT_SHOP_ID = os.getenv("KHATA_SHOP_ID", "demo_shop")
LOCAL_STORE_PATH = Path(__file__).resolve().parent / "data" / "firestore_local.json"
_SHOP_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{3,64}$")
_current_shop_id: contextvars.ContextVar[str] = contextvars.ContextVar(
    "khata_shop_id", default=DEFAULT_SHOP_ID
)

_lock = threading.RLock()
_firestore_client: Any = None
_firestore_checked = False
_seeded_shops: set[str] = set()


def sanitize_shop_id(raw: str | None) -> str:
    """Validate and normalize an incoming X-Shop-Id header."""
    candidate = (raw or "").strip()
    if _SHOP_ID_RE.match(candidate):
        return candidate
    return DEFAULT_SHOP_ID


def get_current_shop_id() -> str:
    """Return the active shop_id for the current async/thread context."""
    return _current_shop_id.get()


def set_current_shop_id(shop_id: str | None) -> contextvars.Token[str]:
    """Bind a sanitized shop_id to the current context and return its reset token."""
    return _current_shop_id.set(sanitize_shop_id(shop_id))


def reset_current_shop_id(token: contextvars.Token[str]) -> None:
    """Restore previous shop_id context."""
    _current_shop_id.reset(token)


def now_pkt() -> datetime:
    """Return current time in Pakistan Standard Time (UTC+5)."""
    return datetime.now(PKT)


def today_pkt_str() -> str:
    """Return today's YYYY-MM-DD date string in PKT."""
    return now_pkt().strftime("%Y-%m-%d")


def _init_firestore_client() -> Any:
    global _firestore_client, _firestore_checked
    if _firestore_checked:
        return _firestore_client

    with _lock:
        if _firestore_checked:
            return _firestore_client
        _firestore_checked = True

        service_json = os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
        creds_path = os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
        emulator_host = os.getenv("FIRESTORE_EMULATOR_HOST", "").strip()
        project_id = (
            os.getenv("FIREBASE_PROJECT_ID", "").strip()
            or os.getenv("GOOGLE_CLOUD_PROJECT", "").strip()
        )
        use_adc = bool(
            os.getenv("USE_CLOUD_FIRESTORE", "").lower() in {"1", "true", "yes"}
            or os.getenv("K_SERVICE", "").strip()
            or project_id
        )

        try:
            if not firebase_admin._apps:
                if service_json:
                    info = json.loads(service_json)
                    cred = credentials.Certificate(info)
                    firebase_admin.initialize_app(
                        cred, {"projectId": info.get("project_id") or project_id or "khata-agent-demo"}
                    )
                elif creds_path and Path(creds_path).exists():
                    cred = credentials.Certificate(creds_path)
                    firebase_admin.initialize_app(
                        cred, {"projectId": project_id} if project_id else None
                    )
                elif emulator_host:
                    firebase_admin.initialize_app(
                        options={"projectId": project_id or "khata-agent-demo"}
                    )
                elif use_adc:
                    import google.auth

                    adc_creds, adc_project = google.auth.default(
                        scopes=["https://www.googleapis.com/auth/datastore"]
                    )
                    resolved_project = project_id or adc_project
                    if not resolved_project:
                        return None
                    cred = credentials.ApplicationDefault()
                    firebase_admin.initialize_app(
                        cred, {"projectId": resolved_project}
                    )
                    _ = adc_creds
                else:
                    return None
            _firestore_client = firestore.client()
            return _firestore_client
        except Exception as exc:
            print(f"[db] Firestore unavailable ({exc}); using local JSON store at {LOCAL_STORE_PATH}")
            _firestore_client = None
            return None


def using_cloud_firestore() -> bool:
    """Return True when backed by Firebase Admin Firestore."""
    return _init_firestore_client() is not None


def _read_local_store() -> dict[str, Any]:
    shop_id = get_current_shop_id()
    LOCAL_STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    if not LOCAL_STORE_PATH.exists():
        return {"shops": {shop_id: {"customers": {}, "expenses": {}, "proposals": {}, "chat_turns": {}}}}
    with LOCAL_STORE_PATH.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    shop_doc = data.setdefault("shops", {}).setdefault(shop_id, {})
    shop_doc.setdefault("customers", {})
    shop_doc.setdefault("expenses", {})
    shop_doc.setdefault("proposals", {})
    shop_doc.setdefault("chat_turns", {})
    return data


def _write_local_store(data: dict[str, Any]) -> None:
    LOCAL_STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with LOCAL_STORE_PATH.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)


def _customers_collection(client: Any, shop_id: str | None = None) -> Any:
    sid = shop_id or get_current_shop_id()
    return client.collection("shops").document(sid).collection("customers")


def _expenses_collection(client: Any, shop_id: str | None = None) -> Any:
    sid = shop_id or get_current_shop_id()
    return client.collection("shops").document(sid).collection("expenses")


def _proposals_collection(client: Any, shop_id: str | None = None) -> Any:
    sid = shop_id or get_current_shop_id()
    return client.collection("shops").document(sid).collection("proposals")


def _chat_turns_collection(client: Any, shop_id: str | None = None) -> Any:
    sid = shop_id or get_current_shop_id()
    return client.collection("shops").document(sid).collection("chat_turns")


def ensure_shop_seeded(shop_id: str | None = None) -> None:
    """Auto-clone initial demo customers and expenses on first access to a new shop_id."""
    sid = sanitize_shop_id(shop_id or get_current_shop_id())
    if sid in _seeded_shops:
        return

    with _lock:
        if sid in _seeded_shops:
            return

        client = _init_firestore_client()
        if client is not None:
            existing_any = list(_customers_collection(client, sid).limit(1).stream())
            if not existing_any:
                from backend.firestore_seed import build_seed_customers, build_seed_expenses

                batch = client.batch()
                for cust in build_seed_customers():
                    batch.set(_customers_collection(client, sid).document(cust["id"]), cust)
                for exp in build_seed_expenses():
                    batch.set(_expenses_collection(client, sid).document(exp["id"]), exp)
                batch.commit()
            _seeded_shops.add(sid)
            return

        tok = set_current_shop_id(sid)
        try:
            store = _read_local_store()
            shop_doc = store["shops"][sid]
            if not shop_doc.get("customers"):
                from backend.firestore_seed import build_seed_customers, build_seed_expenses

                for cust in build_seed_customers():
                    shop_doc["customers"][cust["id"]] = cust
                for exp in build_seed_expenses():
                    shop_doc["expenses"][exp["id"]] = exp
                _write_local_store(store)
            _seeded_shops.add(sid)
        finally:
            reset_current_shop_id(tok)


def check_shop_exists(shop_id: str) -> dict[str, Any]:
    """Read-only check whether a shop has existing customer records (never creates or seeds)."""
    raw = (shop_id or "").strip()
    if not raw or not re.fullmatch(r"[a-zA-Z0-9_-]{3,64}", raw):
        return {"exists": False, "customer_count": 0}
    sid = sanitize_shop_id(raw)
    client = _init_firestore_client()
    if client is not None:
        docs = list(_customers_collection(client, sid).stream())
        return {"exists": len(docs) > 0, "customer_count": len(docs)}

    if not LOCAL_STORE_PATH.exists():
        return {"exists": False, "customer_count": 0}
    with _lock:
        with LOCAL_STORE_PATH.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        customers = data.get("shops", {}).get(sid, {}).get("customers", {})
        return {"exists": len(customers) > 0, "customer_count": len(customers)}


def list_customers() -> list[dict[str, Any]]:
    """Return all customer documents under `shops/{shop_id}/customers`."""
    shop_id = get_current_shop_id()
    ensure_shop_seeded(shop_id)
    client = _init_firestore_client()
    if client is not None:
        docs = _customers_collection(client, shop_id).stream()
        items: list[dict[str, Any]] = []
        for doc in docs:
            payload = doc.to_dict() or {}
            payload["id"] = doc.id
            items.append(payload)
        return sorted(items, key=lambda c: c.get("name", "").lower())

    with _lock:
        store = _read_local_store()
        customers = store["shops"][shop_id]["customers"]
        items = []
        for cid, payload in customers.items():
            row = dict(payload)
            row["id"] = cid
            items.append(row)
        return sorted(items, key=lambda c: c.get("name", "").lower())


def get_customer(customer_id: str) -> dict[str, Any] | None:
    """Fetch a single customer by document ID, or None if not found."""
    shop_id = get_current_shop_id()
    ensure_shop_seeded(shop_id)
    client = _init_firestore_client()
    if client is not None:
        snap = _customers_collection(client, shop_id).document(customer_id).get()
        if not snap.exists:
            return None
        payload = snap.to_dict() or {}
        payload["id"] = snap.id
        return payload

    with _lock:
        store = _read_local_store()
        payload = store["shops"][shop_id]["customers"].get(customer_id)
        if payload is None:
            return None
        row = dict(payload)
        row["id"] = customer_id
        return row


def save_customer(customer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    """Create or overwrite a customer document."""
    shop_id = get_current_shop_id()
    payload = dict(data)
    payload["id"] = customer_id
    client = _init_firestore_client()
    if client is not None:
        _customers_collection(client, shop_id).document(customer_id).set(payload)
        _seeded_shops.add(shop_id)
        return payload

    with _lock:
        store = _read_local_store()
        store["shops"][shop_id]["customers"][customer_id] = payload
        _write_local_store(store)
        _seeded_shops.add(shop_id)
        return dict(payload)


def find_customers_by_query(query: str) -> list[dict[str, Any]]:
    """Search customers by partial name, ID, area, or phone."""
    q = (query or "").strip().lower()
    if not q:
        return list_customers()

    tokens = [tok for tok in q.replace("-", " ").split() if tok]
    matches: list[dict[str, Any]] = []
    for cust in list_customers():
        haystack = " ".join(
            [
                str(cust.get("id", "")),
                str(cust.get("name", "")),
                str(cust.get("area", "")),
                str(cust.get("phone", "")),
            ]
        ).lower()
        if q in haystack or all(tok in haystack for tok in tokens):
            matches.append(cust)
    return matches


def resolve_customer(identifier: str) -> dict[str, Any] | None:
    """Resolve an exact customer_id or unambiguous name query."""
    direct = get_customer(identifier)
    if direct is not None:
        return direct
    matches = find_customers_by_query(identifier)
    if len(matches) == 1:
        return matches[0]
    return None


def append_udhaar(customer_id: str, items: str, amount: float) -> dict[str, Any]:
    """Increment customer balance and record an udhaar transaction."""
    amount_val = round(float(amount), 2)
    if amount_val <= 0:
        raise ValueError("Udhaar amount must be positive.")

    ts = now_pkt()
    tx = {
        "txId": f"tx_{uuid.uuid4().hex[:8]}",
        "type": "udhaar",
        "items": items.strip(),
        "amount": amount_val,
        "method": "credit",
        "date": ts.strftime("%Y-%m-%d"),
        "timestamp": ts.isoformat(),
    }

    with _lock:
        cust = get_customer(customer_id)
        if cust is None:
            raise KeyError(f"Customer '{customer_id}' not found.")

        old_balance = round(float(cust.get("currentBalance", 0)), 2)
        new_balance = round(old_balance + amount_val, 2)
        credit_limit = round(float(cust.get("creditLimit", 0)), 2)
        txs = list(cust.get("transactions", []))
        txs.append(tx)

        cust["currentBalance"] = new_balance
        cust["lastTransactionDate"] = ts.isoformat()
        cust["lastItems"] = items.strip()
        cust["transactions"] = txs[-30:]

        client = _init_firestore_client()
        if client is not None:
            doc_ref = _customers_collection(client).document(customer_id)
            batch = client.batch()
            batch.update(
                doc_ref,
                {
                    "currentBalance": new_balance,
                    "lastTransactionDate": cust["lastTransactionDate"],
                    "lastItems": cust["lastItems"],
                    "transactions": cust["transactions"],
                },
            )
            batch.set(doc_ref.collection("transactions").document(tx["txId"]), tx)
            batch.commit()
        else:
            save_customer(customer_id, cust)

    return {
        "customer_id": customer_id,
        "customer_name": cust["name"],
        "previousBalance": old_balance,
        "amountAdded": amount_val,
        "currentBalance": new_balance,
        "creditLimit": credit_limit,
        "items": items.strip(),
        "transaction": tx,
    }


def append_payment(customer_id: str, amount: float, method: str = "cash") -> dict[str, Any]:
    """Decrement customer balance and record a payment (wasooli) transaction."""
    amount_val = round(float(amount), 2)
    if amount_val <= 0:
        raise ValueError("Payment amount must be positive.")

    norm_method = (method or "cash").strip()
    ts = now_pkt()
    tx = {
        "txId": f"tx_{uuid.uuid4().hex[:8]}",
        "type": "payment",
        "items": f"Payment ({norm_method})",
        "amount": amount_val,
        "method": norm_method,
        "date": ts.strftime("%Y-%m-%d"),
        "timestamp": ts.isoformat(),
    }

    with _lock:
        cust = get_customer(customer_id)
        if cust is None:
            raise KeyError(f"Customer '{customer_id}' not found.")

        old_balance = round(float(cust.get("currentBalance", 0)), 2)
        new_balance = round(max(0.0, old_balance - amount_val), 2)
        txs = list(cust.get("transactions", []))
        txs.append(tx)

        cust["currentBalance"] = new_balance
        cust["lastTransactionDate"] = ts.isoformat()
        if new_balance == 0:
            cust["daysOverdue"] = 0
        cust["transactions"] = txs[-30:]

        client = _init_firestore_client()
        if client is not None:
            doc_ref = _customers_collection(client).document(customer_id)
            batch = client.batch()
            batch.update(
                doc_ref,
                {
                    "currentBalance": new_balance,
                    "lastTransactionDate": cust["lastTransactionDate"],
                    "daysOverdue": cust["daysOverdue"],
                    "transactions": cust["transactions"],
                },
            )
            batch.set(doc_ref.collection("transactions").document(tx["txId"]), tx)
            batch.commit()
        else:
            save_customer(customer_id, cust)

    return {
        "customer_id": customer_id,
        "customer_name": cust["name"],
        "previousBalance": old_balance,
        "amountPaid": amount_val,
        "currentBalance": new_balance,
        "method": norm_method,
        "transaction": tx,
    }


def list_expenses(date_str: str | None = None) -> list[dict[str, Any]]:
    """Return shop expense documents under `shops/{shop_id}/expenses`, optionally filtered by YYYY-MM-DD."""
    shop_id = get_current_shop_id()
    ensure_shop_seeded(shop_id)
    client = _init_firestore_client()
    items: list[dict[str, Any]] = []
    if client is not None:
        docs = _expenses_collection(client, shop_id).stream()
        for doc in docs:
            payload = doc.to_dict() or {}
            payload["id"] = doc.id
            if date_str is None or payload.get("date") == date_str:
                items.append(payload)
    else:
        with _lock:
            store = _read_local_store()
            expenses = store["shops"][shop_id].get("expenses", {})
            for eid, payload in expenses.items():
                row = dict(payload)
                row["id"] = eid
                if date_str is None or row.get("date") == date_str:
                    items.append(row)

    items.sort(key=lambda e: str(e.get("createdAt", "")), reverse=True)
    return items


def save_expense(expense_id: str, data: dict[str, Any]) -> dict[str, Any]:
    """Create or overwrite a shop expense document under `shops/{shop_id}/expenses`."""
    shop_id = get_current_shop_id()
    payload = dict(data)
    payload["id"] = expense_id
    client = _init_firestore_client()
    if client is not None:
        _expenses_collection(client, shop_id).document(expense_id).set(payload)
        return payload

    with _lock:
        store = _read_local_store()
        store["shops"][shop_id]["expenses"][expense_id] = payload
        _write_local_store(store)
        return dict(payload)


def append_expense(
    category: str,
    amount: float,
    note: str = "",
    payment_method: str = "cash",
) -> dict[str, Any]:
    """Record a new daily shop expense (Roznamcha) in Firestore or local store."""
    amount_val = round(float(amount), 2)
    if amount_val <= 0:
        raise ValueError("Expense amount must be positive.")

    ts = now_pkt()
    exp_id = f"exp_{uuid.uuid4().hex[:8]}"
    payload = {
        "id": exp_id,
        "category": (category or "General").strip(),
        "amount": amount_val,
        "note": (note or category or "").strip(),
        "paymentMethod": (payment_method or "Cash").strip().title(),
        "date": ts.strftime("%Y-%m-%d"),
        "createdAt": ts.isoformat(),
    }
    return save_expense(exp_id, payload)


def _slugify(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", value.strip().lower()).strip("_")


def create_customer(
    name: str,
    area: str,
    phone: str = "",
    credit_limit: float = 5000.0,
) -> dict[str, Any]:
    """Create a new kiryana customer under `shops/{SHOP_ID}/customers` after duplicate checking."""
    clean_name = (name or "").strip()
    clean_area = (area or "").strip()
    clean_phone = (phone or "").strip()
    if not clean_name:
        raise ValueError("Customer name is required.")
    if not clean_area:
        raise ValueError("Customer area is required.")

    limit_val = round(float(credit_limit), 2)
    if limit_val <= 0:
        raise ValueError("Credit limit must be greater than zero.")

    with _lock:
        existing = list_customers()
        norm_name = clean_name.lower()
        norm_area = clean_area.lower()
        for cust in existing:
            c_name = str(cust.get("name", "")).strip().lower()
            c_area = str(cust.get("area", "")).strip().lower()
            if c_name == norm_name and (norm_area in c_area or c_area in norm_area):
                raise ValueError(
                    f"Customer '{cust['name']}' in '{cust.get('area', '')}' already exists (id: {cust['id']})."
                )
            if clean_phone and str(cust.get("phone", "")).strip() == clean_phone:
                raise ValueError(
                    f"Phone '{clean_phone}' is already registered to '{cust['name']}' (id: {cust['id']})."
                )

        base_id = _slugify(clean_name) or f"cust_{uuid.uuid4().hex[:6]}"
        candidate_id = base_id
        existing_ids = {c["id"] for c in existing}
        if candidate_id in existing_ids:
            area_slug = _slugify(clean_area)
            candidate_id = f"{base_id}_{area_slug}" if area_slug else f"{base_id}_{uuid.uuid4().hex[:4]}"
        while candidate_id in existing_ids:
            candidate_id = f"{base_id}_{uuid.uuid4().hex[:4]}"

        customer_doc = {
            "id": candidate_id,
            "name": clean_name,
            "area": clean_area,
            "phone": clean_phone,
            "currentBalance": 0.0,
            "creditLimit": limit_val,
            "daysOverdue": 0,
            "lastTransactionDate": now_pkt().isoformat(),
            "lastItems": "Naya khata khola gaya",
            "transactions": [],
        }
        return save_customer(candidate_id, customer_doc)


def update_customer(
    customer_id: str,
    *,
    name: str | None = None,
    area: str | None = None,
    phone: str | None = None,
    credit_limit: float | None = None,
) -> dict[str, Any]:
    """Update editable fields (name, area, phone, creditLimit) for an existing customer."""
    with _lock:
        cust = resolve_customer(customer_id)
        if cust is None:
            raise KeyError(f"Customer '{customer_id}' not found.")
        cid = cust["id"]
        updates: dict[str, Any] = {}
        if name is not None and name.strip():
            cust["name"] = name.strip()
            updates["name"] = cust["name"]
        if area is not None and area.strip():
            cust["area"] = area.strip()
            updates["area"] = cust["area"]
        if phone is not None:
            cust["phone"] = phone.strip()
            updates["phone"] = cust["phone"]
        if credit_limit is not None:
            limit_val = round(float(credit_limit), 2)
            if limit_val <= 0:
                raise ValueError("Credit limit must be greater than zero.")
            cust["creditLimit"] = limit_val
            updates["creditLimit"] = limit_val

        if not updates:
            return cust

        client = _init_firestore_client()
        if client is not None:
            _customers_collection(client).document(cid).update(updates)
            return cust
        return save_customer(cid, cust)


def delete_customer(customer_id: str) -> dict[str, Any]:
    """Delete a customer and their transactions from Firestore or local store."""
    with _lock:
        cust = resolve_customer(customer_id)
        if cust is None:
            raise KeyError(f"Customer '{customer_id}' not found.")
        cid = cust["id"]
        shop_id = get_current_shop_id()
        client = _init_firestore_client()
        if client is not None:
            doc_ref = _customers_collection(client, shop_id).document(cid)
            for tx_doc in doc_ref.collection("transactions").stream():
                tx_doc.reference.delete()
            doc_ref.delete()
        else:
            store = _read_local_store()
            store["shops"][shop_id]["customers"].pop(cid, None)
            _write_local_store(store)
        return {
            "deleted": True,
            "customer_id": cid,
            "customer_name": cust.get("name", ""),
            "area": cust.get("area", ""),
        }


def get_customer_ledger(customer_id: str) -> dict[str, Any]:
    """Return full customer record with complete transaction history."""
    cust = resolve_customer(customer_id)
    if cust is None:
        raise KeyError(f"Customer '{customer_id}' not found.")
    cid = cust["id"]
    txs_by_id: dict[str, dict[str, Any]] = {}
    for tx in cust.get("transactions") or []:
        if isinstance(tx, dict) and tx.get("txId"):
            txs_by_id[str(tx["txId"])] = dict(tx)

    client = _init_firestore_client()
    if client is not None:
        sub_docs = _customers_collection(client).document(cid).collection("transactions").stream()
        for doc in sub_docs:
            data = doc.to_dict() or {}
            data.setdefault("txId", doc.id)
            txs_by_id[str(data["txId"])] = data

    ordered_txs = sorted(
        txs_by_id.values(),
        key=lambda t: str(t.get("timestamp") or t.get("date") or ""),
    )
    out = dict(cust)
    out["transactions"] = ordered_txs
    return out


def _find_customer_with_tx(
    tx_id: str, customer_id: str | None = None
) -> tuple[dict[str, Any], int, dict[str, Any]]:
    """Locate (customer_doc, tx_index, tx_dict) for a transaction ID."""
    clean_tx = (tx_id or "").strip()
    if not clean_tx:
        raise KeyError("tx_id is required.")

    candidates: list[dict[str, Any]] = []
    if customer_id:
        cust = resolve_customer(customer_id)
        if cust is not None:
            candidates = [cust]
    if not candidates:
        candidates = list_customers()

    for cust in candidates:
        txs = list(cust.get("transactions") or [])
        for idx, tx in enumerate(txs):
            if str(tx.get("txId") or "") == clean_tx:
                return cust, idx, dict(tx)
    raise KeyError(f"Transaction '{clean_tx}' not found.")


def delete_transaction(tx_id: str, customer_id: str | None = None) -> dict[str, Any]:
    """Delete/void a transaction and reverse its effect on the customer's balance."""
    with _lock:
        cust, idx, tx = _find_customer_with_tx(tx_id, customer_id=customer_id)
        cid = cust["id"]
        old_balance = round(float(cust.get("currentBalance", 0)), 2)
        amt = round(float(tx.get("amount", 0)), 2)
        tx_type = str(tx.get("type") or "").lower()

        if tx_type == "udhaar":
            new_balance = round(max(0.0, old_balance - amt), 2)
        elif tx_type == "payment":
            new_balance = round(old_balance + amt, 2)
        else:
            new_balance = old_balance

        txs = list(cust.get("transactions") or [])
        txs.pop(idx)
        cust["transactions"] = txs[-30:]
        cust["currentBalance"] = new_balance
        if txs:
            last_tx = txs[-1]
            cust["lastTransactionDate"] = last_tx.get("timestamp", cust.get("lastTransactionDate", ""))
            cust["lastItems"] = last_tx.get("items", cust.get("lastItems", ""))
        else:
            cust["lastItems"] = "Khata clear"

        client = _init_firestore_client()
        if client is not None:
            doc_ref = _customers_collection(client).document(cid)
            batch = client.batch()
            batch.update(
                doc_ref,
                {
                    "currentBalance": new_balance,
                    "lastTransactionDate": cust["lastTransactionDate"],
                    "lastItems": cust["lastItems"],
                    "transactions": cust["transactions"],
                },
            )
            batch.delete(doc_ref.collection("transactions").document(tx["txId"]))
            batch.commit()
        else:
            save_customer(cid, cust)

        return {
            "deleted": True,
            "txId": tx["txId"],
            "customer_id": cid,
            "customer_name": cust.get("name", ""),
            "previousBalance": old_balance,
            "currentBalance": new_balance,
            "deletedTransaction": tx,
        }


def void_last_transaction(customer_id: str) -> dict[str, Any]:
    """Void (delete) the most recent transaction for a customer and reverse its balance."""
    cust = resolve_customer(customer_id)
    if cust is None:
        raise KeyError(f"Customer '{customer_id}' not found.")
    txs = list(cust.get("transactions") or [])
    if not txs:
        raise ValueError(f"Customer '{cust.get('name', customer_id)}' has no transactions to void.")
    last_tx = txs[-1]
    return delete_transaction(str(last_tx["txId"]), customer_id=cust["id"])


def update_transaction(
    tx_id: str,
    *,
    amount: float | None = None,
    items: str | None = None,
    customer_id: str | None = None,
) -> dict[str, Any]:
    """Edit an existing transaction's amount and/or items and adjust customer balance."""
    with _lock:
        cust, idx, tx = _find_customer_with_tx(tx_id, customer_id=customer_id)
        cid = cust["id"]
        old_balance = round(float(cust.get("currentBalance", 0)), 2)
        old_amt = round(float(tx.get("amount", 0)), 2)
        tx_type = str(tx.get("type") or "").lower()

        new_amt = round(float(amount), 2) if amount is not None else old_amt
        if new_amt <= 0:
            raise ValueError("Transaction amount must be greater than zero.")

        delta = round(new_amt - old_amt, 2)
        if tx_type == "udhaar":
            new_balance = round(max(0.0, old_balance + delta), 2)
        elif tx_type == "payment":
            new_balance = round(max(0.0, old_balance - delta), 2)
        else:
            new_balance = old_balance

        tx["amount"] = new_amt
        if items is not None and items.strip():
            tx["items"] = items.strip()

        txs = list(cust.get("transactions") or [])
        txs[idx] = tx
        cust["transactions"] = txs[-30:]
        cust["currentBalance"] = new_balance
        if idx == len(txs) - 1 and items is not None and items.strip():
            cust["lastItems"] = tx["items"]

        client = _init_firestore_client()
        if client is not None:
            doc_ref = _customers_collection(client).document(cid)
            batch = client.batch()
            batch.update(
                doc_ref,
                {
                    "currentBalance": new_balance,
                    "lastItems": cust.get("lastItems", ""),
                    "transactions": cust["transactions"],
                },
            )
            batch.set(doc_ref.collection("transactions").document(tx["txId"]), tx)
            batch.commit()
        else:
            save_customer(cid, cust)

        return {
            "updated": True,
            "txId": tx["txId"],
            "customer_id": cid,
            "customer_name": cust.get("name", ""),
            "previousBalance": old_balance,
            "currentBalance": new_balance,
            "transaction": tx,
        }


def delete_expense(expense_id: str) -> dict[str, Any]:
    """Delete a shop expense from Firestore or local store."""
    clean_id = (expense_id or "").strip()
    if not clean_id:
        raise KeyError("expense_id is required.")
    shop_id = get_current_shop_id()
    with _lock:
        client = _init_firestore_client()
        if client is not None:
            doc_ref = _expenses_collection(client, shop_id).document(clean_id)
            snap = doc_ref.get()
            if not snap.exists:
                raise KeyError(f"Expense '{clean_id}' not found.")
            doc_ref.delete()
        else:
            store = _read_local_store()
            removed = store["shops"][shop_id]["expenses"].pop(clean_id, None)
            if removed is None:
                raise KeyError(f"Expense '{clean_id}' not found.")
            _write_local_store(store)
        return {"deleted": True, "expense_id": clean_id}


def list_all_transactions(limit: int = 100) -> list[dict[str, Any]]:
    """Return a unified chronological feed (newest first) of all customer transactions and shop expenses."""
    feed: list[dict[str, Any]] = []
    for cust in list_customers():
        cid = cust["id"]
        cname = cust.get("name", "")
        carea = cust.get("area", "")
        for tx in cust.get("transactions") or []:
            row = dict(tx)
            row["customer_id"] = cid
            row["customer_name"] = cname
            row["area"] = carea
            feed.append(row)

    for exp in list_expenses():
        feed.append(
            {
                "txId": exp["id"],
                "type": "expense",
                "items": exp.get("note") or exp.get("category") or "Shop Expense",
                "category": exp.get("category", "General"),
                "amount": float(exp.get("amount", 0)),
                "method": exp.get("paymentMethod", "Cash"),
                "date": exp.get("date", ""),
                "timestamp": exp.get("createdAt", ""),
                "customer_id": None,
                "customer_name": "Roznamcha (Shop)",
                "area": exp.get("category", "Expense"),
            }
        )

    feed.sort(key=lambda r: str(r.get("timestamp") or r.get("date") or ""), reverse=True)
    return feed[: max(1, min(500, int(limit or 100)))]


class ProposalNotFoundError(LookupError):
    """Raised when a proposal_id does not exist or belongs to another session."""


class ProposalAlreadyConfirmedError(RuntimeError):
    """Raised when a proposal has already been confirmed."""


class ProposalExpiredError(TimeoutError):
    """Raised when a proposal has passed its expiry timestamp."""


def _validate_proposal_for_claim(proposal: dict[str, Any] | None, session_id: str) -> str | None:
    """Validate proposal state before confirming. Returns 'expired' if newly expired, else None."""
    if not proposal or str(proposal.get("session_id") or "") != session_id:
        raise ProposalNotFoundError("Proposal not found for this session.")

    status = str(proposal.get("status") or "pending").lower()
    if status == "confirmed":
        raise ProposalAlreadyConfirmedError("Proposal already confirmed.")
    if status == "expired":
        raise ProposalExpiredError("Proposal has expired.")

    expires_raw = str(proposal.get("expires_at") or "").strip()
    if expires_raw:
        expires_dt = datetime.fromisoformat(expires_raw)
        if expires_dt.tzinfo is None:
            expires_dt = expires_dt.replace(tzinfo=PKT)
        if now_pkt() > expires_dt:
            return "expired"

    total = float(proposal.get("total") or 0)
    if total <= 0:
        raise ValueError("Proposal total must be greater than zero.")
    for item in proposal.get("items") or []:
        if float(item.get("amount") or 0) <= 0:
            raise ValueError("Each proposal item amount must be greater than zero.")
    return None


def save_proposal(proposal_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Persist a staged write proposal under `shops/{shop_id}/proposals/{proposal_id}`."""
    shop_id = get_current_shop_id()
    record = dict(payload)
    record["proposal_id"] = proposal_id
    record.setdefault("shop_id", shop_id)
    record.setdefault("status", "pending")

    client = _init_firestore_client()
    if client is not None:
        _proposals_collection(client, shop_id).document(proposal_id).set(record)
        return record

    with _lock:
        store = _read_local_store()
        store["shops"][shop_id]["proposals"][proposal_id] = record
        _write_local_store(store)
        return dict(record)


def get_proposal(proposal_id: str) -> dict[str, Any] | None:
    """Fetch a staged proposal by ID under the active shop."""
    shop_id = get_current_shop_id()
    client = _init_firestore_client()
    if client is not None:
        doc = _proposals_collection(client, shop_id).document(proposal_id).get()
        if not doc.exists:
            return None
        data = doc.to_dict() or {}
        data.setdefault("proposal_id", doc.id)
        return data

    with _lock:
        store = _read_local_store()
        record = store["shops"][shop_id]["proposals"].get(proposal_id)
        return dict(record) if record else None


def claim_proposal_for_confirm(proposal_id: str, session_id: str) -> dict[str, Any]:
    """Atomically verify single-use + expiry + session ownership and mark proposal confirmed."""
    shop_id = get_current_shop_id()
    clean_pid = (proposal_id or "").strip()
    clean_sid = (session_id or "").strip()
    if not clean_pid or not clean_sid:
        raise ProposalNotFoundError("proposal_id and session_id are required.")

    client = _init_firestore_client()
    if client is not None:
        doc_ref = _proposals_collection(client, shop_id).document(clean_pid)
        transaction = client.transaction()
        expired_detected = False

        @firestore.transactional
        def _txn_claim(txn: Any) -> dict[str, Any] | None:
            nonlocal expired_detected
            snap = doc_ref.get(transaction=txn)
            if not snap.exists:
                raise ProposalNotFoundError(f"Proposal '{clean_pid}' not found.")
            data = snap.to_dict() or {}
            data.setdefault("proposal_id", snap.id)
            state = _validate_proposal_for_claim(data, clean_sid)
            if state == "expired":
                expired_detected = True
                txn.update(doc_ref, {"status": "expired"})
                return None
            confirmed_at = now_pkt().isoformat()
            txn.update(doc_ref, {"status": "confirmed", "confirmed_at": confirmed_at})
            data["status"] = "confirmed"
            data["confirmed_at"] = confirmed_at
            return data

        result = _txn_claim(transaction)
        if expired_detected or result is None:
            raise ProposalExpiredError("Proposal has expired.")
        return result

    with _lock:
        store = _read_local_store()
        proposals = store["shops"][shop_id]["proposals"]
        record = proposals.get(clean_pid)
        state = _validate_proposal_for_claim(record, clean_sid)
        if state == "expired":
            record["status"] = "expired"
            _write_local_store(store)
            raise ProposalExpiredError("Proposal has expired.")
        assert record is not None
        confirmed_at = now_pkt().isoformat()
        record["status"] = "confirmed"
        record["confirmed_at"] = confirmed_at
        _write_local_store(store)
        return dict(record)


def mark_proposal_discarded(proposal_id: str, session_id: str) -> dict[str, Any] | None:
    """Mark a pending staged proposal as discarded (if owned by session and still pending)."""
    shop_id = get_current_shop_id()
    clean_pid = (proposal_id or "").strip()
    clean_sid = (session_id or "").strip()
    if not clean_pid:
        return None

    client = _init_firestore_client()
    if client is not None:
        doc_ref = _proposals_collection(client, shop_id).document(clean_pid)
        snap = doc_ref.get()
        if not snap.exists:
            return None
        data = snap.to_dict() or {}
        if clean_sid and str(data.get("session_id") or "") != clean_sid:
            return None
        if str(data.get("status") or "pending").lower() == "pending":
            discarded_at = now_pkt().isoformat()
            doc_ref.update({"status": "discarded", "discarded_at": discarded_at})
            data["status"] = "discarded"
            data["discarded_at"] = discarded_at
        data.setdefault("proposal_id", snap.id)
        return data

    with _lock:
        store = _read_local_store()
        proposals = store["shops"][shop_id]["proposals"]
        record = proposals.get(clean_pid)
        if not record:
            return None
        if clean_sid and str(record.get("session_id") or "") != clean_sid:
            return None
        if str(record.get("status") or "pending").lower() == "pending":
            record["status"] = "discarded"
            record["discarded_at"] = now_pkt().isoformat()
            _write_local_store(store)
        return dict(record)


def _sort_turns_newest(turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(turns, key=lambda t: str(t.get("created_at") or ""), reverse=True)


def save_chat_turn(payload: dict[str, Any], max_keep: int = 50) -> dict[str, Any]:
    """Persist a chat turn under `shops/{shop_id}/chat_turns/{turn_id}`, keeping the latest 50 turns."""
    shop_id = get_current_shop_id()
    turn_id = str(payload.get("turn_id") or f"turn_{uuid.uuid4().hex[:12]}")
    record = dict(payload)
    record["turn_id"] = turn_id
    record["shop_id"] = shop_id
    record.setdefault("created_at", now_pkt().isoformat())
    record.setdefault("updated_at", record["created_at"])

    client = _init_firestore_client()
    if client is not None:
        col = _chat_turns_collection(client, shop_id)
        col.document(turn_id).set(record)
        docs = list(col.stream())
        if len(docs) > max_keep:
            items = []
            for d in docs:
                val = d.to_dict() or {}
                val["turn_id"] = d.id
                items.append((str(val.get("created_at") or ""), d.reference))
            items.sort(key=lambda pair: pair[0], reverse=True)
            for _, old_ref in items[max_keep:]:
                old_ref.delete()
        return record

    with _lock:
        store = _read_local_store()
        turns_map = store["shops"][shop_id]["chat_turns"]
        turns_map[turn_id] = record
        if len(turns_map) > max_keep:
            ordered = _sort_turns_newest(list(turns_map.values()))
            store["shops"][shop_id]["chat_turns"] = {
                t["turn_id"]: t for t in ordered[:max_keep]
            }
        _write_local_store(store)
        return dict(record)


def update_chat_turn_by_proposal(
    proposal_id: str,
    updates: dict[str, Any],
) -> dict[str, Any] | None:
    """Update the existing chat turn tied to `proposal_id` in-place (never creates a duplicate)."""
    shop_id = get_current_shop_id()
    clean_pid = (proposal_id or "").strip()
    if not clean_pid:
        return None

    patch = dict(updates)
    patch["updated_at"] = now_pkt().isoformat()

    client = _init_firestore_client()
    if client is not None:
        col = _chat_turns_collection(client, shop_id)
        matches = list(col.where("proposal_id", "==", clean_pid).limit(1).stream())
        if not matches:
            return None
        snap = matches[0]
        snap.reference.update(patch)
        data = snap.to_dict() or {}
        data.update(patch)
        data["turn_id"] = snap.id
        return data

    with _lock:
        store = _read_local_store()
        turns_map = store["shops"][shop_id]["chat_turns"]
        for tid, rec in turns_map.items():
            if rec.get("proposal_id") == clean_pid:
                rec.update(patch)
                rec["turn_id"] = tid
                _write_local_store(store)
                return dict(rec)
        return None


def list_chat_turns(limit: int = 50) -> list[dict[str, Any]]:
    """Return persisted chat turns for the active shop, sorted newest first."""
    shop_id = get_current_shop_id()
    capped = max(1, min(50, int(limit or 50)))
    client = _init_firestore_client()
    if client is not None:
        docs = _chat_turns_collection(client, shop_id).stream()
        items: list[dict[str, Any]] = []
        for doc in docs:
            payload = doc.to_dict() or {}
            payload["turn_id"] = doc.id
            items.append(payload)
        return _sort_turns_newest(items)[:capped]

    with _lock:
        store = _read_local_store()
        turns_map = store["shops"][shop_id]["chat_turns"]
        return _sort_turns_newest([dict(v) for v in turns_map.values()])[:capped]
