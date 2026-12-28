"""Nightly checks for the Ospeli demo site. Fails the build if any check fails."""
import pathlib, re, shutil, subprocess, sys
from html.parser import HTMLParser

ROOT = pathlib.Path(__file__).resolve().parent.parent / "web"
errors = []

class Links(HTMLParser):
    def __init__(self):
        super().__init__(); self.refs = []
    def handle_starttag(self, tag, attrs):
        for k, v in attrs:
            if k in ("href", "src") and v and not re.match(r"^(https?:|mailto:|#|data:)", v):
                self.refs.append(v)

# Words that would suggest real (not synthetic) data slipped in. Stored as short
# SHA-256 hashes so this public file doesn't list them. Single words and two-word
# phrases are checked; LOWER matches any case, EXACT matches case-sensitively.
# To add a term: python -c "import hashlib;print(hashlib.sha256(b'term').hexdigest()[:16])"
import hashlib
BLOCKED_LOWER = {'0c65f4b9deeaeffa', '287dc6923bef88eb', '6f4b80a890f15854', 'cb9aebd2455f24b0', 'e006652e2f5dfad1', 'fa9381764a951930', '1b82a470458c49f3', 'b994b3a94ac7cc49', 'b05904eed3661b6f', '4b877759f7277f48', '60eb4c2e2eb3d996', '4fe52b9a6857a425'}
BLOCKED_EXACT = {'87c58f4baf6345d2'}

def blocked_terms(text):
    words = re.findall(r"[A-Za-z]+", text)
    grams = words + [a + " " + b for a, b in zip(words, words[1:])]
    hit = lambda g: hashlib.sha256(g.encode()).hexdigest()[:16]
    return sorted({g for g in grams if hit(g.lower()) in BLOCKED_LOWER or hit(g) in BLOCKED_EXACT})

pages = sorted(ROOT.rglob("*.html"))
if not pages:
    errors.append("no HTML pages found")
for page in pages:
    text = page.read_text(encoding="utf-8")
    rel = page.relative_to(ROOT)
    if not text.lstrip().lower().startswith("<!doctype html>"):
        errors.append(f"{rel}: missing <!doctype html>")
    if "<title>" not in text:
        errors.append(f"{rel}: missing <title>")
    for term in blocked_terms(text):
        errors.append(f"{rel}: contains a blocked term ({term}); synthetic data only")
    p = Links(); p.feed(text)
    for ref in p.refs:
        # 404.html is served at any address, so its links start at the site's root.
        base = ROOT if ref.startswith("/") else page.parent
        ref = ref.split("#")[0].split("?")[0].lstrip("/") if rel.as_posix() == "404.html" else ref
        target = (base / ref.split("#")[0].split("?")[0])
        if ref.endswith("/") or not ref:
            target = target / "index.html"
        if not target.exists():
            errors.append(f"{rel}: broken link {ref}")

# The app must open offline: every file in web/app/ that the app loads is precached by sw.js.
APP = ROOT / "app"
sw = APP / "sw.js"
if sw.exists():
    m = re.search(r"PRECACHE\s*=\s*\[(.*?)\]", sw.read_text(encoding="utf-8"), re.S)
    listed = set(re.findall(r"'([^']+)'", m.group(1))) if m else set()
    if not m:
        errors.append("app/sw.js: PRECACHE list not found")
    for ref in listed:
        target = APP / ref
        if ref.endswith("/"):
            target = target / "index.html"
        if not target.resolve().exists():
            errors.append(f"app/sw.js: precached file missing: {ref}")
    for f in APP.rglob("*"):
        if f.suffix in (".js", ".css", ".woff2", ".webmanifest", ".html") and f.name != "sw.js":
            rel = f.relative_to(APP).as_posix()
            if rel not in listed:
                errors.append(f"app/sw.js: {rel} is not precached, so it will not work offline")

# The offline cache VERSION is worked out from the precached files (cache_stamp.py): no number to
# pick. --stamp-cache writes it into web/app/sw.js (settling a merge conflict on that line alone).
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import cache_stamp
LEGACY_STAMP = ROOT.parent / "scripts" / "sw-cache-stamp.json"  # no longer used; removed by --stamp-cache
if sw.exists():
    refused = cache_stamp.write_stamp(APP, LEGACY_STAMP) if "--stamp-cache" in sys.argv else []
    errors.extend(refused or cache_stamp.stamp_errors(APP, LEGACY_STAMP))
errors.extend(cache_stamp.conflict_markers(APP))

# The command layer (backlog A2/A3): every command has schemas and an example, and
# web/app/api/commands.json matches the registry.
if (APP / "core" / "commands.js").exists():
    node = shutil.which("node")
    if not node:
        errors.append("node not found: cannot check the command registry")
    else:
        r = subprocess.run([node, str(ROOT.parent / "scripts" / "build-commands.mjs"), "--check"], capture_output=True, text=True)
        if r.returncode != 0:
            fails = [l[5:] for l in r.stdout.splitlines() if l.startswith("FAIL ")]
            errors.extend(fails or ["command registry check failed: " + r.stderr[-300:]])

# The pre-made Example Polyclinic (pilot-1 cold-start gate): web/app/data/example-polyclinic.json is the
# generator's output at its reference hour, so a change to the generator needs the file made again.
if (APP / "core" / "example-premade.js").exists():
    node = shutil.which("node")
    if node:
        r = subprocess.run([node, str(ROOT.parent / "scripts" / "build-example.mjs"), "--check"], capture_output=True, text=True)
        if r.returncode != 0:
            fails = [l[5:] for l in r.stdout.splitlines() if l.startswith("FAIL ")]
            errors.extend(fails or ["pre-made example check failed: " + r.stderr[-300:]])

