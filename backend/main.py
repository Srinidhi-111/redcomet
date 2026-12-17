"""The backend. Run: uvicorn main:app --reload"""
import csv
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

DATA = Path(__file__).parent / "data" / "transactions.csv"

app = FastAPI(title="RedComet")
# Lets the website (running on port 5173) talk to this backend
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"],
                   allow_methods=["*"], allow_headers=["*"])

@app.get("/transactions")
def transactions(limit: int = 20):
    with DATA.open(encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        row.pop("is_fraud")  # the answer is only for testing, never shown to the app
    return rows[::-1][:limit]
