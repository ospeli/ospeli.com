"""One status per area on every public page (ospeli/ospeli#315).

The source is scripts/build_areas.py: BUILT (in the app today) and IN_REVIEW (in the app, no "built"
verdict yet; docs/MODULE-STATUS.md in the planning repo is where verdicts are recorded), shown to
people as "In the app" and "Early version"; everything else is a "Preview". This file checks that the
Modules list, every module page, index.html, llms.txt and agents.md say the same,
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
    """A sentence 'In the app today: <built> ... early versions of <in review>, still being checked' names each
    module once, under its true status."""
    out = []
    m = re.search(r"In the app today[^:]*:(.*?)(?:with|and) early versions of (.*?),? still being checked", text, re.S)
    if not m:
        return [f"{where}: no sentence of the form \"In the app today: ... early versions of ... still being checked\" (#315)"]
    built, review = names_in(m.group(1)), names_in(m.group(2))
    want_built = set(ba.BUILT) - set(ba.IN_REVIEW)
    if review != set(ba.IN_REVIEW):
        out.append(f"{where}: names {sorted(review)} as early versions; build_areas.py IN_REVIEW is {sorted(ba.IN_REVIEW)} (#315)")
    if built != want_built:
        out.append(f"{where}: names {sorted(built)} as in the app and not an early version; build_areas.py says {sorted(want_built)} (#315)")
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
    for f in ("index.html", "privacy/index.html", "llms.txt", "agents.md"):
        src = (WEB / f).read_text(encoding="utf-8")
        for r in sorted(set(re.findall(r"app/#/([a-z-]+)", src))):
            if r in ("today", "me", "more", "settings", "journey", "kpis", "now"):
                continue
            if r not in routes or routes[r] not in built:
                out.append(f"{f}: links app/#/{r}, which is not an area in BUILT (#315)")
    # 3. Every module in the app, early versions too, opens in the app from its page.
    for i in built:
        live = ba.LIVE.get(i)
        if not live or live[1] != f"../../app/#/{route_of(i)}":
            out.append(f"build_areas.py LIVE: {i} is in the app but its button opens {live and live[1]}, not ../../app/#/{route_of(i)} (#315)")
    # 4. Generated area pages carry the status word build_areas.py gives (run build_areas.py if not).
    import json
    for a in json.loads(ba.DATA.read_text(encoding="utf-8")):
        page = ba.OUT / a["slug"] / "index.html"
        if page.exists():
            tag = re.search(r'<span class="st[^"]*">([^<]+)</span>\s*<h1>', page.read_text(encoding="utf-8"))
            if not tag or tag.group(1) != ba.status_word(a):
                out.append(f"areas/{a['slug']}/: says {tag and tag.group(1)}; build_areas.py says {ba.status_word(a)}; run python3 scripts/build_areas.py (#315)")
    # 5. The Modules list: three groups, and every module in the one that is its status.
    idx = (ba.OUT / "index.html").read_text(encoding="utf-8")
    listed = {}
    for word, group in re.findall(r'<section class="group[^"]*"[^>]*data-status="([^"]+)".*?>(.*?)</section>', idx, re.S):
        if word not in ba.STATUS:
            out.append(f"areas/index.html: a group has the status \"{word}\"; the three words are {list(ba.STATUS)} (#315)")
        for slug in re.findall(r'<li><a href="([a-z0-9-]+)/">', group):
            listed.setdefault(slug, []).append(word)
    for a in json.loads(ba.DATA.read_text(encoding="utf-8")):
        if listed.get(a["slug"]) != [ba.status_word(a)]:
            out.append(f"areas/index.html: {a['id']} is listed as {listed.get(a['slug'])}; build_areas.py says {ba.status_word(a)}, once (#315)")
    # 6. Sentences that list the modules, and the counts in words.
    desc = re.search(r'"description":"(Open-core[^"]*)"', (WEB / "index.html").read_text(encoding="utf-8"))
    out += sentence_problems("index.html description", desc.group(1) if desc else "")
    for f in ("llms.txt", "agents.md"):
        out += sentence_problems(f, (WEB / f).read_text(encoding="utf-8").split("\n\n", 2)[1] if f == "llms.txt" else (WEB / f).read_text(encoding="utf-8"))
    want = f"Modules in the app ({NUM[len(review)]} of them early versions)"
    if want not in (WEB / "llms.txt").read_text(encoding="utf-8"):
        out.append(f"llms.txt: the app link must say \"{want}\" (#315)")
    # 7. The planning repo's MODULE-STATUS.md, when it sits beside this repo: a "built" verdict is
    #    in the app, not an early version; a module still building is never more than an early version.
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
                out.append(f"MODULE-STATUS.md has no built verdict for {i} (\"{state[:50]}\"); it must be in IN_REVIEW, an early version (#315)")
    return out


if __name__ == "__main__":
    p = problems()
    for x in p:
        print("FAIL", x)
    print(f"public status: {len(p)} problems")
    sys.exit(1 if p else 0)
