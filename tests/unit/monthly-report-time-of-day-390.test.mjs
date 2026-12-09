// The monthly report (P19, ospeli/ospeli#356) reads before and after with the dated walk chart's own
// verdict (result-run.js runWords), so the time-of-day line (ospeli/ospeli#390) reaches it too:
// Example Polyclinic's month with its walks moved to mornings before the mark and afternoons after
// it says "Before and after were walked at different times of day"; the month as seeded does not
// unless its walks really split. Synthetic only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { monthReportData } from '../../web/app/modules/monthly-report.js';
import { runChart, runWords } from '../../web/app/modules/result-run.js';

const END = '2026-12-08T14:20:00Z';
const LINE = 'Before and after were walked at different times of day';
// A walk record moved to the same date at the given local hour (its steps keep their own durations).
const atHour = (r, hour) => { const d = new Date(r.startedAt); d.setHours(hour, 5, 0, 0); return { ...r, startedAt: d.toISOString() }; };

test('the monthly report uses the chart\'s verdict: mornings before, afternoons after adds the time-of-day line', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  const [events, entities, meta] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  const marked = meta.maps.filter((m) => Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0);
  assert.ok(marked.length >= 1, 'the example month has a marked change');
  const maps = meta.maps.map((m) => (!marked.includes(m) ? m
    : { ...m, walks: m.walks.map((r, i) => atHour(r, i < m.changeAfterWalk ? 9 : 15)) }));
  let read = 0;
  for (const month of ['2026-11', '2026-12']) {
    const r = monthReportData(events, { month, entities, maps, now: END });
    for (const b of r.beforeAfter.filter((x) => x.before.walks && x.after.walks)) {
      read += 1;
      assert.ok(b.verdictWords.includes(`${LINE}: the walks before the mark in the morning, the walks after it in the afternoon.`), b.verdictWords);
    }
  }
  assert.ok(read >= 1, 'at least one before-and-after was read');
  // The same words as the chart's own function for the same walks.
  const pts = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ at: new Date(2026, 10, 2 + i, i < 6 ? 9 : 15).toISOString(), sec: 1800 }));
  assert.ok(runWords(runChart(pts, new Date(2026, 10, 8).toISOString())).includes(LINE));
});
