"""Spending insights from the payment history: totals, categories, regular payments and unusual ones."""
from collections import defaultdict
from datetime import timedelta
from statistics import mean, median, pstdev

from detector import assess

_review = {"size": -1, "items": []}


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def review(history, model):
    """Re-check every past payment against only the payments before it. No fraud labels are used."""
    if _review["size"] != len(history):
        items = []
        for i, p in enumerate(history):
            if i < 30:
                continue
            r = assess(p, history[:i], model)
            if r["level"] != "safe":
                items.append({"time": p["time"].isoformat(), "amount": p["amount"], "receiver": p["receiver"],
                              "score": r["score"], "level": r["level"], "reasons": r["reasons"]})
        _review.update(size=len(history), items=items)
    return _review["items"]


def build(history, model):
    if not history:
        return {"empty": True}
    items = review(history, model)
    risky = {(i["time"], i["receiver"]) for i in items if i["level"] == "danger"}
    all_payments = history
    history = [p for p in history if (p["time"].isoformat(), p["receiver"]) not in risky]  # everyday spending
    risky_payments = [p for p in all_payments if (p["time"].isoformat(), p["receiver"]) in risky]
    end = max(p["time"] for p in all_payments)
    start = end - timedelta(days=30)
    now = [p for p in history if p["time"] > start]
    before = [p for p in history if start - timedelta(days=30) < p["time"] <= start]
    risky_now = [p for p in risky_payments if p["time"] > start]
    spent = sum(p["amount"] for p in now)
    spent_prev = sum(p["amount"] for p in before)
    change = round((spent - spent_prev) / spent_prev * 100) if spent_prev else None

    by_cat = defaultdict(float)
    for p in now:
        by_cat[p["category"]] += p["amount"]
    categories = [{"name": k, "total": round(v), "share": round(100 * v / spent) if spent else 0}
                  for k, v in sorted(by_cat.items(), key=lambda kv: -kv[1])]

    by_month = defaultdict(float)
    for p in history:
        by_month[(p["time"].year, p["time"].month)] += p["amount"]
    keys = sorted(by_month)[-6:]
    months = [{"label": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1],
               "total": round(by_month[(y, m)]), "partial": (y, m) == (end.year, end.month) and end.day < 28}
              for y, m in keys]

    by_rcv = defaultdict(lambda: [0.0, 0])
    for p in now:
        by_rcv[p["receiver"]][0] += p["amount"]
        by_rcv[p["receiver"]][1] += 1
    top = [{"receiver": k, "total": round(v[0]), "count": v[1]} for k, v in sorted(by_rcv.items(), key=lambda kv: -kv[1][0])[:5]]

    groups = defaultdict(list)
    for p in history:
        groups[p["receiver"]].append(p)
    regular = []
    for rcv, ps in groups.items():
        amounts = [p["amount"] for p in ps]
        if len(ps) >= 3 and len({(p["time"].year, p["time"].month) for p in ps}) >= 3 and pstdev(amounts) <= 0.15 * mean(amounts):
            regular.append({"receiver": rcv, "amount": round(mean(amounts)),
                            "day": int(median(p["time"].day for p in ps)), "count": len(ps)})
    regular.sort(key=lambda r: -r["amount"])
    regular = regular[:5]

    amounts = sorted(p["amount"] for p in all_payments)  # same baseline the fraud check uses
    usual_big = round(amounts[int(0.9 * (len(amounts) - 1))])

    notes = [f"You spent Rs {spent:,.0f} in the last 30 days"
             + (f", {abs(change)}% {'more' if change > 0 else 'less'} than the 30 days before." if change is not None else ".")]
    if categories:
        notes.append(f"{categories[0]['name']} is your biggest spending area, {categories[0]['share']}% of the total.")
    if regular:
        r = regular[0]
        notes.append(f"{r['receiver']} gets about Rs {r['amount']:,} around the {ordinal(r['day'])} of every month.")
    notes.append(f"Most of your payments are under Rs {usual_big:,}. A payment far above that is unusual for you.")
    notes.append(f"We re-checked {len(all_payments) - 30} past payments. {len(items)} looked unusual and "
                 f"{len(risky)} looked very risky. Some may be genuine one-off purchases.")
    if risky_now:
        notes.insert(1, f"{len(risky_now)} payments worth Rs {sum(p['amount'] for p in risky_now):,.0f} looked very risky "
                        "and are not counted as everyday spending.")

    return {"spent": round(spent), "spent_prev": round(spent_prev), "change": change, "categories": categories,
            "months": months, "top_receivers": top, "regular": regular,
            "habits": {"usual_big": usual_big, "typical": round(median(amounts)),
                       "night_share": round(100 * sum(1 for p in all_payments if p["time"].hour < 5) / len(all_payments))},
            "notes": notes,
            "risky": {"count": len(risky_now), "total": round(sum(p["amount"] for p in risky_now))},
            "review": {"checked": len(all_payments) - 30, "count": len(items), "items": items[::-1][:8]}}
