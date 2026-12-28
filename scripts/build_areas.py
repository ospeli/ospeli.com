"""Build the public Modules pages from web/areas/areas.json.

One page per module (web/areas/<slug>/index.html) and the one public list (web/areas/index.html).
The JSON is the single source of truth: what works today (`works`), what is planned (`planned`), who
uses it, what it records, its measures. Edit the JSON, then run:  python3 scripts/build_areas.py
To bring in checked facts first (one <ID>.json per module, {"id","works":[...],"planned":[...]}):
    python3 scripts/build_areas.py --facts <folder>
The generated pages are committed (the site has no build step at serve time). Header and footer come
from web/index.html and the style from web/site.css, so every public page is the same.
"""
import html, json, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent / "web"
DATA = ROOT / "areas" / "areas.json"
OUT = ROOT / "areas"

# One status per module, in the same three words on every public page (issues #43, #315; the words
# are from the 30 reviews of 25 Dec 2026, which replaced Built / In review / Preview / Planned):
#   In the app    = runs on the shared core in the app today and has its "built" verdict.
#   Early version = runs in the app today; its Critic and Expert panel verdict is still to come
#                   (docs/MODULE-STATUS.md "awaiting review"). Founder, 2 Dec 2026: never called built.
#   Preview       = a clickable picture with made-up data; not built.
# BUILT is everything that opens in the app, in the order the list shows it: process mapping first
# (founder, 15 Nov), beds never first. IN_REVIEW is the part of it without a verdict.
# scripts/public_status.py (run by check.py) checks every public page, and MODULE-STATUS, against these.
BUILT = ["X1", "A1", "A5", "A6", "B1", "B4", "B2", "E4", "A3", "B3", "B5", "A7", "A8", "E2", "E3", "D4"]
IN_REVIEW = ["B3", "B5", "A7", "A8", "E2", "E3", "D4"]
STATUS = {"In the app": "st", "Early version": "st early", "Preview": "st preview"}
# Every command in the app's registry (web/app/api/commands.json) belongs to one of these modules or to
# the shared core (check.py, #118). The pages do not print the commands: people who build assistants
# find them in agents.md and commands.json, which are read from the registry and cannot drift (#45).
COMMAND_PREFIXES = {
    "A3": ["ospeli_beds_"],
    "B1": ["ospeli_workorders_", "ospeli_assets_"],
    "X1": ["ospeli_maps_", "ospeli_walks_", "ospeli_actions_"],  # actions from a walk (#326): the shared action object
    "B3": ["ospeli_support_", "ospeli_tasks_"],
    "B4": ["ospeli_stores_", "ospeli_stock_"],
    "E4": ["ospeli_experience_"],
    "B2": ["ospeli_facilities_"],
    "B5": ["ospeli_transfers_"],
    "A1": ["ospeli_clinics_", "ospeli_slots_", "ospeli_codes_"],
    "A5": ["ospeli_diagnostics_"],
    "A6": ["ospeli_pharmacy_"],
    # The shared budget line (core/budgets.js, ospeli_budgets_) is a core object: check.py counts it with
    # the core namespaces. Add "D1": ["ospeli_budgets_"] here when Finance and budgets joins BUILT;
    # public_status.py refuses app commands for an area that is not in BUILT (#315).
    "A7": ["ospeli_maternity_"],
    "A8": ["ospeli_critcare_"],
    "E2": ["ospeli_community_", "ospeli_slots_", "ospeli_codes_"],
    "E3": ["ospeli_publichealth_"],
    "D4": ["ospeli_reporting_"],
}
# Each module in the app and its route (app/#/<route>).
APP_ROUTE = {
    "A3": "beds", "B1": "engineering", "X1": "process", "B3": "support", "B4": "stores", "E4": "feedback",
    "B2": "facilities", "B5": "transfers", "A1": "clinics", "A5": "diagnostics", "A6": "pharmacy",
    "A7": "maternity", "A8": "critical-care", "E2": "community", "E3": "public-health", "D4": "reporting",
}


