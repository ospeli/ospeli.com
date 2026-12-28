// Issue #144, first arrival (panel night list, 28 Dec, item 3; settled: the headline is unchanged). A clinic
// counted as starting late whose first patient had not arrived by the planned start is not the clinic's
// lateness alone. Beside "Late clinic starts", the measures now say "N with nobody waiting at the start"
// (firstCalledVsStart's nobodyHereAtStart): in P18 (clinicMeasures, Clinic day) and the owner's CSV. The
// monthly report shows no late-start figure (#371), so it has none to add to. With late starts off at the
// site, nothing about them is given. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';
import { clinicMeasures, measureWords } from '../../web/app/core/clinic-measures.js';
import { ownerExport } from '../../web/app/core/owner-export.js';

const OFFSET = -240;
const MIN = 60e3;
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'booking-clerk') => ({ type, subject, actorRole, at: atIso, data });
const MON = '2026-11-09';
const NOW = at('2026-11-10', '10:00');

// Three clinics on Mon 9 Nov at 09:00 (the example margin is 10 minutes):
//   ses-00001 late, somebody waiting: arrived 08:50, first call 09:20
//   ses-00002 late, nobody waiting at the start: first arrival 09:25, first call 09:30
//   ses-00003 on time: arrived 08:55, called 09:05
function log() {
  const E = [];
  let n = 0;
  for (const [sid, service, arrived, called] of [['ses-00001', 'eye', '08:50', '09:20'], ['ses-00002', 'diabetes', '09:25', '09:30'], ['ses-00003', 'antenatal', '08:55', '09:05']]) {
    E.push(ev('session.planned', sid, '2026-11-01T12:00:00.000Z', { sessionType: 'clinic', service, placeId: 'dept-outpatients', date: MON, start: '09:00', minutes: 60, slotMinutes: 20, slotTypes: ['new'], runByRole: 'clinic-nurse', released: true }, 'outpatient-manager'));
    const c = `pc-${String(++n).padStart(5, '0')}`; const a = `apt-${String(n).padStart(5, '0')}`;
    E.push(ev('code.opened', c, '2026-11-02T12:00:00.000Z', { kind: 'outpatient-referral', service, source: 'referral', placeId: 'dept-outpatients' }));
    E.push(ev('appointment.booked', a, '2026-11-03T12:00:00.000Z', { sessionId: sid, sessionType: 'clinic', slotTime: '09:00', code: c, slotType: 'new', bookedFrom: 'referral' }));
    E.push(ev('appointment.arrived', a, at(MON, arrived), null, 'clinic-receptionist'), ev('appointment.called', a, at(MON, called), null, 'clinic-nurse'));
  }
  return E;
}
const csvSection = (text, name) => {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const i = lines.indexOf(name);
  const header = lines[i + 1].split(',');
  const rows = [];
  for (let j = i + 2; j < lines.length && lines[j] !== ''; j++) rows.push(Object.fromEntries(lines[j].split(',').map((v, k) => [header[k], v])));
  return { header, rows };
};

test('#144 first arrival: of the late starts, those with nobody waiting at the start; the late-start figure itself unchanged', () => {
  const m = clinicMeasures(log(), { from: at(MON, '00:00'), to: NOW, offsetMinutes: OFFSET });
  assert.deepEqual([m.both.lateStarts, m.both.lateStartsNobodyHere], [2, 1]);
  assert.equal(m.both.sessions, 3);
  const off = clinicMeasures(log(), { from: at(MON, '00:00'), to: NOW, offsetMinutes: OFFSET, lateStarts: false }).both;
  assert.ok(!('lateStartsNobodyHere' in off) && !('lateStarts' in off), '#371 off: nothing about late starts');
  assert.ok(!('lateStartsNobodyHere' in measureWords(off)));
  assert.equal(measureWords(m.both).lateStartsNobodyHere, '1');
  assert.equal(clinicMeasures([], { lateStarts: true }).both.lateStartsNobodyHere, 0, 'an empty day: 0, not missing');
});

test('#144 first arrival: Clinic day (P18) and the owner\'s CSV carry it beside the late starts; off at the site, neither does', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await loadSyntheticHospital(core, { end: '2026-11-06T18:00:00.000Z', modules: false });
  await core.appendEvents(log(), 'system', 'hand-built clinic day');
  const me = { type: 'human', role: 'outpatient-manager' };
  const s = await runCommand(core, 'ospeli_clinics_day_summary', { date: MON }, me);
  const site = s.siteMeasures.sites.find((x) => x.lateStarts > 0);
  assert.deepEqual([site.lateStarts, site.lateStartsNobodyHere], [2, 1]);
  const [events, entities] = [await core.events(), await core.listEntities()];
  const on = ownerExport({ events, entities, now: NOW, month: '2026-11', lateStarts: true });
  const cm = csvSection(on.text, 'Clinic measures');
  assert.equal(cm.header.at(-1), 'Late starts with nobody waiting at the start', 'at the row\'s end, so earlier columns keep their place');
  const row = cm.rows.find((r) => r['Late clinic starts'] === '2');
  assert.equal(row['Late starts with nobody waiting at the start'], '1');
  const wk = csvSection(on.text, 'Clinic measures by week');
  assert.equal(wk.header.at(-1), 'Late starts with nobody waiting at the start');
  assert.ok(wk.rows.some((r) => r['Late clinic starts'] === '2' && r['Late starts with nobody waiting at the start'] === '1'), 'the week of the clinics');
  const off = ownerExport({ events, entities, now: NOW, month: '2026-11', lateStarts: false });
  assert.doesNotMatch(off.text, /nobody waiting at the start/);
});
