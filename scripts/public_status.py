"""One status per area on every public page (ospeli/ospeli#315).

The source is scripts/build_areas.py: BUILT (in the app today) and IN_REVIEW (in the app, no "built"
verdict yet; docs/MODULE-STATUS.md in the planning repo is where verdicts are recorded). This file
checks that overview.html, index.html, llms.txt, agents.md and the generated area pages say the same,
and, when the planning repo sits beside this one, that BUILT and IN_REVIEW agree with MODULE-STATUS.
Called by scripts/check.py; run alone with:  python3 scripts/public_status.py
"""
import pathlib, re, sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_areas as ba  # noqa: E402

WEB = HERE.parent / "web"
import os
# The planning repo beside this one (or in a worktree's parent folders, or named by OSPELI_DOCS).
_CANDIDATES = [pathlib.Path(os.environ["OSPELI_DOCS"]) / "MODULE-STATUS.md"] if os.environ.get("OSPELI_DOCS") else []
_CANDIDATES += [p / "ospeli" / "docs" / "MODULE-STATUS.md" for p in HERE.parents]
MODULE_STATUS = next((p for p in _CANDIDATES if p.exists()), _CANDIDATES[-1])

# The words public pages use for each module in the app; the first is the plain name.
NAMES = {
    "A3": r"bed board|\bbeds\b", "B1": r"equipment maintenance|medical equipment|engineering work orders",
    "X1": r"process map", "B3": r"cleaning and transport", "B4": r"stores and supplies",
    "E4": r"patient feedback", "B2": r"facilities and utilities|facilities utilities|utility checks",
    "B5": r"transfers and vehicles", "A1": r"outpatient clinics", "A5": r"diagnostics",
    "A6": r"pharmacy operations", "A7": r"maternity", "A8": r"critical care", "E2": r"community care",
    "E3": r"public health",
    "D4": r"performance reporting",
    "A2": r"emergency department board|emergency department flow",
}
NUM = {n: w for n, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split())}


def route_of(i):
    return ba.APP_ROUTE.get(i)


def names_in(text):
    """Area ids named in a stretch of text, with any (bracketed detail) left out."""
    prev = None
    while prev != text:
        prev, text = text, re.sub(r"\([^()]*\)", "", text)
    return {i for i, rx in NAMES.items() if re.search(rx, text, re.I)}


def sentence_problems(where, text):
    """A sentence 'In the app today: <built> ... first versions of <in review> in review' names each
    module once, under its true status."""
    out = []
    m = re.search(r"In the app today[^:]*:(.*?)(?:with|and) first versions of (.*?) in review", text, re.S)
    if not m:
        return [f"{where}: no sentence of the form \"In the app today: ... first versions of ... in review\" (#315)"]
    built, review = names_in(m.group(1)), names_in(m.group(2))
    want_built = set(ba.BUILT) - set(ba.IN_REVIEW)
    if review != set(ba.IN_REVIEW):
        out.append(f"{where}: names {sorted(review)} as in review; build_areas.py IN_REVIEW is {sorted(ba.IN_REVIEW)} (#315)")
    if built != want_built:
        out.append(f"{where}: names {sorted(built)} as in the app and not in review; build_areas.py says {sorted(want_built)} (#315)")
    return out


