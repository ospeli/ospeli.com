// ospeli/ospeli#490 items 1, 2 and 4: the wait to be seen is counted from the Arrived tap, so a late tap
// hides a long wait. The measure says so where the number is, and counts the suspect rows: waits under
// 1 minute (Arrived and Called in within 60 seconds), a clinic count only, never per person. The agent's
// clinic-wait figure carries the same count and sentence. Synthetic phone on a clock moved by hand; codes only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicMeasures, underMinuteWords, LATE_TAP_WORDS } from '../../web/app/core/clinic-measures.js';

const DAY = '2026-11-10';
const T = (hhmm, ss = 0) => `${DAY}T${hhmm}:${String(ss).padStart(2, '0')}.000Z`;

test('#490: ten patients, three arrived and called in within 60 seconds: "3 of 10 waits were under 1 minute" on the measures and in the agent\'s clinic-wait', async () => {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const desk = as('clinic-receptionist');
  const sid = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  // Patient i arrives at 09:00 + 2i min; waits: 3 of 30 s, 50 s, 59 s, then 7 of 5 to 35 min.
  const waitsSec = [30, 50, 59, 300, 600, 900, 1200, 1500, 1800, 2100];
  const calls = [];
  for (let i = 0; i < waitsSec.length; i += 1) {
    t = Date.parse(T('09:00')) + i * 120e3;
    const a = await desk('ospeli_clinics_add_here', { sessionId: sid });
    calls.push([a.appointmentId, t + waitsSec[i] * 1e3]);
  }
  calls.sort((x, y) => x[1] - y[1]);
  for (const [id, at] of calls) { t = at; await desk('ospeli_slots_step', { appointmentId: id, step: 'called' }); }
  t = Date.parse(T('16:00'));
  const m = clinicMeasures(await core.events(), { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities: await core.listEntities() });
  assert.equal(m.both.seen, 10);
  assert.equal(m.both.underMinute, 3);
  assert.equal(underMinuteWords(m.both.underMinute, m.both.seen), '3 of 10 waits were under 1 minute.');
  assert.equal(LATE_TAP_WORDS, 'Counted from the Arrived tap. A late tap makes the wait look shorter.');
  const day = await as('outpatient-manager')('ospeli_clinics_day_summary', { date: DAY });
  const k = day.kpis.find((x) => x.id === 'clinic-wait');
  assert.equal(k.n, 10);
  assert.equal(k.underMinute, 3, 'the agent cannot quote the median without the count');
  assert.match(k.definition, /Counted from the Arrived tap\. A late tap makes the wait look shorter\./);
});
