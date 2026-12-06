// ospeli/ospeli#343 (pilot pack P13): practice mode. A person switches it on under Me; taps then
// save nothing to the real event log (nor the trail, the places or the settings), and nothing is
// sent to the site server: practice changes never enter the outbox. Leaving practice throws the
// practice changes away. With practice off the real path is unchanged.
// done_when: 10 practice taps leave the stored event log unchanged, byte for byte, and the outbox empty.
// Synthetic data only (Example Polyclinic, Example General Hospital).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { Core, PRACTICE_REFUSED } = await import('../../web/app/core/core.js');
const { MemoryAdapter, STORES } = await import('../../web/app/core/db.js');
const { loadHospital } = await import('./hospital-clock.mjs');
const { runCommand } = await import('../../web/app/core/commands.js');
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { MirrorAdapter, SiteLink } = await import('../../web/app/core/site.js');

const MIN = 60e3;
const TUE = '2026-11-10T13:00:00.000Z'; // Tuesday 09:00 at Example Polyclinic: a clinic running
// Everything the storage holds, as text, store by store: "byte for byte".
const stored = (adapter) => Object.fromEntries(STORES.map((s) => [s, JSON.stringify([...adapter.data[s].entries()])]));

async function polyclinic() {
  let t = Date.parse(TUE);
  const store = new MemoryAdapter();
  const core = await Core.open({ adapter: store, clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: TUE, example: 'polyclinic' }); // the clock held still while it is stored (#133)
  const run = (name, input, role = 'clinic-receptionist') => runCommand(core, name, input, { type: 'human', role });
  // One tap at the front desk: the next step for the first patient who has one.
  const NEXT = { booked: 'arrived', arrived: 'called', called: 'finished' };
  const tap = async () => {
    t += 5 * MIN;
    const q = await run('ospeli_clinics_queue', {});
    const p = q.patients.find((x) => NEXT[x.state]);
    assert.ok(p, 'someone in the queue has a next step');
    const r = await run('ospeli_slots_step', { appointmentId: p.appointmentId, step: NEXT[p.state], expectedState: p.state });
    assert.equal(r.events.length, 1, 'the tap wrote one event (in practice)');
    return p.appointmentId;
  };
  return { core, store, run, tap };
}

test('done_when: 10 practice taps leave the stored event log unchanged, byte for byte; leaving practice throws them away', async () => {
  const { core, store, tap } = await polyclinic();
  const before = stored(store);
  const count = await core.eventCount();
  const last = (await core.events()).at(-1);
  assert.equal(core.practice, false);

  assert.equal(await core.startPractice(), true);
  assert.equal(core.practice, true);
  for (let i = 0; i < 10; i += 1) await tap();
  // While practising, the person sees their practice taps, as a real tap would show.
  assert.equal(await core.eventCount(), count + 10, 'practice taps show while practising');
  assert.deepEqual(stored(store), before, 'nothing of the 10 taps reached the storage: events, trail, places, settings');

  assert.equal(await core.endPractice(), true);
  assert.equal(core.practice, false);
  assert.deepEqual(stored(store), before, 'storage unchanged after leaving practice');
  assert.equal(await core.eventCount(), count, 'the event log has the same number of events');
  assert.deepEqual((await core.events()).at(-1), last, 'and the same last event');

  // Practice off: the real path is as before. The next tap is stored, numbered after the real log.
  await tap();
  assert.equal(await core.eventCount(), count + 1);
  assert.equal((await core.events()).at(-1).seq, last.seq + 1);
  assert.equal(store.data.events.size, count + 1, 'a real tap is stored');
});

test('practice starts from the log as it is, twice in a row, and the trail entries of practice go too', async () => {
  const { core, store, tap } = await polyclinic();
  const before = stored(store);
  for (let round = 0; round < 2; round += 1) {
    await core.startPractice();
    assert.equal(await core.startPractice(), false, 'already practising: nothing changes');
    await tap();
    await core.record('clinic-receptionist', 'role.changed', null, { from: 'a', to: 'b' });
    await core.setMeta('role', 'clinic-nurse');
    assert.equal(await core.getMeta('role'), 'clinic-nurse', 'a setting changed in practice shows in practice');
    await core.endPractice();
    assert.equal(await core.endPractice(), false, 'not practising: nothing changes');
    assert.deepEqual(stored(store), before);
    assert.notEqual(await core.getMeta('role'), 'clinic-nurse', 'and is gone after it');
  }
});

