// ospeli/ospeli#81 point 1 over HTTP: the site server takes reason and source beside input, the
// core checks them, and the person at the server window sees "Why: …" and "From: …" before deciding.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { runCommand } = await import('../../web/app/core/commands.js');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-why-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

async function start() {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${sites.length + 1}.db`), port: 0, end: END, clock: () => new Date(t.now += 1000) });
  sites.push(site);
  const post = async (key, name, body, headers = {}) => {
    const res = await fetch(`${site.url}/api/v1/commands/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  const person = (role, name, input = {}) => runCommand(site.core, name, input, { type: 'human', role, via: 'console' });
  return { site, post, person };
}
async function letIn(site) {
  for (const line of ['setup agent', 'night-helper', '2', '1']) await site.consoleLine(line);
  const key = /osk_[0-9a-f]{8}_[A-Za-z0-9_-]{32}/.exec(await site.consoleLine(''))?.[0];
  assert.ok(key);
  return key;
}
const RULE = { kind: 'rule', ruleId: 'free-longest', version: '3' };

test('#81 over HTTP: reason and source are taken, checked and shown at the server window', async () => {
  const { site, post, person } = await start();
  const key = await letIn(site);
  const board = await person('ward-nurse', 'ospeli_beds_board', { wardId: 'ward-a1' });
  if (!board.beds.some((b) => b.state === 'available')) {
    const b = board.beds.find((x) => x.state === 'occupied');
    for (const c of ['ospeli_beds_mark_vacated', 'ospeli_beds_start_clean', 'ospeli_beds_finish_clean']) await person('ward-nurse', c, { bedId: b.id });
  }
  const found = await post(key, 'ospeli_beds_find_free', { input: { wardId: 'ward-a1' } });
  assert.equal(found.status, 200);
  const pair = { bedId: found.json.result.beds[0].bedId, encounter: found.json.result.waiting[0].encounter };

  // Refused, with nothing queued: a bad source, a reason with a phone number, an unknown body key.
  const bad = await post(key, 'ospeli_beds_allocate', { input: pair, reason: 'Bed has been free longest', source: { kind: 'rule' } });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error.message, /ruleId/);
  const phone = await post(key, 'ospeli_beds_allocate', { input: pair, reason: 'Call 07700 900123 about it' });
  assert.equal(phone.status, 400);
  const odd = await post(key, 'ospeli_beds_allocate', { input: pair, why: 'x' });
  assert.equal(odd.status, 400);
  assert.match(odd.json.error.message, /"reason", "source"/);
  const notBool = await post(key, 'ospeli_beds_allocate', { input: pair, reason: 'Free longest', reasonNotAName: 'yes' });
  assert.equal(notBool.status, 400);
  assert.equal((await site.core.proposals()).length, 0);
  assert.ok(!JSON.stringify(await site.core.auditLog()).includes('07700'), 'the typed reason never reaches the trail');

  // Accepted: kept with the proposal and shown at the window.
  const asked = await post(key, 'ospeli_beds_allocate', { input: pair, reason: 'Bed has been free longest', source: RULE }, { 'Idempotency-Key': 'why-81-first' });
  assert.equal(asked.status, 200);
  assert.equal(asked.json.result.proposal.why, 'Bed has been free longest');
  assert.deepEqual(asked.json.result.proposal.source, RULE);
  // The same key with another reason is another request, not a replay.
  const other = await post(key, 'ospeli_beds_allocate', { input: pair, reason: 'Another reason' }, { 'Idempotency-Key': 'why-81-first' });
  assert.equal(other.status, 409);
  const again = await post(key, 'ospeli_beds_allocate', { input: pair, reason: 'Bed has been free longest', source: RULE }, { 'Idempotency-Key': 'why-81-first' });
  assert.equal(again.json.replayed, true);

  const waiting = await site.consoleLine('proposals');
  assert.match(waiting, /Why: Bed has been free longest · From: rule free-longest version 3/);
  assert.match(await site.consoleLine('accept 1'), /Done\. Proposal 1 was accepted/);
  const accepted = (await site.core.auditLog()).find((e) => e.action === 'agent.proposal-accepted');
  assert.equal(accepted.target, asked.json.result.proposal.id);
  assert.deepEqual(accepted.detail.source, RULE);
});

test('#81 over HTTP: reasonNotAName true lets a possible name through to the queue', async () => {
  const { site, post, person } = await start();
  const key = await letIn(site);
  const board = await person('ward-nurse', 'ospeli_beds_board', { wardId: 'ward-a1' });
  if (!board.beds.some((b) => b.state === 'available')) {
    const b = board.beds.find((x) => x.state === 'occupied');
    for (const c of ['ospeli_beds_mark_vacated', 'ospeli_beds_start_clean', 'ospeli_beds_finish_clean']) await person('ward-nurse', c, { bedId: b.id });
  }
  const found = await post(key, 'ospeli_beds_find_free', { input: { wardId: 'ward-a1' } });
  const pair = { bedId: found.json.result.beds[0].bedId, encounter: found.json.result.waiting[0].encounter };
  const reason = 'Asked by Morgan for the side room';
  const asked = await post(key, 'ospeli_beds_allocate', { input: pair, reason });
  assert.equal(asked.status, 400);
  assert.match(asked.json.error.message, /reasonNotAName/);
  const ok = await post(key, 'ospeli_beds_allocate', { input: pair, reason, reasonNotAName: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.result.proposal.why, reason);
  assert.equal((await site.core.proposals()).length, 1);
});