# The one button on each page: the app where the module is in it, otherwise the preview.
LIVE = {
    "A3": ("Open it in the app", "../../app/#/beds"),
    "X1": ("Open it in the app", "../../app/#/process"),
    "B1": ("Open it in the app", "../../app/#/engineering"),
    "B3": ("Open it in the app", "../../app/#/support"),
    "C2": ("Open the incidents and actions preview", "../../demo/actions/"),
    "B4": ("Open it in the app", "../../app/#/stores"),
    "X2": ("Open the daily operations report preview", "../../demo/daily-report/"),
    "D4": ("Open it in the app", "../../app/#/reporting"),
    "A4": ("Open the operating rooms preview", "../../demo/theatres/"),
    "A1": ("Open it in the app", "../../app/#/clinics"),
    "B2": ("Open it in the app", "../../app/#/facilities"),
    "C1": ("Open the staffing preview", "../../demo/staffing/"),
    "B5": ("Open it in the app", "../../app/#/transfers"),
    "A5": ("Open it in the app", "../../app/#/diagnostics"),
    "E1": ("Open the continuity preview", "../../demo/continuity/"),
    "A6": ("Open it in the app", "../../app/#/pharmacy"),
    "E4": ("Open it in the app", "../../app/#/feedback"),
    "D3": ("Open the IT and digital preview", "../../demo/it-digital/"),
    "D1": ("Open the finance preview", "../../demo/finance/"),
    "C3": ("Open the infection prevention preview", "../../demo/infection-prevention/"),
    "C4": ("Open the governance preview", "../../demo/governance/"),
    "A8": ("Open it in the app", "../../app/#/critical-care"),
    "E2": ("Open it in the app", "../../app/#/community"),
    "C6": ("Open the projects preview", "../../demo/projects/"),
    "A7": ("Open it in the app", "../../app/#/maternity"),
    "A9": ("Open the long-stay beds preview", "../../demo/long-stay/"),
    "C5": ("Open the health records preview", "../../demo/records/"),
    "D2": ("Open the revenue cycle preview", "../../demo/revenue/"),
    "E3": ("Open it in the app", "../../app/#/public-health"),
    "A2": ("Open the emergency department preview", "../../demo/ed-flow/"),
}
# A preview that shows more than the app does today. The page links it as "not built yet", in the planned list.
FULLER_PREVIEW = {
    "A1": "clinics", "A5": "diagnostics", "A6": "pharmacy", "A7": "maternity", "A8": "critical-care",
    "B2": "facilities", "B3": "support-tasks", "B4": "stores-stock", "B5": "transport",
    "E2": "community", "E3": "public-health", "E4": "feedback",
}

e = lambda s: html.escape(str(s), quote=True)


def status_word(a):
    if a["id"] in IN_REVIEW:
        return "Early version"
    return "In the app" if a["id"] in BUILT else "Preview"


def shared(up, current):
    """The home page's own header and footer, with their links made right for a page `up` from home.
    `current` is the header link this page belongs to ("areas/"), marked aria-current."""
    src = (ROOT / "index.html").read_text(encoding="utf-8")
    head = re.search(r'<header class="site-head">.*?</header>', src, re.S).group(0)
    foot = re.search(r'<footer class="site-foot">.*?</footer>', src, re.S).group(0)
    fix = lambda h: re.sub(r'href="(?!mailto:|https?:|#)(?:\./)?([^"]*)"', lambda m: f'href="{up}{m.group(1)}"', h)
    mark = "page" if up == "../" else "true"
    head = fix(head).replace(f'href="{up}{current}"', f'href="{up}{current}" aria-current="{mark}"', 1)
    return head, fix(foot)


