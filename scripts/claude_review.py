#!/usr/bin/env python3
"""Independent rules review of a branch, paid from the founder's monthly API credit.

Two layers, strongest first:
  1. Deterministic checks (always run, no key needed): banned names in added lines,
     deleted test files, and assertions removed from test files.
  2. A Claude review of the capped diff against docs/RULES.md (only when ANTHROPIC_API_KEY is set).

Writes a verdict to $GITHUB_STEP_SUMMARY and review.json, and exits 0.
The workflow turns the verdict into a commit status "claude-review" (success = PASS,
failure = CONCERNS) that the merge run treats as a hold.

Usage: python scripts/claude_review.py [--base origin/main] [--repo DIR] [--rules FILE] [--dry-run]

Security (issue #417, 7 Dec 2026): the workflow runs ONLY by dispatch from main, so the workflow
file, this script and docs/RULES.md always come from main. The branch is checked out separately
(--repo) and only read with git; none of its code runs. A branch that changes any review file is
flagged for a lead read. Banned real names come only from the repository secret BANNED_NAMES
(comma-separated); none are written in this public file.
"""
import json
import os
import re
import subprocess
import sys
import urllib.request

MODEL = os.environ.get("REVIEW_MODEL", "claude-sonnet-5-5")
MAX_DIFF_CHARS = int(os.environ.get("REVIEW_MAX_DIFF_CHARS", "60000"))
MAX_TOKENS = 1500
# Review files: a branch that changes them can change its own review, so it needs a lead read.
REVIEW_FILES = (".github/", "scripts/claude_review.py", "docs/RULES.md")
# Banned real names come from the BANNED_NAMES secret only (comma-separated, any case).
BANNED = [n.strip().lower() for n in os.environ.get("BANNED_NAMES", "").split(",") if n.strip()]
REPO = "."
WORD = re.compile(r"[a-z0-9]+")


def banned_hits(text):
    words = " " + " ".join(WORD.findall(text.lower().replace("'", "").replace("\u2019", ""))) + " "
    for name in BANNED:
        key = " " + " ".join(WORD.findall(name.replace("'", "").replace("\u2019", ""))) + " "
        if key.strip() and key in words:
            return True
    return False
TEST_PATH = re.compile(r"(^|/)(tests?|e2e|__tests__)/|\.(test|spec)\.(m?js|py)$")
ASSERT = re.compile(r"\b(expect\(|assert[\w.]*\(|t\.(is|ok|deepEqual|equal|true|false|throws)\b)")


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True, cwd=REPO).stdout


def deterministic(base):
    findings = []
    diff = git("diff", "--unified=0", f"{base}...HEAD")
    current = None
    removed_asserts, added_asserts = {}, {}
    for line in diff.splitlines():
        if line.startswith("+++ b/"):
            current = line[6:]
            continue
        if line.startswith("+++ /dev/null"):
            current = None
            continue
        if line.startswith("+") and not line.startswith("+++"):
            if banned_hits(line[1:]):
                findings.append(f"A banned real name was added in {current} (line not printed)")
            if current and TEST_PATH.search(current) and ASSERT.search(line):
                added_asserts[current] = added_asserts.get(current, 0) + 1
        elif line.startswith("-") and not line.startswith("---"):
            if current and TEST_PATH.search(current) and ASSERT.search(line):
                removed_asserts[current] = removed_asserts.get(current, 0) + 1
    for f, n in removed_asserts.items():
        if n > added_asserts.get(f, 0):
            findings.append(f"{f}: {n} assertion line(s) removed, {added_asserts.get(f, 0)} added (tests may be weakened)")
    for line in git("diff", "--name-status", f"{base}...HEAD").splitlines():
        status, *paths = line.split("\t")
        if any(p.startswith(REVIEW_FILES) for p in paths):
            findings.append(f"Review file changed: {paths[-1]} (needs a lead read; the branch could change its own review)")
        if status.startswith("D") and TEST_PATH.search(paths[0]):
            findings.append(f"Test file deleted: {paths[0]}")
    return findings


