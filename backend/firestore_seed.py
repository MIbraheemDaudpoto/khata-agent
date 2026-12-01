"""Seed `shops/demo_shop/customers` with 8 realistic Pakistani kiryana accounts.

Includes:
- "Bilal Latifabad" and "Bilal Naseem Nagar" (for multi-match disambiguation demo)
- 2 overdue accounts > 30 days (Haji Akram at 44 days, Tariq Mahmood at 68 days)
- Realistic today transactions so "Aaj ka Hisaab" has rich initial metrics
"""

from __future__ import annotations

from datetime import timedelta

from backend.db import now_pkt, save_customer, save_expense, today_pkt_str, using_cloud_firestore


def build_seed_customers() -> list[dict]:
    """Construct the 8 Pakistani kiryana customer records."""
    now = now_pkt()
    today = today_pkt_str()

    def iso_days_ago(days: int) -> str:
        return (now - timedelta(days=days)).isoformat()

    def date_days_ago(days: int) -> str:
        return (now - timedelta(days=days)).strftime("%Y-%m-%d")

    return [
        {
            "id": "bilal_latifabad",
            "name": "Bilal Latifabad",
            "phone": "+92 300 0000101",
            "area": "Latifabad Unit 7, Hyderabad",
            "currentBalance": 4200.0,
            "creditLimit": 5000.0,
            "daysOverdue": 14,
            "lastTransactionDate": iso_days_ago(14),
            "lastItems": "Atta 10kg, Cheeni 2kg, Chai Patti",
            "transactions": [
                {
                    "txId": "seed_bl_1",
                    "type": "udhaar",
                    "items": "Atta 10kg, Cheeni 2kg, Chai Patti",
                    "amount": 4200.0,
                    "method": "credit",
                    "date": date_days_ago(14),
                    "timestamp": iso_days_ago(14),
                }
            ],
        },
        {
            "id": "bilal_naseem_nagar",
            "name": "Bilal Naseem Nagar",
            "phone": "+92 300 0000102",
            "area": "Naseem Nagar, Qasimabad",
            "currentBalance": 1500.0,
            "creditLimit": 8000.0,
            "daysOverdue": 5,
            "lastTransactionDate": iso_days_ago(5),
            "lastItems": "Doodh 4L, Double Roti, Anday 1 darjan",
            "transactions": [
                {
                    "txId": "seed_bn_1",
                    "type": "udhaar",
                    "items": "Doodh 4L, Double Roti, Anday",
                    "amount": 1500.0,
                    "method": "credit",
                    "date": date_days_ago(5),
                    "timestamp": iso_days_ago(5),
                }
            ],
        },
        {
            "id": "haji_akram",
            "name": "Haji Akram",
            "phone": "+92 300 0000103",
            "area": "Saddar Bazaar",
            "currentBalance": 14800.0,
            "creditLimit": 15000.0,
            "daysOverdue": 44,
            "lastTransactionDate": iso_days_ago(44),
            "lastItems": "Basmati Chawal 20kg, Daal Chana 5kg, Ghee 5kg",
            "transactions": [
                {
                    "txId": "seed_ha_1",
                    "type": "udhaar",
                    "items": "Basmati Chawal 20kg, Daal Chana 5kg, Ghee 5kg",
                    "amount": 14800.0,
                    "method": "credit",
                    "date": date_days_ago(44),
                    "timestamp": iso_days_ago(44),
                }
            ],
        },
        {
            "id": "tariq_mahmood",
            "name": "Tariq Mahmood",
            "phone": "+92 300 0000104",
            "area": "Gulshan-e-Iqbal",
            "currentBalance": 22500.0,
            "creditLimit": 20000.0,
            "daysOverdue": 68,
            "lastTransactionDate": iso_days_ago(68),
            "lastItems": "Monthly Rashan Pack, Cooking Oil 5L, Surf",
            "transactions": [
                {
                    "txId": "seed_tm_1",
                    "type": "udhaar",
                    "items": "Monthly Rashan Pack, Cooking Oil 5L, Surf",
                    "amount": 22500.0,
                    "method": "credit",
                    "date": date_days_ago(68),
                    "timestamp": iso_days_ago(68),
                }
            ],
        },
        {
            "id": "ayesha_bibi",
            "name": "Ayesha Bibi",
            "phone": "+92 300 0000105",
            "area": "Latifabad Unit 11",
            "currentBalance": 2850.0,
            "creditLimit": 6000.0,
            "daysOverdue": 18,
            "lastTransactionDate": iso_days_ago(18),
            "lastItems": "Surf Excel, Lifebuoy Sabun, Tapal Danedar",
            "transactions": [
                {
                    "txId": "seed_ab_1",
                    "type": "udhaar",
                    "items": "Surf Excel, Lifebuoy Sabun, Tapal Danedar",
                    "amount": 2850.0,
                    "method": "credit",
                    "date": date_days_ago(18),
                    "timestamp": iso_days_ago(18),
                }
            ],
        },
        {
            "id": "sadia_khan",
            "name": "Sadia Khan",
            "phone": "+92 300 0000106",
            "area": "Auto Bhan Road",
            "currentBalance": 950.0,
            "creditLimit": 5000.0,
            "daysOverdue": 0,
            "lastTransactionDate": now.isoformat(),
            "lastItems": "Dahi 1kg, Aloo 2kg, Pyaaz 2kg, Tamatar",
            "transactions": [
                {
                    "txId": "seed_sk_today",
                    "type": "udhaar",
                    "items": "Dahi 1kg, Aloo 2kg, Pyaaz 2kg, Tamatar",
                    "amount": 950.0,
                    "method": "credit",
                    "date": today,
                    "timestamp": now.isoformat(),
                }
            ],
        },
        {
            "id": "kamran_bhai",
            "name": "Kamran Bhai",
            "phone": "+92 300 0000107",
            "area": "Hirabad",
            "currentBalance": 6400.0,
            "creditLimit": 10000.0,
            "daysOverdue": 25,
            "lastTransactionDate": iso_days_ago(25),
            "lastItems": "Cold Drink Crate, Biscuits Box, Masala",
            "transactions": [
                {
                    "txId": "seed_kb_1",
                    "type": "udhaar",
                    "items": "Cold Drink Crate, Biscuits Box, Masala",
                    "amount": 6400.0,
                    "method": "credit",
                    "date": date_days_ago(25),
                    "timestamp": iso_days_ago(25),
                }
            ],
        },
        {
            "id": "zainab_apa",
            "name": "Zainab Apa",
            "phone": "+92 300 0000108",
            "area": "Citizen Colony",
            "currentBalance": 0.0,
            "creditLimit": 7000.0,
            "daysOverdue": 0,
            "lastTransactionDate": now.isoformat(),
            "lastItems": "Khata settled via Easypaisa",
            "transactions": [
                {
                    "txId": "seed_za_1",
                    "type": "udhaar",
                    "items": "Chawal 5kg, Daal Mash 2kg",
                    "amount": 2500.0,
                    "method": "credit",
                    "date": date_days_ago(7),
                    "timestamp": iso_days_ago(7),
                },
                {
                    "txId": "seed_za_today",
                    "type": "payment",
                    "items": "Payment (Easypaisa)",
                    "amount": 2500.0,
                    "method": "Easypaisa",
                    "date": today,
                    "timestamp": now.isoformat(),
                },
            ],
        },
    ]


