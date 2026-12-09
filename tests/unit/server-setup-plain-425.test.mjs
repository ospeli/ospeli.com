// ospeli/ospeli#425: a window started with --plain-http for a first look on made-up data must not
// carry the site's own setup over the unencrypted link. `setup site` removes the made-up mark,
// and the start check (#92) that refuses unmarked data over plain http runs only at start. So in
// a window that answers other computers over plain http, `setup site` is refused in plain words
// before any question is asked: nothing is changed, the made-up data stays as it was, and the
// phones paired for the first look keep only made-up data. Synthetic data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');

const END = '2026-11-10T14:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-setup-plain-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
let n = 0;
async function start(opts = {}) {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: END, clock: () => new Date(t.now += 100), notify: () => {}, ...opts });
  sites.push(site);
  return site;
}
const call = (site, method, path, { cookie, body } = {}) => fetch(site.url + path, {
  method,
  headers: { ...(cookie ? { Cookie: cookie } : {}), ...(method !== 'GET' ? { Origin: site.url } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
async function pairOne(site) {
  for (const line of ['add device', 'front desk tablet']) await site.consoleLine(line);
  const words = await site.consoleLine('2');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(words)[1];
  const r = await call(site, 'POST', '/api/v1/devices/pair', { body: { code } });
  assert.equal(r.status, 200, await r.clone().text());
  return r.headers.get('set-cookie').split(';')[0];
}
// The four answers, made up, then yes.
const ANSWERS = ['Hilltop, Lakeside', 'Mon-Fri 08:00-16:00', '1,3', '45', 'yes'];

test('#425: started with --plain-http on the network, `setup site` is refused in plain words and changes nothing', async () => {
  const site = await start({ host: '0.0.0.0' });
  assert.match(site.shareUrl, /^http:/, 'the first-look window: plain http to other computers');
  const cookie = await pairOne(site);
  assert.equal((await call(site, 'GET', '/api/v1/session', { cookie })).status, 200);
  const before = { synthetic: await site.core.getMeta('synthetic', null), generator: await site.core.getMeta('generator', null), entities: (await site.core.listEntities()).length, audit: (await site.core.auditLog()).length };
  assert.equal(before.synthetic, true);

  const said = await site.consoleLine('setup site');
  assert.match(said, /restart without --plain-http first/i);
  assert.match(said, /Nothing was changed/);
  // The person answers the questions and yes anyway: none of it is taken as setup answers.
  for (const line of ANSWERS) await site.consoleLine(line);
  for (const word of ['set up site', 'setup clinic']) assert.match(await site.consoleLine(word), /restart without --plain-http first/i);

  // done_when 1: no setup reached the plain link; the data is still the made-up example.
  assert.equal(await site.core.getMeta('synthetic', null), true, 'still marked made-up');
  assert.deepEqual(await site.core.getMeta('generator', null), before.generator);
  assert.equal((await site.core.listEntities()).length, before.entities);
  assert.ok(!(await site.core.auditLog()).some((e) => e.action === 'setup.finished'), 'no setup.finished in the trail');
  assert.equal((await site.core.auditLog()).length, before.audit, 'nothing new in the trail');
  // The window does not offer a word it refuses.
  assert.doesNotMatch(await site.banner(), /setup site/);
  // done_when 2 does not arise: the device paired for the first look still holds made-up data only.
  assert.equal((await call(site, 'GET', '/api/v1/session', { cookie })).status, 200);
});

test('#425: on this computer only (no network link), `setup site` still works as before', async () => {
  const site = await start();
  assert.match(site.url, /^http:\/\/127\.0\.0\.1:/);
  assert.match(await site.banner(), /setup site/);
  assert.match(await site.consoleLine('setup site'), /^1 of 4\./);
  let out = '';
  for (const line of ANSWERS) out = await site.consoleLine(line);
  assert.match(out, /is set up: 2 sites/);
  assert.ok((await site.core.auditLog()).some((e) => e.action === 'setup.finished'));
});
