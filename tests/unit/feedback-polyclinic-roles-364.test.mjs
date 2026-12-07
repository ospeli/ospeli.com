// ospeli/ospeli#364: the polyclinic roles that have Feedback on their short menu are mapped onto the
// module's existing tiers (no new tier): the clinic receptionist and the appointments scheduler are
// front desk (log, sorted out on the spot, themes, like the hospital Receptionist); the outpatient
// manager is a manager (queue, themes, updates, like the Operations manager). Attack tests: the
// command itself refuses what a role may not do, not only the screen. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';

const END = '2026-11-10T14:00:00.000Z'; // a Tuesday, 10:00 at the example site
const LOG = 'ospeli_experience_complaint_log';
const UPD = 'ospeli_experience_record_update';
const QUEUE = 'ospeli_experience_queue_list';
const THEMES = 'ospeli_experience_themes_get';
const run = (core, name, input, role) => runCommand(core, name, input, { type: 'human', role });
const forbidden = (err) => err instanceof CommandError && err.code === 'forbidden';

async function polyclinic() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  t += 60e3;
  const { options } = await run(core, THEMES, {}, 'clinic-receptionist');
  return { core, serviceId: options.services[0].id };
}

test('the rights follow the existing tiers: front desk as the Receptionist, the outpatient manager as the Operations manager', () => {
  const roles = (n) => commandByName(n).roles;
  for (const n of [LOG, UPD, QUEUE, THEMES, 'ospeli_experience_record_get', 'ospeli_experience_action_set', 'ospeli_experience_reply_date_set', 'ospeli_experience_update_given']) {
    for (const desk of ['clinic-receptionist', 'booking-clerk']) assert.equal(roles(n).includes(desk), roles(n).includes('receptionist'), `${desk} on ${n}`);
    assert.equal(roles(n).includes('outpatient-manager'), roles(n).includes('ops-manager'), `outpatient-manager on ${n}`);
  }
});

test('the clinic receptionist and the scheduler log a concern sorted out on the spot; the event has their role', async () => {
  const { core, serviceId } = await polyclinic();
  for (const role of ['clinic-receptionist', 'booking-clerk']) {
    const out = await run(core, LOG, { kind: 'concern', channel: 'in-person', serviceId, theme: 'waiting', resolvedNow: true, whatWasDone: 'Explained the delay' }, role);
    assert.equal(out.stage, 'closed');
    const evs = await core.events({ subject: out.recordId });
    assert.deepEqual(evs.map((e) => [e.type, e.actorRole]), [['feedback.logged', role], ['feedback.closed', role]]);
  }
});

test('the outpatient manager reads the queue; attack: the manager cannot log, and the front desk cannot close or read the queue', async () => {
  const { core, serviceId } = await polyclinic();
  const { recordId } = await run(core, LOG, { kind: 'complaint', channel: 'in-person', serviceId, theme: 'waiting' }, 'clinic-receptionist');
  const q = await run(core, QUEUE, {}, 'outpatient-manager');
  assert.ok(q.records.some((r) => r.id === recordId), 'the manager sees the complaint in the queue');
  const n = (await core.events()).length;
  // Straight to the command, past any screen: refused, and nothing written.
  await assert.rejects(run(core, LOG, { kind: 'concern', channel: 'in-person', serviceId, theme: 'waiting' }, 'outpatient-manager'), forbidden);
  await assert.rejects(run(core, LOG, { kind: 'concern', channel: 'in-person', serviceId, theme: 'waiting', resolvedNow: true, whatWasDone: 'x' }, 'clinic-nurse'), forbidden);
  await assert.rejects(run(core, UPD, { recordId, step: 'close', outcome: 'withdrawn' }, 'clinic-receptionist'), forbidden);
  await assert.rejects(run(core, UPD, { recordId, step: 'close', outcome: 'withdrawn' }, 'booking-clerk'), forbidden);
  await assert.rejects(run(core, QUEUE, {}, 'clinic-receptionist'), forbidden);
  await assert.rejects(run(core, THEMES, {}, 'clinic-nurse'), forbidden);
  assert.equal((await core.events()).length, n, 'nothing written by a refused command');
});