def build_seed_expenses() -> list[dict]:
    """Construct 2 realistic Pakistani kiryana daily expenses (Roznamcha) for today."""
    now = now_pkt()
    today = today_pkt_str()
    return [
        {
            "id": "seed_exp_freight",
            "category": "Wholesale Freight / Rickshaw Bhara",
            "amount": 350.0,
            "note": "Atta & cooking oil wholesale delivery rickshaw bhara",
            "paymentMethod": "Cash",
            "date": today,
            "createdAt": now.isoformat(),
        },
        {
            "id": "seed_exp_chai",
            "category": "Shop Chai / Utility",
            "amount": 200.0,
            "note": "Dukaan chai, pani & baraf",
            "paymentMethod": "Cash",
            "date": today,
            "createdAt": now.isoformat(),
        },
    ]


def seed_expenses() -> list[dict]:
    """Seed today's demo shop expenses into `shops/demo_shop/expenses`."""
    expenses = build_seed_expenses()
    for exp in expenses:
        save_expense(exp["id"], exp)
    return expenses


def seed_customers() -> list[dict]:
    """Seed all 8 demo customers and today's 2 demo expenses into Firestore."""
    customers = build_seed_customers()
    for customer in customers:
        save_customer(customer["id"], customer)
    seed_expenses()
    return customers


if __name__ == "__main__":
    seeded = seed_customers()
    seeded_exp = build_seed_expenses()
    backend_mode = "Cloud Firestore" if using_cloud_firestore() else "Local JSON Firestore Store"
    print(f"Seeded {len(seeded)} customers into shops/demo_shop/customers ({backend_mode}):")
    for c in seeded:
        print(
            f"  - {c['id']}: {c['name']} | Bal: Rs. {c['currentBalance']:.0f} / "
            f"Limit: Rs. {c['creditLimit']:.0f} | Overdue: {c['daysOverdue']}d"
        )
    print(f"Seeded {len(seeded_exp)} today expenses into shops/demo_shop/expenses ({backend_mode}):")
    for e in seeded_exp:
        print(f"  - {e['id']}: {e['category']} | Rs. {e['amount']:.0f} ({e['paymentMethod']})")
