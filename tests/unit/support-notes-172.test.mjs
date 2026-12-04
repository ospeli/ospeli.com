// ospeli/ospeli#172, last point (Expert panel, 23 Nov): no mapping was written for linen or meals.
// Candidates named by the panel from general knowledge: FHIR SupplyRequest and SupplyDelivery for a
// linen top-up. Meals have no clean operational resource; NutritionOrder is for one patient and must
// not be used. The FHIR pages were not opened, so every row stays "not yet mapped" for a person to
// check. The note lives in docs/modules/support.md, not under web/ (#207 rule). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const f = new URL('../../docs/modules/support.md', import.meta.url);
const read = () => { assert.ok(existsSync(f), 'docs/modules/support.md exists'); return readFileSync(f, 'utf8'); };
// The linen and meals part of the note: from its heading to the next "## " heading that is not inside it.
const part = () => {
  const t = read();
  const i = t.search(/^## Linen and meals/m);
  assert.ok(i >= 0, 'the note has a "## Linen and meals" section');
  const rest = t.slice(i);
  const end = rest.slice(3).search(/^## (?!#)/m);
  return end < 0 ? rest : rest.slice(0, end + 3);
};
const rows = (s) => s.split('\n').filter((l) => /^\|\s*[^-|\s]/.test(l) && !/^\|\s*Ospeli record/.test(l));

test('#172: the linen and meals note sits outside web/ and waits for a person to check it', () => {
  const s = part();
  assert.match(read(), /to be checked by a person before publishing/i);
  assert.match(s, /ospeli\/ospeli#172/);
  assert.match(s, /not opened|could not be opened/i, 'says the FHIR pages were not opened');
  assert.match(s, /general knowledge/i, 'says the candidates are named from general knowledge');
  const dir = new URL('../../web/app/modules/support/', import.meta.url);
  assert.deepEqual(readdirSync(dir).filter((n) => /\.md$/i.test(n)), [], 'no support notes under web/');
});

test('#172: a linen top-up request and its delivery name SupplyRequest and SupplyDelivery as unchecked candidates', () => {
  const r = rows(part());
  const req = r.find((l) => l.includes('`stock.requested`'));
  const iss = r.find((l) => l.includes('`stock.issued`'));
  assert.ok(req, 'a row for the top-up request (stock.requested)');
  assert.ok(iss, 'a row for the top-up issue (stock.issued)');
  assert.match(req, /`SupplyRequest`/);
  assert.match(iss, /`SupplyDelivery`/);
  for (const l of [req, iss]) assert.match(l, /not yet mapped/i, `unchecked: ${l.slice(0, 80)}`);
  assert.ok(r.some((l) => l.includes('`stock.counted`')), 'a row for the linen count');
});

test('#172: meals have no clean operational resource and NutritionOrder, being per patient, must not be used', () => {
  const s = part();
  const meal = rows(s).find((l) => l.includes('`support.meals-recorded`'));
  assert.ok(meal, 'a row for the meal count');
  assert.match(meal, /none/i);
  assert.match(s, /no clean operational resource/i);
  assert.match(s, /`NutritionOrder`[^\n]*(one patient|per patient)[^\n]*must not be used/i);
});

test('#172: no linen or meals row claims a checked mapping', () => {
  const s = part();
  const r = rows(s);
  assert.ok(r.length >= 4, 'a row for each linen record and the meal count');
  for (const l of r) assert.match(l, /not yet mapped|no mapping planned/i, `row says how far it is mapped: ${l.slice(0, 80)}`);
  assert.doesNotMatch(s, /\bverified\b|\bis mapped\b|\bfully mapped\b|\bcomplies with\b|designed to map to `/i);
});
