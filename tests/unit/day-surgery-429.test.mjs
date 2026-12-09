// ospeli/ospeli#429 (design audit, 7 Dec 2026): a day-surgery and operating-room department, with
// its own example steps and roles, so a day-case visit is walked by tapping, never typing.
// Synthetic words only: no real site, unit or person. Operations only: nothing clinical.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './walk-177-helper.mjs';
import { WALK_VOCAB, WALK_DEPARTMENTS, walkVocab, ROLE_NOT_SET } from '../../web/app/core/walk.js';
import { DEPARTMENTS, departmentById, departmentShort, ROLE_GROUPS } from '../../web/app/modules/departments.js';
import { moduleById } from '../../web/app/modules/registry.js';
import { roleById } from '../../web/app/core/model.js';

const STEPS = ['Arrived at reception', 'Admission checks', 'Waiting in the day-ward lounge', 'Walked to the operating room',
  'In the operating room', 'Recovery', 'Back on the day ward', 'Went home'];
const ROLES = ['Reception', 'Day-ward nurse', 'Transport assistant', 'Operating-room team', 'Recovery nurse', 'Patient'];

test('the department sheet offers day surgery and operating rooms, with example stages and pages that exist', () => {
  const d = departmentById('day-surgery');
  assert.ok(d, 'a day-surgery department');
  assert.equal(d.name, 'Day surgery and operating rooms');
  assert.equal(departmentShort(d), 'Day surgery');
  assert.ok(d.hint && d.hint.length <= 45, d.hint);
  // Before "Whole hospital (managers)", which stays last.
  assert.deepEqual(DEPARTMENTS.map((x) => x.id).slice(-2), ['day-surgery', 'whole-hospital']);
  assert.deepEqual(d.stages.map((s) => s.name), ['Arrive', 'Prepare', 'Operating room', 'Recovery', 'Home']);
  // Nothing on Now is empty: every stage is shown (none planned) and opens pages that are built.
  for (const s of d.stages) {
    assert.ok(!s.planned, `${s.name} is shown`);
    assert.ok(s.pages.length >= 1, `${s.name} opens a page`);
    for (const p of s.pages) assert.ok(moduleById(p)?.load, `${s.name}: ${p} is a built page`);
  }
  assert.ok(d.pinned.length >= 3);
  for (const p of d.pinned) assert.ok(moduleById(p)?.load, `pinned ${p} is a built page`);
  assert.ok(roleById(d.role), `the starting role ${d.role} exists`);
  assert.ok((ROLE_GROUPS['day-surgery'] || []).includes(d.role), 'its role is listed first under Me');
});

test('the day-surgery walk words: 8 steps of a day-case visit in order, 6 roles, arrival and home are one tap', () => {
  assert.ok(WALK_DEPARTMENTS.includes('day-surgery'));
  const v = walkVocab('day-surgery');
  assert.deepEqual(v.steps.map((s) => s[0]), STEPS);
  assert.deepEqual(v.roles, ROLES);
  assert.deepEqual(v.steps.map((s) => s[1]), ['Patient', 'Day-ward nurse', 'Patient', 'Transport assistant', 'Operating-room team', 'Recovery nurse', 'Day-ward nurse', 'Patient']);
  // Arrival starts the clock; the lounge is a moment, so the time sat there is a wait, never hands-on; home ends the visit.
  assert.deepEqual(v.steps.filter((s) => s[2] === 'moment').map((s) => s[0]), ['Arrived at reception', 'Waiting in the day-ward lounge', 'Went home']);
  assert.equal(v.thing, 'patient');
  assert.equal(v.ready, 'Tap when the patient arrives.');
  for (const t of Object.values(v.taps)) assert.ok(t.length <= 22, `main button words stay short: ${t}`);
  assert.ok(v.titles.length >= 1);
  // Global, system-neutral, operational words: no "theatre", no "porter", nothing clinical.
  const words = JSON.stringify(WALK_VOCAB['day-surgery']) + JSON.stringify(departmentById('day-surgery'));
  assert.doesNotMatch(words, /theatre|porter|anaesth|anesth|surgeon|incision|sedat|consent|drug|medic|diagnos|procedure/i);
});

test('the published command schema lists day surgery wherever it lists the departments', () => {
  const spec = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8'));
  const enums = JSON.stringify(spec).match(/"enum":\["imaging"[^\]]*\]/g) || [];
  assert.ok(enums.length >= 1);
  for (const e of enums) assert.match(e, /"day-surgery"/);
});

test('walk 1 in day surgery: every step by its place on the list, no typing, no step without a role', async () => {
  const x = await setup('2026-12-07T08:00:00.000Z');
  const got = await x.tap('ospeli_walks_get', { department: 'day-surgery' });
  assert.deepEqual(got.roleChips, ROLES);
  const started = await x.tap('ospeli_walks_start', { department: 'day-surgery', title: 'Day-case visit', guidanceSeen: true });
  assert.deepEqual(started.walk.list.map((p) => p.name), STEPS);
  let taps = 0;
  const tap = async (name, input) => { taps += 1; return x.tap(name, input); };
  for (const [n, [, , kind]] of walkVocab('day-surgery').steps.entries()) {
    x.tick(120); await tap('ospeli_walks_step_start', { listStep: n + 1 });
    if (kind !== 'moment') { x.tick(300); await tap('ospeli_walks_step_done'); }
  }
  // 3 moments of one tap and 5 steps of two: 13 taps for the 8 steps, nothing typed.
  assert.equal(taps, 13);
  const { mapId } = await x.tap('ospeli_walks_finish', { namesConfirmed: true });
  const m = await x.tap('ospeli_maps_get', { mapId });
  assert.deepEqual(m.today.steps.map((s) => s.name), STEPS);
  assert.ok(m.today.steps.every((s) => s.role && s.role !== ROLE_NOT_SET), 'every step has its role from the list');
  assert.equal(m.walk.department, 'day-surgery');
  assert.equal(m.title, 'Day-case visit');
});