def page(title, desc, path, up, body, cls=""):
    head, foot = shared(up, "areas/")
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="only light">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="https://ospeli.com/{path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Ospeli">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:image" content="https://ospeli.com/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#F6F1E7">
<link rel="icon" href="{up}favicon.svg" type="image/svg+xml">
<link rel="alternate icon" href="{up}favicon.ico">
<link rel="stylesheet" href="{up}fonts/nunito.css">
<link rel="stylesheet" href="{up}site.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
{head}
<main id="main" class="wrap{cls}">
{body}
</main>
{foot}
</body>
</html>
"""


# Issue #44: every measure on an area page carries the same definition template, so an informatics
# lead can see what is counted, out of what, between which two events, how it is summarised, what
# is left out and where the definition comes from. A measure with no published standard says so
# ("Editable default"), never "local definition".
KPI_FIELDS = ["kind", "numerator", "denominator", "statistic", "exclusions", "source"]
KPI_KINDS = {"ratio", "time", "count", "score", "imported"}
DEFAULT_SOURCE = "Editable default (no published standard found)"


def kpi_problems(area_id, k):
    out = []
    for f in KPI_FIELDS:
        if not str(k.get(f, "")).strip():
            out.append(f'{area_id} KPI "{k.get("name")}": no {f}')
    if k.get("kind") not in KPI_KINDS:
        out.append(f'{area_id} KPI "{k.get("name")}": kind must be one of {sorted(KPI_KINDS)}')
    if k.get("kind") == "time" and not (k.get("startEvent") and k.get("endEvent")):
        out.append(f'{area_id} KPI "{k.get("name")}": a time measure names its startEvent and endEvent')
    if str(k.get("source", "")).strip().lower() == "local definition":
        out.append(f'{area_id} KPI "{k.get("name")}": say "{DEFAULT_SOURCE}" or cite the standard, not "local definition"')
    return out


def kpi_detail(k):
    rows = []
    if k["kind"] == "time":
        rows.append(("From", f'{k["startEvent"]} to {k["endEvent"]} (the time each event happened, not when it was typed in)'))
    rows += [("Counts", k["numerator"]), ("Out of", k["denominator"]), ("Shown as", k["statistic"]), ("Not counted", k["exclusions"])]
    if k.get("counterMeasure"):
        rows.append(("Read with", k["counterMeasure"]))
    dl = "".join(f"<dt>{e(a)}</dt><dd>{e(b)}</dd>" for a, b in rows)
    return f'<details class="kd"><summary>How it is counted</summary><dl>{dl}</dl></details>'


def items(xs, first=""):
    return "<ul>" + first + "".join(f"<li>{e(x)}</li>" for x in xs) + "</ul>"


def works_elsewhere(a):
    """The first "Works today" line of a module whose main job is on another module's page in the app:
    `worksElsewhere` {"text", "link", "route"} in areas.json (--facts never touches it)."""
    w = a.get("worksElsewhere")
    if not w:
        return ""
    assert w["route"] in APP_ROUTE.values(), f'{a["id"]}: worksElsewhere names a page that is not in the app'
    return f'<li>{e(w["text"])} <a href="../../app/#/{w["route"]}">{e(w["link"])}</a></li>'


def more(hid, title, inner):
    """A closed section at the foot of the page, for people who want the whole design."""
    return f'<details class="more"><summary id="{hid}">{title}</summary><section class="in" aria-labelledby="{hid}">{inner}</section></details>'


NOTE = {
    "In the app": "In the app today. Opens with made-up data.",
    "Early version": "In the app today as an early version, still being checked. Opens with made-up data.",
    "Preview": "Preview: a clickable picture with made-up data. Not built yet.",
}


def area_page(a, by_id):
    word = status_word(a)
    in_app = a["id"] in BUILT
    label, href = LIVE[a["id"]]
    fuller = FULLER_PREVIEW.get(a["id"])
    extra = f'<a class="act" href="../../demo/{fuller}/">See the fuller preview (not built yet)</a>' if fuller else ""
    beside, in_plan = ("", f"<p>{extra}</p>" if extra else "") if a.get("works") else (extra, "")
    planned = a.get("planned") or [f'{s["name"]}: {s["shows"]}' for s in a["screens"]]
    works = f'<section class="box" aria-labelledby="works"><h2 id="works">Works today</h2><p class="meta limit">{LIMIT_FILE if a["id"] in BY_FILE else LIMIT}</p>{items(a["works"], works_elsewhere(a))}</section>' if a.get("works") else ""
    plan = f'<section class="box plan" aria-labelledby="plan"><h2 id="plan">Planned, not built yet</h2>{items(planned)}{in_plan}</section>'
    lists = f'<div class="two">{works}{plan}</div>' if works else plan
    # The page names who it is for; what each would do is part of the whole design, some of it not built
    # yet (30 reviews, 25 Dec 2026: a page says only what works today, apart from the planned list).
    people = "".join(f'<li>{e(p["role"])}</li>' for p in a["people"])
    does = "".join(f'<li><b>{e(p["role"])}</b>: {e(p["does"])}</li>' for p in a["people"])
    rest = '<p class="meta">This is the whole design. What works today is listed above; the rest is planned.</p>' if in_app else '<p class="meta">This is the design. None of it is built yet.</p>'
    screens = "".join(f'<li><b>{e(s["name"])}</b>: {e(s["shows"])}</li>' for s in a["screens"])
    design = (f'{rest}<h3>The problem</h3><ul><li><b>Where there is no system:</b> {e(a["today"])}</li><li><b>Where there is one:</b> {e(a["todaySystem"])} Ospeli works alongside existing systems.</li></ul>'
              f'<h3>Who does what</h3><ul>{does}</ul><h3>With Ospeli</h3><p>{e(a["withOspeli"])}</p><h3>Screens</h3><ul>{screens}</ul>'
              f'<h3>What it records</h3>{items(a["captures"])}<h3>Playbooks</h3>{items(a["playbooks"])}')
    guide = rest + items(a["guide"]) + '<p class="meta">Every suggestion shows its reason. A person decides. The guide has an off switch.</p>'
    rows = "".join(f'<tr><td><b>{e(k["name"])}</b></td><td>{e(k["definition"])}{kpi_detail(k)}</td><td class="src"><span class="src-l">Source: </span>{e(k["source"])}</td></tr>' for k in a["kpis"])
    measures = f'<table class="kt"><thead><tr><th>Measure</th><th>Definition</th><th>Source</th></tr></thead><tbody>{rows}</tbody></table>'
    methods = a["methods"]
    stds = "".join(f'<li><b>{e(s["name"])}</b>: {e(s["how"])}</li>' for s in a["standards"])
    standards = (f"<h3>Improvement methods</h3>{items(methods)}" if methods else "") + (f"<h3>Standards and references</h3><ul>{stds}</ul>" if stds else "")
    if standards:
        standards = '<p class="meta">Ospeli is not certified against any of these. Each line says how the module relates to the standard or method.</p>' + standards
    else:
        standards = "<p>Editable default definitions only: each site can change its measures. No external standard is used here.</p>"
    near = "".join(f'<a href="../{e(by_id[c]["slug"])}/">{e(by_id[c]["name"])}</a>' for c in a.get("connects", []) if c in by_id and c != a["id"])
    body = f"""<div class="mod-top page-top">
