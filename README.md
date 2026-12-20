# RedComet

SNAPDRAGON Global Hackathon, Problem 5: Financial Intelligence & Fraud Detection.

**One verdict before you pay: the message you received, checked against your own payment habits.**

Scam warnings usually look at only one thing. RedComet looks at both. It reads the message that pushed you to pay (rushing, threats, links, requests for OTP or PIN) and compares the payment with how you normally spend (usual amounts, known receivers, usual hours). Then it gives one score from 0 to 100 and explains it in plain English.

> All data in this project is made up. No real bank is connected. The demo does not read SMS.

- Live demo: https://redcomet.vercel.app/ (the free server sleeps when idle; the first load can take about a minute)
- Slides: [docs/RedComet-slides.pdf](docs/RedComet-slides.pdf)

## What it does
RedComet is a space you fly through. Click a planet, the galaxy or the nebula to go to a stop. Each stop answers one part of the problem:

| Stop | What the problem asks | What you get |
|---|---|---|
| Home | Manage expenses | 30-day spend, budget meter, recent payments, add a payment (checked before it is saved) |
| Patterns | Understand financial patterns | Plain-English notes, categories, months, regular payments, top receivers, unusual past payments |
| The Scam and Investigation | Detect suspicious transactions | A demo scam message, score, clues, plain-language reason |
| Decision | Prevent fraud | Risky payments are held until you block them or say it was you |

Normal payments send shooting stars across the sky. Risky payments bring red meteors and a short screen shake. "Reduce effects" turns the motion down.

- **Check before you pay**: enter an amount, a UPI ID and (optionally) the message you received.
- **Held payments**: a risky payment is held until you choose *Block payment* or *This was me*. Choosing "This was me" teaches the app to trust that receiver.
- **Plain-English reasons**: every warning lists the exact reasons, for example "24 times larger than your usual big payment".
- **Saved in a database**: payments and held alerts survive a restart.

## How the score works
Rules and a machine-learning model work together.
1. **Rules** add points for: a new receiver, an amount far above your usual big payment, an unusual hour (before 5 AM), several payments in 10 minutes, and scam-style wording in the message.
2. **Isolation Forest** (scikit-learn), trained without labels on the first months of history, adds a small extra score when a payment looks unlike anything normal.
3. Score 70+ is *high risk*, 40+ is *be careful*, below that is *looks safe*.
4. **Gemini** only writes the explanation sentences. It never decides the score. If Gemini is unavailable, ready-written sentences are shown.

## Honest results
Tested on payments the model never saw (made-up data, 1 Oct 2026 onwards):
- **5 of 8** fraudulent payments were warned (4 as high risk).
- **4 of 157** normal payments were warned by mistake (3 as high risk).

Three frauds were missed: small, quiet payments to new receivers look ordinary. We report this on purpose. The numbers come from made-up data and show the idea works, not that it is ready for real banks.

## How it compares
Expense trackers mostly show spending. Bank and payment-app alerts run their own checks. Research prototypes model fraud. RedComet puts spending, your own habits, the scam message and a plain-language explanation in one flow. This is a comparison of general kinds of tools, not of named products, and we do not claim to be the first fraud detector.

## Tech
| Part | Tools |
|---|---|
| Website | React, TypeScript, Vite |
| Server | Python, FastAPI |
| Detection | scikit-learn (Isolation Forest) plus rules |
| Explanations | Gemini API |
| Database | Supabase |
| Hosting | Render (server), Vercel (website) |
| Android | Website packaged as an installable app (PWA) |

## Run it on your computer
Backend:
```bash
cd backend
py -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python make_data.py
.venv/Scripts/python -m uvicorn main:app --reload
```
Frontend (second terminal):
```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173. Without a `backend/.env` file the app keeps data in memory. To use the database and Gemini, copy `backend/.env.example` to `backend/.env` and fill it in. Never upload `.env`.

## Team
Team Zephyr: Srinidhi R and Panbarasi S
