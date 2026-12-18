"""Plain-English explanation of a verdict.
Uses Gemini when GEMINI_API_KEY is set. If it is missing or fails, a ready-written sentence is used instead."""
import os

import httpx

import store  # reads backend/.env into the environment

MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
KEY = os.getenv("GEMINI_API_KEY", "")
START = {
    "danger": "Please do not pay this.",
    "unsure": "Take a moment before you pay.",
    "safe": "This looks like your normal spending.",
}


def fallback(result):
    text = START[result["level"]]
    if result["reasons"]:
        text += " " + " ".join(r.rstrip(".") + "." for r in result["reasons"])
    return text


def _ask(prompt, quick):
    body = {"contents": [{"parts": [{"text": prompt}]}]}
    if quick:  # ask the model to think less, so it answers faster
        body["generationConfig"] = {"thinkingConfig": {"thinkingLevel": "low"}}
    return httpx.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent",
        headers={"x-goog-api-key": KEY}, timeout=25, json=body)


def explain(result, payment, message=""):
    if not KEY or result["level"] == "safe":
        return fallback(result)
    prompt = (
        "You help ordinary people, including elderly users, avoid payment scams. "
        "Write 2 or 3 short, calm sentences in simple English explaining the warning below. "
        "Use ONLY these facts. Do not invent anything. Do not use bullet points. "
        "You cannot be sure it is a scam, so say things like 'this looks like' or 'this may be', never that it definitely is. "
        "The hour is when the PAYMENT is being made, not when any message was sent. Do not guess when the message arrived. "
        "Finish by telling the person what to do now, for example not to pay and to check with the real company.\n"
        f"Warning level: {result['level']}\nAmount: Rs {payment['amount']:.0f}\n"
        f"Receiver: {payment['receiver']}\nHour of day: {payment['time'].hour}\n"
        f"Message received: {message or 'none'}\nReasons found: {'; '.join(result['reasons'])}"
    )
    try:
        res = _ask(prompt, True)
        if res.status_code == 400:  # this model may not accept the setting; try without it
            res = _ask(prompt, False)
        res.raise_for_status()
        parts = res.json()["candidates"][0]["content"]["parts"]
        text = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
        return text or fallback(result)
    except Exception:
        return fallback(result)