<a class="crumb" href="../">All modules</a><br>
<span class="{STATUS[word]}">{word}</span>
<h1>{e(a["name"])}</h1>
<p class="lead">{e(a["oneLine"])}</p>
<div class="go"><a class="btn" href="{e(href)}">{e(label)}</a>{beside}</div>
<p class="meta state">{NOTE[word]}</p>
</div>
<section aria-label="What works and what is planned">{lists}</section>
<section class="not" aria-labelledby="not"><h2 id="not">What it does not do</h2><p>{e(a["notFor"])}</p></section>
<section aria-labelledby="who"><h2 id="who">Who it is for</h2><ul class="people names">{people}</ul></section>
<section aria-labelledby="det"><h2 id="det">More detail</h2>
{more("ds", "The full design", design)}
{more("gd", "What the guide suggests", guide)}
{more("kp", "Measures, with their definitions", measures)}
{more("st", "Standards and methods it is designed around", standards)}
</section>
{f'<section aria-labelledby="cn"><h2 id="cn">Works with</h2><div class="near">{near}</div></section>' if near else ""}"""
    return page(f'{a["name"]} · Ospeli', a["oneLine"], f'areas/{a["slug"]}/', "../../", body, " mod")


# The limit beside every "Works today". Only timed visits and the clinic list go from phone to phone, in the
# weekly file (app/core/week-pool.js); every other module says itself that other phones do not see it.
LIMIT = "On one device for now: other phones do not see it."
LIMIT_FILE = "Saved on one device. Timed visits and clinic lists can be passed to another by file."
BY_FILE = ("X1", "A1")
LIMIT_FULL = "Ready to try on one device, not to run a ward. Phones combine timed visits and clinic lists by file; live sharing and sign-in are in development."
GROUPS = [
    ("app", "In the app", "In the app", f"Works today. Opens in the app with made-up data.<br>{LIMIT_FULL}", "group"),
    ("early", "Early version", "In the app, early version", f"Works today and is still being checked, so expect changes.<br>{LIMIT}", "group"),
    ("previews", "Preview", "Preview, not built yet", "A clickable picture with made-up data. The module itself is not built.", "group pre"),
]


def index_page(areas):
    by_id = {a["id"]: a for a in areas}
    order = [by_id[i] for i in BUILT] + [a for a in areas if a["id"] not in BUILT]
    card = lambda a: f'<li><a href="{e(a["slug"])}/"><h3>{e(a["name"])}</h3><p>{e(a["oneLine"])}</p></a></li>'
    groups = "".join(
        f'<section class="{cls}" id="{gid}" data-status="{word}" aria-labelledby="{gid}-h"><h2 id="{gid}-h">{title}</h2>'
        f'<p class="meta">{note}</p><ul class="mods">{"".join(card(a) for a in order if status_word(a) == word)}</ul></section>\n'
        for gid, word, title, note, cls in GROUPS)
    body = f"""<div class="page-top"><h1>Modules</h1>