# Agent discovery (backlog A1, issue #18): these files exist, and every ospeli.com or relative
# link in them points at a file that exists under web/.
def local_target(base, ref):
    ref = ref.split("#")[0].split("?")[0]
    if ref.startswith("https://ospeli.com/"):
        t = ROOT / ref[len("https://ospeli.com/"):]
    elif re.match(r"^(https?:|mailto:)", ref):
        return None
    else:
        t = base.parent / ref
    return t / "index.html" if ref.endswith("/") or t.is_dir() else t

for name in ("llms.txt", "agents.md", "robots.txt", "sitemap.xml"):
    f = ROOT / name
    if not f.exists():
        errors.append(f"{name}: missing (agents cannot discover Ospeli)")
        continue
    text = f.read_text(encoding="utf-8")
    refs = re.findall(r"\]\(([^)\s]+)\)", text) + re.findall(r"<loc>([^<]+)</loc>", text) + re.findall(r"^Sitemap:\s*(\S+)", text, re.M)
    for ref in refs:
        t = local_target(f, ref)
        if t is not None and not t.exists():
            errors.append(f"{name}: link {ref} does not resolve")
home = (ROOT / "index.html").read_text(encoding="utf-8")
m = re.search(r'<script type="application/ld\+json">(.*?)</script>', home, re.S)
if not m:
    errors.append("index.html: no schema.org JSON-LD")
else:
    import json
    try:
        ld = json.loads(m.group(1))
        if ld.get("@type") != "SoftwareApplication":
            errors.append("index.html: JSON-LD is not a SoftwareApplication")
    except ValueError as e:
        errors.append(f"index.html: JSON-LD does not parse ({e})")
import json  # top level, so the rules below never depend on the JSON-LD branch above

# Four places (founder, 25 Dec 2026, from 30 independent reviews): home (index.html), Modules
# (areas/, the only list; made by scripts/build_areas.py), Data and privacy (privacy/) and the app.
# overview.html and demo/index.html are redirects. The rules that read the overview's module rows,
# roadmap and governance (#31, #45, #88, #100, #118, #315, #500) read the pages that say it now.
MODULES = ROOT / "areas" / "index.html"
PRIVACY = ROOT / "privacy" / "index.html"
for _p in (MODULES, PRIVACY):
    if not _p.exists():
        errors.append(f"{_p.relative_to(ROOT).as_posix()}: missing; the public pages' rules check it")
home = MODULES.read_text(encoding="utf-8") if MODULES.exists() else ""
for _p, _to in ((ROOT / "overview.html", ("./", "areas/", "privacy/")), (ROOT / "demo" / "index.html", ("../areas/",))):
    _t = _p.read_text(encoding="utf-8") if _p.exists() else ""
    if 'name="robots" content="noindex"' not in _t or 'http-equiv="refresh"' not in _t or 'rel="canonical"' not in _t or any(f'<a href="{x}"' not in _t for x in _to):
        errors.append(f"{_p.relative_to(ROOT).as_posix()}: an old address must stay as a redirect with noindex, a canonical and a link a person can press")

# Honest claims (issue #31): features not built yet (FHIR, HL7, sync between devices) may only
# appear on the public pages and in the agent files in a sentence that says they are planned,
# designed for or in development. Agents quote these lines back as facts. The app saves a CSV file
# from some pages today; a sentence may say that and no more about CSV.
PLANNED_TERMS = re.compile(r"\b(FHIR|HL7|CSV|sync|syncs|synced|syncing)\b", re.I)
CSV_TODAY = re.compile(r"\bsaves? a (?:spreadsheet file \(CSV\)|CSV file)", re.I)
PLANNED_MARKERS = re.compile(r"planned|designed to|designed so|in development|not built|coming next", re.I)
def visible_text(html):
    html = re.sub(r"<(script|style)\b.*?</\1>", " ", html, flags=re.S | re.I)
    html = re.sub(r"<[^>]+>", " ", html)
    return re.sub(r"\s+", " ", html)
# agents.md and llms.txt may only name commands that exist in the registry (issue #25).
_spec = json.loads((ROOT / "app/api/commands.json").read_text(encoding="utf-8"))["commands"]
# agents.md rule 8 (ospeli/ospeli#502): an agent never proposes a discharge or a discharge time, so no
# command it may call is named for one or takes the time a patient in a bed is expected to leave.
for _c in _spec:
    if _c["agentsMayCall"] and _c["kind"] != "read" and ("discharge" in _c["name"] or "expectedAt" in _c["input"].get("properties", {})):
        errors.append(f"commands.json: an agent may call {_c['name']}, which proposes a discharge or its time; agents.md rule 8 says never (issue #502)")
_cmds = {c["name"] for c in _spec} | {c["deprecatedName"] for c in _spec if c.get("deprecatedName")}
for name in ("agents.md", "llms.txt"):
    for tok in set(re.findall(r"`([a-z]+(?:\.[a-z-]+)+)`", (ROOT / name).read_text(encoding="utf-8"))):
        if tok not in _cmds and not tok.endswith((".md", ".json", ".txt", ".js", ".com")) and not tok.startswith("window."):
            errors.append(f"{name}: names a command that does not exist: {tok}")
    # New-style names (issue #39): every `ospeli_...` token must be a real command.
    for tok in set(re.findall(r"`(ospeli_[a-z_]+)`", (ROOT / name).read_text(encoding="utf-8"))):
        if tok not in _cmds:
            errors.append(f"{name}: names a command that does not exist: {tok}")

for name in ("index.html", "areas/index.html", "privacy/index.html", "llms.txt", "agents.md"):
    f = ROOT / name
    if not f.exists():
        continue
    text = f.read_text(encoding="utf-8")
    text = visible_text(text) if name.endswith(".html") else re.sub(r"\s+", " ", text)
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        if PLANNED_TERMS.search(CSV_TODAY.sub("", sentence)) and not PLANNED_MARKERS.search(sentence):
            errors.append(f"{name}: unbuilt feature stated as fact (say planned / designed to / in development): {sentence.strip()[:120]}")

