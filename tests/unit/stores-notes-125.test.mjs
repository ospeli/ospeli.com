// ospeli/ospeli#125, the items left after item 2 (merged 27 Nov).
// 1: the stores module notes write down how stock records and each stores measure relate to a
//    standard. Nothing could be checked against the FHIR or GS1 pages when they were written, so each
//    line says "not yet mapped" and the notes are marked for a person to check before publishing.
//    They live outside web/ (ospeli/ospeli#207, security run of 30 Nov: notes under web/ go out with the site).
// 4: the level-check rule's basis line says it does not allow for uneven use or late deliveries.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { KPIS } from '../../web/app/modules/stores/commands.js';
import { GUIDE_RULES } from '../../web/app/modules/stores/logic.js';

const NOTES = new URL('../../docs/modules/stores.md', import.meta.url);
const read = () => { assert.ok(existsSync(NOTES), 'docs/modules/stores.md exists'); return readFileSync(NOTES, 'utf8'); };

test('#125 item 1: stores notes sit outside web/ and are marked for a person to check', () => {
  const t = read();
  assert.match(t, /to be checked by a person before publishing/i);
  assert.ok(!existsSync(new URL('../../web/app/modules/stores/README.md', import.meta.url)), 'no stores notes under web/');
});

test('#125 item 1: every stock record and every stores measure has a line; unchecked lines say "not yet mapped"', () => {
  const t = read();
  for (const k of KPIS) assert.ok(t.includes(`\`${k.id}\``), `names the measure ${k.id}`);
  for (const s of ['InventoryItem', 'SupplyRequest', 'SupplyDelivery', 'GS1']) assert.ok(t.includes(s), `names the candidate ${s}`);
  const rows = t.split('\n').filter((l) => /^\|\s*`/.test(l));
  assert.ok(rows.length >= KPIS.length + 4, 'a table row for each record and each measure');
  for (const r of rows) assert.match(r, /not yet mapped|Ospeli's definition/i, `row says how far it is mapped: ${r.slice(0, 80)}`);
  assert.match(t, /FHIR[^.]*planned, not built/i, 'says FHIR export is planned, not built');
  assert.doesNotMatch(t, /\bcomplies with\b|\bcertified\b(?! against)/i, 'claims no compliance');
});

test('#125 item 4: the level-check basis says it does not allow for uneven use or late deliveries', () => {
  const basis = GUIDE_RULES.find((r) => r.id === 'level-check').basis;
  assert.match(basis, /does not allow for uneven use or late deliveries/);
  assert.match(basis, /^Example setting, not a standard/);
});