<p class="lead">Each module is one part of running a hospital or clinic. This is the full list, by how far each one has got.</p></div>
{groups}<section class="prose" id="next" aria-labelledby="next-h"><h2 id="next-h">What comes next</h2>
<p>Group practices and polyclinics (several services under one roof) come first, on the staff’s own phones, or a small site server. That server, which lets phones share live, is in development.</p>
<p>After that, each preview is built in the order pilots ask for. Nothing here has a date until it is ready to try, and plans can change.</p></section>"""
    return page("Modules · Ospeli", "Every Ospeli module in one list: what is in the app today, what is an early version, and what is only a preview.", "areas/", "../", body)


def plain(x):
    """The site's own words (check.py, #40 and #104), and no full stop at the end of a list line."""
    for old, new in ((r"\bPorters\b", "Transport assistants"), (r"\bporters\b", "transport assistants"), (r"\blift\b", "elevator")):
        x = re.sub(old, new, x)
    return x.strip().rstrip(".")


def merge_facts(areas, folder):
    """Put checked `works` and `planned` lists into areas.json. A file with a wrong shape stops the build."""
    done = []
    for a in areas:
        f = pathlib.Path(folder) / f'{a["id"]}.json'
        if not f.exists():
            continue
        d = json.loads(f.read_text(encoding="utf-8"))
        ok = d.get("id") == a["id"] and all(isinstance(d.get(k), list) and all(isinstance(x, str) and x.strip() for x in d[k]) for k in ("works", "planned"))
        if not ok:
            raise SystemExit(f"{f}: needs id {a['id']}, works and planned (lists of sentences)")
        a["works"], a["planned"] = [plain(x) for x in d["works"]], [plain(x) for x in d["planned"]]
        done.append(a["id"])
    DATA.write_text(json.dumps(areas, ensure_ascii=False, indent=JSON_INDENT) + "\n", encoding="utf-8")
    print(f"facts merged for {len(done)} modules; without a file: {', '.join(a['id'] for a in areas if a['id'] not in done) or 'none'}")


JSON_INDENT = 1


def main():
    areas = json.loads(DATA.read_text(encoding="utf-8"))
    if "--facts" in sys.argv:
        merge_facts(areas, sys.argv[sys.argv.index("--facts") + 1])
    by_id = {a["id"]: a for a in areas}
    slugs = [a["slug"] for a in areas]
    assert len(slugs) == len(set(slugs)), "duplicate slugs"
    problems = [p for a in areas for k in a["kpis"] for p in kpi_problems(a["id"], k)]
    problems += [f'{a["id"]}: in the app, so it needs a `works` list' for a in areas if a["id"] in BUILT and not a.get("works")]
    problems += [f'{a["id"]}: not in the app, so it cannot have a `works` list' for a in areas if a["id"] not in BUILT and a.get("works")]
    if problems:
        raise SystemExit("areas.json incomplete:\n  " + "\n  ".join(problems))
    for a in areas:
        d = OUT / a["slug"]
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(area_page(a, by_id), encoding="utf-8")
    (OUT / "index.html").write_text(index_page(areas), encoding="utf-8")
    print(f"built {len(areas)} module pages")


if __name__ == "__main__":
    main()
