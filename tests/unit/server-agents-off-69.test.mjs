// ospeli/ospeli#69, Domain lead points 1 and 2 (panel night list 2, item 7).
// 1. With agents stopped, or the agent past its end date, a reused Idempotency-Key with another body
//    gets the agents-off (or ended) answer, recorded as such, before any 409: the 409 would tell a
//    shut-out agent that its key was used, and was not recorded as agents-off.
// 2. In that state whoami gives unit ids only: no unit names reach an agent that is shut out.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { agentList } = await import('../../web/app/core/commands.js');
const { readyBeds } = await import('./hospital-clock.mjs');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-server-69-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function start() {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: END, clock: () => new Date(t.now += 1000) });
  sites.push(site);
  const call = async (method, path, { key, body, headers = {} } = {}) => {
    const res = await fetch(site.url + path, {
      method,
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  const cmd = (key, name, input, idem) => call('POST', `/api/v1/commands/${name}`, { key, body: { input }, headers: { 'Idempotency-Key': idem } });
  return { site, call, cmd, t };
}
const lastRefusal = async (site) => (await site.core.auditLog()).filter((e) => e.action === 'agent.refused').at(-1);
const wardNames = async (site) => (await site.core.listEntities('ward')).map((w) => w.name);

test('#69: agents stopped: a reused Idempotency-Key with another body gets the agents-off answer, not 409; whoami gives unit ids only', async () => {
  const { site, call, cmd } = await start();
  await site.addAgent({ name: 'night-helper', role: 'bed-manager', wards: ['ward-a1'], days: 5 });
  const { key } = await site.issueKey('night-helper');
  const ready = await readyBeds(site.core, 2, 'ward-a1');
  const first = await cmd(key, 'ospeli_beds_take_out_of_service', { bedId: ready[0].id, reason: 'Electrical' }, 'reuse-0001');
  assert.equal(first.json.result.status, 'proposed');
  // While agents are on, whoami names the units (unchanged).
  const on = (await call('GET', '/api/v1/whoami', { key })).json.whoami;
  assert.ok(on.units[0].name && on.units[0].name !== 'ward-a1', 'a unit name while agents are on');

  await site.consoleLine('stop agents');
  const other = await cmd(key, 'ospeli_beds_take_out_of_service', { bedId: ready[1].id, reason: 'Electrical' }, 'reuse-0001');
  assert.equal(other.status, 403, 'not 409');
  assert.equal(other.json.error.code, 'agents-off');
  assert.match(other.json.error.fix, /start agents/);
  const row = await lastRefusal(site);
  assert.equal(row.detail.command, 'ospeli_beds_take_out_of_service');
  assert.equal(row.detail.code, 'agents-off'); assert.equal(row.detail.reason, 'dial-off');
  assert.equal((await site.core.proposals()).length, 1, 'nothing queued');

  const me = await call('GET', '/api/v1/whoami', { key });
  assert.equal(me.status, 200);
  assert.equal(me.json.whoami.dial, 'off');
  assert.deepEqual(me.json.whoami.units, [{ id: 'ward-a1' }], 'unit ids only');
  const text = JSON.stringify(me.json);
  for (const name of await wardNames(site)) assert.ok(!text.includes(`"${name}"`), `no unit name (${name})`);
});

test('#69: agent past its end date: a reused Idempotency-Key with another body gets the ended answer, not 409; whoami gives unit ids only', async () => {
  const { site, call, cmd, t } = await start();
  await site.addAgent({ name: 'night-helper', role: 'bed-manager', wards: ['ward-a1'], days: 1 });
  const { key } = await site.issueKey('night-helper');
  const until = Date.parse((await agentList(site.core)).find((a) => a.name === 'night-helper').until);
  const ready = await readyBeds(site.core, 2, 'ward-a1');
  t.now = until - 3600e3; // an hour before the end date
  const first = await cmd(key, 'ospeli_beds_take_out_of_service', { bedId: ready[0].id, reason: 'Electrical' }, 'reuse-0002');
  assert.equal(first.json.result.status, 'proposed');
  t.now = until + 3600e3; // an hour after: still inside the key's 24 hours
  const other = await cmd(key, 'ospeli_beds_take_out_of_service', { bedId: ready[1].id, reason: 'Electrical' }, 'reuse-0002');
  assert.equal(other.status, 403, 'not 409');
  assert.equal(other.json.error.code, 'forbidden');
  assert.match(other.json.error.fix, /setup agent/);
  const row = await lastRefusal(site);
  assert.equal(row.detail.command, 'ospeli_beds_take_out_of_service');
  assert.equal(row.detail.reason, 'ended');

  const me = (await call('GET', '/api/v1/whoami', { key })).json.whoami;
  assert.equal(me.ended, true);
  assert.deepEqual(me.units, [{ id: 'ward-a1' }], 'unit ids only');
  for (const name of await wardNames(site)) assert.ok(!JSON.stringify(me).includes(`"${name}"`), `no unit name (${name})`);
});
