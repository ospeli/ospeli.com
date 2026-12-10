// ospeli/ospeli#382: "Sorted out on the spot" with taps only, and a follow-up date already filled in.
// - A concern sorted out on the spot saves with one "what was done" pick from its theme's list
//   (SPOT_DONE): no typing. The optional note is still checked for names.
// - "Did they leave satisfied? Yes · Not sure · No" is recorded. Yes and Not sure close it as sorted;
//   No keeps it open as a concern, with its due dates, and says what was tried.
// - The close step's follow-up date starts 7 days on: an example setting in the module's SETTINGS,
//   where the other site settings (the due dates) live, and handed to the screen with them.
// Synthetic hospital only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import * as L from '../../web/app/modules/feedback/logic.js';
import * as pack from '../../web/app/modules/feedback/commands.js';

const END = '2026-11-16T15:00:00.000Z'; // Monday, 11:00 site time
const LOG = 'ospeli_experience_complaint_log';
const GET = 'ospeli_experience_record_get';
const THEMES_GET = 'ospeli_experience_themes_get';
const human = (role) => ({ type: 'human', role });
const run = (core, name, input, role) => runCommand(core, name, input, human(role));
const code = (c, re) => (err) => err instanceof CommandError && err.code === c && (!re || re.test(err.message));
const count = async (core) => (await core.events()).length;
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END });
  t += 60e3;
  return core;
}
const spot = (theme, extra = {}) => ({ kind: 'concern', channel: 'in-person', serviceId: 'dept-outpatients', theme, resolvedNow: true, ...extra });

test('#382 every theme has its own list of "what was done" picks, handed to the form with the other pick lists', async () => {
  for (const theme of Object.keys(L.THEMES)) {
    const list = L.SPOT_DONE[theme];
    assert.ok(Array.isArray(list) && list.length >= 2, `${theme}: a list to pick from`);
    for (const id of list) assert.equal(typeof L.SPOT_DONE_PICKS[id], 'string', `${theme}: ${id} has words`);
  }
  assert.equal(L.SPOT_DONE_PICKS[L.SPOT_DONE.waiting[0]], 'Explained the wait and gave an expected time', 'the line the example data already used comes first');
  assert.deepEqual(Object.keys(L.LEFT_SATISFIED), ['yes', 'not-sure', 'no']);
  assert.deepEqual(Object.values(L.LEFT_SATISFIED), ['Yes', 'Not sure', 'No']);
  const core = await site();
  const t = await run(core, THEMES_GET, {}, 'clinic-receptionist');
  assert.deepEqual(t.options.spotDone.waiting.map((p) => p.name), L.SPOT_DONE.waiting.map((id) => L.SPOT_DONE_PICKS[id]));
  assert.deepEqual(t.options.leftSatisfied, [{ id: 'yes', name: 'Yes' }, { id: 'not-sure', name: 'Not sure' }, { id: 'no', name: 'No' }]);
  // done_when 3: the follow-up default lives with the other site settings, 7 days, an example setting.
  assert.equal(L.SETTINGS.followUpDays, 7);
  assert.equal(t.options.settings.followUpDays, 7);
  assert.equal(L.followUpDefault('2026-11-16'), '2026-11-23');
  assert.equal(L.followUpDefault('2026-12-28', { followUpDays: 10 }), '2027-01-07', 'a site that changes the setting gets its own number of days');
});

test('#382 done_when 1: a concern sorted out on the spot saves with taps only (one pick, no typing)', async () => {
  const core = await site();
  const pick = L.SPOT_DONE.waiting[0];
  const out = await run(core, LOG, spot('waiting', { spotDone: pick, leftSatisfied: 'yes' }), 'clinic-receptionist');
  assert.equal(out.stage, 'closed');
  const ev = (await core.events()).filter((e) => e.subject === out.recordId && e.type === L.EVENT.closed)[0];
  assert.deepEqual(ev.data, { outcome: 'resolved', onTheSpot: true, spotDone: pick, whatWasDone: L.SPOT_DONE_PICKS[pick], leftSatisfied: 'yes' });
  const g = await run(core, GET, { recordId: out.recordId }, 'patient-liaison');
  assert.equal(g.record.whatWasDone, 'Explained the wait and gave an expected time');
  assert.equal(g.record.leftSatisfied, 'yes');
  assert.equal(g.record.leftSatisfiedName, 'Yes');
});