# Issue #88: a module shown as in the app (or as an early version in the app) must open the module in
# the app from its one filled button, never a stand-alone preview under demo/; a preview says it is
# not built. Issue #118: the public words follow the build. Every operational module the app loads
# (a `load` with a `week` or its own `commands` in modules/registry.js) has a page on the Modules
# list, outside the Preview group, that opens it, and is named in llms.txt and agents.md. Every
# command namespace in commands.json belongs to a module page or to the shared core.
_reg = (ROOT / "app" / "modules" / "registry.js").read_text(encoding="utf-8")
_core_ns = ("ospeli_agents_", "ospeli_kpi_", "ospeli_proposals_", "ospeli_setup_", "ospeli_handover_")  # handover: Now's shift handover, a core screen (#342)
_mods = [(m.group(1), m.group(2)) for m in re.finditer(r"\{ id: '([a-z-]+)', name: '([^']+)'[^\n]*?(?:week:|commands:)[^\n]*?load:", _reg)]
_opens = {}  # app route -> the word its page is listed under
for _word, _group in re.findall(r'<section class="group[^"]*"[^>]*data-status="([^"]+)".*?>(.*?)</section>', home, re.S):
    for _slug in re.findall(r'<li><a href="([a-z0-9-]+)/">', _group):
        _t = (ROOT / "areas" / _slug / "index.html").read_text(encoding="utf-8") if (ROOT / "areas" / _slug / "index.html").exists() else ""
        _btn = re.findall(r'<a class="btn" href="([^"]+)"', _t)
        if len(_btn) != 1:
            errors.append(f"areas/{_slug}/: has {len(_btn)} filled buttons; one page, one button")
            continue
        if _word == "Preview":
            if not _btn[0].startswith("../../demo/") or "Not built yet." not in _t:
                errors.append(f"areas/{_slug}/: a preview opens its picture under demo/ and says \"Not built yet.\" (found {_btn[0]}) (issue #88)")
        elif not _btn[0].startswith("../../app/#/"):
            errors.append(f"areas/{_slug}/: listed as \"{_word}\" but its button opens {_btn[0]}; a preview is not the built module (issue #88)")
        else:
            _opens[_btn[0].split("#/", 1)[1]] = _word
        for _d in re.findall(r'<a [^>]*href="\.\./\.\./demo/[^"]*"[^>]*>([^<]*)</a>', _t):
            if _word != "Preview" and "not built yet" not in _d:
                errors.append(f"areas/{_slug}/: links a preview without saying it is not built yet: \"{_d}\" (issue #88)")
_agent_files = {n: (ROOT / n).read_text(encoding="utf-8") for n in ("llms.txt", "agents.md") if (ROOT / n).exists()}
for _id, _nm in _mods:
    if _id not in _opens:
        errors.append(f"areas/: the app has the module \"{_nm}\" (app/#/{_id}) but no page on the Modules list opens it (issue #118, #315)")
    for _n, _txt in _agent_files.items():
        if f"app/#/{_id}" not in _txt:
            errors.append(f"{_n}: does not name the built module \"{_nm}\" with its app link app/#/{_id} (issue #118)")
# What comes next never calls a module planned that is already in the app (issue #118).
_next = re.search(r'<section[^>]*id="next".*?</section>', home, re.S)
if not _next:
    errors.append("areas/index.html: no \"What comes next\" section (id=\"next\"); old roadmap links land there")
else:
    for _id, _nm in _mods:
        if _nm.lower() in visible_text(_next.group(0)).lower():
            errors.append(f"areas/index.html: \"What comes next\" names \"{_nm}\", which is in the app (issue #118)")
# ospeli/ospeli#481 item 12, #500 item 2, and no months for things not built (scripts/roadmap_month.py).
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import roadmap_month as _rm
for _p in [ROOT / "index.html", PRIVACY] + sorted((ROOT / "areas").rglob("*.html")):
    if _p.exists():
        # A measure's cited source keeps its own date (a published standard's month), so the table is left out.
        _t = re.sub(r'<table class="kt">.*?</table>', " ", _p.read_text(encoding="utf-8"), flags=re.S)
        errors.extend(_rm.month_problems(_p.relative_to(ROOT).as_posix(), visible_text(_t)))
_ba = (ROOT.parent / "scripts" / "build_areas.py").read_text(encoding="utf-8")
_pref = re.findall(r'"(ospeli_[a-z]+_)"', _ba.split("COMMAND_PREFIXES", 1)[1].split("}", 1)[0])
for _c in sorted(c for c in _cmds if c.startswith("ospeli_")):
    if not _c.startswith(tuple(_pref) + _core_ns):
        errors.append(f"commands.json: {_c} belongs to no module in the app; add its prefix to COMMAND_PREFIXES in scripts/build_areas.py (issue #118)")
        break
if any(re.search(r"allocation with reasons for declines", visible_text(_p.read_text(encoding="utf-8")), re.I) for _p in [ROOT / "index.html"] + list((ROOT / "areas").rglob("*.html"))):
    errors.append("public pages: \"allocation with reasons for declines\" describes the old preview, not the built bed board")

