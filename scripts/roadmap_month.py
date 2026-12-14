"""ospeli/ospeli#481 item 12, #500 item 2: the roadmap's first dated entry is this month.

The entry marked "now" ("In the app now") carries no month, so the check reads the first entry
that names a month and year, which is the one that says what is in the app in a first version.
A month that ended more than 7 days ago is a problem (the week's grace lets a new month start
without turning main red at midnight).
"""
import datetime as _dt
import re

MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august",
          "september", "october", "november", "december"]


def first_dated(html):
    """The first roadmap entry label that names a month and a year, as (month name, year), or None."""
    for wk in re.findall(r'<li><span class="wk">([^<]*)</span>', html):
        m = re.search(r"\b(" + "|".join(MONTHS) + r")\b\D*(\d{4})", wk.lower())
        if m:
            return m.group(1), int(m.group(2))
    return None


def month_problems(html, today=None):
    today = today or _dt.date.today()
    got = first_dated(html)
    if not got:
        return ["overview.html: the roadmap has no entry that names a month and a year (#500)"]
    name, y = got
    mo = MONTHS.index(name) + 1
    ends = _dt.date(y + (mo == 12), mo % 12 + 1, 1)
    if today > ends + _dt.timedelta(days=7):
        return [f"overview.html: the roadmap's first dated entry says {name.title()} {y}; that month has ended (#481, #500)"]
    return []
