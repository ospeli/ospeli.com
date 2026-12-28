// ospeli/ospeli#170 (swarm 4 Dec, fix/170-2): which steps kept the list's name or role is said on
// the step itself (point 2: "with those steps drawn apart", a label in words); a walk recorded
// before the fields existed reads "not recorded" in the CSV, never a blank that looks like an
// answer (point 1); every walked result says what one walk cannot show (point 6). Synthetic walks
// at no real site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { stepsInSeconds } from '../../web/app/core/walk.js';
import { recordFromSteps, csvOf, CSV_HEAD, listMarks, lookLine, summaryText } from '../../web/app/modules/result-data.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

// A first imaging walk: list steps 2 and 3 offered next (name and role from the list), step 4
// picked by the person (name chosen, role from the list), then one step of their own, typed.
async function walk() {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true, department: 'imaging', title: 'Outpatient CT' });
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(120); await x.tap('ospeli_walks_step_done');
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 3 }); x.tick(120); await x.tap('ospeli_walks_step_done');
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 4, picked: true }); x.tick(120); await x.tap('ospeli_walks_step_done');
  x.tick(40); await x.tap('ospeli_walks_step_start'); x.tick(60); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_step_name', { name: 'Images checked', role: 'Imaging staff', typed: true, roleFrom: 'chosen' });
  x.tick(5);
  const { mapId } = await x.tap('ospeli_walks_finish');
  const m = await x.tap('ospeli_maps_get', { mapId });
  const list = stepsInSeconds(m.today.steps);
  return { m, list, rec: recordFromSteps(list, m.walk) };
}
const strip = (rec) => ({ ...rec, steps: rec.steps.map(({ nameFrom, roleFrom, ...s }) => s) });

test('point 2: each step whose name or role came from the list says so on its own row, in words', async () => {
  const { list, rec } = await walk();
  const marks = listMarks(list, [rec], 'imaging');
  // List step 1 ("Arrived") was not tapped: since #467 item 6 (#293) it stays first on the map, with no mark.
  assert.deepEqual(list.map((s) => marks.get(s.id) || null), [
    null,
    'Name and role from the list, not confirmed',
    'Name and role from the list, not confirmed',
    'Role from the list, not confirmed',
    null]);
  // Two walks: the walks are named, and a walk without the fields says nothing.
  const two = listMarks(list, [strip(rec), rec], 'imaging');
  assert.equal(two.get(list[1].id), 'Name and role from the list on walk 2, not confirmed');
  assert.equal(two.get(list[3].id), 'Role from the list on walk 2, not confirmed');
  // Confirmed at "Check the names": no mark.
  const ok = { ...rec, steps: rec.steps.map((s) => ({ ...s, ...(s.nameFrom === 'list' ? { nameFrom: 'confirmed' } : {}), ...(s.roleFrom === 'list' ? { roleFrom: 'confirmed' } : {}) })) };
  assert.equal(listMarks(list, [ok], 'imaging').size, 0);
  // A name changed on the map is no longer the list's words: only the role is marked.
  const renamed = list.map((s, i) => (i === 1 ? { ...s, name: 'Came to the desk' } : s));
  assert.equal(listMarks(renamed, [rec], 'imaging').get(list[1].id), 'Role from the list, not confirmed');
});

test('point 1: an old walk (no source recorded) reads "not recorded" in the CSV; a step not timed stays blank', async () => {
  const { m, list, rec } = await walk();
  const a = CSV_HEAD.indexOf('name from'); const b = CSV_HEAD.indexOf('role from');
  const cols = (records) => dropClosing(csvOf({ title: m.title, department: 'Imaging', deptId: 'imaging', list, records, dateOf: () => '2026-11-16' })).trim().split('\r\n').slice(1)
    .map((l) => l.split(',')).map((c) => [c[a], c[b]].map((v) => v.replace(/"/g, '')));
  // The first row is list step 1, never tapped, kept in its place since #467 item 6 (#293): blank, as any step not timed.
  assert.deepEqual(cols([rec]), [['', ''], ['list', 'list'], ['list', 'list'], ['chosen', 'list'], ['typed', 'chosen']]);
  assert.deepEqual(cols([strip(rec)]), [['', ''], ['not recorded', 'not recorded'], ['not recorded', 'not recorded'], ['not recorded', 'not recorded'], ['not recorded', 'not recorded']]);
  // A list step not timed on a walk has no name source to give. It keeps its place on the list (#293): first.
  const short = { ...rec, steps: rec.steps.slice(1) };
  assert.deepEqual(cols([short]), [['', ''], ['', ''], ['list', 'list'], ['chosen', 'list'], ['typed', 'chosen']]);
});

test('point 6: every walked result says what one walk cannot show, in Copy as text too', () => {
  assert.equal(lookLine(1, 'imaging'), 'A timed look at one patient visit. It does not show that any check was or was not done.');
  assert.equal(lookLine(3, 'pharmacy'), 'Each walk is a timed look at one prescription. It does not show that any check was or was not done.');
  assert.equal(lookLine(1, null), 'A timed look at one visit. It does not show that any check was or was not done.');
  const t = summaryText({ head: ['Outpatient CT'], headline: 'h', totals: [], walks: [], rows: [], columns: ['walk 1'], read: 'r', count: 1, look: lookLine(1, 'imaging') });
  assert.match(t, /\nHow to read this: r A timed look at one patient visit\. It does not show that any check was or was not done\.\nMeasured on 1 walk: a few visits, not every visit\.$/);
});
