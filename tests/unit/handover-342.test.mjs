// Pilot pack P12 (ospeli/ospeli#342): shift handover. done_when: the handover lists every open item
// from the synthetic day. The expected open items are worked out here, from the raw event log, with
// the test's own short rules (not the modules' code), and every one must be on the handover; nothing
// that is closed may be. Both examples: Example Polyclinic (the default) and Example General Hospital.
// Then: a handover is recorded only by a person's tap, and "since the last handover" counts from it.
// Fixed clock; synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { deriveHandovers, changesSince, HANDOVER_EVENT } from '../../web/app/core/handover.js';
import { expectedOpen } from './handover-expected-342.mjs';

const END = '2026-12-04T19:00:00.000Z'; // Friday 15:00 at the example sites (UTC-4)
const person = (role) => ({ type: 'human', role });
const MANAGER = person('ops-manager'); // a role that may read every list, complaints included

async function site(example) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example });
  // Raise three actions through the command, as a person would, one due today, one due before today
  // (overdue) and one done. Their ids follow any the example month already holds (P21, #358: Example
  // Polyclinic's month brings three actions of its own, none due today), so they are kept here.
  const ids = [];
  for (const [title, dueDate] of [['Clear the waiting area exit', '2026-12-04'], ['Move the spare chairs out of the corridor', '2026-12-10'], ['Fix the queue screen cable', '2026-12-04']]) {
    ids.push((await runCommand(core, 'ospeli_actions_create', { title, ownerRole: 'ops-manager', source: { kind: 'walk', id: 'map001-1' }, dueDate }, MANAGER)).actionId);
  }
  await runCommand(core, 'ospeli_actions_status', { actionId: ids[2], status: 'done' }, MANAGER);
  made.set(core, ids);
  return core;
}
const made = new Map();
const nextId = (id) => `act-${String(Number(id.slice(4)) + 1).padStart(5, '0')}`;

const shownKeys = (h) => h.groups.flatMap((g) => g.items.map((i) => i.key));

for (const [example, department] of [['polyclinic', 'outpatients'], ['hospital', 'wards']]) {
  test(`${example}: the handover lists every open item from the synthetic day, and nothing closed`, async () => {
    const core = await site(example);
    const expected = expectedOpen(await core.events());
    const kinds = new Set(expected.map((k) => k.split(':')[0]));
    for (const k of ['workorder', 'feedback', 'stock-request', 'stock-out', 'order', 'action']) assert.ok(kinds.has(k), `the synthetic day has open ${k} items to check (${[...kinds].join(', ')})`);
    if (example === 'hospital') assert.ok(kinds.has('task'), 'the hospital has open cleaning and transport jobs');
    const h = await runCommand(core, 'ospeli_handover_now', { department }, MANAGER);
    const shown = shownKeys(h);
    const missing = expected.filter((k) => !shown.includes(k));
    assert.deepEqual(missing, [], `every open item is on the handover (${expected.length} expected)`);
    const extra = shown.filter((k) => !expected.includes(k));
    assert.deepEqual(extra, [], 'nothing closed is on it');
    assert.equal(new Set(shown).size, shown.length, 'each item once');
    for (const g of h.groups) { assert.equal(g.hidden, false, `${g.name} readable by the manager`); assert.equal(g.truncated, false, `${g.name} not cut short`); assert.equal(g.items.length, g.total); }
    // Actions due: the one due today, never the one due later or the one done.
    assert.deepEqual(h.actionsDue.map((a) => [a.id, a.what]), [[made.get(core)[0], 'Due today']]);
    assert.equal(h.last, null, 'no handover recorded yet');
    assert.equal(h.changed, null);
    assert.ok(!(await core.events({ type: HANDOVER_EVENT })).length, 'reading the handover records nothing');
  });
}

