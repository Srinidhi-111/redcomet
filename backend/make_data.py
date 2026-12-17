"""Creates made-up payments for one user, Lakshmi. Run: python make_data.py"""
import csv
import random
from datetime import datetime, timedelta
from pathlib import Path

random.seed(42)  # same "random" data every time, so results can be repeated
START = datetime(2026, 6, 1)
DAYS = 198  # 1 June to 15 December

# receiver, category, lowest amount, highest amount, chance per day
REGULAR = [
    ("annachi-stores@upi", "Food", 120, 900, 0.75),
    ("veg-market@upi", "Food", 60, 350, 0.45),
    ("tnstc-pass@upi", "Travel", 40, 500, 0.35),
    ("auto-kumar@upi", "Travel", 50, 220, 0.25),
    ("mobile-recharge@upi", "Bills", 199, 399, 0.04),
    ("medical-shop@upi", "Health", 80, 1200, 0.10),
]
MONTHLY = [  # receiver, category, day of month, lowest, highest
    ("house-owner@upi", "Rent", 5, 9000, 9000),
    ("electricity-board@upi", "Bills", 12, 700, 1900),
]
SCAM_NAMES = ["quickpay-help", "kyc-update", "lucky-prize", "refund-desk", "bill-urgent"]

rows = []

def add(when, amount, receiver, category, fraud):
    rows.append([when, amount, receiver, category, fraud])

def at(day, first_hour, last_hour):
    return day.replace(hour=random.randint(first_hour, last_hour), minute=random.randint(0, 59))

for d in range(DAYS):
    day = START + timedelta(days=d)
    for receiver, category, low, high, chance in REGULAR:
        if random.random() < chance:
            add(at(day, 7, 21), random.randint(low, high), receiver, category, 0)
    for receiver, category, dom, low, high in MONTHLY:
        if day.day == dom:
            add(at(day, 9, 20), random.randint(low, high), receiver, category, 0)

# Honest but unusual payments, so the model cannot just flag anything big or new
for _ in range(12):
    day = START + timedelta(days=random.randrange(DAYS))
    add(at(day, 9, 22), random.randint(2000, 15000), f"shop-{random.randint(100, 999)}@upi", "Shopping", 0)

# Frauds: some obvious, some quiet
for i in range(30):
    day = START + timedelta(days=random.randrange(DAYS))
    receiver = f"{random.choice(SCAM_NAMES)}{i}@upi"
    if i < 18:  # large amount at an odd hour
        add(at(day, 0, 4), random.randint(8000, 50000), receiver, "Other", 1)
    else:  # smaller amount in the daytime, harder to catch
        add(at(day, 9, 20), random.randint(500, 5000), receiver, "Other", 1)

rows.sort(key=lambda r: r[0])
out = Path(__file__).parent / "data" / "transactions.csv"
out.parent.mkdir(exist_ok=True)
with out.open("w", newline="", encoding="utf-8") as f:
    writer = csv.writer(f)
    writer.writerow(["id", "time", "amount", "receiver", "category", "is_fraud"])
    for n, (when, amount, receiver, category, fraud) in enumerate(rows, 1):
        writer.writerow([n, when.isoformat(timespec="minutes"), amount, receiver, category, fraud])

print(f"Saved {len(rows)} payments ({sum(r[4] for r in rows)} frauds) to {out}")
