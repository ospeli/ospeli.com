// ospeli/ospeli#161, A6 Pharmacy domain lead notes 1 to 3: an estimate that would fall when the
// pharmacy's example working day is over shows no clock time; the estimate note says urgent and
// routine requests are counted together; the discharge turnaround definition says the by-ward and
// by-planned figures count requests raised at all hours (the headline counts the working day only).
// Hand-written log, numbers worked out by hand. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';

const z = (s) => `2026-11-${s}:00.000Z`;
const raised = (id, at, kind = 'discharge') => ({ type: 'pharmacy.request-raised', subject: id, at: z(at), actorRole: 'ward-nurse',
  data: { wardId: 'ward-a1', ...(kind === 'discharge' ? { bedId: `ward-a1-bed-${id.slice(-2)}`, planned: 'this-afternoon' } : {}), kind, priority: 'routine', items: 3 } });
const step = (id, s, at, data = {}, role = 'pharmacy-technician') => ({ type: `pharmacy.${s}`, subject: id, at: z(at), actorRole: role, data });

// Five past 'other' requests on ward-a1, each 60 min Raised to Ready, no hold: estimate 60 min.
function history() {
  const ev = [];
  for (const [i, d] of ['14', '15', '16', '17', '18'].entries()) {
    const id = `rx-0004${i}`;
    ev.push(raised(id, `${d}T14:00`, 'other'), step(id, 'request-started', `${d}T14:10`),
      step(id, 'request-checked', `${d}T14:40`, {}, 'pharmacist'), step(id, 'request-ready', `${d}T15:00`));
  }
  return ev;
}

async function wardRequests(now, extra) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(now) });
  await loadSyntheticHospital(core, { end: now, modules: false });
  const off = (await core.listEntities()).find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  await core.appendEvents([...history(), ...extra(off)], 'system', 'hand-written pharmacy log');
  return runCommand(core, 'ospeli_pharmacy_ward_requests', { wardId: 'ward-a1' }, { type: 'human', role: 'ward-nurse' });
}
// A UTC time that is hh:mm at the site.
const local = (day, hh, mm, off) => { const t = Date.parse(`2026-11-${day}T${hh}:${mm}:00.000Z`) - off * 60000; return new Date(t).toISOString().slice(8, 16); };

test('#161: an estimate that would fall after the working day shows no clock time, and says why', async () => {
  // Site time: raised 17:30, estimate 60 min → 18:30, after the example working day (08:00 to 18:00).
  const OFFSET = -240;
  const nowLocal = Date.parse('2026-11-20T17:40:00.000Z') - OFFSET * 60000;
  const res = await wardRequests(new Date(nowLocal).toISOString(), (off) => {
    assert.equal(off, OFFSET, 'the example site is UTC minus 4 hours');
    return [raised('rx-00050', local('20', '17', '30', off), 'other')];
  });
  const r = res.requests.find((x) => x.id === 'rx-00050');
  assert.ok(r.estimate, 'the request has an estimate object');
  assert.equal(r.estimate.minutes, 60);
  assert.equal(r.estimate.outsideWorkDay, true, 'flagged as falling outside the working day');
  assert.equal(r.estimate.readyByText, null, 'no clock time when the pharmacy\'s working day is over');
  assert.equal(r.estimate.readyBy, null);
});

test('#161: an estimate inside the working day keeps its clock time', async () => {
  const OFFSET = -240;
  const nowLocal = Date.parse('2026-11-20T13:10:00.000Z') - OFFSET * 60000;
  const res = await wardRequests(new Date(nowLocal).toISOString(), (off) => [raised('rx-00051', local('20', '13', '00', off), 'other')]);
  const r = res.requests.find((x) => x.id === 'rx-00051');
  assert.equal(r.estimate.minutes, 60);
  assert.equal(r.estimate.readyByText, '14:00');
  assert.notEqual(r.estimate.outsideWorkDay, true);
});

test('#161: the estimate note says urgent and routine requests are counted together', async () => {
  const OFFSET = -240;
  const nowLocal = Date.parse('2026-11-20T13:10:00.000Z') - OFFSET * 60000;
  const res = await wardRequests(new Date(nowLocal).toISOString(), () => []);
  assert.match(res.estimateNote, /urgent and routine/i);
});

test('#161: the turnaround definition says the by-ward figures count all hours', async () => {
  const NOW = '2026-11-20T18:00:00.000Z';
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await loadSyntheticHospital(core, { end: NOW, modules: false });
  const ov = await runCommand(core, 'ospeli_pharmacy_overview', { days: 1 }, { type: 'human', role: 'pharmacy-manager' });
  const k = ov.kpis.find((x) => x.id === 'discharge-turnaround');
  assert.match(k.definition, /all hours[^.]*by ward|by ward[^.]*all hours/i);
});