test('a handover is recorded by a person\'s tap; the next one says what opened and closed since, and the events logged', async () => {
  const core = await site('polyclinic');
  const first = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, MANAGER);
  const given = await runCommand(core, 'ospeli_handover_give', { department: 'outpatients' }, MANAGER);
  assert.equal(given.status, 'done');
  assert.equal(given.id, 'ho-00001');
  assert.equal(given.open, shownKeys(first).length);
  const again = await runCommand(core, 'ospeli_handover_give', { department: 'outpatients' }, MANAGER);
  assert.equal(again.again, true, 'a double tap writes nothing');
  const evs = await core.events({ type: HANDOVER_EVENT });
  assert.equal(evs.length, 1);
  assert.equal(evs[0].actorRole, 'ops-manager');
  assert.doesNotMatch(JSON.stringify(evs[0].data), /[A-Z ]/, 'ids and counts only: no words, no names');
  // Something closes and something opens after the handover.
  const wo = first.groups.find((g) => g.kind === 'workorder').items[0].id;
  await runCommand(core, 'ospeli_workorders_complete', { workOrderId: wo, outcome: 'fixed' }, person('estates-tech'));
  await runCommand(core, 'ospeli_actions_create', { title: 'Put a sign at the second entrance', ownerRole: 'ops-manager', source: { kind: 'walk', id: 'map001-2' } }, MANAGER);
  const next = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, MANAGER);
  assert.equal(next.last.id, 'ho-00001');
  assert.equal(next.last.byRoleName, 'Operations manager');
  assert.deepEqual(next.changed.closed, [`workorder:${wo}`]);
  assert.deepEqual(next.changed.opened, [`action:${nextId(made.get(core)[2])}`]);
  assert.ok(next.changed.events >= 2, `events since: ${next.changed.events}`);
  // Another department's handover does not reset this one's.
  await runCommand(core, 'ospeli_handover_give', { department: 'whole-hospital' }, MANAGER);
  const still = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, MANAGER);
  assert.equal(still.last.id, 'ho-00001');
});

test('people only: an agent can neither read nor record a handover', async () => {
  const core = await site('polyclinic');
  for (const name of ['ospeli_handover_now', 'ospeli_handover_give']) {
    await assert.rejects(runCommand(core, name, {}, { type: 'agent', agent: 'helper', role: 'ops-manager' }), (e) => e.code === 'forbidden' || e.code === 'agents-off', name);
  }
  assert.equal((await core.events({ type: HANDOVER_EVENT })).length, 0);
});

test('a role that may not read complaints is told so, not shown an empty list', async () => {
  const core = await site('polyclinic');
  const h = await runCommand(core, 'ospeli_handover_now', { department: 'outpatients' }, person('clinic-receptionist'));
  const fb = h.groups.find((g) => g.kind === 'feedback');
  assert.equal(fb.hidden, true);
  assert.match(fb.why, /Not shown for your role/);
  assert.ok(h.groups.find((g) => g.kind === 'workorder').items.length > 0, 'the rest is listed');
});

test('old logs read unchanged; a handover event of the wrong shape is left out; a kind not seen now is never said closed', () => {
  assert.deepEqual(deriveHandovers([{ type: 'bed.vacated', subject: 'b1', data: {} }]), []);
  const list = deriveHandovers([
    { type: HANDOVER_EVENT, subject: 'ho-00001', actorRole: 'ops-manager', at: END, data: { department: 'wards', open: ['workorder:wo-00001', 'Mrs Smith', 'feedback:fb-00002'] } },
    { type: HANDOVER_EVENT, subject: 'not-an-id', actorRole: 'ops-manager', at: END, data: {} },
    { type: HANDOVER_EVENT, subject: 'ho-00001', actorRole: 'ops-manager', at: END, data: {} },
  ]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].open, ['workorder:wo-00001', 'feedback:fb-00002']);
  const ch = changesSince(list[0], [{ kind: 'workorder', items: [], hidden: false }, { kind: 'feedback', items: [], hidden: true }], 3);
  assert.deepEqual(ch.closed, ['workorder:wo-00001']);
});
