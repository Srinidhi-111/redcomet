"""The backend. Run: uvicorn main:app --reload"""
from datetime import datetime

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from detector import assess, load_history, train

app = FastAPI(title="RedComet")
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"],
                   allow_methods=["*"], allow_headers=["*"])

# Kept in memory for now; we move this to the database next
history = load_history()
model = train(history)
alerts = {}
trusted = set()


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


def as_payment(p: Payment):
    when = (p.time or datetime.now()).replace(tzinfo=None)
    return {"time": when, "amount": p.amount, "receiver": p.receiver, "category": p.category}


@app.get("/transactions")
def transactions(limit: int = 20):
    return [public(r) for r in history[::-1][:limit]]


@app.post("/check")
def check(p: Payment):
    """Check before you pay. Nothing is saved."""
    return assess(as_payment(p), history, model, p.message, trusted)


@app.post("/transactions")
def add(p: Payment):
    """Check a payment. Safe ones are recorded; risky ones are held."""
    payment = as_payment(p)
    result = assess(payment, history, model, p.message, trusted)
    if result["level"] == "safe":
        history.append({"id": str(len(history) + 1), **payment, "is_fraud": 0})
        return {**result, "status": "recorded"}
    alert_id = len(alerts) + 1
    alerts[alert_id] = {"payment": payment, "status": "held", **result}
    return {**result, "status": "held", "alert_id": alert_id}


@app.post("/feedback")
def feedback(f: Feedback):
    alert = alerts.get(f.alert_id)
    if not alert or alert["status"] != "held":
        raise HTTPException(404, "No held payment with that id")
    if f.decision == "block":
        alert["status"] = "blocked"
    elif f.decision == "this_was_me":
        alert["status"] = "allowed"
        trusted.add(alert["payment"]["receiver"])
        history.append({"id": str(len(history) + 1), **alert["payment"], "is_fraud": 0})
    else:
        raise HTTPException(400, "decision must be block or this_was_me")
    return {"status": alert["status"]}


@app.post("/simulate")
def simulate():
    """The demo scam."""
    return add(Payment(
        amount=48000, receiver="quickpay-help@upi",
        message="Your power will be cut tonight. Pay now.",
        time=datetime.now().replace(hour=2, minute=4)))