def problems():
    out = []
    built, review = set(ba.BUILT), set(ba.IN_REVIEW)
    # 1. The lists themselves.
    if not review <= built:
        out.append(f"build_areas.py: IN_REVIEW ids not in BUILT: {sorted(review - built)} (#315)")
    for i in ba.COMMAND_PREFIXES:
        if i not in built:
            out.append(f"build_areas.py: {i} has app commands (COMMAND_PREFIXES) but is not in BUILT, so its area page says Preview (#315)")
    for i in built:
        if not route_of(i):
            out.append(f"build_areas.py: {i} is in BUILT but has no APP_ROUTE (#315)")
        if i not in NAMES:
            out.append(f"scripts/public_status.py: {i} is in BUILT but has no NAMES entry (#315)")
    # 2. Every link into the app on a public page belongs to an area in BUILT.
    routes = {r: i for i, r in ba.APP_ROUTE.items()}
    for f in ("overview.html", "index.html", "llms.txt", "agents.md"):
        src = (WEB / f).read_text(encoding="utf-8")
        for r in sorted(set(re.findall(r"app/#/([a-z-]+)", src))):
            if r in ("today", "me", "more", "settings", "journey", "kpis", "now"):
                continue
            if r not in routes or routes[r] not in built:
                out.append(f"{f}: links app/#/{r}, which is not an area in BUILT (#315)")
    # 3. In-review area pages open the app, as the others in the app do.
    for i in review:
        live = ba.LIVE.get(i)
        if not live or live[1] != f"../../app/#/{route_of(i)}":
            out.append(f"build_areas.py LIVE: {i} is in review but its button opens {live and live[1]}, not ../../app/#/{route_of(i)} (#315)")
    # 4. Generated area pages carry the status word build_areas.py gives (run build_areas.py if not).
    import json
    for a in json.loads(ba.DATA.read_text(encoding="utf-8")):
        page = ba.OUT / a["slug"] / "index.html"
        if page.exists():
            tag = re.search(r'<span class="st[^"]*">([^<]+)</span>\s*<h1>', page.read_text(encoding="utf-8"))
            if not tag or tag.group(1) != ba.status_word(a):
                out.append(f"areas/{a['slug']}/: says {tag and tag.group(1)}; build_areas.py says {ba.status_word(a)}; run python3 scripts/build_areas.py (#315)")
    # 5. overview.html: each module card and phone row in the app carries its area's status word.
    ov = (WEB / "overview.html").read_text(encoding="utf-8")
    for m in re.finditer(r'<div class="mod[^"]*"><span class="st[^"]*">([^<]+)</span><h3>([^<]+)</h3>.*?<a href="([^"]+)"', ov):
        word, name, href = m.groups()
        r = re.match(r"app/#/([a-z-]+)$", href)
        if r and r.group(1) in routes:
            want = "In review" if routes[r.group(1)] in review else "Built"
            if word != want:
                out.append(f"overview.html: the \"{name}\" card is tagged {word}; build_areas.py says {want} (#315)")
        elif word in ("Built", "In review"):
            out.append(f"overview.html: the \"{name}\" card is tagged {word} but does not open the app (#315)")
        if word == "Preview":
            hit = names_in(m.group(0)) & built
            if hit:
                out.append(f"overview.html: the \"{name}\" preview card names {sorted(hit)}, which are in the app (#315)")
    pv = ov.split('<nav class="pv-list"', 1)[1].split("</nav>", 1)[0]
    for cls, r in re.findall(r'<a (?:class="([a-z]+)" )?href="app/#/([a-z-]+)"', pv):
        want = "r" if routes.get(r) in review else "b"
        if cls != want:
            out.append(f"overview.html phone list: app/#/{r} has class \"{cls}\"; want \"{want}\" ({'In review' if want == 'r' else 'Built'}) (#315)")
    if not re.search(r'\.pv-list a\.r::after\s*\{\s*content:\s*"In review"', ov):
        out.append('overview.html: no ".pv-list a.r::after { content: "In review" }" tag for in-review phone rows (#315)')
    # 6. Sentences that list the modules, and the counts in words.
    lead = re.search(r'<p class="lead lead-long">(.*?)</p>', ov, re.S)
    out += sentence_problems("overview.html hero", lead.group(1) if lead else "")
    para = re.search(r'<p>(In the app today, in first versions.*?|In the app today:.*?)</p>', ov.split('id="modules"', 1)[-1], re.S)
    out += sentence_problems("overview.html modules paragraph", para.group(1) if para else "")
    desc = re.search(r'"description":"(Open-core[^"]*)"', (WEB / "index.html").read_text(encoding="utf-8"))
    out += sentence_problems("index.html description", desc.group(1) if desc else "")
    for f in ("llms.txt", "agents.md"):
        out += sentence_problems(f, (WEB / f).read_text(encoding="utf-8").split("\n\n", 2)[1] if f == "llms.txt" else (WEB / f).read_text(encoding="utf-8"))
    idx = (ba.OUT / "index.html").read_text(encoding="utf-8")
    m = re.search(r'<p class="lead">(In the app today.*?)</p>', idx, re.S)
    out += sentence_problems("areas/index.html lead", m.group(1) if m else "")
    count = f"In the app: {NUM[len(built)]} modules, {NUM[len(review)]} of them in review"
    now = re.search(r'<span class="wk">[^<]*now</span><span class="short">([^<]*)</span>', ov)
    if not now or now.group(1) != count:
        out.append(f"overview.html roadmap: the \"now\" line says \"{now and now.group(1)}\"; want \"{count}\" (#315)")
    want = f"Modules in the app ({NUM[len(review)]} of them in review)"
    if want not in (WEB / "llms.txt").read_text(encoding="utf-8"):
        out.append(f"llms.txt: the app link must say \"{want}\" (#315)")
    # 7. The planning repo's MODULE-STATUS.md, when it sits beside this repo: a "built" verdict is
    #    Built, not In review; a module still building is never Built.
    if MODULE_STATUS.exists():
        for row in MODULE_STATUS.read_text(encoding="utf-8").splitlines():
            m = re.match(r"\| ([A-EX]\d{1,2}) [^|]*\| ([^|]*)\|", row)
            if not m or m.group(1) not in built:
                continue
            i, state = m.group(1), m.group(2).strip()
            if state.startswith("**built"):
                if i in review:
                    out.append(f"MODULE-STATUS.md records a built verdict for {i}; take it out of IN_REVIEW (#315)")
            elif state.startswith("in the app"):
                pass  # A3, B1, X1: in the app before the crew, counted as built by the founder (15 Nov)
            elif i not in review:
                out.append(f"MODULE-STATUS.md has no built verdict for {i} (\"{state[:50]}\"); it must be in IN_REVIEW, never Built (#315)")
    return out


if __name__ == "__main__":
    p = problems()
    for x in p:
        print("FAIL", x)
    print(f"public status: {len(p)} problems")
    sys.exit(1 if p else 0)