# Honest public claims (issue #43): no coverage, compliance or outcome claims on public pages.
# - "covers 28 areas": most areas are previews, so a count of areas "covered" is not true.
# - "Standards it follows": software does not follow or hold a standard; say what it is designed around.
# - "run full": an outcome Ospeli cannot promise.
# - an area cross-reference ("see A6") must be followed by that area's exact name, so the id and
#   the area it is meant to name cannot drift apart.
# - a FHIR line in an area's standards must say "(planned)".
COVERS = re.compile(r"\bcover(?:s|ing|ed)?\s+(?:all\s+|every\s+)?(?:\d+|twenty|thirty|forty)[\w-]*\s+(?:\w+\s+){0,2}areas\b", re.I)
CLAIMS = [(COVERS, 'claims a number of areas "covered"; say what is built and what is a preview'),
          (re.compile(r"standards\s+it\s+follows", re.I), 'says "Standards it follows"; use "Standards and methods it is designed around"'),
          (re.compile(r"\brun(?:s|ning)?\s+full\b", re.I), 'promises an outcome ("run full")'),
          # Issue #184, decision record 20 Nov (patient codes): a site holds the key that links a code
          # to a person, so the code is pseudonymous, never "anonymous".
          (re.compile(r"\banonymous\s+(?:patient\s+|record\s+)?codes?\b", re.I), 'calls a patient code "anonymous"; say "patient code" (it is pseudonymous: the site holds the key)'),
          # Issue #192: the same holds for a patient timeline or record ("a patient timeline with no names").
          (re.compile(r"\banonymous\s+(?:(?:patient|record)s?\b(?!\s+codes?\b)|timelines?\b)", re.I), 'calls patients, a record or a timeline "anonymous"; say "with no names" (the site holds the key)')]
claim_files = [(p, p.relative_to(ROOT).as_posix()) for p in pages]
claim_files += [(ROOT / n, n) for n in ("llms.txt", "agents.md", "areas/areas.json") if (ROOT / n).exists()]
for f, rel in claim_files:
    text = f.read_text(encoding="utf-8")
    text = visible_text(text) if rel.endswith(".html") else re.sub(r"\s+", " ", text)
    for rx, why in CLAIMS:
        m = rx.search(text)
        if m:
            errors.append(f"{rel}: {why}: \"{text[max(0, m.start() - 30):m.end() + 30].strip()}\"")

# Honest public claims (issue #57): the app has no personal sign-in yet; it records the role that
# acted and whether it was a person or an agent. So "a named person" decides, approves or acts may
# only appear in a sentence that says it is planned, or that says what Ospeli never does.
NAMED = re.compile(r"\bnamed (?:person|people|individual)", re.I)
NAMED_OK = re.compile(r"planned|designed to|in development|\bnever\b|\bnot\b|\brefuse", re.I)
for f, rel in claim_files:
    text = f.read_text(encoding="utf-8")
    text = visible_text(text) if rel.endswith(".html") else re.sub(r"\s+", " ", text)
    for sentence in re.split(r"(?<=[.!?;])\s+", text):
        if NAMED.search(sentence) and not NAMED_OK.search(sentence):
            errors.append(f"{rel}: says a named person acts, but there is no personal sign-in yet (say \"a person\", or planned): {sentence.strip()[:120]}")

# Honest public claims (issue #64): the public app runs wholly in the browser, so a script in the
# page can load the app's own modules and act as a person. Until the site server ships (A8), the
# agent files must say that the agent rules are kept by the app's own code and are not a security
# boundary, and must not state "only people can switch agents on", "every agent action is audited"
# or "the page does not expose its storage" as plain fact. Remove this guard only when A8's
# acceptance test (the same script against the site server is refused) is green.
AGENT_FILES = ("llms.txt", "agents.md", "app/api/README.md", "app/api/commands.json")
ABSOLUTE = [(re.compile(r"\bonly (?:a )?(?:people|person)\b[^.]*\bswitch", re.I), "only people can switch agents on"),
            (re.compile(r"\bagents? cannot\b", re.I), "agents cannot"),
            (re.compile(r"\bevery (?:agent )?(?:action|read|call|proposal)\b[^.]*\baudit", re.I), "every agent action is audited"),
            (re.compile(r"does not expose its storage|no other (?:supported )?way in", re.I), "the page does not expose its storage")]
ABSOLUTE_OK = re.compile(r"designed to|browser demo|not a security boundary|site server|kept by the app", re.I)
for name in AGENT_FILES:
    f = ROOT / name
    if not f.exists():
        continue
    text = re.sub(r"\s+", " ", f.read_text(encoding="utf-8"))
    if "not a security boundary" not in text:
        errors.append(f"{name}: must say that in the browser demo the agent rules are kept by the app's own code and are not a security boundary (issue #64)")
    # The screens' door (issue #64, browser half) refuses a page script's change as a person, but a
    # script can still go round the commands: a file that says the first must say the second.
    if re.search(r"as a person is refused", text) and "go round the commands" not in text:
        errors.append(f"{name}: says a page script's change as a person is refused; it must also say a script can still go round the commands (issue #64)")
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        for rx, what in ABSOLUTE:
            if rx.search(sentence) and not ABSOLUTE_OK.search(sentence):
                errors.append(f"{name}: states \"{what}\" as fact; in the browser demo say \"designed to\" or name the site server (issue #64): {sentence.strip()[:120]}")

# The site server's README says what is built (#373): changes made with no connection wait in the
# outbox and are sent later, so it may never again say they are "not kept for later".
_readme = ROOT.parent / "tools" / "ospeli-server" / "README.md"
if _readme.exists() and re.search(r"not kept for later", re.sub(r"\s+", " ", _readme.read_text(encoding="utf-8")), re.I):
    errors.append("tools/ospeli-server/README.md: says offline changes are \"not kept for later\"; the outbox keeps them (issue #373)")