test('in practice, export, import and reset are refused in plain words, and nothing changes', async () => {
  const { core, store } = await polyclinic();
  const before = stored(store);
  const file = await core.exportData();
  await core.startPractice();
  await assert.rejects(core.exportData(), (e) => e.message === PRACTICE_REFUSED);
  await assert.rejects(core.importData(file, 'system'), (e) => e.message === PRACTICE_REFUSED);
  await assert.rejects(core.reset('system'), (e) => e.message === PRACTICE_REFUSED);
  assert.match(PRACTICE_REFUSED, /^Practice is on/);
  await core.endPractice();
  assert.deepEqual(stored(store).events, before.events);
});

// ---- a device connected to its site's server ----
const dir = mkdtempSync(join(tmpdir(), 'ospeli-practice-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
const END = '2026-11-08T12:00:00.000Z';

async function device() {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${sites.length + 1}.db`), port: 0, end: END, clock: () => new Date(t.now += 1000) });
  sites.push(site);
  await site.consoleLine('add device'); await site.consoleLine('practice phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1];
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const line = { online: true, posts: 0 };
  const fetchAs = async (url, init = {}) => {
    if (!line.online) throw new TypeError('Failed to fetch');
    if (init.method === 'POST') line.posts += 1;
    return fetch(new URL(url, `${site.url}/app/`), { ...init, headers: { ...(init.headers || {}), Cookie: cookie, ...(init.method === 'POST' ? { Origin: site.url } : {}) } });
  };
  const inner = new MemoryAdapter();
  const mirror = new MirrorAdapter(inner);
  const link = new SiteLink({ mirror, fetch: fetchAs });
  link.core = await Core.open({ adapter: mirror });
  const who = await link.session();
  await link.mirror.put('meta', { id: 'site-device', value: who.device });
  assert.equal(await link.pull(), true);
  return { site, line, link, inner, role: who.device.role };
}

test('done_when on a connected device: 10 practice taps, online and offline, send nothing and leave the outbox empty', async () => {
  const d = await device();
  const made = await d.link.run('ospeli_maps_create', { from: 'discharge' }, d.role);
  const mapId = made.map?.id || made.mapId || made.id;
  assert.ok(mapId);
  await d.link.pull();
  const siteBefore = { events: await d.site.core.eventCount(), maps: JSON.stringify(await d.site.core.getMeta('process-maps')) };
  const deviceBefore = stored(d.inner);
  const posts = d.line.posts;

  await d.link.core.startPractice();
  for (let i = 0; i < 10; i += 1) {
    d.line.online = i < 5; // five with a connection, five without
    const out = await d.link.run('ospeli_maps_step_add', { mapId, version: 'today', name: `Practice step ${i + 1}`, role: 'Housekeeping', wait: 30, work: 20 }, d.role);
    assert.ok(out, 'the practice tap works on the device');
  }
  assert.equal(d.line.posts, posts, 'nothing was sent to the site');
  assert.deepEqual(await d.link.mirror.outbox(), [], 'the outbox is empty');
  assert.equal(d.link.waiting, 0);
  assert.deepEqual(stored(d.inner), deviceBefore, 'the device\'s copy of the site is unchanged');
  assert.match(JSON.stringify(await d.link.core.getMeta('process-maps')), /Practice step 10/, 'the practice steps show while practising');

  d.line.online = true;
  assert.equal(await d.link.pull(), true, 'syncs carry on while practising');
  assert.deepEqual(await d.link.mirror.outbox(), []);
  await d.link.core.endPractice();
  assert.equal(await d.site.core.eventCount(), siteBefore.events, 'the site\'s event log is unchanged');
  assert.equal(JSON.stringify(await d.site.core.getMeta('process-maps')), siteBefore.maps, 'the site\'s maps are unchanged');
  assert.doesNotMatch(JSON.stringify(await d.link.core.getMeta('process-maps')), /Practice step/, 'and the practice steps are gone from the device');

  // Practice off: a change with no connection waits in the outbox, as before (#325).
  d.line.online = false;
  const err = await d.link.run('ospeli_maps_step_add', { mapId, version: 'today', name: 'Real step', role: 'Housekeeping', wait: 30, work: 20 }, d.role).then(() => null, (e) => e);
  assert.equal(err?.code, 'offline');
  assert.equal((await d.link.mirror.outbox()).length, 1);
});
