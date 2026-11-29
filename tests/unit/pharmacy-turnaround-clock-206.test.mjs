// Expert panel, 29 Nov (ospeli/ospeli#206 item 3): the discharge medicines headline is clock time,
// Raised to Ready, nothing taken out: what the ward and patient waited. Beside it, "of which on
// hold", split waiting for the ward and stock or supply; the working time (hold taken out) stays as
// a second line; the ward's estimate still uses working time plus this request's own hold.
// Hand-written log, numbers worked out by hand. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { deriveRequests, dischargeTurnaround, estimateFor } from '../../web/app/modules/pharmacy/logic.js';

const OFF = -240; // local time is UTC minus 4 hours
const NOW = '2026-11-20T18:00:00.000Z';
const SINCE = '2026-11-19T18:00:00.000Z';
const z = (s) => `2026-11-${s}:00.000Z`;
const raised = (id, at) => ({ type: 'pharmacy.request-raised', subject: id, at: z(at), actorRole: 'ward-nurse', data: { wardId: 'ward-a1', bedId: `ward-a1-bed-${id.slice(-2)}`, kind: 'discharge', priority: 'routine', planned: 'this-afternoon', items: 3 } });
const step = (id, s, at, data = {}, role = 'pharmacy-technician') => ({ type: `pharmacy.${s}`, subject: id, at: z(at), actorRole: role, data });

// All raised 09:00 local (inside the example working day).
const LOG = [
  // P: no hold. Clock 60, working 60.
  raised('rx-00011', '20T13:00'), step('rx-00011', 'request-started', '20T13:10'), step('rx-00011', 'request-checked', '20T13:40', {}, 'pharmacist'), step('rx-00011', 'request-ready', '20T14:00'),
  // Q: 30 min waiting for the ward. Clock 100, working 70.
  raised('rx-00012', '20T13:00'), step('rx-00012', 'request-started', '20T13:10'),
  step('rx-00012', 'request-on-hold', '20T13:20', { reason: 'waiting-for-ward' }), step('rx-00012', 'request-resumed', '20T13:50'),
  step('rx-00012', 'request-checked', '20T14:20', {}, 'pharmacist'), step('rx-00012', 'request-ready', '20T14:40'),
  // R: 60 min not in stock, then 20 min waiting for supply: 80 on the pharmacy's side. Clock 140, working 60.
  raised('rx-00013', '20T13:00'), step('rx-00013', 'request-started', '20T13:10'),
  step('rx-00013', 'request-on-hold', '20T13:20', { reason: 'not-in-stock' }), step('rx-00013', 'request-resumed', '20T14:20'),
  step('rx-00013', 'request-on-hold', '20T14:30', { reason: 'waiting-for-supply' }), step('rx-00013', 'request-resumed', '20T14:50'),
  step('rx-00013', 'request-checked', '20T15:00', {}, 'pharmacist'), step('rx-00013', 'request-ready', '20T15:20'),
];

test('#206.3: the headline is Raised to Ready on the clock; working time and the hold, split by side, beside it', () => {
  const k = dischargeTurnaround(deriveRequests(LOG), { since: SINCE, until: NOW, offsetMinutes: OFF });
  // Clock 60, 100, 140 → 100. Working 60, 70, 60 → 60.
  assert.deepEqual([k.value, k.n], [100, 3], 'the headline takes nothing out');
  assert.deepEqual(k.working, { value: 60, n: 3 }, 'working time, hold taken out, as a second line');
  // Held: Q 30, R 80 → median 55 of 2. Waiting for the ward: Q 30. Stock or supply: R 80.
  assert.deepEqual([k.hold.value, k.hold.n], [55, 2]);
  assert.deepEqual(k.hold.ward, { value: 30, n: 1 });
  assert.deepEqual(k.hold.stockOrSupply, { value: 80, n: 1 });
  assert.equal(k.byPlanned.find((b) => b.id === 'this-afternoon').value, 100, 'the breakdowns read the same clock as the headline');
  assert.equal(k.byWard.find((w) => w.wardId === 'ward-a1').value, 100);
});

test('#206.3: the ward\'s estimate still uses working time plus this request\'s own hold', () => {
  const ev = [...LOG];
  for (const [i, h] of ['10', '11', '12'].entries()) {
    const id = `rx-0002${i}`;
    ev.push(raised(id, `20T${h}:00`), step(id, 'request-started', `20T${h}:10`), step(id, 'request-checked', `20T${h}:20`, {}, 'pharmacist'), step(id, 'request-ready', `20T${h}:30`));
  }
  // Working: 30, 30, 30, 60, 70, 60 → median 45. A new request raised 17:00, on hold 17:10 → now (50 min): 17:00 + 50 + 45 = 18:35.
  ev.push(raised('rx-00030', '20T17:00'), step('rx-00030', 'request-on-hold', '20T17:10', { reason: 'not-in-stock' }));
  const all = deriveRequests(ev);
  const e = estimateFor(all, all.get('rx-00030'), Date.parse(NOW));
  assert.deepEqual([e.minutes, new Date(e.atMs).toISOString()], [45, '2026-11-20T18:35:00.000Z']);
});

test('#206.3: the overview and its definition say the same, for people and agents', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await loadSyntheticHospital(core, { end: NOW, modules: false });
  await core.appendEvents(LOG, 'system', 'hand-written pharmacy log');
  const ov = await runCommand(core, 'ospeli_pharmacy_overview', { days: 1 }, { type: 'human', role: 'pharmacy-manager' });
  const k = ov.kpis.find((x) => x.id === 'discharge-turnaround');
  assert.deepEqual([k.value, k.n, k.working.value, k.hold.ward.value, k.hold.stockOrSupply.value], [100, 3, 60, 30, 80]);
  assert.match(k.definition, /nothing taken out/);
  assert.match(k.definition, /what the ward and patient waited/);
  assert.match(k.definition, /waiting for the ward/i);
  assert.match(k.definition, /stock or supply/);
  assert.doesNotMatch(k.definition, /^For discharge requests that reached Ready in the period: the minutes from Raised to Ready on the clock, with time on hold taken out/);
  const props = commandByName('ospeli_pharmacy_overview').output.properties.kpis.items.properties;
  assert.match(props.working.description, /hold taken out/);
  assert.match(props.hold.description, /stockOrSupply/);
  assert.match(props.value.description, /nothing taken out/);
});
