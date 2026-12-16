// Issue ospeli/ospeli#198, items 8 and 10.
// 8: "hatch" (as in "Today at the lab hatch", "hatch list") is one country's lab word. The app,
//    its agent-facing text and the site say "specimen reception" or "lab reception". "Hatched"
//    and "hatching" (the waiting pattern in bars and legends) are a drawing word and stay.
// 10: on the overview page, the "With Ospeli" lines that describe something not built today are
//    labelled with the page's own words: emergency department flow is a "Preview", step guides for
//    simple fixes are "Planned".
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

test('#198 item 10: overview "With Ospeli" lines for things not built today are labelled', () => {
  const page = readFileSync(join(WEB, 'overview.html'), 'utf8');
  const then = [...page.matchAll(/<p class="then"><span class="lbl">With Ospeli<\/span>(.*?)<\/p>/g)].map((m) => m[1]);
  const ed = then.find((t) => /triage, decision and bed/.test(t));
  assert.ok(ed, 'the emergency department line is there');
  assert.match(ed, /^Preview: /, 'emergency department flow is a preview');
  const fix = then.find((t) => /QR code/.test(t));
  assert.ok(fix, 'the fault report line is there');
  assert.match(fix, /Planned: a step guide for simple fixes/, 'step guides are planned');
  assert.doesNotMatch(fix.split('Planned:')[0], /step guide/, 'the built part does not name step guides');
});

// Left over from item 10 (fix crew, 28 Nov): the demo page's maintenance card said "follow a step
// guide for simple fixes" as if built, while the overview says step guides are planned. Same words both places.
test('#198 item 10: the demo page does not present step guides for simple fixes as built', () => {
  const page = readFileSync(join(WEB, 'demo/index.html'), 'utf8');
  const card = page.match(/<h2>Medical equipment and maintenance<\/h2><p>(.*?)<\/p>/);
  assert.ok(card, 'the maintenance card is there');
  const [built] = card[1].split(/Step guides for simple fixes are planned\./);
  assert.doesNotMatch(built, /step guide/i, 'the built part does not name step guides');
  assert.match(card[1], /Step guides for simple fixes are planned\./, 'step guides are said to be planned');
  assert.match(built, /QR code/, 'QR reporting (built) is still named');
});