# Honest public claims (issue #79): the audit trail is a plain chain of check codes with no secret
# key, no signature and no copy kept off the device. It catches accidental damage. It does not
# show a history that was rewritten or shortened on purpose, and it does not cover the event log.
# So no public file (pages, app code, agent files, the site server and its README) may use these
# words. Remove a word from this list only when the off-device checkpoint ships (issue #79 part 2).
RECORD_WORDS = [(re.compile(r"tamper[- ]?(?:evident|evidence|proof)", re.I), "tamper-evident / tamper-proof"),
                (re.compile(r"append[- ]only", re.I), "append-only"),
                (re.compile(r"so edits show up", re.I), "so edits show up"),
                (re.compile(r"\bintact\b", re.I), "Intact"),
                (re.compile(r"chain check passed", re.I), "the chain check passed"),
                (re.compile(r"any edit or deletion breaks the chain", re.I), "any edit or deletion breaks the chain")]
record_files = [f for f in ROOT.rglob("*") if f.is_file() and f.suffix in (".html", ".js", ".mjs", ".md", ".txt", ".json", ".css")]
record_files += [f for f in (ROOT.parent / "tools").rglob("*") if f.is_file() and f.suffix in (".mjs", ".js", ".md", ".json")]
record_files += [ROOT.parent / "README.md"]
# Module notes that wait for a person to check them live in docs/modules/, not under web/ (#207); same words rule.
record_files += sorted((ROOT.parent / "docs" / "modules").glob("*.md"))
for f in record_files:
    if not f.exists():
        continue
    text = re.sub(r"\s+", " ", f.read_text(encoding="utf-8"))
    for rx, what in RECORD_WORDS:
        m = rx.search(text)
        if m:
            errors.append(f"{f.relative_to(ROOT.parent).as_posix()}: says \"{what}\", which is more than the audit check proves (issue #79): \"{text[max(0, m.start() - 40):m.end() + 40].strip()}\"")