test('#382 the pick must be one of the theme\'s; the optional note is still checked for names; nothing written on a refusal', async () => {
  const core = await site();
  const n = await count(core);
  await assert.rejects(run(core, LOG, spot('waiting', { spotDone: L.SPOT_DONE.food[0], leftSatisfied: 'yes' }), 'clinic-receptionist'), code('invalid-input', /not one of the answers for/));
  await assert.rejects(run(core, LOG, spot('waiting', { spotDone: 'made-up' }), 'clinic-receptionist'), code('invalid-input'));
  await assert.rejects(run(core, LOG, spot('waiting', { spotDone: L.SPOT_DONE.waiting[0], note: 'Dr Smith was rude at the desk' }), 'clinic-receptionist'), code('invalid-input', /name/i));
  await assert.rejects(run(core, LOG, spot('waiting', {}), 'clinic-receptionist'), code('invalid-input', /^What was done\?/));
  await assert.rejects(run(core, LOG, { kind: 'concern', channel: 'in-person', serviceId: 'dept-outpatients', theme: 'waiting', spotDone: L.SPOT_DONE.waiting[0] }, 'clinic-receptionist'), code('invalid-input', /only with "Sorted out on the spot"/));
  await assert.rejects(run(core, LOG, { kind: 'concern', channel: 'in-person', serviceId: 'dept-outpatients', theme: 'waiting', leftSatisfied: 'no' }, 'clinic-receptionist'), code('invalid-input', /only with "Sorted out on the spot"/));
  assert.equal(await count(core), n, 'nothing written');
});

test('#382 done_when 2: "No" saves an open concern, not closed; "Not sure" closes it as sorted; the answer is kept', async () => {
  const core = await site();
  const pick = L.SPOT_DONE.environment[1];
  const no = await run(core, LOG, spot('environment', { spotDone: pick, leftSatisfied: 'no' }), 'clinic-receptionist');
  assert.equal(no.stage, 'received', 'kept open');
  assert.ok(no.replyDueAt, 'it has its reply due date like any open concern');
  const evs = (await core.events()).filter((e) => e.subject === no.recordId);
  assert.deepEqual(evs.map((e) => e.type), [L.EVENT.logged], 'no close');
  assert.equal(evs[0].data.leftSatisfied, 'no');
  assert.equal(evs[0].data.spotDone, pick);
  const g = await run(core, GET, { recordId: no.recordId }, 'patient-liaison');
  assert.equal(g.record.stage, 'received');
  assert.equal(g.record.leftSatisfied, 'no');
  assert.equal(g.record.leftSatisfiedName, 'No');
  assert.equal(g.record.whatWasDone, L.SPOT_DONE_PICKS[pick], 'what was tried on the spot stays with it');
  assert.equal(g.record.onTheSpot ?? false, false, 'not sorted out on the spot');
  const q = await run(core, 'ospeli_experience_queue_list', {}, 'patient-liaison');
  assert.ok(q.records.some((r) => r.id === no.recordId), 'on the open queue');
  // A second concern (another theme: the same details within seconds are one record).
  const unsure = await run(core, LOG, spot('waiting', { spotDone: L.SPOT_DONE.waiting[1], leftSatisfied: 'not-sure' }), 'clinic-receptionist');
  assert.equal(unsure.stage, 'closed');
  assert.equal((await run(core, GET, { recordId: unsure.recordId }, 'patient-liaison')).record.leftSatisfied, 'not-sure');
});

test('#382 the agent schema names the pick and the question; typed words still work for an older caller', async () => {
  const log = pack.COMMANDS.find((c) => c.name === LOG);
  assert.deepEqual(log.input.properties.leftSatisfied.enum, ['yes', 'not-sure', 'no']);
  assert.deepEqual(log.input.properties.spotDone.enum, Object.keys(L.SPOT_DONE_PICKS));
  const core = await site();
  const out = await run(core, LOG, spot('environment', { whatWasDone: 'Spill cleaned and the seats wiped down' }), 'receptionist');
  assert.equal(out.stage, 'closed');
});
