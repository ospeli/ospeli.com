// The site server's device refusals (#96) have the gap #50 item 2 closed for agent refusals: the same
// refusal again within a minute is counted, and the count went onto the next row for that device,
// command and reason. With no next row it never reached the hash-chained trail: it sat in the
// server's memory and was lost when Ospeli stopped. Now the counts are kept beside the trail and
// written as one device.refused row of repeats before the 7-day prune and at the next start, as
// item 9 of the panel's night list 2 does for agents. The address a made-up cookie came from is
// never kept. Synthetic data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { ROLES } = await import('../../web/app/core/model.js');
const { actionLabel } = await import('../../web/app/modules/data.js');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-device-flush-'));
const open = new Set();
after(async () => { for (const s of open) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function start(file = join(dir, `site-${++n}.db`), t = { now: Date.parse(END) }) {
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(t.now += 1), notify: () => {} });
  open.add(site);
  const call = async (method, path, { cookie, body } = {}) => {
    const res = await fetch(site.url + path, {
      method, redirect: 'manual',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(method !== 'GET' ? { Origin: site.url } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, text: await res.text() };
  };
  const stop = async () => { open.delete(site); await site.close(); };
  return { site, call, t, file, stop, rows: async () => (await site.core.auditLog()).filter((e) => e.action === 'device.refused') };
}
const roleNumber = (id) => String(ROLES.findIndex((r) => r.id === id) + 1);
async function connect(s) {
  await s.site.consoleLine('add device'); await s.site.consoleLine('ward tablet');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await s.site.consoleLine(roleNumber('ward-nurse')))[1];
  const r = await s.call('POST', '/api/v1/devices/pair', { body: { code } });
  assert.equal(r.status, 200, r.text);
  return r.headers.get('set-cookie').split(';')[0];
}
const setAccess = (s, cookie) => s.call('POST', '/api/v1/commands/ospeli_agents_set_access', { cookie, body: { input: { allowed: true, wards: {} } } });

test('device refusals counted with no next row are written at the next start, once, with the row they followed', async () => {
  const s = await start();
  const cookie = await connect(s);
  for (let i = 0; i < 4; i++) assert.equal((await setAccess(s, cookie)).status, 403);
  assert.equal((await s.rows()).length, 1, 'one row, three counted');
  await s.stop();

  const again = await start(s.file, s.t);
  const rows = await again.rows();
  assert.equal(rows.length, 2, 'the count is in the trail after the restart');
  const row = rows.at(-1);
  assert.deepEqual({ type: row.actorType, role: row.actorRole, via: row.via, device: row.device }, { type: 'human', role: 'ward-nurse', via: 'app', device: 'ward tablet' });
  assert.equal(row.detail.command, 'ospeli_agents_set_access');
  assert.equal(row.detail.reason, rows[0].detail.reason);
  assert.equal(row.detail.flushed, 'start');
  assert.equal(row.detail.repeats.count, 3);
  assert.ok(row.detail.repeats.first <= row.detail.repeats.last);
  assert.match(actionLabel(row), /^Refused from a device 3 more times since the row before: /);
  await again.stop();

  // Nothing left: a third start writes nothing.
  const third = await start(s.file, s.t);
  assert.equal((await third.rows()).length, 2);
  assert.ok((await third.site.core.auditCheck()).ok);
});

test('before the 7-day prune, a device\'s counted repeats are written ahead of the row that prunes them', async () => {
  const s = await start();
  const cookie = await connect(s);
  for (let i = 0; i < 3; i++) await setAccess(s, cookie);
  s.t.now += 8 * 864e5;
  // Another refusal, for another command, eight days on: the old count is written first.
  assert.equal((await s.call('POST', '/api/v1/commands/ospeli_beds_board', { cookie, body: { input: { note: 'x' } } })).status, 400);
  const rows = await s.rows();
  assert.equal(rows.length, 3);
  assert.equal(rows[1].detail.flushed, 'prune');
  assert.equal(rows[1].detail.command, 'ospeli_agents_set_access');
  assert.equal(rows[1].detail.repeats.count, 2);
  assert.equal(rows[2].detail.command, 'ospeli_beds_board');
  assert.equal(rows[2].detail.flushed, undefined);
  // Written once: a restart finds nothing waiting.
  await s.stop();
  const again = await start(s.file, s.t);
  assert.equal((await again.rows()).length, 3);
});

test('a made-up cookie\'s count is written too, and the address it came from is never kept', async () => {
  const s = await start();
  const fake = `ospeli_device=osd_${'ab'.repeat(4)}_${'A'.repeat(43)}`;
  for (let i = 0; i < 3; i++) assert.equal((await s.call('GET', '/api/v1/sync', { cookie: fake })).status, 401);
  const kept = JSON.stringify(await s.site.core.getMeta('device-refusals', null));
  assert.ok(kept && kept !== 'null', 'the count is kept beside the trail');
  assert.doesNotMatch(kept, /127\.0\.0\.1|::1|localhost/, 'no address');
  await s.stop();
  const again = await start(s.file, s.t);
  const rows = await again.rows();
  assert.equal(rows.length, 2);
  assert.deepEqual({ type: rows[1].actorType, reason: rows[1].detail.reason, flushed: rows[1].detail.flushed, count: rows[1].detail.repeats.count },
    { type: 'system', reason: 'device-unknown', flushed: 'start', count: 2 });
  assert.equal(actionLabel(rows[1]), 'Turned away 2 more times since the row before: a device pass this site never gave out, or a made-up one');
});

test('a start with nothing waiting writes nothing', async () => {
  const s = await start();
  const cookie = await connect(s);
  await setAccess(s, cookie);
  await s.stop();
  const again = await start(s.file, s.t);
  assert.equal((await again.rows()).length, 1);
});

test('a reset wipes the trail and the counts of its rows with it', async () => {
  const s = await start();
  const cookie = await connect(s);
  for (let i = 0; i < 3; i++) await setAccess(s, cookie);
  await s.site.core.reset('system');
  assert.equal(await s.site.core.getMeta('device-refusals', null), null);
});
