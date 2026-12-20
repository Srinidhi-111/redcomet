"""The backend. Run: uvicorn main:app --reload"""
import os
from datetime import datetime

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import store
from detector import assess, load_history, train
from explain import explain, fallback
from insights import build as build_insights

app = FastAPI(title="RedComet")
# websites allowed to call this server; online, set ALLOWED_ORIGINS to the Vercel address
origins = os.getenv("ALLOWED_ORIGINS", "").split(",")
app.add_middleware(CORSMiddleware,
                   allow_origins=["http://localhost:5173"] + [o.strip().rstrip("/") for o in origins if o.strip()],
                   allow_methods=["*"], allow_headers=["*"])

history = load_history()
model = train(history)
alerts = {}
trusted = set()


def remember(payment):
    history.append({"id": str(len(history) + 1), **payment, "is_fraud": 0})


def load_saved():
    """Bring back what was saved before the last restart."""
    for r in store.rows("payments"):
        remember({"time": datetime.fromisoformat(r["time"]), "amount": float(r["amount"]),
                  "receiver": r["receiver"], "category": r["category"]})
    for r in store.rows("alerts"):
        payment = {"time": datetime.fromisoformat(r["time"]), "amount": float(r["amount"]),
                   "receiver": r["receiver"], "category": r["category"]}
        alerts[r["id"]] = {"payment": payment, "status": r["status"]}
        if r["status"] == "allowed":
            trusted.add(r["receiver"])
    history.sort(key=lambda p: p["time"])


def save_payment(payment):
    if store.enabled:
        store.insert("payments", {**payment, "time": payment["time"].isoformat()})
    remember(payment)


if store.enabled:
    load_saved()
    print("Database: connected to Supabase")
else:
    print("Database: not set up, keeping data in memory")


class Payment(BaseModel):
    amount: float = Field(gt=0)
    receiver: str = Field(min_length=3)
    message: str = ""
    category: str = "Other"
    time: datetime | None = None


class Feedback(BaseModel):
    alert_id: int
    decision: str  # "block" or "this_was_me"


def public(row):
    return {k: v for k, v in row.items() if k != "is_fraud"}


class ExplainIn(BaseModel):
    level: str
    reasons: list[str] = []
    amount: float
    receiver: str
    hour: int = 12
    message: str = ""


def brief(payment, message=""):
    return {"amount": payment["amount"], "receiver": payment["receiver"],
            "hour": payment["time"].hour, "message": message}


def as_payment(p: Payment):
    when = (p.time or datetime.now()).replace(tzinfo=None)
    return {"time": when, "amount": p.amount, "receiver": p.receiver, "category": p.category}


@app.get("/")
def status():
    return {"app": "RedComet", "database": store.enabled}


@app.get("/insights")
def insights():
    """Spending totals, categories, regular payments and past payments that look unusual."""
    return build_insights(history, model)


@app.get("/transactions")
def transactions(limit: int = 20):
    return [public(r) for r in history[::-1][:limit]]


@app.post("/check")
def check(p: Payment):
    """Check before you pay. Nothing is saved."""
    payment = as_payment(p)
    result = assess(payment, history, model, p.message, trusted)
    return {**result, "explanation": fallback(result), "brief": brief(payment, p.message)}


@app.post("/transactions")
def add(p: Payment):
    """Check a payment. Safe ones are recorded; risky ones are held."""
    payment = as_payment(p)
    result = assess(payment, history, model, p.message, trusted)
    if result["level"] == "safe":
        save_payment(payment)
        return {**result, "explanation": fallback(result), "brief": brief(payment), "status": "recorded"}
    if store.enabled:
        row = {**payment, "time": payment["time"].isoformat(), "status": "held", **result}
        alert_id = store.insert("alerts", row)["id"]
    else:
        alert_id = len(alerts) + 1
    alerts[alert_id] = {"payment": payment, "status": "held", **result}
    return {**result, "explanation": fallback(result), "brief": brief(payment, p.message),
            "status": "held", "alert_id": alert_id}


@app.post("/explain")
def explain_endpoint(e: ExplainIn):
    """Slower: asks Gemini for a clearer explanation. The website calls this after showing the verdict."""
    if e.level not in ("safe", "unsure", "danger"):
        raise HTTPException(400, "bad level")
    payment = {"amount": e.amount, "receiver": e.receiver,
               "time": datetime.now().replace(hour=min(max(e.hour, 0), 23))}
    return {"explanation": explain({"level": e.level, "reasons": e.reasons}, payment, e.message)}


@app.post("/feedback")
def feedback(f: Feedback):
    alert = alerts.get(f.alert_id)
    if not alert or alert["status"] != "held":
        raise HTTPException(404, "No held payment with that id")
    statuses = {"block": "blocked", "this_was_me": "allowed"}
    if f.decision not in statuses:
        raise HTTPException(400, "decision must be block or this_was_me")
    status = statuses[f.decision]
    if status == "allowed":
        save_payment(alert["payment"])
        trusted.add(alert["payment"]["receiver"])
    if store.enabled:
        store.update("alerts", f.alert_id, {"status": status})
    alert["status"] = status
    return {"status": status}


@app.post("/simulate")
def simulate():
    """The demo scam."""
    return add(Payment(
        amount=48000, receiver="quickpay-help@upi",
        message="Your power will be cut tonight. Pay now.",
        time=datetime.now().replace(hour=2, minute=4)))
