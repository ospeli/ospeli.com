// Issue ospeli/ospeli#198, items 8 and 10.
// 8: "hatch" (as in "Today at the lab hatch", "hatch list") is one country's lab word. The app,
//    its agent-facing text and the site say "specimen reception" or "lab reception". "Hatched"
//    and "hatching" (the waiting pattern in bars and legends) are a drawing word and stay.
// 10: lines that describe something not built today are labelled: emergency department flow is a
//    "Preview", step guides for simple fixes are "Planned".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../../web/', import.meta.url));
const TEXT = /\.(html|js|mjs|css|json|md|txt|svg|webmanifest)$/;
const HATCH = /\bhatch(?!ed\b|ing\b)/i;

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : TEXT.test(n) ? [p] : [];
  });
}

test('#198 item 8: no file under web/ uses the lab word "hatch"', () => {
  const found = [];
  for (const f of files(WEB)) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (HATCH.test(line)) found.push(`${f.slice(WEB.length)}:${i + 1}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(found, []);
});

test('#198 item 8: the diagnostics manager view says "Today at specimen reception"', () => {
  const view = readFileSync(join(WEB, 'app/modules/diagnostics/view.js'), 'utf8');
  assert.match(view, /'Today at specimen reception'/);
});

// The overview and the demo hub are redirects since 25 Dec 2026; the module pages say it now, in two
// lists: "Works today" and "Planned, not built yet".
test('#198 item 10: module pages keep things not built today out of "Works today"', () => {
  const page = (slug) => readFileSync(join(WEB, `areas/${slug}/index.html`), 'utf8');
  const box = (html, id) => (html.match(new RegExp(`<h2 id="${id}">[\\s\\S]*?</section>`)) || [''])[0];
  const ed = page('emergency-department-flow');
  assert.match(ed, /<span class="st preview">Preview<\/span>/, 'emergency department flow is a preview');
  assert.equal(box(ed, 'works'), '', 'a preview has nothing that works today');
  assert.match(ed, /Not built yet\./);
  const fix = page('medical-equipment');
  assert.doesNotMatch(box(fix, 'works'), /step (by step )?guide/i, 'the built part does not name step guides');
  assert.match(box(fix, 'plan'), /guides for simple fixes/i, 'step guides are said to be planned');
  assert.match(box(fix, 'works'), /link that opens its fault form/, 'reporting from the item (built) is named');
});
