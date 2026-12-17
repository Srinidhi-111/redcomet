"""Fraud detection: clear rules plus a model that learns normal payments."""
import csv
import re
from datetime import datetime, timedelta
from pathlib import Path

from sklearn.ensemble import IsolationForest

DATA = Path(__file__).parent / "data" / "transactions.csv"
TRAIN_UNTIL = "2026-10-01"  # the model learns from payments before this date

# words that scam messages often use: (pattern, reason shown to the user)
MESSAGE_SIGNS = [
    (r"\b(urgent|immediately|now|tonight|today only|within \d+ (hours?|minutes?))\b", "The message is rushing you"),
    (r"\b(blocked|suspended|disconnected|cut|penalty|arrest|legal action)\b", "The message is threatening you"),
    (r"(https?://|www\.|bit\.ly)", "The message contains a link"),
    (r"\b(otp|pin|cvv|password)\b", "The message mentions a secret code such as OTP or PIN"),
    (r"\b(prize|lottery|won|winner|cashback|reward|refund)\b", "The message promises money"),
]


def load_history():
    with DATA.open(encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r["time"] = datetime.fromisoformat(r["time"])
        r["amount"] = float(r["amount"])
        r["is_fraud"] = int(r["is_fraud"])
    return rows


def facts(payment, past):
    """Compare one payment with the payments made before it."""
    amounts = sorted(p["amount"] for p in past) or [payment["amount"]]
    large = amounts[int(0.9 * (len(amounts) - 1))]  # 9 in 10 payments are this or smaller
    recent = sum(1 for p in past if payment["time"] - p["time"] <= timedelta(minutes=10))
    return {
        "ratio": payment["amount"] / max(large, 1),
        "large": large,
        "new": not any(p["receiver"] == payment["receiver"] for p in past),
        "hour": payment["time"].hour,
        "recent": recent,
    }


def as_numbers(f):
    return [f["ratio"], int(f["new"]), int(f["hour"] < 5), f["recent"]]


def train(history):
    rows = []
    for i, p in enumerate(history):
        if i >= 30 and p["time"] < datetime.fromisoformat(TRAIN_UNTIL):
            rows.append(as_numbers(facts(p, history[:i])))
    # the model is never told which payments are fraud
    return IsolationForest(n_estimators=200, random_state=42).fit(rows)


def check_message(text):
    return [reason for pattern, reason in MESSAGE_SIGNS if re.search(pattern, text or "", re.IGNORECASE)]


def assess(payment, past, model, message="", trusted=()):
    """Return a score from 0 to 100, a level and the reasons."""
    f = facts(payment, past)
    score, reasons = 0, []
    is_new = f["new"] and payment["receiver"] not in trusted

    if is_new:
        score += 25
        reasons.append("You have never paid this person")
    if f["ratio"] >= 2:
        score += 35 if f["ratio"] >= 5 else 25
        reasons.append(f"{f['ratio']:.0f} times larger than your usual big payment of Rs {f['large']:.0f}")
    if f["hour"] < 5:
        score += 25
        reasons.append("Made at an unusual hour")
    if f["recent"] >= 3:
        score += 20
        reasons.append("Many payments in a few minutes")

    signs = check_message(message)
    score += min(15 * len(signs), 40)
    reasons += signs

    # the model adds a little when the payment looks unlike normal ones
    if reasons and model.predict([as_numbers(f)])[0] == -1:
        score += 10

    score = min(score, 100)
    level = "danger" if score >= 70 else "unsure" if score >= 40 else "safe"
    return {"score": score, "level": level, "reasons": reasons}
