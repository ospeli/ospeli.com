// Audit finding: a trail found shorter than the head at start-up is announced once, then the head
// is overwritten with the shortened trail at once (saveHead() right after headProblem()). The next
// start is silent, so removing entries and starting Ospeli twice hides the removal (issue #73).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-head-again-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
async function start(file) {
  const t = { now: Date.parse(END) };
  const said = [];
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(t.now += 1000), notify: (text) => said.push(text) });
  sites.push(site);
  return { site, said };
}
const WARN = /Warning: the audit trail is not the one Ospeli left when it last ran/;

test('a removal found at one start is still announced at the next start', async () => {
  const file = join(dir, 'site.db');
  let { site } = await start(file);
  for (const line of ['setup agent', 'night-helper', '2', '1', '']) await site.consoleLine(line);
  await site.consoleLine('remove agent night-helper');
  await site.close();
  const db = new DatabaseSync(file);
  const had = db.prepare('SELECT COUNT(*) AS c FROM audit').get().c;
  db.prepare('DELETE FROM audit WHERE k > ?').run(had - 3);
  db.close();
  let said;
  ({ site, said } = await start(file));
  assert.equal(said.length, 1, 'first start after the removal says so');
  await site.close();
  ({ site, said } = await start(file)); // nothing else happened: just a second start
  assert.equal(said.length, 1, `second start must still say the trail was cut; it said: ${JSON.stringify(said)}`);
  assert.match(await site.banner(), WARN);
});

test('the warning stops only when a person types audit seen, and that step is in the trail', async () => {
  const file = join(dir, 'site-seen.db');
  let { site } = await start(file);
  for (const line of ['setup agent', 'night-helper', '2', '1', '']) await site.consoleLine(line);
  await site.close();
  const db = new DatabaseSync(file);
  db.prepare('DELETE FROM audit WHERE k > ?').run(db.prepare('SELECT COUNT(*) AS c FROM audit').get().c - 2);
  db.close();
  let said;
  ({ site, said } = await start(file)); await site.close();
  ({ site, said } = await start(file));
  assert.match(said[0], /at an earlier start/);
  assert.match(await site.consoleLine('audit seen'), /^Recorded/);
  const log = await site.core.auditLog();
  assert.equal(log[log.length - 1].action, 'audit.warning-seen');
  assert.equal(log[log.length - 1].actorType, 'human');
  assert.match(await site.consoleLine('audit seen'), /no warning/);
  await site.close();
  ({ site, said } = await start(file));
  assert.deepEqual(said, []);
  assert.doesNotMatch(await site.banner(), WARN);
});

test('words planted in the head file are never shown: a found note of the wrong shape is ignored', async () => {
  const { readFileSync, writeFileSync } = await import('node:fs');
  const file = join(dir, 'site-planted.db');
  let { site } = await start(file);
  await site.close();
  const head = JSON.parse(readFileSync(`${file}.trail-head`, 'utf8'));
  writeFileSync(`${file}.trail-head`, JSON.stringify({ ...head, found: { kind: 'shorter', had: 5, now: 2, mark: 'call this number now', on: 'see the notice board' } }));
  let said;
  ({ site, said } = await start(file));
  assert.deepEqual(said, []);
  assert.doesNotMatch(await site.banner(), /notice board|call this number/);
});
