// ospeli/ospeli#69 (Domain lead): no test killed the site server in the middle of writes and then
// checked the audit trail. This one starts the real server (server.mjs) as a child process on a
// made-up data file, sends writes from a connected device and from an agent at the same time, and
// kills it with SIGKILL three times, each at a different moment inside a write. It is restarted each
// time. At the end the trail's chain must check out, and each write must be whole or absent:
// - a device's change: its event, present or not (a change that was answered is present);
// - an agent's proposal: the proposal and its "agent.proposed" trail entry, both or neither;
// - a person accepting a proposal from the device: the bed's event and the "agent.proposal-accepted"
//   trail entry, both or neither.
// So that each kill lands where it is meant to, a small file loaded before the server (--import)
// stops the process at one chosen point of one storage write (before or after the COMMIT) and says
// so on its error output; the test then sends SIGKILL. Nothing in the app is changed for the test.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { SqliteAdapter } = await import('../../tools/ospeli-server/store.mjs');
const { Core } = await import('../../web/app/core/core.js');
const { readyBeds } = await import('./hospital-clock.mjs');

const SERVER = fileURLToPath(new URL('../../tools/ospeli-server/server.mjs', import.meta.url));
const STORE = new URL('../../tools/ospeli-server/store.mjs', import.meta.url).href;
const dir = mkdtempSync(join(tmpdir(), 'ospeli-kill-'));
const file = join(dir, 'site.db');
const kids = [];
after(() => { for (const k of kids) if (k.exitCode === null && k.signalCode === null) k.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); });

// Loaded into the server before it starts. OSPELI_KILL_AT names one point:
//   events-open      the second write of events, its rows in but not yet committed
//   proposal-queued  a new proposal committed, before its trail entry is written
//   accept-events    the event of a proposal being accepted committed, before its trail entry is written
// At that point the process writes "OSPELI-PAUSED <point>" and stops dead until it is killed.
const PAUSE = join(dir, 'pause.mjs');
writeFileSync(PAUSE, `
import { writeSync } from 'node:fs';
import { SqliteAdapter } from ${JSON.stringify(STORE)};
const at = process.env.OSPELI_KILL_AT || '';
let events = 0; let current = null; const claimed = new Set();
const stop = () => { writeSync(2, 'OSPELI-PAUSED ' + at + '\\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); };
const proposals = (a) => a.data.meta.get('agent-proposals')?.value || [];
function hit(a) {
  if (!current) return null;
  const { store, records } = current;
  if (at === 'events-open' && store === 'events') return ++events === 2 ? 'before' : null;
  if (at === 'proposal-queued' && store === 'meta' && records[0]?.id === 'agent-proposals') return records[0].value.length > proposals(a).length ? 'after' : null;
  // A claim made by this process (a proposal turned "accepting" now, not one left from before).
  if (store === 'meta' && records[0]?.id === 'agent-proposals') {
    const was = new Map(proposals(a).map((p) => [p.id, p.status]));
    for (const p of records[0].value) if (p.status === 'accepting' && was.get(p.id) !== 'accepting') claimed.add(p.input?.bedId);
  }
  if (at === 'accept-events' && store === 'events') return records.some((r) => claimed.has(r.subject)) ? 'after' : null;
  return null;
}
const tx = SqliteAdapter.prototype._tx;
SqliteAdapter.prototype._tx = function (fn) {
  const when = hit(this);
  if (!when) return tx.call(this, fn);
  if (when === 'before') return tx.call(this, () => { fn(); stop(); });
  tx.call(this, fn); stop();
};
for (const name of ['putMany', 'addMany']) {
  const orig = SqliteAdapter.prototype[name];
  SqliteAdapter.prototype[name] = function (store, records, ...rest) {
    current = { store, records };
    try { return orig.call(this, store, records, ...rest); } finally { current = null; }
  };
}
`);

const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

function startKid(port, at = '') {
  const kid = spawn(process.execPath, ['--import', pathToFileURL(PAUSE).href, SERVER, '--port', String(port), '--data', file, '--no-console'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OSPELI_KILL_AT: at } });
  kids.push(kid);
  let out = '';
  kid.stdout.on('data', (d) => { out += d; });
  kid.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((r) => kid.once('exit', r));
  const until = (re, ms = 15000) => new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => (re.test(out) ? resolve(out) : kid.exitCode !== null || Date.now() - t0 > ms ? reject(new Error(`no ${re}:\n${out}`)) : setTimeout(tick, 20));
    tick();
  });
  return { kid, until, exited, out: () => out };
}