# One vocabulary (issue #82): the words people see are Patient flow coordinator, Facilities
# technician, Emergency department (ED), Operations manager and Nurse call. The old words may not
# appear in the visible text of a public page, in a text a person or an agent reads (llms.txt,
# agents.md, READMEs, areas.json, commands.json) or in a string in the app's or the site server's
# code. Internal ids keep their old spelling so stored data still loads, and they never match:
# they are lower case and hyphenated (bed-manager, estates-tech, ae-nic, ops-manager, call-bell)
# or the bare lower-case trade id 'estates'. Code comments are not checked.
OLD_WORDS = [(re.compile(r"\bbed managers?\b", re.I), "Bed manager", "Patient flow coordinator"),
             (re.compile(r"\bestates tech(?:nician)?s?\b", re.I), "Estates tech / Estates technician", "Facilities technician"),
             (re.compile(r"\bA\s*(?:&|&amp;|\\u0026)\s*E\b", re.I), "A&E", "Emergency department, then ED"),
             (re.compile(r"\bops managers?\b", re.I), "Ops manager", "Operations manager"),
             (re.compile(r"\bcall bells?\b", re.I), "Call bell", "Nurse call"),
             (re.compile(r"\bEstates\b(?!-)"), "Estates", "Facilities"),
             # Issue #91: room and building words that belong to one health system.
             (re.compile(r"\bbay beds?\b", re.I), "Bay bed", "Shared room"),
             (re.compile(r"\benergy centres?\b", re.I), "Energy centre", "Utilities building"),
             (re.compile(r"\bBlock [A-Z]\b"), "Block A / Block B", "Building A / Building B"),
             (re.compile(r"\bNorth health centre\b"), "North health centre", "North clinic"),
             (re.compile(r"\bsluice(?: rooms?)?\b", re.I), "sluice room", "soiled utility room"),
             (re.compile(r"\bstaff bases?\b", re.I), "staff base", "staff station"),
             (re.compile(r"\b(?:senior|junior) doctors?\b", re.I), "Senior doctor / Junior doctor", "Doctor"),
             # Issue #40: one health system's programme names and its word for patient transport staff.
             # The lower-case role id 'porter' is left alone; the words people read are checked.
             (re.compile(r"\bSAFER\b|\bRed2Green\b"), "SAFER / Red2Green", "a daily senior review and expected discharge date; a delay-day review"),
             (re.compile(r"\b[Pp]ortering\b|\bPorters?\b|\bporters\b|\b(?:a|the|to) porter\b|\bporter (?:requests?|requested|jobs?|tasks?|rounds?)\b"), "Porter / portering", "Transport assistant / patient transport"),
             # Issue #41: a local job-place term and one country's service name for a ward.
             (re.compile(r"\b(?:bed|allocation) desk\b", re.I), "bed desk / allocation desk", "patient flow team"),
             (re.compile(r"\bcare of (?:the )?older people\b", re.I), "care of older people", "older adults"),
             # Issue #78: seven more words that point to one health system.
             (re.compile(r"\bbleeps?\b", re.I), "Bleep", "Pager"),
             (re.compile(r"\bsite managers? on call\b", re.I), "site manager on call", "operations lead on call"),
             (re.compile(r"\bdelayed transfers?\b", re.I), "delayed transfer", "discharge delay"),
             (re.compile(r"\bside[ -]rooms?\b", re.I), "side room", "single room"),
             (re.compile(r"\bkeyhole\b", re.I), "keyhole", "laparoscopic"),
             (re.compile(r"\bhealthcare assistants?\b", re.I), "Healthcare assistant", "Nursing assistant"),
             (re.compile(r"\bward clerks?\b", re.I), "Ward clerk", "Unit clerk"),
             # Issue #68: a programme word and two everyday words from one health system.
             (re.compile(r"\bboard-round\b", re.I), "board-round", "patient-flow"),
             (re.compile(r"\brotas?\b", re.I), "rota", "roster"),
             (re.compile(r"\btrolleys?\b", re.I), "trolley", "cart (or stretcher for a patient)"),
             # Issue #68 (last part): a climate cue. The asset kind id 'ac' stays so stored assets load.
             (re.compile(r"\bair[- ]?condition(?:ing|ed|ers?)?\b", re.I), "air conditioning", "ventilation or cooling"),
             # Issue #67: framing that assumes a paper-run site on a tight budget.
             (re.compile(r"\bwalking, phoning and paper\b", re.I), "walking, phoning and paper", "walking, phoning, paper and spreadsheets"),
             (re.compile(r"\btight budgets?\b", re.I), "tight budgets", "hardware you already have"),
             (re.compile(r"\ba mini PC and a UPS\b", re.I), "a mini PC and a UPS", "the tablets, phones and PCs you already have"),
             # Issue #56: three terms from one health system's vocabulary. "Theatres" is not guarded yet: the titles,
             # headings, front page link and app service lists say "operating rooms" (tests/unit/neutral-words-56),
             # but the body text and role names (about 200 uses) wait for the vocabulary pack (A0); see the issue.
             (re.compile(r"\bdid[- ]not[- ]attend\b", re.I), "did not attend / did-not-attend", "no-show / missed appointment"),
             (re.compile(r"\bout-of-area\b", re.I), "out-of-area", "away from the home area"),
             (re.compile(r"\bdistrict (?:managers?|view)\b", re.I), "district manager / district view", "area manager / area view"),
             # Issue #136: words from the two newest modules. The ids 'care-home' and 'off-road' stay,
             # so stored journeys and vehicle events still load; they are hyphenated and never match.
             (re.compile(r"\b[Cc]are homes?\b"), "care home", "residential or nursing care"),
             (re.compile(r"\b(?:off|on) the road\b", re.I), "off the road / on the road", "out of service / in service"),
             (re.compile(r"\bNFPA\b"), "NFPA (one country's standard as the only one named)", "a national or insurer's standard for standby power"),
             (re.compile(r"\bMonday[- ]to[- ]Sunday\b", re.I), "Monday to Sunday", "Every week, with the week's first day said once"),
             # Issue #164: staff titles and two clinical words from the three newest modules. The role
             # ids ('radiographer', 'lab-scientist', 'unit-clerk', 'booking-clerk') and the stored ids
             # 'antenatal' and 'haemolysed' stay, so stored events still load; ids are never shown.
             (re.compile(r"\b[Ll]aboratory reception officers?\b"), "Laboratory reception officer", "Laboratory reception"),
             (re.compile(r"\b[Ll]aboratory scientists?\b"), "Laboratory scientist", "Laboratory bench staff"),
             (re.compile(r"\bRadiographers?\b|\b(?:the|a|and|or|by|of) radiographers?\b"), "Radiographer", "Imaging staff"),
             (re.compile(r"(?<![Ww]ard or )\b[Uu]nit clerks?\b"), "Unit clerk (alone)", "Ward or unit clerk"),
             (re.compile(r"\b[Bb]ooking clerks?\b"), "Booking clerk", "Appointments scheduler"),
             (re.compile(r"\bAntenatal\b|\b(?:the|an|from) antenatal\b"), "Antenatal (alone)", "Pregnancy care"),
             (re.compile(r"(?:\bHaemolysed|\b(?:or|and|is|was|be|are) haemolysed)\b(?! \(hemolyzed\)| or hemolyzed)"), "Haemolysed (alone)", "Haemolysed (hemolyzed)"),
             # Issue #104: everyday building, staffing and maternity words from one English. A word alone
             # in a script string ('lift', 'cot') is an id (asset kind, check item, tile) and is left alone,
             # as are hyphenated ids (asset-lift-a). A vehicle's patient or wheelchair lift is not an
             # elevator, and the vehicle check's item ids are listed by id ("body, lift, fixings"). Blood
             # bank, load bank and a light fitting bank are not staff.
             (re.compile(r"(?<![-\w])(?<![Pp]atient )(?<![Ww]heelchair )(?<!body, )(?:Lifts?|(?<=[A-Za-z0-9,;:.'(] )lifts?)(?![-\w])"), "lift", "elevator"),
             (re.compile(r"\bcar[- ]?parks?\b", re.I), "car park", "parking area"),
             (re.compile(r"\bpower cuts?\b", re.I), "power cut", "power failure"),
             (re.compile(r"(?<![-\w])(?:Cots?|(?<=[A-Za-z0-9,;:.'(] )cots?)(?![\w])"), "cot / neonatal cots", "neonatal care space"),
             (re.compile(r"\blabour (?:wards?|rooms?)\b", re.I), "Labour ward / labour room", "Birthing unit / birthing room"),
             (re.compile(r"\b(?:nurses?|midwi(?:fe|ves)) in charge\b", re.I), "nurse in charge / midwife in charge", "charge nurse / charge midwife"),
             (re.compile(r"\bhealth cent(?:re|er)s?\b", re.I), "Health Centre", "clinic"),
             (re.compile(r"\bestate halls?\b", re.I), "estate hall", "community hall"),
             (re.compile(r"\bby bank\b|\bbank (?:staff|shifts?|nurses?|workers?|cover)\b", re.I), "bank (staff)", "staff pool"),
             # Issue #120: words from stores and patient feedback. The role ids 'storekeeper' and
             # 'patient-liaison', the item field 'tracer' and the measure id 'stores-tracer-stock-out-rate'
             # stay, so stored data and agents' calls still work; ids are never shown. "Tracer items" is
             # said once, in the definition ("often called tracer items"); WHO's own method names
             # ("tracer medicines", SARA's "availability of tracer items") are cited as they are.
             (re.compile(r"\bStorekeepers?\b|\bstorekeepers\b|\b(?:the|a|an|and|or|by|of|to|for|each|one) storekeeper\b"), "Storekeeper", "Stores assistant"),
             (re.compile(r"(?<!often called )(?<!availability of )\b[Tt]racer (?:items?|stock|supplies|holdings)\b|\bfixed tracer list\b"), "tracer items", "critical items"),
             (re.compile(r"\btop-up levels?\b", re.I), "top-up level", "fill-to level"),
             (re.compile(r"\b[Pp]atient liaison\b|\bliaison officers?\b", re.I), "Patient liaison officer", "Patient relations lead"),
             # Issue #248 item 4: one health system's name for a feedback board, and a room many systems
             # do not have (the patient is anaesthetised in the operating room). The room may be named
             # only as the exception: "(or its anaesthetic room, where there is one)".
             (re.compile(r"\byou said,? we did\b", re.I), "you said, we did", "what changed after feedback"),
             (re.compile(r"(?<!or its )\banaesthetic rooms?\b", re.I), "anaesthetic room (alone)", "operating room (or its anaesthetic room, where there is one)")]
