// Site faults, 28 Dec 2026: the Data page's backup reminder card showed the word "null" on a phone
// with its own clinic set-up whose reminder had never been switched. The DOM's own replaceChildren()
// turns a null argument into the text "null" (issue #28); ui.js setKids() skips it. This reads every
// app script and refuses a replaceChildren() call with an argument that can be null, undefined or
// false (`x ? y : null`), so the word cannot come back that way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../web/app/', import.meta.url).pathname;
const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
});

// The top-level arguments of each .replaceChildren( ... ) call (strings and nesting skipped roughly:
// enough for the app's own style, where an argument is an h() call, a spread or a ternary).
function calls(src) {
  const out = [];
  for (const m of src.matchAll(/\.replaceChildren\(/g)) {
    let depth = 1; let i = m.index + m[0].length; let cur = ''; const args = [];
    for (; i < src.length && depth; i++) {
      const c = src[i];
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth--;
      if (!depth) break;
      if (c === ',' && depth === 1) { args.push(cur); cur = ''; } else cur += c;
    }
    args.push(cur);
    out.push({ line: src.slice(0, m.index).split('\n').length, args: args.map((a) => a.trim()).filter(Boolean) });
  }
  return out;
}

test('no replaceChildren() call is given an argument that can be null, undefined or false (it would show as text)', () => {
  const bad = [];
  for (const f of files(ROOT)) {
    for (const { line, args } of calls(readFileSync(f, 'utf8'))) {
      for (const a of args) if (/:\s*(null|undefined|false)$/.test(a)) bad.push(`${f.slice(ROOT.length)}:${line}: ${a.slice(0, 80)}`);
    }
  }
  assert.deepEqual(bad, [], 'use setKids() from modules/ui.js, which skips null, undefined and false');
});
