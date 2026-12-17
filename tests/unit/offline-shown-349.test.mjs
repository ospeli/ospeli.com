// ospeli/ospeli#349 points 3 and 4: a time that came from a tap made with no connection says so in words
// on its row ("recorded offline"), and each wait measure says how many of its waits use such a time.
// Synthetic own set-up; codes only. The marks are set as the site server sets them (core.eventMark).
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import * as measures from '../../web/app/core/clinic-measures.js';
import { monthReportData } from '../../web/app/modules/monthly-report.js';

const { clinicMeasures } = measures;

const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

async function clinic() {
  let t = Date.parse(T('07:00')); let mark = null;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  core.eventMark = () => mark;
  const desk = as('clinic-receptionist');
  const sid = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const at = (hhmm, m = null) => { t = Date.parse(T(hhmm)); mark = m; };
  const row = async (id) => (await desk('ospeli_clinics_queue', { limit: 100 })).patients.find((p) => p.appointmentId === id);
  return { core, desk, sid, at, row };
}

test('#349 point 3: the queue row carries the mark of each step recorded offline, and an undo clears it', async () => {
  const { desk, sid, at, row } = await clinic();
  at('09:00', 'tapped'); const a = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  at('09:01'); const b = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  assert.deepEqual((await row(a)).recordedOffline, { arrived: 'tapped' });
  assert.equal((await row(b)).recordedOffline, null, 'a tap sent at once has no mark');
  at('09:10', 'time-unsure'); await desk('ospeli_slots_step', { appointmentId: a, step: 'called' });
  assert.deepEqual((await row(a)).recordedOffline, { arrived: 'tapped', called: 'time-unsure' });
  at('09:11'); await desk('ospeli_slots_step_correct', { appointmentId: a, undo: 'called', reason: 'Marked by mistake' });
  assert.deepEqual((await row(a)).recordedOffline, { arrived: 'tapped' }, 'the undone step takes its mark with it');
  at('09:12'); await desk('ospeli_slots_step', { appointmentId: a, step: 'called' });
  assert.deepEqual((await row(a)).recordedOffline, { arrived: 'tapped' }, 'called again with a connection: no mark');
});

test('#349 point 3: the wait measures count the waits that use a time recorded offline, the unsure ones apart', async () => {
  const { core, desk, sid, at } = await clinic();
  const visit = async (arr, arrMark, call, callMark) => {
    at(arr, arrMark); const id = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
    at(call, callMark); await desk('ospeli_slots_step', { appointmentId: id, step: 'called' });
  };
  await visit('09:00', null, '09:10', null);
  await visit('09:11', 'tapped', '09:20', null);
  await visit('09:21', 'tapped', '09:30', 'tapped'); // one wait, counted once
  await visit('09:31', null, '09:40', 'time-unsure');
  at('09:45', 'tapped'); await desk('ospeli_clinics_add_here', { sessionId: sid }); // still waiting: no wait yet
  at('10:00');
  const entities = await core.listEntities();
  const m = clinicMeasures(await core.events(), { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities }).both;
  assert.deepEqual([m.seen, m.offline, m.offlineUnsure], [4, 3, 1]);
  const day = await runCommand(core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
  const site = day.siteMeasures.sites.find((s) => s.seen);
  assert.deepEqual([site.offline, site.offlineUnsure], [3, 1]);
  const kpi = day.kpis.find((k) => k.id === 'clinic-wait');
  assert.deepEqual([kpi.offline, kpi.offlineUnsure], [3, 1]);
  const r = monthReportData(await core.events(), { month: '2026-11', entities, now: T('10:00') });
  assert.deepEqual([r.both.waits, r.both.offline, r.both.offlineUnsure], [4, 3, 1]);
});

test('#349 point 3: the words', () => {
  assert.equal(measures.offlineWords(1, 0, 4), '1 of 4 waits uses a time recorded offline.');
  assert.equal(measures.offlineWords(3, 0, 4), '3 of 4 waits use a time recorded offline.');
  assert.equal(measures.offlineWords(1, 0, 1), '1 of 1 wait uses a time recorded offline.');
  assert.equal(measures.offlineWords(3, 1, 4), '3 of 4 waits use a time recorded offline; for 1 the time is unsure.');
});