# Issue #104: core/processmap.js holds the words people TYPE that mark a place or a thing (lift,
# car park), so a typed name is read either way; it is a list to recognise, never shown.
OLD_WORDS_TYPED_LISTS = {"web/app/core/processmap.js": {"lift", "car park"}}

def js_strings(src):
    """The string and template literals of a script, joined; comments and code are left out."""
    out, i, n = [], 0, len(src)
    while i < n:
        c, two = src[i], src[i:i + 2]
        if two == "//":
            j = src.find("\n", i); i = n if j < 0 else j
        elif two == "/*":
            j = src.find("*/", i + 2); i = n if j < 0 else j + 2
        elif c in "'\"`":
            j = i + 1
            while j < n and src[j] != c:
                if src[j] == "\\":
                    j += 1
                elif src[j] == "\n" and c != "`":
                    break  # not a string after all (an apostrophe in a regular expression)
                j += 1
            out.append(src[i + 1:j]); i = j + 1
        else:
            i += 1
    return " \n ".join(out)

def page_words(html):
    """What a person can meet on a page: its text, its attribute values and the strings in its scripts."""
    scripts = re.findall(r"<script\b[^>]*>(.*?)</script>", html, flags=re.S | re.I)
    attrs = re.findall(r"\b(?:aria-label|title|alt|placeholder|content|value|label)\s*=\s*\"([^\"]*)\"", re.sub(r"<(script|style)\b.*?</\1>", " ", html, flags=re.S | re.I))
    return " \n ".join([visible_text(html)] + attrs + [js_strings(s) for s in scripts])

def old_word_hits(text):
    hits = []
    for rx, old, new in OLD_WORDS:
        for m in rx.finditer(text):
            hits.append((old, new, re.sub(r"\s+", " ", text[max(0, m.start() - 30):m.end() + 30]).strip()))
    return hits

vocab_files = [f for f in ROOT.rglob("*") if f.is_file() and f.suffix in (".html", ".js", ".mjs", ".md", ".txt", ".json", ".webmanifest")]
vocab_files += [f for f in (ROOT.parent / "tools").rglob("*") if f.is_file() and f.suffix in (".mjs", ".js", ".md", ".json")]
vocab_files += [ROOT.parent / "README.md"]
# Module notes that wait for a person to check them live in docs/modules/, not under web/ (#207); same words rule.
vocab_files += sorted((ROOT.parent / "docs" / "modules").glob("*.md"))
old_word_count = 0
for f in vocab_files:
    if not f.exists():
        continue
    text = f.read_text(encoding="utf-8")
    text = page_words(text) if f.suffix == ".html" else js_strings(text) if f.suffix in (".js", ".mjs") else text
    typed = OLD_WORDS_TYPED_LISTS.get(f.relative_to(ROOT.parent).as_posix(), set())
    for old, new, where in old_word_hits(text):
        if old in typed:
            continue
        old_word_count += 1
        errors.append(f"{f.relative_to(ROOT.parent).as_posix()}: says \"{old}\"; the word is now \"{new}\" (issues #82, #91): \"{where}\"")
if "--old-words" in sys.argv:
    print(f"Old words (issue #82): {old_word_count}")

areas_file = ROOT / "areas" / "areas.json"
if areas_file.exists():
    import json
    areas = json.loads(areas_file.read_text(encoding="utf-8"))
    names = {a["id"]: a["name"] for a in areas}
    # Issue #44: every area-page KPI has the full definition template (numerator, denominator,
    # statistic, exclusions, source; start and end events for a time) and never "local definition".
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    from build_areas import kpi_problems
    for a in areas:
        for k in a["kpis"]:
            errors.extend(f"areas.json {p}" for p in kpi_problems(a["id"], k))
    def strings(x):
        if isinstance(x, str):
            yield x
        elif isinstance(x, dict):
            for k, v in x.items():
                if k not in ("id", "connects", "slug"):
                    yield from strings(v)
        elif isinstance(x, list):
            for v in x:
                yield from strings(v)
    for a in areas:
        for s in strings(a):
            for m in re.finditer(r"\b([A-EX]\d{1,2})\b(.{0,80})", s):
                ref, rest = m.group(1), m.group(2)
                if ref not in names:
                    errors.append(f"areas.json {a['id']}: cross-reference to unknown area {ref}: \"{s[:100]}\"")
                elif not rest.startswith(", " + names[ref]):
                    errors.append(f"areas.json {a['id']}: cross-reference {ref} must be followed by its name (\"{ref}, {names[ref]}\"): \"{s[:100]}\"")
        for st in a.get("standards", []):
            line = st if isinstance(st, str) else " ".join(str(v) for v in st.values())
            if re.search(r"\bFHIR\b", line) and "(planned)" not in line:
                errors.append(f"areas.json {a['id']}: FHIR is not built; mark the line \"(planned)\": \"{line[:100]}\"")
        for c in a.get("connects", []):
            if c not in names:
                errors.append(f"areas.json {a['id']}: connects to unknown area {c}")

