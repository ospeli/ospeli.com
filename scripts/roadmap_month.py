"""Months on the public pages (ospeli/ospeli#481 item 12, #500 item 2, and the 25 Dec 2026 rebuild).

The dated roadmap is gone: nothing that is not built has a month. What is left to check, on the home
page, Data and privacy and every page of the Modules list:
- a month and year that ended more than 7 days ago is out of date (the week's grace lets a new month
  start without turning main red at midnight);
- a sentence about a pilot never names a month or a year (no date is set for one);
- the Modules pages name no month at all, because a month there reads as a delivery date.
"""
import datetime as _dt
import re

MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august",
          "september", "october", "november", "december"]
_NAMES = "|".join(f"{m}|{m[:3]}" for m in MONTHS)
MONTH_YEAR = re.compile(r"\b(" + _NAMES + r")\.?\s+(20\d\d)\b", re.I)
QUARTER = re.compile(r"\bQ[1-4]\s+(?:of\s+)?20\d\d\b", re.I)
# A month with no year, only where a word before it makes it a date ("may" alone is also a verb).
BARE_MONTH = re.compile(r"\b(?:in|by|from|until|this|next)\s+(" + "|".join(MONTHS) + r")\b", re.I)


def month_problems(where, text, today=None):
    """Problems in the visible text of one public page."""
    today = today or _dt.date.today()
    out = []
    for m in MONTH_YEAR.finditer(text):
        mo, y = [x[:3] for x in MONTHS].index(m.group(1).lower()[:3]) + 1, int(m.group(2))
        ends = _dt.date(y + (mo == 12), mo % 12 + 1, 1)
        if today > ends + _dt.timedelta(days=7):
            out.append(f"{where}: says {m.group(0)}; that month has ended (#481, #500)")
        if where.startswith("areas/"):
            out.append(f"{where}: says {m.group(0)}; a module that is not built has no month")
    for m in QUARTER.finditer(text):
        out.append(f"{where}: says {m.group(0)}; nothing that is not built has a date")
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        if re.search(r"\bpilots?\b", sentence, re.I) and (MONTH_YEAR.search(sentence) or BARE_MONTH.search(sentence) or re.search(r"\b20\d\d\b", sentence)):
            out.append(f"{where}: gives a pilot a date; none is set: \"{sentence.strip()[:100]}\"")
    return out
