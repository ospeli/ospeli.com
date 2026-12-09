"""The site server README must not say the outbox is missing (ospeli/ospeli#373).

Since #325 (the outbox) and #362 (the clinic queue and Stores use it), a change made on a linked
device with no connection is kept on that device and sent when the connection is back. The README
said "not kept for later" and listed those changes under "Not built yet"; whoever installs the
pilot laptop reads it. problems(text) names each line that says so again.
"""
import pathlib, re

README = pathlib.Path(__file__).resolve().parent.parent / "tools" / "ospeli-server" / "README.md"
NOT_KEPT = re.compile(r"not\s+kept\s+for\s+later", re.I)
OFFLINE_WORDS = re.compile(r"no connection|offline|no signal|without (a )?connection", re.I)


def problems(text=None):
    if text is None:
        if not README.exists():
            return []
        text = README.read_text(encoding="utf-8")
    out = []
    for m in NOT_KEPT.finditer(text):
        line = text.count("\n", 0, m.start()) + 1
        out.append(f'tools/ospeli-server/README.md line {line}: says changes are "not kept for later"; the outbox keeps them (#325, #362; issue #373)')
    for i, line in enumerate(text.splitlines(), 1):
        nb = re.search(r"not built yet\s*:(.*)", line, re.I)
        if nb and OFFLINE_WORDS.search(nb.group(1)):
            out.append(f'tools/ospeli-server/README.md line {i}: lists changes made with no connection under "Not built yet"; the outbox is built (#325, #362; issue #373)')
    return out
