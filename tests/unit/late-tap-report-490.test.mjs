// ospeli/ospeli#490 item 1, the rest: "Counted from the Arrived tap. A late tap makes the wait look
// shorter." is said where the wait to be seen is, on the one-page monthly report and in the owner's
// CSV notes (the clinic measures and the agent's figure carry it since lanea/late-tap-490).
// Example Polyclinic's month (P21), clock on 12 Jan 2027 (UTC-4). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { LATE_TAP_WORDS, LATE_TAP_SHORT } from '../../web/app/core/clinic-measures.js';
import { monthReportData, clinicWaitWords } from '../../web/app/modules/monthly-report.js';

const END = '2027-01-12T18:00:00Z';

async function example() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  return { events, entities, maps: maps.maps };
}

test('#490 item 1: the monthly report\'s clinic wait line ends with the Arrived-tap sentence, split or not', async () => {
  const { events, entities, maps } = await example();
  for (const m of [maps, []]) {
    const words = clinicWaitWords(monthReportData(events, { month: '2026-12', entities, maps: m, now: END }));
    assert.ok(words.startsWith('Wait to be seen at the clinic'), words);
    // The report's one A4 page takes the first sentence only (batch 20's browser run: 2026-11 went to 2 pages).
    assert.ok(words.endsWith(` ${LATE_TAP_SHORT}`), words);
    assert.ok(LATE_TAP_WORDS.startsWith(LATE_TAP_SHORT));
    assert.equal(words.split(LATE_TAP_SHORT).length, 2, 'said once');
  }
});

test('#490 item 1: the owner CSV\'s notes say the wait is counted from the Arrived tap', async () => {
  const { events, entities, maps } = await example();
  const { text } = ownerExport({ events, entities, maps, now: END, month: '2026-12' });
  const notes = text.split('\r\n\r\n')[0];
  assert.ok(notes.includes(`Wait to be seen,${LATE_TAP_WORDS}`), notes);
});