# Issue #45: no public page or the area spec may name an assistant command that does not exist.
# The module pages list no commands (they are for staff); agents.md and commands.json do.
for f in sorted((ROOT / "areas").rglob("*.html")) + [ROOT / "areas" / "areas.json", ROOT / "index.html", PRIVACY]:
    if not f.exists():
        continue
    for tok in sorted(set(re.findall(r"\bospeli_[a-z_]+\b", f.read_text(encoding="utf-8")))):
        if tok not in _cmds:
            errors.append(f"{f.relative_to(ROOT).as_posix()}: names an assistant command that does not exist (issue #45): {tok}")
if areas_file.exists():
    for a in areas:
        if a.get("agentCommands"):
            errors.append(f"areas.json {a['id']}: lists assistant commands; commands are published from commands.json once an area is built (issue #45)")

# Issue #84 item 4: motion stays minimal and honours the phone's reduce-motion setting.
# A page or stylesheet that animates must turn its motion off under prefers-reduced-motion,
# and a script's smooth scroll must ask the same setting on the same line.
for f in sorted(ROOT.rglob("*")):
    if not f.is_file() or f.suffix not in (".html", ".css", ".js", ".mjs"):
        continue
    src = f.read_text(encoding="utf-8")
    rel = f.relative_to(ROOT).as_posix()
    if f.suffix in (".html", ".css"):
        css = "\n".join(re.findall(r"<style[^>]*>(.*?)</style>", src, re.S)) if f.suffix == ".html" else src
        reduce = " ".join(css[m.end():m.end() + 400] for m in re.finditer(r"prefers-reduced-motion:\s*reduce\)", css))
        for kind, rx, off in (("animation", r"(@keyframes|\banimation\s*:)", r"animation:\s*none"), ("transition", r"\btransition\s*:", r"transition:\s*none"), ("smooth scroll", r"scroll-behavior\s*:\s*smooth", r"scroll-behavior:\s*auto")):
            if re.search(rx, css) and not re.search(off, reduce):
                errors.append(f"{rel}: has {kind} but no prefers-reduced-motion rule that turns it off (issue #84)")
            if kind == "transition" and re.search(r"(@keyframes|\banimation\s*:|\btransition\s*:)", css) and reduce and not re.search(r"::after", reduce):
                errors.append(f"{rel}: the prefers-reduced-motion rule must cover ::before and ::after too (issue #84)")
    for line in src.splitlines():
        if re.search(r"behavior\s*:\s*['\"]smooth['\"]", line) and "prefers-reduced-motion" not in line:
            errors.append(f"{rel}: smooth scroll that ignores the reduce-motion setting (issue #84): \"{line.strip()[:90]}\"")

# Pre-merge checklist (founder, 24 Nov 2026, build review scenario E), the parts a file read can check.
# - Light only (issue #159): every page says "only light" in its head, so a phone set to dark does
#   not repaint it, and the app's stylesheet says it again at the root.
# - Neutral words: the OLD_WORDS guard above already reads every page, script and text under web/,
#   so every module, new or old, is covered with no list to keep.
# - Offline cache: every app file is precached and the cache VERSION moves with them (above).
# - The browser part (no sideways scroll at 360 and 390 px, taps at least 44 px, text at least 15 px,
#   axe, no console errors) is tests/e2e/premerge.test.mjs; speed is scripts/speed-report.mjs --check.
ONLY_LIGHT = re.compile(r'<meta\s+name="color-scheme"\s+content="only light"\s*/?>', re.I)
for page in pages:
    rel = page.relative_to(ROOT).as_posix()
    head = page.read_text(encoding="utf-8").split("</head>", 1)[0]
    if not ONLY_LIGHT.search(head):
        errors.append(f'{rel}: no <meta name="color-scheme" content="only light"> in the head; a phone set to dark would repaint it (issue #159)')
if (APP / "app.css").exists() and not re.search(r":root\s*\{[^}]*color-scheme:\s*only light", (APP / "app.css").read_text(encoding="utf-8")):
    errors.append("app/app.css: the :root rule must say color-scheme: only light (issue #159)")
_known = ROOT.parent / "tests" / "premerge-known.json"
if not _known.exists():
    errors.append("tests/premerge-known.json: missing (the browser checklist's list of faults already in the app)")

# Issue #315: one status per area on every public page, from build_areas.py BUILT and IN_REVIEW
# (and MODULE-STATUS.md in the planning repo when it sits beside this one).
import public_status
errors.extend(public_status.problems())

# Issue #373: the site server README must not say changes made with no connection are lost or
# not built; the outbox keeps them (#325, #362).
import server_readme
errors.extend(server_readme.problems())

# Issue #471: under own phones the weekly file and the walks file carry a phone's timings to another
# phone, so the front page must not say timings only ever live on the walk's phone. Ospeli itself
# still sends nothing; the file wording must stand beside any "on the phone" line.
_front = ROOT / "index.html"
if _front.exists():
    _ft = re.sub(r"\s+", " ", visible_text(_front.read_text(encoding="utf-8")))
    for _said in ("Timings stay on the phone", "Send walk timings off the phone"):
        if _said in _ft:
            errors.append(f"index.html: says \"{_said}\", but the weekly and walks files carry timings to another phone; say Ospeli sends nothing by itself (issue #471)")
    if "On the phone used for the walk" in _ft and "any file you choose to save" not in _ft:
        errors.append("index.html: \"Where timings live\" names only the walk's phone; add \"and in any file you choose to save from it\" (issue #471)")
    # Issue #472 item 1: no currency on a page read worldwide; isAccessibleForFree says it is free.
    if "priceCurrency" in _front.read_text(encoding="utf-8"):
        errors.append("index.html: the structured data names a currency (priceCurrency); drop the offers block and keep isAccessibleForFree (issue #472)")

for e in errors:
    print("FAIL", e)
print(f"Checked {len(pages)} pages, {len(errors)} problems")
sys.exit(1 if errors else 0)
