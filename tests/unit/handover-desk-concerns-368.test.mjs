// ospeli/ospeli#368, desk side (hospitality re-review r9): the clinic receptionist may not read the
// complaints queue, but the shift handover lists the concerns its role logged today: record number,
// type, service and reply-due date, never the note. Closed ones and yesterday's are left out; another
// role's are left out. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';

const END = '2026-11-10T14:00:00.000Z'; // a Tuesday, 10:00 at the example site
const TODAY = 'ospeli_experience_logged_today';
const run = (core, name, input, role) => runCommand(core, name, input, { type: 'human', role });

async function polyclinic() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  t += 60e3;
  const { options } = await run(core, 'ospeli_experience_themes_get', {}, 'clinic-receptionist');
  return { core, serviceId: options.services[0].id, later: (min) => { t += min * 60e3; } };
}

test('the desk sees its own concern logged today, with the reply-due date and no note', async () => {
  const { core, serviceId, later } = await polyclinic();
  await assert.rejects(run(core, 'ospeli_experience_queue_list', {}, 'clinic-receptionist'), (e) => e instanceof CommandError && e.code === 'forbidden');
  const before = await run(core, TODAY, {}, 'clinic-receptionist');
  const open = await run(core, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'in-person', serviceId, theme: 'waiting', note: 'Waited past the booked time' }, 'clinic-receptionist');
  await run(core, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'in-person', serviceId, theme: 'waiting', resolvedNow: true, whatWasDone: 'Explained the delay' }, 'clinic-receptionist');
  later(5);
  const r = await run(core, TODAY, {}, 'clinic-receptionist');
  assert.equal(r.total, before.total + 1, 'the open one only; sorted on the spot is closed');
  const mine = r.records.find((x) => x.id === open.recordId);
  assert.ok(mine, 'the concern is listed');
  assert.equal(mine.replyDueAt, open.replyDueAt);
  assert.ok(!('note' in mine) && !JSON.stringify(r).includes('Waited past'), 'never the note');
  // Another desk role's list does not have it.
  const other = await run(core, TODAY, {}, 'booking-clerk');
  assert.ok(!other.records.some((x) => x.id === open.recordId));
});

test('yesterday\'s concerns are not "today"', async () => {
  const { core, serviceId, later } = await polyclinic();
  const out = await run(core, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'in-person', serviceId, theme: 'waiting' }, 'clinic-receptionist');
  later(24 * 60);
  const r = await run(core, TODAY, {}, 'clinic-receptionist');
  assert.ok(!r.records.some((x) => x.id === out.recordId));
});
