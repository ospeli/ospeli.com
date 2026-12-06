// ospeli/ospeli#325 (pilot pack P2): the offline outbox. A change made on a connected device with
// no connection is kept on the device, counted as "waiting to send", and sent once when the
// connection is back: none lost, none made twice, also after the page is reopened while offline
// and when the answer to a send is lost on the way back (the server knows the change's key).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { MirrorAdapter, SiteLink, QUEUED, OFFLINE } = await import('../../web/app/core/site.js');
const { MemoryAdapter } = await import('../../web/app/core/db.js');
const { Core } = await import('../../web/app/core/core.js');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-outbox-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
// A site server with one connected device on a line that can go down (online) or lose the answer
// to the next change (dropAnswer). The device's storage (inner) outlives its page, as IndexedDB does.
async function device() {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: END, clock: () => new Date(t.now += 1000) });
  sites.push(site);
  await site.consoleLine('add device'); await site.consoleLine('ward phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1];
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const line = { online: true, dropAnswer: false, posts: 0 };
  const fetchAs = async (url, init = {}) => {
    if (!line.online) throw new TypeError('Failed to fetch');
    if (init.method === 'POST') line.posts += 1;
    const answer = await fetch(new URL(url, `${site.url}/app/`), { ...init, headers: { ...(init.headers || {}), Cookie: cookie, ...(init.method === 'POST' ? { Origin: site.url } : {}) } });
    if (init.method === 'POST' && line.dropAnswer) { line.dropAnswer = false; await answer.arrayBuffer(); throw new TypeError('Failed to fetch'); }
    return answer;
  };
  const inner = new MemoryAdapter();
  // Opening the page: a new copy and link over the same storage, as web/app/app.js does.
  const open = async () => {
    const mirror = new MirrorAdapter(inner);
    const link = new SiteLink({ mirror, fetch: fetchAs });
    link.core = await Core.open({ adapter: mirror });
    await link.countWaiting();
    return link;
  };
  let link = await open();
  const who = await link.session();
  await link.mirror.put('meta', { id: 'site-device', value: who.device });
  assert.equal(await link.pull(), true);
  const made = await link.run('ospeli_maps_create', { from: 'discharge' }, who.device.role);
  const mapId = made.map?.id || made.mapId || made.id;
  assert.ok(mapId);
  const step = (name) => ({ mapId, version: 'today', name, role: 'Housekeeping', wait: 30, work: 20 });
  const onSite = async (name) => JSON.stringify(await site.core.getMeta('process-maps')).split(`"${name}"`).length - 1;
  return { site, t, line, role: who.device.role, step, onSite, get link() { return link; }, reopen: async () => { link = await open(); return link; } };
}

test('done_when: 5 changes made offline arrive once each after reconnect, also with the page reopened offline in between', async () => {
  const d = await device();
  d.line.online = false;
  const names = ['Outbox one', 'Outbox two', 'Outbox three', 'Outbox four', 'Outbox five'];
  for (const name of names) {
    const err = await d.link.run('ospeli_maps_step_add', d.step(name), d.role).then(() => null, (e) => e);
    assert.equal(err?.code, 'offline', 'the screen is told it is not saved at the site yet');
    assert.equal(err.message, QUEUED);
  }
  assert.equal(d.link.waiting, 5, 'waiting to send: 5');
  for (const name of names) assert.equal(await d.onSite(name), 0, 'nothing reached the site while offline');
  // The page is closed and opened again with still no connection: the five are still held.
  const reopened = await d.reopen();
  assert.equal(reopened.waiting, 5, 'the outbox is kept on the device, not in the page');
  assert.equal(await reopened.pull(), false);
  assert.equal(reopened.waiting, 5);
  // The connection is back.
  d.line.online = true;
  assert.equal(await reopened.pull(), true);
  assert.equal(reopened.waiting, 0, 'nothing left waiting');
  for (const name of names) assert.equal(await d.onSite(name), 1, `"${name}" is on the site once`);
  // Order kept: the steps are on the map in the order they were made.
  const order = JSON.stringify(await d.site.core.getMeta('process-maps')).match(/Outbox (one|two|three|four|five)/g);
  assert.deepEqual(order, names);
  // Later syncs send nothing again.
  const posts = d.line.posts;
  assert.equal(await reopened.pull(), true);
  assert.equal(await reopened.pull(), true);
  assert.equal(d.line.posts, posts);
  for (const name of names) assert.equal(await d.onSite(name), 1);
});

