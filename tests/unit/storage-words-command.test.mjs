// Panel night list 3, item 1 (29 Dec): a command that fails on a browser storage error (a DOMException
// from IndexedDB, possible at commit since the night list 2 db change) is refused as a CommandError in
// the words of couldNotSave ("This phone is full." or "This phone could not save (<name>)."), never the
// browser's own. A CommandError keeps its own words, and an Accept whose write fails before anything was
// saved still puts the proposal back to waiting (#127). Stand-in stores; own set-up; codes only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { loadHospital } from './hospital-clock.mjs';

const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const quiet = () => { const was = console.error; console.error = () => {}; return () => { console.error = was; }; };

// A stand-in store whose writes are accepted, then fail at commit with the browser's error, as an
// IndexedDB transaction that aborts (IDBAdapter answers with the transaction's error).
function failAtCommit(adapter, name) {
  for (const fn of ['put', 'putMany', 'add', 'addMany']) {
    adapter[fn] = async () => { await new Promise((r) => setTimeout(r, 0)); throw new DOMException('The write did not commit (stand-in).', name); };
  }
}

async function clinic() {
  let t = Date.parse(T('07:00'));
  const adapter = new MemoryAdapter();
  const core = await Core.open({ adapter, clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const desk = as('clinic-receptionist');
  const sid = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  t = Date.parse(T('09:00'));
  const apt = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  return { core, adapter, desk, sid, apt };
}

test('a step that fails at commit is refused in couldNotSave words, never the browser\'s', async () => {
  const { adapter, desk, apt } = await clinic();
  failAtCommit(adapter, 'UnknownError');
  const loud = quiet();
  try {
    await assert.rejects(desk('ospeli_slots_step', { appointmentId: apt, step: 'called' }), (e) => {
      assert.ok(e instanceof CommandError, `a CommandError, not ${e?.name}`);
      assert.equal(e.message, 'This phone could not save (UnknownError).');
      assert.equal(`Not saved. ${e.message}`, 'Not saved. This phone could not save (UnknownError).'); // as the queue says it
      return true;
    });
  } finally { loud(); }
});

test('a full phone is said as full', async () => {
  const { adapter, desk, apt } = await clinic();
  failAtCommit(adapter, 'QuotaExceededError');
  const loud = quiet();
  try {
    await assert.rejects(desk('ospeli_slots_step', { appointmentId: apt, step: 'called' }), (e) => e instanceof CommandError && e.message === 'This phone is full.');
  } finally { loud(); }
});

test('an add at the desk that fails at commit is refused in the same words', async () => {
  const { adapter, desk, sid } = await clinic();
  failAtCommit(adapter, 'UnknownError');
  const loud = quiet();
  try {
    await assert.rejects(desk('ospeli_clinics_add_here', { sessionId: sid }), (e) => e instanceof CommandError && /This phone could not save \(UnknownError\)\./.test(e.message) && !/stand-in/.test(e.message));
  } finally { loud(); }
});

test('a CommandError keeps its own words', async () => {
  const { desk, apt } = await clinic();
  const before = await desk('ospeli_slots_arrived_earlier', { appointmentId: apt, minutes: 7 }).catch((e) => e);
  assert.ok(before instanceof CommandError);
  assert.equal(before.code, 'invalid-input');
  assert.doesNotMatch(before.message, /could not save|phone is full/);
});

test('#127 unchanged: an Accept whose write fails at commit before anything was saved puts the proposal back to waiting', async () => {
  const END = '2026-11-08T12:00:00.000Z';
  let t = Date.parse(END);
  const adapter = new MemoryAdapter();
  const core = await Core.open({ adapter, clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const coo = { type: 'human', role: 'coo' };
  const tech = { type: 'human', role: 'estates-tech' };
  const bot = { type: 'agent', role: 'estates-tech', agent: 'fault-helper' };
  await runCommand(core, 'ospeli_agents_add', { name: 'fault-helper', role: 'estates-tech', wards: ['ward-a1'], days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, coo);
  const asset = (await runCommand(core, 'ospeli_assets_list', { locationId: 'ward-a1' }, bot)).assets[0];
  const asked = await runCommand(core, 'ospeli_workorders_report_fault', { assetId: asset.id, fault: asset.faults.at(-1), priority: 'routine' }, bot);
  const status = async () => (await core.proposals()).find((p) => p.id === asked.proposal.id).status;
  // The command's event write fails once at commit; everything else saves.
  let failed = false;
  for (const fn of ['add', 'addMany']) {
    const real = adapter[fn].bind(adapter);
    adapter[fn] = async (store, recs) => { if (!failed && store === 'events') { failed = true; throw new DOMException('The write did not commit (stand-in).', 'UnknownError'); } return real(store, recs); };
  }
  const loud = quiet();
  try {
    await assert.rejects(runCommand(core, 'ospeli_proposals_accept', { id: asked.proposal.id }, tech), (e) => e instanceof CommandError && e.message === 'This phone could not save (UnknownError).');
  } finally { loud(); }
  assert.equal(failed, true);
  assert.equal(await status(), 'pending', 'nothing was saved, so it waits again');
  assert.equal((await runCommand(core, 'ospeli_proposals_accept', { id: asked.proposal.id }, tech)).status, 'accepted');
});
