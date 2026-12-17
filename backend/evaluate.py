"""Test on payments the model did not learn from. Run: python evaluate.py"""
from datetime import datetime

from detector import TRAIN_UNTIL, assess, load_history, train

history = load_history()
model = train(history)
frauds = normals = caught = flagged_high = false_alarms = false_high = 0

for i, p in enumerate(history):
    if p["time"] < datetime.fromisoformat(TRAIN_UNTIL):
        continue
    level = assess(p, history[:i], model)["level"]
    if p["is_fraud"]:
        frauds += 1
        caught += level != "safe"
        flagged_high += level == "danger"
    else:
        normals += 1
        false_alarms += level != "safe"
        false_high += level == "danger"

print(f"Frauds warned about:           {caught} of {frauds} ({flagged_high} as danger)")
print(f"Normal payments wrongly warned: {false_alarms} of {normals} ({false_high} as danger)")
print("Note: this is made-up data, so real-world results will differ.")
