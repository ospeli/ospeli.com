// Security and audit run, 30 Nov 2026 (ospeli/ospeli#207): module notes marked "To be checked by a
// person before publishing" sat under web/, so they went out with the site. Such notes live in
// docs/modules/ until a person has checked them. This test fails if any file under web/ carries
// that mark, and checks the diagnostics and pharmacy notes are in docs/modules/. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MARK = /checked by a person before publishing/i;
const TEXT = /\.(?:md|html?|js|mjs|json|txt|css|xml|webmanifest)$/i;

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

test('no "to be checked by a person before publishing" note sits under web/ (it would go out with the site)', () => {
  const files = walk(join(ROOT, 'web'));
  assert.ok(files.length > 50, 'walked the site folder');
  const hits = files.filter((f) => TEXT.test(f) && MARK.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits.map((f) => f.slice(ROOT.length)), [], 'unchecked notes under web/');
});

test('the diagnostics and pharmacy notes are in docs/modules/, still marked for a person to check', () => {
  for (const m of ['diagnostics', 'pharmacy']) {
    const f = join(ROOT, 'docs', 'modules', `${m}.md`);
    assert.ok(existsSync(f), `docs/modules/${m}.md exists`);
    assert.match(readFileSync(f, 'utf8'), MARK);
  }
});
