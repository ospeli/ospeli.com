// Pilot pack P17 (B3): a spill or a safety job on the cleaning board starts as urgent. The rule is
// one list on the room-clean kind (logic.js), read by the ask screen and by defaultPriority. A
// person can still switch it back to normal before sending (people decide), an explicit priority
// is always kept, and events already in a log replay exactly as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';
import { deriveTasks } from '../../web/app/core/tasks.js';
import { KINDS, SAFETY_DETAIL, defaultPriority, urgentWords, queueMarks } from '../../web/app/modules/support/logic.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const run = (name, input, who) => runCommand(core, name, input, human(who));
  return { core, run };
}

test('the rule: a spill and a safety job default to urgent; a routine clean and every transport job do not', () => {
  assert.equal(defaultPriority('room-clean', 'Spill'), 'urgent', 'a new spill job is urgent');
  assert.equal(defaultPriority('room-clean', SAFETY_DETAIL), 'urgent', 'a safety job is urgent');
  for (const d of ['Routine clean', 'After a patient leaves a room', 'Extra clean asked for by the ward']) assert.equal(defaultPriority('room-clean', d), 'routine', d);
  for (const k of KINDS.filter((x) => x.team === 'transport')) for (const d of k.details) assert.equal(defaultPriority(k.id, d), 'routine', `${k.id} ${d}`);
  assert.equal(defaultPriority('room-clean', null), 'routine');
  assert.equal(defaultPriority('no-such-kind', 'Spill'), 'routine');
});

test('the safety detail is a plain pick on the room clean list, and the urgent details are all on that list', () => {
  const clean = KINDS.find((k) => k.id === 'room-clean');
  assert.ok(clean.details.includes(SAFETY_DETAIL));
  assert.ok(SAFETY_DETAIL.length <= 40 && !/isolat|infect|diet/i.test(SAFETY_DETAIL));
  for (const k of KINDS) for (const d of k.urgentDetails || []) assert.ok(k.details.includes(d), `${k.id}: ${d} is one of its details`);
});

test('the words say why the job is first: "Urgent: spill" and "Urgent: safety", never a claim the ward asked', () => {
  assert.equal(urgentWords('room-clean', 'Spill'), 'Urgent: spill');
  assert.equal(urgentWords('room-clean', SAFETY_DETAIL), 'Urgent: safety');
  assert.equal(urgentWords('room-clean', 'Routine clean'), 'Urgent');
  assert.equal(urgentWords('item-run', 'Specimen'), 'Urgent');
});

test('the safety job is offered by ospeli_tasks_kinds; an explicit routine on a spill is kept', async () => {
  const { run } = await site();
  const kinds = (await run('ospeli_tasks_kinds', {}, 'ward-nurse')).kinds;
  assert.ok(kinds.find((k) => k.id === 'room-clean').details.includes(SAFETY_DETAIL));
  const safety = await run('ospeli_tasks_request', { kind: 'room-clean', locationId: 'ward-a1', detail: SAFETY_DETAIL, priority: defaultPriority('room-clean', SAFETY_DETAIL) }, 'ward-nurse');
  const spill = await run('ospeli_tasks_request', { kind: 'room-clean', locationId: 'ward-c1', detail: 'Spill', priority: 'routine' }, 'ward-nurse');
  const list = (await run('ospeli_tasks_list', { team: 'cleaning' }, 'cleaner')).tasks;
  assert.equal(list.find((t) => t.id === safety.taskId).priority, 'urgent');
  assert.equal(list.find((t) => t.id === spill.taskId).priority, 'routine', 'the person chose normal: that choice stands');
});

test('old logs replay unchanged: a spill stored as routine stays routine and unmarked', () => {
  const at = (m) => new Date(Date.parse(END) + m * 60e3).toISOString();
  const events = [
    { seq: 1, type: 'task.requested', subject: 'task-00001', actorRole: 'ward-nurse', at: at(0), data: { kind: 'room-clean', locationId: 'ward-a1', toLocationId: null, priority: 'routine', detail: 'Spill' } },
    { seq: 2, type: 'task.requested', subject: 'task-00002', actorRole: 'ward-nurse', at: at(1), data: { kind: 'room-clean', locationId: 'ward-a2', toLocationId: null, detail: 'Spill' } },
  ];
  const { all } = deriveTasks(events);
  assert.deepEqual(all.map((t) => [t.id, t.priority]), [['task-00001', 'routine'], ['task-00002', 'routine']], 'a stored event is read as stored, never re-judged');
  assert.equal(queueMarks(events).size, 0);
});

test('the example hospital agrees with the rule: every seeded spill job is urgent, the open one too', () => {
  const { events } = generateHospital({ end: END });
  const spills = events.filter((e) => e.type === 'task.requested' && e.data?.kind === 'room-clean' && e.data.detail === 'Spill');
  assert.ok(spills.length > 10);
  assert.deepEqual(spills.filter((e) => e.data.priority !== 'urgent').map((e) => e.subject), []);
  const open = deriveTasks(events).all.filter((t) => t.kind === 'room-clean' && t.detail === 'Spill' && t.state === 'requested');
  assert.equal(open.length, 1);
  assert.equal(open[0].priority, 'urgent');
});

// The same default for a caller that gives no priority (an agent or another system through the
// API): the core reads the kind's urgentDetails, so the form and the command cannot disagree.
test('command default: ospeli_tasks_request with no priority makes a spill and a safety job urgent, a routine clean routine, and keeps a priority that is given', async () => {
  const { run } = await site();
  const ask = async (locationId, detail, priority) => {
    const out = await run('ospeli_tasks_request', { kind: 'room-clean', locationId, detail, ...(priority ? { priority } : {}) }, 'ward-nurse');
    return (await run('ospeli_tasks_list', { team: 'cleaning' }, 'cleaner')).tasks.find((t) => t.id === out.taskId).priority;
  };
  assert.equal(await ask('ward-a1', 'Spill'), 'urgent', 'a new spill job is urgent');
  assert.equal(await ask('ward-a2', SAFETY_DETAIL), 'urgent', 'a new safety job is urgent');
  assert.equal(await ask('ward-a3', 'Extra clean asked for by the ward'), 'routine');
  assert.equal(await ask('ward-b1', 'Spill', 'routine'), 'routine', 'a priority the caller gives is kept');
});
