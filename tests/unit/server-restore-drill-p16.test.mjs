// Pilot pack P16: the restore drill. A copy made by the site server's own `backup` and
// `locked backup` words is put back into an empty data folder with the restore command
// (tools/ospeli-server/restore.mjs), and the result is checked the way a person would check it:
// - the event log has the same number of events and the same last event;
// - the audit trail's self-check passes and its newest entry is the one the copy's mark names;
// - a server started on the restored folder answers a read with the example's own records,
//   and says "The same" to the mark printed when the copy was made;
// - a wrong passphrase, a damaged file and a file that is not a copy are refused in plain words,
//   and the target folder is left exactly as it was;
// - a folder that already holds files is refused unless --replace is given, and then the old
//   files are moved aside, not deleted;
// - a folder a running server is using is refused.
//
// The sample backup is made at run time from the synthetic Example Polyclinic (30 days, the
// server's own default length), not kept under tests/fixtures/: the copy is about 1.7 MB, too
// large to keep in the repository, and a copy made by today's code tests today's restore.
// All data is made up. TEST_PASSPHRASE is for this test only; it is not a real secret.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { SqliteAdapter } = await import('../../tools/ospeli-server/store.mjs');
const { Core } = await import('../../web/app/core/core.js');
const { POLYCLINIC_NAME } = await import('../../web/app/core/generator.js');
const { loadHospital } = await import('./hospital-clock.mjs');
const { verifyChain, trailMark } = await import('../../web/app/core/audit.js');
const { restoreCopy, RestoreRefused, DATA_NAME } = await import('../../tools/ospeli-server/restore.mjs');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RESTORE_CLI = join(ROOT, 'tools', 'ospeli-server', 'restore.mjs');
const END = '2026-11-08T12:00:00.000Z';
// Test only. An obviously made-up passphrase; never use it for real data.
const TEST_PASSPHRASE = 'test only paper lantern otter gravel';
const COPY_MARK = /Mark for the audit trail in this copy: (\d+ [0-9a-f]{4}(?:-[0-9a-f]{4}){4})/;

const dir = mkdtempSync(join(tmpdir(), 'ospeli-restore-p16-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

async function startOn(file) {
  const t = { now: Date.parse(END) + 3600000 };
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(t.now += 1000), consoleMode: 'none' });
  sites.push(site);
  return site;
}

// The sample: the Example Polyclinic in a data file, then copied with the server's own words.
const sample = {};
before(async () => {
  const file = join(dir, 'source', DATA_NAME);
  mkdirSync(dirname(file), { recursive: true });
  const adapter = SqliteAdapter.open(file);
  const core = await Core.open({ adapter, clock: () => new Date(END) });
  await loadHospital(core, { end: END, example: 'polyclinic' });
  await adapter.close();
  const site = await startOn(file);
  sample.events = await site.core.db.getAll('events');
  sample.assets = (await site.core.listEntities('asset')).map((a) => a.id).sort();
  sample.plain = join(dir, 'sample-plain.db');
  sample.locked = join(dir, 'sample.locked');
  const plainSaid = await site.consoleLine(`backup ${sample.plain}`);
  sample.plainMark = COPY_MARK.exec(plainSaid)?.[1];
  assert.match(await site.consoleLine(`locked backup ${sample.locked}`), /^1 of 2\./);
  assert.match(await site.consoleLine(TEST_PASSPHRASE), /^2 of 2/);
  const lockedSaid = await site.consoleLine(TEST_PASSPHRASE);
  assert.match(lockedSaid, /^Saved a locked copy/);
  sample.lockedMark = COPY_MARK.exec(lockedSaid)?.[1];
  assert.ok(sample.plainMark && sample.lockedMark, 'both copies print a mark');
  await site.close();
});

const hashOf = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
// Everything in a folder (names and contents), to show a refusal left it as it was.
function snapshot(folder) {
  if (!existsSync(folder)) return null;
  return readdirSync(folder, { recursive: true }).sort().map((name) => {
    const p = join(folder, name);
    return statSync(p).isFile() ? `${name}:${hashOf(p)}` : `${name}/`;
  });
}
async function refused(promise, words) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof RestoreRefused, `a refusal in plain words, not ${err?.name}: ${err?.message}`);
    assert.match(err.message, words);
    assert.match(err.message, /Nothing was (written|changed)/);
    assert.ok(!err.message.includes(TEST_PASSPHRASE), 'the passphrase is never repeated');
    return true;
  });
}
const readRestored = async (file) => {
  const a = SqliteAdapter.open(file);
  try { return { events: await a.getAll('events'), audit: await a.getAll('audit') }; } finally { await a.close(); }
};

