"""Service worker cache name: the offline cache VERSION in web/app/sw.js is worked out from the
precached files themselves, so no person ever picks a number (Lane A, 17 Dec 2026).

VERSION is 'ospeli-app-' plus a digest of the precached files (their names and bytes). A device
moves to a new release exactly when a precached file or the precache list changes, and never
otherwise. check.py fails when VERSION is not the one the files give; to fix it, run
  python3 scripts/check.py --stamp-cache
which writes the right VERSION into web/app/sw.js. It cannot be used to silence the check: the
VERSION it writes is the files' own digest. The deploy copy (scripts/build-dist.mjs) writes the
digest of the files it ships into dist/app/sw.js in the same way.

After a merge, a conflict on the VERSION line needs no choice: take either side, or leave the
conflict in place, and run --stamp-cache. A conflict hunk that holds nothing but VERSION lines is
settled by it; any other conflict is left for a person. The old scripts/sw-cache-stamp.json is no
longer used; --stamp-cache removes it if a merge brings it back.
An empty or unreadable PRECACHE list is an error, never a pass."""
import hashlib, json, re

ENTRY = re.compile(r"""'[^'\\\n]*'|"[^"\\\n]*\"""")

def read_sw(app):
    """Return (version, files, problems) for app/sw.js."""
    src = (app / "sw.js").read_text(encoding="utf-8")
    problems = []
    v = re.search(r"const VERSION\s*=\s*'([^']+)'", src)
    if not v:
        problems.append("app/sw.js: const VERSION not found")
    m = re.search(r"const PRECACHE\s*=\s*\[(.*?)\]\s*;", src, re.S)
    files = []
    if not m:
        problems.append("app/sw.js: PRECACHE list not found or not understood (expected const PRECACHE = [ ... ];)")
    else:
        body = re.sub(r"/\*.*?\*/", "", m.group(1), flags=re.S)
        body = re.sub(r"//[^\n]*", "", body)
        for token in (t.strip() for t in body.split(",")):
            if not token:
                continue
            if ENTRY.fullmatch(token):
                files.append(token[1:-1])
            else:
                problems.append(f"app/sw.js: PRECACHE entry not understood: {token[:60]} (use plain quoted paths)")
        if not files:
            problems.append("app/sw.js: PRECACHE list is empty, so nothing would work offline")
    return (v.group(1) if v else None), files, problems

def _bytes(target):
    data = target.read_bytes()
    # Text files: ignore line endings, so a Windows checkout with autocrlf gives the same digest.
    return data if b"\0" in data else data.replace(b"\r\n", b"\n")

def digest(app, files):
    h = hashlib.sha256()
    for ref in sorted(set(files)):
        target = app / ref
        if ref.endswith("/"):
            target = target / "index.html"
        h.update(ref.encode() + b"\0")
        h.update(_bytes(target) if target.exists() else b"<missing>")
        h.update(b"\0")
    return h.hexdigest()[:16]

PREFIX = "ospeli-app-"

def current(app):
    version, files, problems = read_sw(app)
    return {"version": version, "digest": digest(app, files)}, problems

def expected(app):
    """(VERSION the precached files give, problems)."""
    now, problems = current(app)
    return PREFIX + now["digest"], problems

# A merge-conflict hunk whose every side is a VERSION line (diff3 base section allowed).
_V = r"[ \t]*const VERSION\s*=\s*'[^'\n]*';[ \t]*\r?\n"
VERSION_CONFLICT = re.compile(
    r"^<{7}(?: [^\n]*)?\r?\n(?:" + _V + r")+"
    r"(?:\|{7}(?: [^\n]*)?\r?\n(?:" + _V + r")*)?"
    r"={7}\r?\n(?:" + _V + r")+"
    r">{7}(?: [^\n]*)?\r?\n", re.M)

def write_stamp(app, legacy=None):
    """Write the VERSION the precached files give into app/sw.js, settling a merge conflict that holds
    nothing but VERSION lines, and remove the old stamp file if there is one. Returns the reasons it
    refused (empty when written); on a refusal sw.js is left as it was."""
    sw = app / "sw.js"
    src = sw.read_text(encoding="utf-8")
    text = VERSION_CONFLICT.sub("const VERSION = 'pending';\n", src)
    if text != src:
        sw.write_text(text, encoding="utf-8")
    version, problems = expected(app)
    if problems:
        if text != src:
            sw.write_text(src, encoding="utf-8")
        return problems + ["app/sw.js: VERSION not written: fix app/sw.js first"]
    new = re.sub(r"const VERSION\s*=\s*'[^']*'", f"const VERSION = '{version}'", text, count=1)
    if new != src:
        sw.write_text(new, encoding="utf-8")
    if legacy is not None and legacy.exists():
        legacy.unlink()
    return []

def stamp_errors(app, legacy=None):
    version, problems = expected(app)
    if problems:
        return problems
    out = []
    now = read_sw(app)[0]
    if now != version:
        out.append(f"app/sw.js: VERSION is {now} but the precached files give {version}; "
                   f"run python3 scripts/check.py --stamp-cache (it works the VERSION out; pick no number)")
    if legacy is not None and legacy.exists():
        out.append(f"{legacy.name} is no longer used (the cache name comes from the files): "
                   f"run python3 scripts/check.py --stamp-cache, which removes it, and commit the removal")
    return out


def conflict_markers(app):
    """Files under app/ holding a merge-conflict marker line (lane A, 6 Dec 2026: a merge left
    '<<<<<<< HEAD' in sw.js and the app would not install offline). One problem per file."""
    import pathlib
    mark = re.compile(r"^(<{7} |>{7} |={7}$)", re.M)
    out = []
    for f in sorted(pathlib.Path(app).rglob("*")):
        if not f.is_file() or f.suffix not in (".js", ".mjs", ".css", ".html", ".json", ".webmanifest"):
            continue
        text = f.read_text(encoding="utf-8", errors="replace")
        m = mark.search(text)
        if m:
            line = text.count("\n", 0, m.start()) + 1
            out.append(f"app/{f.relative_to(app).as_posix()}: merge-conflict marker at line {line}")
    return out
