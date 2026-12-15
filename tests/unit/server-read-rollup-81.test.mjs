// ospeli/ospeli#81 point 2: one chained audit entry per agent read does not scale (120 calls a
// minute per key is about 170,000 entries a day for one agent). On the site server an agent's
// reads are rolled up per key and fixed interval into one chained entry, "agent.reads", with
// { key, from, to, count, commands, unitsSeen }. Proposals, refusals, dry runs and any read that
// names a patient code stay one entry each. The roll-up is written when its interval closes or
// when the server stops; reads not yet written survive a crash. The chain still verifies, and a
// changed roll-up entry still fails the self-check. Everything here is made up.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer, READ_ROLLUP_MINUTES } = await import('../../tools/ospeli-server/site-server.mjs');
const { verifyChain } = await import('../../web/app/core/audit.js');
const { readyBeds } = await import('./hospital-clock.mjs');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-rollup-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
// The clock stands still unless a test moves it, so a run of reads falls in one interval.
async function start({ file = join(dir, `site-${++n}.db`), t = { now: Date.parse(END) }, ...opts } = {}) {
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(t.now), callsPerMinute: 5000, ...opts });
  sites.push(site);
  const cmd = async (key, name, input = {}, extra = {}) => {
    const res = await fetch(`${site.url}/api/v1/commands/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ input, ...extra }) });
    return { status: res.status, json: await res.json() };
  };
  return { site, cmd, t, file, audit: () => site.core.auditLog() };
}
async function letIn(site, name = 'night-helper', units = '1') {
  for (const line of ['setup agent', name, '2', units]) await site.consoleLine(line);
  const out = await site.consoleLine('');
  return /osk_[0-9a-f]{8}_[A-Za-z0-9_-]{32}/.exec(out)[0];
}
const keyId = (key) => key.slice(4, 12);
const singles = (log) => log.filter((e) => e.action === 'agent.read');
const rolled = (log) => log.filter((e) => e.action === 'agent.reads');

test('1000 reads by one key in one interval are one chained entry, not 1000', async () => {
  const { site, cmd, audit } = await start();
  const key = await letIn(site);
  const before = (await audit()).length;
  for (let i = 0; i < 1000; i += 1) {
    const r = await cmd(key, i % 2 ? 'ospeli_tasks_kinds' : 'ospeli_assets_list', i % 2 ? {} : { locationId: 'ward-a1', limit: 1 });
    assert.equal(r.status, 200);
  }
  // Still inside the interval: nothing has been written for these reads yet.
  assert.equal((await audit()).length - before, 0, `1000 reads wrote ${(await audit()).length - before} entries`);
  await site.flushReads({ all: true });
  const added = (await audit()).slice(before);
  assert.equal(singles(added).length, 0);
  assert.equal(added.length, 1, `1000 reads should leave one entry, left ${added.length}`);
  const [e] = added;
  assert.equal(e.action, 'agent.reads');
  assert.equal(e.actorType, 'agent'); assert.equal(e.agent, 'night-helper'); assert.equal(e.via, 'api'); assert.equal(e.actorRole, 'bed-manager');
  assert.deepEqual(e.detail, { key: keyId(key), from: END, to: END, count: 1000, commands: { ospeli_assets_list: 500, ospeli_tasks_kinds: 500 }, unitsSeen: ['ward-a1'] });
  assert.ok(!JSON.stringify(e).includes(key.slice(13)), 'the key itself is never stored');
  assert.deepEqual(await site.core.verifyAudit(), { ok: true });
});

test('an interval closes: its reads are written as it ends, and the next interval starts its own entry', async () => {
  const { site, cmd, t, audit } = await start();
  const key = await letIn(site);
  const other = await letIn(site, 'day-helper');
  const before = (await audit()).length;
  const step = READ_ROLLUP_MINUTES * 60000;
  t.now = Math.floor(Date.parse(END) / step) * step + step; // the start of an interval
  const first = new Date(t.now).toISOString();
  await cmd(key, 'ospeli_beds_board', { wardId: 'ward-a1', limit: 1 });
  await cmd(other, 'ospeli_agents_access', {});
  t.now += step - 1000;
  const last = new Date(t.now).toISOString();
  await cmd(key, 'ospeli_kpi_list', {});
  await fetch(`${site.url}/api/v1/whoami`, { headers: { Authorization: `Bearer ${key}` } });
  await site.flushReads(); // the timer's job: only intervals that have closed
  assert.equal((await audit()).length, before, 'the interval is still open');
  t.now += 1000; // the next interval
  await site.flushReads();
  const added = (await audit()).slice(before);
  assert.equal(added.length, 2, 'one entry per key');
  const mine = added.find((e) => e.agent === 'night-helper');
  assert.deepEqual(mine.detail, { key: keyId(key), from: first, to: last, count: 3, commands: { ospeli_beds_board: 1, ospeli_kpi_list: 1, whoami: 1 }, unitsSeen: ['ward-a1'] });
  assert.equal(added.find((e) => e.agent === 'day-helper').detail.count, 1);
  // A read in the new interval goes into a new entry; one in an interval already past is written
  // by the next read from that key, without waiting for the timer.
  await cmd(key, 'ospeli_beds_board', { wardId: 'ward-a1', limit: 1 });
  t.now += step;
  await cmd(key, 'ospeli_beds_board', { wardId: 'ward-a1', limit: 1 });
  const later = (await audit()).slice(before + 2);
  assert.equal(later.length, 1);
  assert.equal(later[0].detail.count, 1);
  assert.deepEqual(await site.core.verifyAudit(), { ok: true });
});

test('stay single: a read naming a patient code, a failed read, a proposal, a refusal and a dry run', async () => {
  const { site, cmd, audit } = await start();
  // Every unit: a patient code is read only by an agent allowed on every ward (#126).
  const key = await letIn(site, 'night-helper', 'all');
  const free = await cmd(key, 'ospeli_beds_find_free', { wardId: 'ward-a1' });
  const enc = free.json.result.waiting[0]?.encounter;
  assert.ok(enc, 'the made-up hospital has someone waiting');
  const [empty] = await readyBeds(site.core, 1, 'ward-a1');
  const before = (await audit()).length;
  assert.equal((await cmd(key, 'ospeli_beds_find_free', { forEncounter: enc })).status, 200);
  assert.equal((await cmd(key, 'ospeli_codes_get', { code: enc })).status, 200);
  assert.equal((await cmd(key, 'ospeli_beds_get', { bedId: 'ward-a1-bed-99' })).status, 404); // a failed read
  const bed = (await cmd(key, 'ospeli_beds_board', { wardId: 'ward-a1' })).json.result.beds.find((b) => b.id === empty.id);
  assert.equal((await cmd(key, 'ospeli_beds_take_out_of_service', { bedId: bed.id, reason: 'Electrical' })).json.result.status, 'proposed');
  assert.equal((await cmd(key, 'ospeli_agents_set_access', { allowed: true })).status, 403); // refused: people only
  assert.equal((await cmd(key, 'ospeli_beds_board', { wardId: 'ward-a1' }, { dryRun: true })).status, 200);
  const now = (await audit()).slice(before);
  const named = singles(now).filter((e) => JSON.stringify(e.detail.input).includes(enc));
  assert.equal(named.length, 2, 'each read that names the patient code is its own entry');
  assert.ok(named.every((e) => e.agent === 'night-helper' && e.via === 'api'));
  assert.equal(singles(now).filter((e) => e.detail.outcome === 'not-found').length, 1, 'a failed read is its own entry');
  for (const action of ['agent.proposed', 'agent.refused', 'agent.dry-run']) assert.equal(now.filter((e) => e.action === action).length, 1, action);
  assert.equal(rolled(now).length, 0, 'the board reads wait for the interval to close');
  await site.flushReads({ all: true });
  // The one rolled entry holds the reads that named no patient: the first find_free and the board.
  const [r] = rolled((await audit()).slice(before));
  assert.deepEqual(r.detail.commands, { ospeli_beds_board: 1, ospeli_beds_find_free: 1 });
  assert.equal(r.detail.count, 2);
});

test('no read is lost: written when the server stops, and recovered after a crash', async () => {
  const file = join(dir, 'restart.db');
  const t = { now: Date.parse(END) };
  const first = await start({ file, t });
  const key = await letIn(first.site);
  for (let i = 0; i < 7; i += 1) await first.cmd(key, 'ospeli_tasks_kinds', {});
  const before = (await first.audit()).length;
  await first.site.close();
  const second = await start({ file, t });
  const log = await second.audit();
  assert.equal(log.length, before + 1, 'stopping wrote the open interval');
  assert.equal(log.at(-1).action, 'agent.reads'); assert.equal(log.at(-1).detail.count, 7);
  assert.deepEqual(await second.site.core.verifyAudit(), { ok: true });
  for (let i = 0; i < 3; i += 1) await second.cmd(key, 'ospeli_kpi_list', {});
  await second.site.close();

  // A crash: the process is killed before the interval closes and before it can stop cleanly.
  const server = fileURLToPath(new URL('../../tools/ospeli-server/site-server.mjs', import.meta.url));
  const script = `
    const { startServer } = await import(${JSON.stringify(server)});
    const site = await startServer({ file: ${JSON.stringify(file)}, port: 0, end: ${JSON.stringify(END)}, clock: () => new Date(${t.now}) });
    for (let i = 0; i < 5; i += 1) {
      const r = await fetch(site.url + '/api/v1/commands/ospeli_agents_access', { method: 'POST', headers: { Authorization: 'Bearer ${key}', 'Content-Type': 'application/json' }, body: '{"input":{}}' });
      if (r.status !== 200) process.exit(3);
    }
    process.kill(process.pid, 'SIGKILL');`;
  const kid = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(kid.signal, 'SIGKILL', kid.stderr);
  const third = await start({ file, t });
  const after3 = await third.audit();
  const rolledAll = rolled(after3);
  assert.deepEqual(rolledAll.map((e) => e.detail.count), [7, 3, 5], 'the reads made before the crash are in the trail');
  assert.deepEqual(rolledAll.at(-1).detail.commands, { ospeli_agents_access: 5 });
  assert.deepEqual(await third.site.core.verifyAudit(), { ok: true });
  // Started again, nothing is written twice.
  await third.site.close();
  const fourth = await start({ file, t });
  assert.deepEqual(rolled(await fourth.audit()).map((e) => e.detail.count), [7, 3, 5]);
  // A stop that came after a roll-up was written but before its counts were cleared: the counts
  // are still in the file, and the next start does not write them a second time.
  const last = rolled(await fourth.audit()).at(-1);
  await fourth.site.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE meta SET v = ? WHERE k = ?').run(JSON.stringify({ id: 'agent-reads-pending', value: [{ who: { type: 'agent', agent: last.agent, role: last.actorRole, via: 'api' }, win: 0, detail: last.detail }] }), 'agent-reads-pending');
  db.close();
  const fifth = await start({ file, t });
  assert.deepEqual(rolled(await fifth.audit()).map((e) => e.detail.count), [7, 3, 5]);
  assert.deepEqual(await fifth.site.core.getMeta('agent-reads-pending'), []);
});

test('tamper: a roll-up entry changed in the data file fails the self-check', async () => {
  const { site, cmd, audit, file, t } = await start();
  const key = await letIn(site);
  for (let i = 0; i < 4; i += 1) await cmd(key, 'ospeli_tasks_kinds', {});
  await site.flushReads({ all: true });
  await site.consoleLine('agents'); // something after it in the chain
  const entry = rolled(await audit())[0];
  assert.deepEqual(await verifyChain(await audit()), { ok: true });
  // In memory: one read fewer.
  const copy = (await audit()).map((e) => (e.seq === entry.seq ? { ...e, detail: { ...e.detail, count: 3 } } : e));
  assert.deepEqual(await verifyChain(copy), { ok: false, at: entry.seq, reason: 'entry was changed' });
  // In the data file, while the server is off: a command taken out of the roll-up.
  await site.close();
  const db = new DatabaseSync(file);
  const row = JSON.parse(db.prepare('SELECT v FROM audit WHERE k = ?').get(entry.seq).v);
  row.detail.commands = {};
  db.prepare('UPDATE audit SET v = ? WHERE k = ?').run(JSON.stringify(row), entry.seq);
  db.close();
  const said = [];
  const again = await start({ file, t, notify: (text) => said.push(text) });
  assert.deepEqual(await again.site.core.verifyAudit(), { ok: false, at: entry.seq, reason: 'entry was changed' });
  assert.match(said.join('\n'), new RegExp(`BROKEN at entry ${entry.seq}`));
});

test('the Data page words a roll-up entry, and the Agents screen counts every read in it', async () => {
  const { actionLabel } = await import('../../web/app/modules/data.js');
  const places = new Map([['ward-a1', { id: 'ward-a1', type: 'ward', name: 'Ward A1 (acute medicine)' }]]);
  const e = { action: 'agent.reads', actorType: 'agent', agent: 'night-helper', detail: { key: '0a1b2c3d', from: '2026-11-08T12:00:04.000Z', to: '2026-11-08T12:04:58.000Z', count: 3, commands: { ospeli_beds_board: 2, whoami: 1 }, unitsSeen: ['ward-a1'] } };
  assert.equal(actionLabel(e, places), '3 reads, 12:00 to 12:04: the bed board (2), what its key may do (1). Units: Ward A1');
  assert.equal(actionLabel({ action: 'agent.reads', detail: { count: 'x' } }, places), 'agent.reads');
  const { site, cmd } = await start();
  const key = await letIn(site);
  for (let i = 0; i < 6; i += 1) await cmd(key, 'ospeli_tasks_kinds', {});
  await site.flushReads({ all: true });
  const seen = await (await import('../../web/app/core/commands.js')).runCommand(site.core, 'ospeli_agents_list', {}, { type: 'human', role: 'ops-manager' });
  assert.equal(seen.recent.find((r) => r.agent === 'night-helper').reads, 6);
});
