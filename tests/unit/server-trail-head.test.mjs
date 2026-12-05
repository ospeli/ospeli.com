// The site server notices, when it starts, a trail that is shorter or different from the one it
// last wrote (ospeli/ospeli issue #73: "a damaged trail is announced when the server starts, not
// only when someone asks"). The server keeps the newest entry's number and check code in a small
// file beside the data file, outside the audit table, and compares the trail with it on start-up.
// Each test does the bad thing to a throwaway data file while the server is off, the way a person
// with the file would.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { canonical } = await import('../../web/app/core/audit.js');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-head-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
const newFile = () => join(dir, `site-${++n}.db`);
async function start(file) {
  const t = { now: Date.parse(END) };
  const said = [];
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(t.now += 1000), notify: (text) => said.push(text) });
  sites.push(site);
  return { site, said };
}
async function work(site, name) {
  for (const line of ['setup agent', name, '2', '1', '']) await site.consoleLine(line);
  await site.consoleLine(`remove agent ${name}`);
}
function withFile(file, fn) { const db = new DatabaseSync(file); try { return fn(db); } finally { db.close(); } }
const count = (file) => withFile(file, (db) => db.prepare('SELECT COUNT(*) AS c FROM audit').get().c);
const body = (e) => ({ seq: e.seq, at: e.at, actorRole: e.actorRole, actorType: e.actorType, agent: e.agent, via: e.via, device: e.device, action: e.action, target: e.target, detail: e.detail, prev: e.prev });
const rehash = (e) => createHash('sha256').update(canonical(body(e))).digest('hex');
const WARN = /Warning: the audit trail is not the one Ospeli left when it last ran/;

test('a plain restart says nothing; the record beside the data file is owner-only and holds no records', async () => {
  const file = newFile();
  let { site } = await start(file);
  await work(site, 'night-helper');
  await site.close();
  const head = `${file}.trail-head`;
  assert.ok(existsSync(head), 'the newest entry is recorded beside the data file');
  if (process.platform !== 'win32') assert.equal(statSync(head).mode & 0o077, 0, 'readable by the account that runs Ospeli only');
  const kept = JSON.parse(readFileSync(head, 'utf8'));
  assert.deepEqual(Object.keys(kept).sort(), ['at', 'format', 'hash', 'seq']);
  assert.equal(kept.seq, count(file));
  let said;
  ({ site, said } = await start(file));
  assert.deepEqual(said, []);
  assert.doesNotMatch(await site.banner(), WARN);
  // Entries written while it runs move the record on, so the next restart is quiet too.
  await work(site, 'day-helper');
  await site.close();
  assert.equal(JSON.parse(readFileSync(head, 'utf8')).seq, count(file));
  ({ site, said } = await start(file));
  assert.deepEqual(said, []);
});

test('attack: the newest entries are removed while the server is off; it says so when it starts', async () => {
  const file = newFile();
  let { site } = await start(file);
  await work(site, 'night-helper');
  await site.close();
  const had = count(file);
  withFile(file, (db) => db.prepare('DELETE FROM audit WHERE k > ?').run(had - 3));
  let said;
  ({ site, said } = await start(file));
  assert.equal(said.length, 1, said.join('\n'));
  assert.match(said[0], new RegExp(`^Audit trail: ${had - 3} entries, but Ospeli last left ${had}\\. Entries were removed from the data file while Ospeli was off\\. Tell the person who looks after this server\\. Found when Ospeli started\\.`));
  assert.match(said[0], new RegExp(`The last mark Ospeli knew: ${had} [0-9a-f]{4}(-[0-9a-f]{4}){4}\\.`));
  assert.match(await site.banner(), WARN);
  // The self-check alone still passes; the start-up line is the thing that noticed.
  assert.match(await site.consoleLine('audit'), /Self-check passed/);
});

test('attack: the trail is emptied while the server is off; it says so when it starts', async () => {
  const file = newFile();
  let { site } = await start(file);
  await work(site, 'night-helper');
  await site.close();
  const had = count(file);
  withFile(file, (db) => db.exec('DELETE FROM audit'));
  let said;
  ({ site, said } = await start(file));
  assert.equal(said.length, 1, said.join('\n'));
  assert.match(said[0], new RegExp(`^Audit trail: 0 entries, but Ospeli last left ${had}\\. Entries were removed`));
  assert.match(await site.banner(), WARN);
});

test('attack: an entry is rewritten and every check code after it worked out again; it says so when it starts', async () => {
  const file = newFile();
  let { site } = await start(file);
  await work(site, 'night-helper');
  await site.close();
  const had = count(file);
  withFile(file, (db) => {
    const rows = db.prepare('SELECT k, v FROM audit ORDER BY k').all().map((r) => JSON.parse(r.v));
    const i = rows.findIndex((e) => /agent/.test(e.action));
    rows[i].actorRole = 'coo';
    for (let j = i; j < rows.length; j += 1) { rows[j].prev = j ? rows[j - 1].hash : '0'.repeat(64); rows[j].hash = rehash(rows[j]); }
    const put = db.prepare('UPDATE audit SET v = ? WHERE k = ?');
    for (const e of rows.slice(i)) put.run(JSON.stringify(e), e.seq);
  });
  let said;
  ({ site, said } = await start(file));
  assert.equal(said.length, 1, said.join('\n'));
  assert.match(said[0], new RegExp(`^Audit trail: entry ${had} is not the one Ospeli last left\\. The trail was changed at or before entry ${had} while Ospeli was off\\.`));
  assert.match(await site.banner(), WARN);
});

test('the record beside the data file is missing: Ospeli says it could not compare, and keeps one from now', async () => {
  const file = newFile();
  let { site } = await start(file);
  await work(site, 'night-helper');
  await site.close();
  unlinkSync(`${file}.trail-head`);
  let said;
  ({ site, said } = await start(file));
  assert.equal(said.length, 1, said.join('\n'));
  assert.match(said[0], /^Audit trail: no record of the newest entry was found beside the data file .* so Ospeli could not see whether entries were removed while it was off\. It keeps one from now\./);
  assert.match(await site.banner(), /Note: no record of the audit trail's newest entry was found beside the data file/);
  assert.ok(existsSync(`${file}.trail-head`));
  await site.close();
  ({ site, said } = await start(file));
  assert.deepEqual(said, []);
});

test('a new data file says nothing about a missing record', async () => {
  const { site, said } = await start(newFile());
  assert.deepEqual(said, []);
  assert.doesNotMatch(await site.banner(), /Note: no record/);
});