test('reply lost: a change that reached the site but whose answer was lost, sent again 30 minutes later, is made once', async () => {
  const d = await device();
  d.line.dropAnswer = true;
  const err = await d.link.run('ospeli_maps_step_add', d.step('Lost reply step'), d.role).then(() => null, (e) => e);
  assert.equal(err?.code, 'offline');
  assert.equal(d.link.waiting, 1, 'the device cannot know it arrived: it keeps it');
  assert.equal(await d.onSite('Lost reply step'), 1);
  // No signal for half an hour: longer than the server keeps whole answers (ten minutes).
  d.line.online = false;
  d.t.now += 30 * 60 * 1000;
  assert.equal(await d.link.pull(), false);
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  assert.equal(d.link.waiting, 0);
  assert.equal(await d.onSite('Lost reply step'), 1, 'sent again with the same key, and not made twice');
});

test('reply lost while the outbox is being sent: the change stays waiting and is still made once', async () => {
  const d = await device();
  d.line.online = false;
  await d.link.run('ospeli_maps_step_add', d.step('Flush lost A'), d.role).catch(() => {});
  await d.link.run('ospeli_maps_step_add', d.step('Flush lost B'), d.role).catch(() => {});
  d.line.online = true;
  d.line.dropAnswer = true; // the first one sent from the outbox arrives, its answer does not
  await d.link.pull();
  assert.equal(d.link.waiting, 2, 'both still waiting: the first was not answered, the second waits its turn');
  assert.equal(await d.link.pull(), true);
  assert.equal(d.link.waiting, 0);
  assert.equal(await d.onSite('Flush lost A'), 1);
  assert.equal(await d.onSite('Flush lost B'), 1);
});

test('a change the site turns down when it arrives is taken out of the outbox and the person is told; the rest are sent', async () => {
  const d = await device();
  const told = [];
  d.link.onState((s) => { if (s.reason === 'not-sent') told.push(s.message); });
  d.line.online = false;
  await d.link.run('ospeli_maps_step_add', { ...d.step('Refused step'), mapId: 'map-does-not-exist' }, d.role).catch(() => {});
  await d.link.run('ospeli_maps_step_add', d.step('Kept step'), d.role).catch(() => {});
  assert.equal(d.link.waiting, 2);
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  assert.equal(d.link.waiting, 0);
  assert.equal(told.length, 1, 'one message for the change that was turned down');
  assert.ok(told[0].length > 5);
  assert.equal(await d.onSite('Kept step'), 1);
});

test('a page script cannot write the outbox through the copy', async () => {
  const d = await device();
  await assert.rejects(d.link.core.setMeta('site-outbox', [{ key: 'injected-0001', name: 'ospeli_maps_step_add', input: {} }]), /saved on the site/);
});

// #325 hold (merge run, 5 Dec 21:10 ET), lead's choice (a): accepting or declining a proposal is a
// person's decision on what the site holds now, so it is never kept for later. With no connection it
// is refused in place, as before (#86), and nothing waits in the outbox.
test('a decision on a proposal made with no connection is refused, not kept to send later', async () => {
  const d = await device();
  d.line.online = false;
  for (const [name, input] of [['ospeli_proposals_accept', { id: 'prop-x' }], ['ospeli_proposals_decline', { id: 'prop-x', reason: 'not now' }]]) {
    const err = await d.link.run(name, input, d.role).then(() => null, (e) => e);
    assert.equal(err?.code, 'offline');
    assert.equal(err.message, OFFLINE, 'the old words: not saved, try again when connected');
  }
  assert.equal(d.link.waiting, 0, 'nothing waits to send');
  assert.equal((await d.link.mirror.outbox()).length, 0);
  // An ordinary change offline is still kept (P2 unchanged).
  const err = await d.link.run('ospeli_maps_step_add', d.step('Still kept'), d.role).then(() => null, (e) => e);
  assert.equal(err?.message, QUEUED);
  assert.equal(d.link.waiting, 1);
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  assert.equal(await d.onSite('Still kept'), 1);
});
