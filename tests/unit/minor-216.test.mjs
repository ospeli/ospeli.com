// ospeli/ospeli#216 (minor findings, Critic 1 Dec). Point 3: on the 1st of a month the facilities
// manager also sees the last full month (outage time and the waste log), beside the month so far.
// Point 4: the Facilities area page uses neutral words ("required", not "statutory"). Point 6:
// agents.md says what a dry run records. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveOutages, deriveWaste, outageHours, wasteMissedShare, wasteContainers } from '../../web/app/modules/facilities/logic.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// 05:40 on 1 Dec, the moment the Critic looked: the month so far is under six hours old.
const END = '2026-12-01T05:40:00.000Z';
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  return core;
}

test('#216 point 3: the overview carries the last full month beside the month so far, with numbers recomputed from the log', async () => {
  const core = await site();
  const ov = await runCommand(core, 'ospeli_facilities_overview', {}, { type: 'human', role: 'facilities-manager' });
  assert.deepEqual(validate(commandByName('ospeli_facilities_overview').output, ov), [], 'the answer matches its schema');
  assert.equal(ov.waste.month, 'Dec 2026');
  const lm = ov.lastMonth;
  assert.ok(lm, 'a lastMonth block');
  assert.equal(lm.month, 'Nov 2026');
  const off = ov.offsetMinutes || 0;
  const since = new Date(Date.UTC(2026, 10, 1) - off * 60e3).toISOString();
  const until = new Date(Date.UTC(2026, 11, 1) - off * 60e3).toISOString();
  assert.deepEqual([lm.since, lm.until], [since, until]);
  // The same helpers the month-so-far figures use, over November.
  const events = (await core.events()).filter((e) => e.type.startsWith('facilities.'));
  const hours = outageHours(deriveOutages(events), { since, until });
  assert.equal(lm.outageMinutes, hours.byUtility.reduce((n, r) => n + Math.round(r.hours * 60), 0));
  assert.equal(lm.plannedMinutes, hours.byUtility.reduce((n, r) => n + Math.round(r.plannedHours * 60), 0));
  const waste = deriveWaste(events);
  const share = wasteMissedShare(waste, { since, until });
  const cont = wasteContainers(waste, { since, until });
  assert.deepEqual([lm.waste.containers, lm.waste.missed, lm.waste.recorded], [cont.value, share.numerator, share.denominator]);
  assert.ok(lm.waste.recorded > 0, 'the example history has waste collections in November');
});

test('#216 point 4: the Facilities area page says "required", not "statutory", in its source and its built page', () => {
  const page = read('web/areas/facilities-utilities/index.html');
  const fac = JSON.parse(read('web/areas/areas.json')).find((a) => /facilities/i.test(a.slug || a.name || ''));
  for (const [name, text] of [['areas.json (Facilities)', JSON.stringify(fac)], ['the built page', page]]) {
    assert.doesNotMatch(text, /statutory/i, `${name} has no "statutory"`);
  }
  assert.match(page, /tracks required checks \(set by a regulator, insurer or owner\)/);
  assert.match(page, /Required inspection done with certificate/);
});

test('#216 point 6: agents.md says what a dry run records, a refused one included', () => {
  const md = read('web/agents.md');
  const line = md.split('\n').find((l) => /\*\*Rehearse first\.\*\*/.test(l));
  assert.ok(line, 'the rehearse line');
  assert.match(line, /dry run is recorded in the audit trail/i);
  assert.match(line, /refused/i);
  assert.match(line, /within a minute/i);
});