test('the locked sample backup restores into an empty folder, and the restored server is the same site', async () => {
  const folder = join(dir, 'restored-locked');
  const out = await restoreCopy({ from: sample.locked, folder, passphrase: TEST_PASSPHRASE });
  const file = join(folder, DATA_NAME);
  assert.equal(out.file, file);
  assert.ok(existsSync(file));
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0, 'the restored file is for the account that runs Ospeli only');

  // The event log: same count, same last event.
  const { events, audit } = await readRestored(file);
  assert.equal(events.length, sample.events.length);
  assert.equal(out.events, sample.events.length);
  assert.deepEqual(events[events.length - 1], sample.events[sample.events.length - 1]);
  // The audit trail: the self-check passes and the newest entry is the one the copy's mark names.
  assert.deepEqual(await verifyChain(audit), { ok: true });
  assert.equal(trailMark(audit), sample.lockedMark);
  assert.equal(out.mark, sample.lockedMark);
  assert.match(out.text, new RegExp(`Mark for the audit trail in the restored data: ${sample.lockedMark}`));
  assert.ok(!out.text.includes(TEST_PASSPHRASE), 'the passphrase is never repeated');

  // A server started on the restored folder answers a read with the example's own records.
  const site = await startOn(file);
  assert.match(await site.consoleLine(`audit check ${sample.lockedMark}`), /^The same\. /);
  const { code } = await site.deviceCode({ label: 'drill laptop', role: 'estates-tech' });
  const pair = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { Origin: site.url, 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  assert.equal(pair.status, 200);
  const cookie = pair.headers.get('set-cookie').split(';')[0];
  const res = await fetch(`${site.url}/api/v1/commands/ospeli_assets_list`, { method: 'POST', headers: { Cookie: cookie, Origin: site.url, 'Content-Type': 'application/json' }, body: JSON.stringify({ input: { format: 'short', limit: 100 } }) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.result.assets.map((a) => a.id).sort(), sample.assets);
  assert.ok(body.result.assets.some((a) => a.id === 'asset-ultrasound-1'), 'the polyclinic\'s own ultrasound machine is there');
  assert.deepEqual((await site.core.listEntities('site')).map((s) => s.hospital), [POLYCLINIC_NAME, POLYCLINIC_NAME]);
  await site.close();
});

test('the plain sample backup restores into an empty folder that already exists', async () => {
  const folder = join(dir, 'restored-plain');
  mkdirSync(folder);
  const out = await restoreCopy({ from: sample.plain, folder });
  const { events, audit } = await readRestored(out.file);
  assert.equal(events.length, sample.events.length);
  assert.deepEqual(events[events.length - 1], sample.events[sample.events.length - 1]);
  assert.deepEqual(await verifyChain(audit), { ok: true });
  assert.equal(trailMark(audit), sample.plainMark);
});

test('a wrong passphrase is refused in plain words and the target folder is left as it was', async () => {
  const fresh = join(dir, 'never-made');
  await refused(restoreCopy({ from: sample.locked, folder: fresh, passphrase: 'test only not the right words' }), /^Wrong passphrase/);
  assert.equal(existsSync(fresh), false, 'a folder that was not there is still not there');
  const empty = join(dir, 'empty-stays-empty');
  mkdirSync(empty);
  await refused(restoreCopy({ from: sample.locked, folder: empty, passphrase: 'test only not the right words' }), /^Wrong passphrase/);
  assert.deepEqual(readdirSync(empty), []);
  await refused(restoreCopy({ from: sample.locked, folder: empty }), /needs its passphrase/);
  assert.deepEqual(readdirSync(empty), []);
});

test('a damaged copy, locked or plain, and a file that is not a copy are refused; the folder is left as it was', async () => {
  const folder = join(dir, 'damaged-target');
  mkdirSync(folder);
  // A locked copy with one byte changed in the middle.
  const locked = readFileSync(sample.locked);
  locked[Math.floor(locked.length / 2)] ^= 0xff;
  const badLocked = join(dir, 'damaged.locked');
  writeFileSync(badLocked, locked);
  await refused(restoreCopy({ from: badLocked, folder, passphrase: TEST_PASSPHRASE }), /damaged/);
  // A plain copy cut short, and one with bytes overwritten in the middle of its records.
  const plain = readFileSync(sample.plain);
  const cut = join(dir, 'cut-short.db');
  writeFileSync(cut, plain.subarray(0, Math.floor(plain.length / 3)));
  await refused(restoreCopy({ from: cut, folder }), /damaged/);
  const scribbled = Buffer.from(plain);
  scribbled.fill(0x41, Math.floor(plain.length / 2), Math.floor(plain.length / 2) + 4096);
  const badPlain = join(dir, 'scribbled.db');
  writeFileSync(badPlain, scribbled);
  await refused(restoreCopy({ from: badPlain, folder }), /damaged/);
  // Not a copy at all.
  const notes = join(dir, 'notes.txt');
  writeFileSync(notes, 'shopping list, not a backup\n');
  await refused(restoreCopy({ from: notes, folder }), /not a copy made by Ospeli/);
  await refused(restoreCopy({ from: join(dir, 'no-such-file.locked'), folder }), /There is no file/);
  assert.deepEqual(readdirSync(folder), [], 'nothing was written into the folder');
});

test('a folder that already holds files is refused unless replace is given; then the old files are moved aside', async () => {
  const folder = join(dir, 'in-use-before');
  mkdirSync(folder);
  writeFileSync(join(folder, DATA_NAME), 'the data that was here before\n');
  writeFileSync(join(folder, 'notes.txt'), 'kept\n');
  const before = snapshot(folder);
  await refused(restoreCopy({ from: sample.locked, folder, passphrase: TEST_PASSPHRASE }), /already holds files.*--replace/s);
  assert.deepEqual(snapshot(folder), before, 'the folder is left exactly as it was');

  const out = await restoreCopy({ from: sample.locked, folder, passphrase: TEST_PASSPHRASE, replace: true });
  assert.ok(out.movedAside, 'the old files were moved aside');
  assert.ok(out.movedAside.startsWith(`${folder}.before-restore-`));
  assert.deepEqual(snapshot(out.movedAside), before, 'the old files are all there, unchanged');
  assert.match(out.text, /moved to/);
  assert.deepEqual(readdirSync(folder), [DATA_NAME]);
  const { audit } = await readRestored(out.file);
  assert.equal(trailMark(audit), sample.lockedMark);
});

test('a folder that a running server is using is refused, even with replace', async () => {
  const folder = join(dir, 'running');
  const first = await restoreCopy({ from: sample.plain, folder });
  const site = await startOn(first.file);
  const before = snapshot(folder);
  await refused(restoreCopy({ from: sample.locked, folder, passphrase: TEST_PASSPHRASE, replace: true }), /Ospeli is running/);
  assert.deepEqual(snapshot(folder), before);
  await site.close();
});

test('the command line: refuses without the right words, restores with the passphrase on its input, never prints it', () => {
  const run = (args, input) => spawnSync(process.execPath, [RESTORE_CLI, ...args], { input, encoding: 'utf8', timeout: 60000 });
  const usage = run([]);
  assert.equal(usage.status, 1);
  assert.match(usage.stdout + usage.stderr, /node tools\/ospeli-server\/restore\.mjs COPY FOLDER/);
  const wrong = run([sample.locked, join(dir, 'cli-wrong')], 'test only not the right words\n');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout + wrong.stderr, /Wrong passphrase/);
  assert.equal(existsSync(join(dir, 'cli-wrong')), false);
  const ok = run([sample.locked, join(dir, 'cli-ok')], `${TEST_PASSPHRASE}\n`);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^Restored\./m);
  assert.match(ok.stdout, new RegExp(sample.lockedMark));
  assert.ok(!(ok.stdout + ok.stderr).includes(TEST_PASSPHRASE), 'the passphrase is never printed');
  const again = run([sample.plain, join(dir, 'cli-ok')]);
  assert.equal(again.status, 1);
  assert.match(again.stdout + again.stderr, /already holds files/);
});
