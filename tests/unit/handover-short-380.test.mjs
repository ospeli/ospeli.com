// Shift handover, in the right order and named (ospeli/ospeli#380). The rules under the screen
// (tests/e2e/handover-short-380.test.mjs is the done_when on the screen): complaints come before
// purchase orders (the order of the kinds); an urgent spill or safety hazard is named by what it is,
// not "Room or area clean"; a concern sorted out on the spot since the last handover is in the
// answer with its theme; two waits of the same length at one clinic are one line with a count.
// Example Polyclinic; fixed clock; synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { OPEN_KINDS, groupWaits } from '../../web/app/core/handover.js';

const END = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site
const person = (role) => ({ type: 'human', role });
const MANAGER = person('ops-manager');
const clock = { t: Date.parse(END) };
async function site() {
  clock.t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  return core;
}

test('complaints come first and purchase orders last; the answer keeps that order', async () => {
  const kinds = OPEN_KINDS.map((k) => k.kind);
  assert.equal(kinds[0], 'feedback');
  assert.ok(kinds.indexOf('feedback') < kinds.indexOf('order'), `complaints before purchase orders: ${kinds}`);
  assert.equal(kinds.at(-1), 'order');
  const h = await runCommand(await site(), 'ospeli_handover_now', { department: 'outpatients' }, MANAGER);
  assert.deepEqual(h.groups.map((g) => g.kind), kinds);
});

test('an urgent spill and a safety hazard are named by what they are', async () => {
  const core = await site();
  const asked = await runCommand(core, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'dept-central-waiting', detail: 'Safety hazard, such as broken glass' }, person('clinic-receptionist'));
  assert.equal(asked.status, 'done');
  const routine = await runCommand(core, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'dept-riverside-waiting', detail: 'Routine clean' }, person('clinic-receptionist'));
  const h = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, MANAGER);
  const tasks = h.groups.find((g) => g.kind === 'task').items;
  const spill = tasks.find((t) => t.words === 'Spill');
  const hazard = tasks.find((t) => t.id === asked.taskId);
  assert.ok(spill, `the example's spill is "Spill": ${JSON.stringify(tasks.map((t) => t.words))}`);
  assert.equal(spill.flag, 'Urgent');
  assert.equal(spill.safety, true);
  assert.equal(hazard.words, 'Safety hazard');
  assert.equal(hazard.flag, 'Urgent');
  assert.equal(hazard.safety, true);
  const other = tasks.find((t) => t.id === routine.taskId);
  assert.equal(other.words, 'Room or area clean, routine clean', 'a routine clean says its job and its pick');
  assert.ok(!other.safety);
  assert.ok(!tasks.some((t) => t.safety && /Room or area clean/.test(t.words)));
});

test('a concern sorted out on the spot since the last handover is listed with its theme; one before it is not', async () => {
  const core = await site();
  const log = (theme) => runCommand(core, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'in-person', serviceId: 'dept-central-waiting', theme, resolvedNow: true, whatWasDone: 'Seats wiped and the area tidied' }, person('clinic-receptionist'));
  clock.t += 60e3;
  const before = await log('waiting');
  assert.equal(before.status, 'done');
  let h = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, MANAGER);
  assert.ok(h.spot.items.some((i) => i.id === before.recordId), 'with no handover yet: sorted on the spot today');
  clock.t += 60e3;
  await runCommand(core, 'ospeli_handover_give', { department: 'outpatients' }, MANAGER);
  clock.t += 5 * 60e3;
  const after = await log('environment');
  h = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, MANAGER);
  assert.deepEqual(h.spot.items.map((i) => i.id), [after.recordId], 'only the one since the last handover');
  assert.equal(h.spot.items[0].words, 'Sorted on the spot: environment and cleanliness');
  assert.ok(!h.groups.flatMap((g) => g.items).some((i) => i.id === after.recordId), 'it is closed, so not an open item');
  // A role that may not read complaints is told so.
  const desk = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, person('clinic-receptionist'));
  assert.equal(desk.spot.hidden, true);
  assert.match(desk.spot.why, /Not shown for your role/);
});

test('two waits of the same length at one clinic are one line with "2 patients"; others stay apart', () => {
  const w = (minutes, where) => ({ minutes, forWords: 'to be seen since booked time or later arrival', unit: 'patient', where });
  const lines = groupWaits([w(35, 'General medicine clinic (Central)'), w(40, 'Eye clinic (Central)'), w(35, 'General medicine clinic (Central)'), w(35, 'General medicine clinic (Riverside)')]);
  assert.deepEqual(lines.map((l) => [l.minutes, l.where, l.n]), [[40, 'Eye clinic (Central)', 1], [35, 'General medicine clinic (Central)', 2], [35, 'General medicine clinic (Riverside)', 1]]);
  assert.deepEqual(groupWaits([]), []);
  // With #365's queue codes: the one line keeps both codes, so the handover still lists each patient by code.
  const coded = groupWaits([{ ...w(35, 'General medicine clinic (Riverside)'), who: 'R-1010' }, { ...w(35, 'General medicine clinic (Riverside)'), who: 'R-1030' }]);
  assert.deepEqual(coded.map((l) => [l.n, l.who]), [[2, ['R-1010', 'R-1030']]]);
});
