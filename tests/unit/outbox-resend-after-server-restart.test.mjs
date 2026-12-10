// Audit finding (#325): the server remembers a device change's key in memory only (deviceKeys,
// deviceAnswers). A change that reached the site but whose answer was lost stays in the phone's
// outbox; if the site's computer restarts before the phone is back (a power cut), the phone sends
// it again with the same key and the site makes it a second time.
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
const dir = mkdtempSync(join(tmpdir(), 'ospeli-outbox-restart-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

test('a change whose answer was lost is made once, even when the site restarts before the phone resends it', async () => {
  const file = join(dir, 'site.db');
  const t = { now: Date.parse(END) };
  const boot = async () => { const s = await startServer({ file, port: 0, end: END, clock: () => new Date(t.now += 1000) }); sites.push(s); return s; };
  let site = await boot();
  await site.consoleLine('add device'); await site.consoleLine('ward phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1];
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const line = { online: true, dropAnswer: false };
  const fetchAs = async (url, init = {}) => {
    if (!line.online) throw new TypeError('Failed to fetch');
    const answer = await fetch(new URL(url, `${site.url}/app/`), { ...init, headers: { ...(init.headers || {}), Cookie: cookie, ...(init.method === 'POST' ? { Origin: site.url } : {}) } });
    if (init.method === 'POST' && line.dropAnswer) { line.dropAnswer = false; await answer.arrayBuffer(); throw new TypeError('Failed to fetch'); }
    return answer;
  };
  const mirror = new MirrorAdapter(new MemoryAdapter());
  const link = new SiteLink({ mirror, fetch: fetchAs });
  link.core = await Core.open({ adapter: mirror });
  const who = await link.session();
  assert.equal(await link.pull(), true);
  const made = await link.run('ospeli_maps_create', { from: 'discharge' }, who.device.role);
  const mapId = made.map?.id || made.mapId || made.id;
  const onSite = async (name) => JSON.stringify(await site.core.getMeta('process-maps')).split(`"${name}"`).length - 1;

  line.dropAnswer = true;
  await link.run('ospeli_maps_step_add', { mapId, version: 'today', name: 'Restart step', role: 'Housekeeping', wait: 30, work: 20 }, who.device.role).catch(() => {});
  assert.equal(await onSite('Restart step'), 1, 'it reached the site');
  assert.equal(link.waiting, 1, 'the phone could not know: it keeps it');
  line.online = false;
  await site.close(); // the site's computer restarts
  site = await boot();
  line.online = true;
  assert.equal(await link.pull(), true);
  assert.equal(link.waiting, 0);
  assert.equal(await onSite('Restart step'), 1, 'made once, not twice');
});