def claude(base, rules):
    stat = git("diff", "--stat", f"{base}...HEAD")
    log = git("log", "--format=%s", f"{base}..HEAD")[:3000]
    diff = git("diff", f"{base}...HEAD")
    whole = len(diff)
    truncated = whole > MAX_DIFF_CHARS
    diff = diff[:MAX_DIFF_CHARS]
    prompt = f"""You are an independent reviewer for Ospeli, an offline-first healthcare OPERATIONS web app.
You did not write this change. Judge it only against these ground rules and checks:

GROUND RULES:
{rules}

ALSO CHECK:
- No clinical decision features (no diagnosis, dosing, triage scoring, treatment advice).
- Every AI or agent feature keeps an off switch; agents propose, a person decides.
- No real hospital, employer, staff or patient names; example data is fictional.
- Tests are not weakened (assertions loosened, skipped, deleted) to make the change pass.
- The change matches what its commit messages say it does.

COMMIT MESSAGES:
{log}

FILES CHANGED:
{stat}

DIFF{' (truncated)' if truncated else ''}:
{diff}

Reply with JSON only: {{"verdict": "PASS" or "CONCERNS", "concerns": [{{"file": "...", "line": "...", "rule": "...", "why": "one plain sentence"}}], "summary": "one plain sentence"}}.
Use CONCERNS only for a real breach of a rule above, not for style."""
    body = json.dumps({"model": MODEL, "max_tokens": MAX_TOKENS,
                       "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body, headers={
        "x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01",
        "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = json.load(r)
    text = "".join(b.get("text", "") for b in data.get("content", []))
    m = re.search(r"\{.*\}", text, re.S)
    out = json.loads(m.group(0)) if m else {"verdict": "CONCERNS", "concerns": [], "summary": "Reviewer reply could not be read: " + text[:200]}
    out["usage"] = data.get("usage", {})
    out["truncated"] = truncated
    out["diff_chars"] = whole
    out["read_chars"] = len(diff)
    return out


def main():
    base = "origin/main"
    if "--base" in sys.argv:
        base = sys.argv[sys.argv.index("--base") + 1]
    dry = "--dry-run" in sys.argv
    global REPO
    if "--repo" in sys.argv:
        REPO = sys.argv[sys.argv.index("--repo") + 1]
    rules_path = sys.argv[sys.argv.index("--rules") + 1] if "--rules" in sys.argv else "docs/RULES.md"
    rules = open(rules_path, encoding="utf-8").read()
    det = deterministic(base)
    result = {"verdict": "PASS", "deterministic": det, "claude": None}
    if det:
        result["verdict"] = "CONCERNS"
    if os.environ.get("ANTHROPIC_API_KEY") and not dry:
        try:
            c = claude(base, rules)
            result["claude"] = c
            if c.get("verdict") != "PASS":
                result["verdict"] = "CONCERNS"
        except Exception as e:  # a failed review is not a pass
            result["claude"] = {"verdict": "ERROR", "summary": str(e)[:300]}
            result["verdict"] = "CONCERNS"
    else:
        result["claude"] = {"verdict": "SKIPPED", "summary": "No API key set (or dry run); deterministic checks only."}
    lines = [f"## Claude branch review: {result['verdict']}", ""]
    lines += [f"- Deterministic: {d}" for d in det] or ["- Deterministic checks: clean"]
    if not BANNED:
        lines.append("- Banned-name check: off (repository secret BANNED_NAMES not set)")
    c = result["claude"] or {}
    lines.append(f"- Claude ({MODEL}): {c.get('verdict')} — {c.get('summary', '')}")
    # A verdict on part of a change is said as that (security read, 7 Dec): the model saw only the
    # first MAX_DIFF_CHARS characters; the deterministic checks above read all of it.
    result["note"] = ""
    if c.get("truncated"):
        pct = max(1, round(100 * c.get("read_chars", 0) / max(1, c.get("diff_chars", 1))))
        result["note"] = f"model read the first {pct}% of the change"
        lines.append(f"- Not the whole change: the model read the first {c.get('read_chars')} of {c.get('diff_chars')} characters ({pct}%). The rest was checked only by the deterministic checks.")
    for x in c.get("concerns", []) or []:
        lines.append(f"  - {x.get('file')} {x.get('line', '')}: [{x.get('rule')}] {x.get('why')}")
    text = "\n".join(lines)
    print(text)
    with open("review.json", "w") as f:
        json.dump(result, f, indent=2)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(text + "\n")


if __name__ == "__main__":
    main()