test('#69: the site server killed three times in the middle of writes starts again with its trail whole, and each write whole or absent', { timeout: 60000 }, async () => {
  // ---- set up once, in this process: an agent with a key, a connected device, empty beds, three proposals ----
  const setup = await startServer({ file, port: 0 });
  for (const line of ['setup agent', 'night-helper', '2', 'all']) await setup.consoleLine(line);
  const key = /osk_[0-9a-f]{8}_[A-Za-z0-9_-]{32}/.exec(await setup.consoleLine(''))?.[0];
  assert.ok(key, 'agent key');
  await setup.consoleLine('add device'); await setup.consoleLine('ward phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await setup.consoleLine('2'))?.[1];
  assert.ok(code, 'device code');
  const paired = await fetch(`${setup.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: setup.url }, body: JSON.stringify({ code }) });
  assert.equal(paired.status, 200);
  const cookie = paired.headers.get('set-cookie').split(';')[0];
  const beds = (await readyBeds(setup.core, 15)).map((b) => b.id);
  const propose = (base, bedId) => fetch(`${base}/api/v1/commands/ospeli_beds_take_out_of_service`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ input: { bedId, reason: 'Electrical' } }),
  });
  const waiting = [];
  for (const bedId of beds.splice(0, 3)) {
    const r = await (await propose(setup.url, bedId)).json();
    assert.equal(r.result?.status, 'proposed', JSON.stringify(r));
    waiting.push({ id: r.result.proposal.id, bedId });
  }
  const seqAtStart = setup.core.lastEvent.seq;
  await setup.close();

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const device = (name, input, idem) => fetch(`${base}/api/v1/commands/${name}`, {
    method: 'POST', headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json', 'Idempotency-Key': idem }, body: JSON.stringify({ input }),
  });
  const writes = []; // { kind, bedId, proposal?, answered }
  const send = (w, call) => { writes.push(w); return call.then(async (r) => { const j = await r.json(); w.answered = r.status === 200 && j.ok === true; }, () => { w.answered = false; }); };
  const noTrailWarning = (out) => assert.doesNotMatch(out, /Audit trail:|audit trail is not the one/, out);

  // ---- three rounds: start (or restart), writes in flight, stopped at a chosen point, killed ----
  let n = 0;
  for (const at of ['events-open', 'proposal-queued', 'accept-events']) {
    const s = startKid(port, at);
    await s.until(/Ospeli is running/);
    noTrailWarning(s.out());
    const accept = waiting.shift();
    const [d1, d2, a1, a2] = beds.splice(0, 4);
    const inFlight = [
      send({ kind: 'device', bedId: d1 }, device('ospeli_beds_take_out_of_service', { bedId: d1, reason: 'Electrical' }, `kill-${++n}-change`)),
      send({ kind: 'proposal', bedId: a1 }, propose(base, a1)),
      send({ kind: 'accept', bedId: accept.bedId, proposal: accept.id }, device('ospeli_proposals_accept', { id: accept.id }, `kill-${++n}-accept`)),
      send({ kind: 'device', bedId: d2 }, device('ospeli_beds_take_out_of_service', { bedId: d2, reason: 'Electrical' }, `kill-${++n}-change`)),
      send({ kind: 'proposal', bedId: a2 }, propose(base, a2)),
    ];
    await s.until(new RegExp(`OSPELI-PAUSED ${at}`));
    s.kid.kill('SIGKILL');
    await s.exited;
    await Promise.all(inFlight);
  }

  // ---- a last restart: it starts, says nothing about the trail, and stops cleanly ----
  const last = startKid(port);
  await last.until(/Ospeli is running/);
  noTrailWarning(last.out());
  last.kid.kill('SIGTERM');
  await last.exited;

  // ---- what the data file holds ----
  const adapter = SqliteAdapter.open(file);
  try {
    const core = await Core.open({ adapter });
    assert.deepEqual(await core.verifyAudit(), { ok: true });
    const events = (await core.events()).filter((e) => e.seq > seqAtStart && e.type === 'bed.out-of-service');
    const trail = await core.auditLog();
    const proposals = await core.proposals();
    const outOfService = (bedId) => events.filter((e) => e.subject === bedId).length;
    for (const w of writes) {
      const said = `${w.kind} ${w.bedId} (${w.answered ? 'answered' : 'not answered'})`;
      if (w.kind === 'device') {
        assert.ok(outOfService(w.bedId) <= 1, said);
        if (w.answered) assert.equal(outOfService(w.bedId), 1, said);
      } else if (w.kind === 'proposal') {
        const mine = proposals.filter((p) => p.input?.bedId === w.bedId);
        const entries = trail.filter((e) => e.action === 'agent.proposed' && e.detail?.input?.bedId === w.bedId);
        assert.ok(mine.length <= 1 && entries.length <= 1, said);
        assert.equal(entries.length, mine.length, `${said}: the proposal and its trail entry, both or neither`);
        if (mine.length) assert.equal(entries[0].target, mine[0].id, said);
        if (w.answered) assert.equal(mine.length, 1, said);
      } else {
        // The bed's event and the trail entry for the decision, both or neither. An Accept cut short
        // after its event was saved is closed at the next start as out of date, in words that say part
        // of it may have been saved (#127); one cut short before is closed the same way, safely.
        const accepted = trail.filter((e) => e.action === 'agent.proposal-accepted' && e.target === w.proposal);
        const closed = trail.filter((e) => e.action === 'agent.proposal-expired' && e.target === w.proposal && /part of it may have been saved/.test(e.detail?.reason));
        assert.ok(accepted.length + closed.length <= 1, said);
        if (outOfService(w.bedId)) assert.equal(accepted.length + closed.length, 1, `${said}: the bed's event and the trail entry, both or neither`);
        else assert.equal(accepted.length, 0, said);
        assert.notEqual(proposals.find((p) => p.id === w.proposal).status, 'accepting', `${said}: never left half accepted`);
        if (w.answered) assert.equal(accepted.length, 1, said);
      }
    }
  } finally {
    await adapter.close();
  }
});
