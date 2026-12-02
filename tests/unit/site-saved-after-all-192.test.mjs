// ospeli/ospeli#192 point 3 (after #109). A change whose answer was lost shows "Not saved ... Try
// again" for about three seconds. A sync in that time settles the change, so a tap on the same
// change after it is a new change: if the first one had in fact arrived, that tap made it twice.
// The sync after a lost answer now asks the server whether that change (its key) was carried out,
// and the link says "saved-after-all" to the page, which replaces the message. Only the server's
// own memory of the key counts: a change that never reached the server is never said to be saved.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { MirrorAdapter, SiteLink } = await import('../../web/app/core/site.js');
const { MemoryAdapter } = await import('../../web/app/core/db.js');
const { Core } = await import('../../web/app/core/core.js');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-saved-after-all-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function device() {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: END, clock: () => new Date(t.now += 1000) });
  sites.push(site);
  await site.consoleLine('add device'); await site.consoleLine('ward phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1];
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  // dropAnswer: the change reaches the server, its answer is lost. dropChange: it never reaches it.
  const line = { dropAnswer: false, dropChange: false };
  const fetchAs = async (url, init = {}) => {
    if (init.method === 'POST' && line.dropChange) { line.dropChange = false; throw new TypeError('Failed to fetch'); }
    const answer = await fetch(new URL(url, `${site.url}/app/`), { ...init, headers: { ...(init.headers || {}), Cookie: cookie, ...(init.method === 'POST' ? { Origin: site.url } : {}) } });
    if (init.method === 'POST' && line.dropAnswer) { line.dropAnswer = false; await answer.arrayBuffer(); throw new TypeError('Failed to fetch'); }
    return answer;
  };
  const mirror = new MirrorAdapter(new MemoryAdapter());
  const link = new SiteLink({ mirror, fetch: fetchAs });
  const who = await link.session();
  await mirror.put('meta', { id: 'site-device', value: who.device });
  link.core = await Core.open({ adapter: mirror });
  assert.equal(await link.pull(), true);
  const made = await link.run('ospeli_maps_create', { from: 'discharge' }, who.device.role);
  const mapId = made.map?.id || made.mapId || made.id;
  const step = { mapId, version: 'today', name: 'Audit step', role: 'Housekeeping', wait: 30, work: 20 };
  const said = [];
  link.onState((s) => said.push(s.reason));
  return { link, line, role: who.device.role, step, said };
}

test('a lost answer, then a sync that finds the change was made: the link says saved-after-all, once', async () => {
  const d = await device();
  d.line.dropAnswer = true;
  const first = await d.link.run('ospeli_maps_step_add', d.step, d.role).then(() => null, (e) => e);
  assert.equal(first?.code, 'offline');
  assert.equal(await d.link.pull(), true);
  assert.deepEqual(d.said.filter((r) => r === 'saved-after-all'), ['saved-after-all'], 'the page is told the change was saved after all');
  assert.equal(await d.link.pull(), true);
  assert.equal(d.said.filter((r) => r === 'saved-after-all').length, 1, 'said once, not on every later sync');
});

test('a change that never reached the server: the sync never says it was saved', async () => {
  const d = await device();
  d.line.dropChange = true;
  const first = await d.link.run('ospeli_maps_step_add', d.step, d.role).then(() => null, (e) => e);
  assert.equal(first?.code, 'offline');
  assert.equal(await d.link.pull(), true);
  assert.equal(d.said.includes('saved-after-all'), false);
});

test('the server answers about a key only for the device that sent it, and refuses a malformed key', async () => {
  const d = await device();
  d.line.dropAnswer = true;
  await d.link.run('ospeli_maps_step_add', d.step, d.role).catch(() => {});
  const key = d.link.unsure.key;
  // A second device asking about the first device's key hears nothing about it.
  const other = await device();
  const st = await other.link.mirror.syncState();
  const r = await other.link._call(`/sync?epoch=${encodeURIComponent(st.epoch)}&rev=${st.rev}&events=${st.events}&audit=${st.audit}&unsure=${key}`);
  assert.equal(r.ok, true);
  assert.equal(r.body.unsure, 'unknown');
  const bad = await other.link._call('/sync?unsure=%3Cno%3E');
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 400);
});
