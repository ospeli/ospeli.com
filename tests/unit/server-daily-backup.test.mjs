// The automatic daily backup (ospeli/ospeli#372). Before this, a restore was only as fresh as the
// last time someone typed `backup`. Now, once a person has turned it on with `auto backup FOLDER`
// (a passphrase typed twice, once), the server itself writes a locked copy into FOLDER at least
// once a day with nobody typing, keeps the newest 7, and carries on after a restart.
// The server's timer is handed in, so the test does not wait a day: the clock is moved on and the
// timer's own callback is called, exactly as Node would call it. Nothing here calls a console word
// between the copies.
// The copies are locked to a key pair made at `auto backup`: the server keeps only the half that
// locks; the half that opens is itself locked with the passphrase and travels inside every copy,
// so a copy on a USB stick opens on a new laptop with the passphrase alone (restore.mjs and
// `open backup` as before).
// All data is made up (the synthetic example hospital). TEST_PASSPHRASE is for this test only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { restoreCopy, RestoreRefused, DATA_NAME } = await import('../../tools/ospeli-server/restore.mjs');
const { open: openLocked, WrongPassphraseError } = await import('../../tools/ospeli-server/locked-copy.mjs');
const { trailMark, verifyChain } = await import('../../web/app/core/audit.js');
const { SqliteAdapter } = await import('../../tools/ospeli-server/store.mjs');

const END = '2026-11-08T12:00:00.000Z';
const HOUR = 3600e3; const DAY = 24 * HOUR;
// Test only. An obviously made-up passphrase; never use it for real data.
const TEST_PASSPHRASE = 'test only kettle harbour pine ribbon';
const AUTO = /^ospeli-auto-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ\.locked$/;

const dir = mkdtempSync(join(tmpdir(), 'ospeli-daily-backup-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

// A timer the test controls: it records what the server asks for and never fires on its own.
function fakeTimers() {
  const t = { jobs: [], cleared: 0 };
  t.setInterval = (fn, ms) => { const job = { fn, ms, unref() { return job; } }; t.jobs.push(job); return job; };
  t.clearInterval = (job) => { t.cleared += 1; t.jobs = t.jobs.filter((j) => j !== job); };
  // Let `hours` pass: the clock moves on and every interval the server set fires once per period.
  t.pass = async (clock, hours) => {
    for (let h = 0; h < hours; h += 1) {
      clock.now += HOUR;
      for (const job of [...t.jobs]) if (job.ms <= HOUR) await job.fn();
    }
  };
  return t;
}
async function start(file, clock, timers, notes = []) {
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(clock.now), timers, notify: (x) => notes.push(x), consoleMode: 'none' });
  sites.push(site);
  return site;
}
const autoCopies = (folder) => readdirSync(folder).filter((f) => AUTO.test(f)).sort();

test('off until a person turns it on, and the status says so in plain words', async () => {
  const clock = { now: Date.parse(END) + HOUR };
  const timers = fakeTimers();
  const site = await start(join(dir, 'off', DATA_NAME), clock, timers);
  assert.match(await site.banner(), /^Automatic backup: OFF\. .*auto backup FOLDER/m);
  await timers.pass(clock, 30);
  assert.equal(readdirSync(join(dir, 'off')).some((f) => AUTO.test(f)), false, 'no copy is made before a person says where and with which passphrase');
  await site.close();
});

test('a locked copy at least daily with no typing, the newest 7 kept, through a restart, and the drill restores from it', async () => {
  const clock = { now: Date.parse(END) + HOUR };
  const file = join(dir, 'site', DATA_NAME);
  const folder = join(dir, 'usb-stick');
  mkdirSync(folder);
  writeFileSync(join(folder, 'notes.txt'), 'not a copy: never touched\n');
  const notes = [];
  let timers = fakeTimers();
  let site = await start(file, clock, timers, notes);

  // Turned on once: where, and a passphrase typed twice. It is never repeated back.
  assert.match(await site.consoleLine(`auto backup ${folder}`), /^1 of 2\. Choose a passphrase/);
  assert.match(await site.consoleLine('too short'), /at least 12 characters/);
  assert.equal(site.secretNext(), true, 'the passphrase is kept out of the window history');
  assert.match(await site.consoleLine(TEST_PASSPHRASE), /^2 of 2/);
  const on = await site.consoleLine(TEST_PASSPHRASE);
  assert.match(on, /^Automatic backup is on\./);
  assert.ok(!on.includes(TEST_PASSPHRASE));
  assert.equal(autoCopies(folder).length, 1, 'the first copy is made at once, so the site sees it works');

  // The key file beside the data holds no passphrase and nothing that opens a copy without it.
  const keyFile = readFileSync(`${file}.auto-backup`, 'utf8');
  assert.ok(!keyFile.includes(TEST_PASSPHRASE));
  assert.ok(!/PRIVATE KEY/.test(keyFile));
  if (process.platform !== 'win32') assert.equal(statSync(`${file}.auto-backup`).mode & 0o077, 0);

  // A day goes by with nobody typing: a new copy. The server's check runs at least hourly.
  assert.ok(timers.jobs.some((j) => j.ms <= HOUR), 'the server set a timer that checks at least every hour');
  await site.core.recordAs({ type: 'human', role: 'ops-manager', via: 'console' }, 'test.marker', null, { day: 1 });
  await timers.pass(clock, 23);
  assert.equal(autoCopies(folder).length, 1, 'not twice in one day');
  await timers.pass(clock, 1);
  assert.equal(autoCopies(folder).length, 2, 'a second copy 24 hours after the first, with no typing');

  // The status says when the last one was made and when the next is due.
  const status = await site.consoleLine('status');
  const last = new Date(clock.now).toISOString().slice(0, 16).replace('T', ' ');
  const next = new Date(clock.now + DAY).toISOString().slice(0, 16).replace('T', ' ');
  assert.match(status, new RegExp(`^Automatic backup: ON, a locked copy every day into ${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, the newest 7 kept\\.$`, 'm'));
  assert.match(status, new RegExp(`^Last automatic backup: ${last} UTC\\. Next: about ${next} UTC\\.$`, 'm'));

  // A restart: the server picks it up again with nobody typing.
  await site.close();
  assert.ok(timers.cleared >= 1, 'the timer is stopped when the server closes');
  timers = fakeTimers();
  site = await start(file, clock, timers, notes);
  assert.match(await site.banner(), /^Automatic backup: ON/m);
  await timers.pass(clock, 24 * 9);
  const kept = autoCopies(folder);
  assert.equal(kept.length, 7, 'only the newest 7 are kept');
  const newestName = new Date(clock.now).toISOString().slice(0, 19).replace(/:/g, '-');
  assert.equal(kept[kept.length - 1], `ospeli-auto-${newestName}Z.locked`, 'the newest is today\'s');
  assert.ok(existsSync(join(folder, 'notes.txt')), 'files that are not automatic copies are left alone');
  assert.ok(notes.some((x) => /^Automatic backup saved: .*ospeli-auto-.*\.locked/m.test(x)), 'the window is told');

  // Locked: nothing readable inside, and the wrong passphrase does not open it.
  const newest = join(folder, kept[kept.length - 1]);
  const bytes = readFileSync(newest);
  for (const word of ['SQLite format 3', 'ward-a1']) assert.ok(!bytes.includes(Buffer.from(word)), `no "${word}" in the clear`);
  assert.throws(() => openLocked(bytes, 'test only not the right words'), WrongPassphraseError);
  if (process.platform !== 'win32') assert.equal(statSync(newest).mode & 0o077, 0);

  // The restore drill, from the automatic copy: the same site, the same trail.
  const audit = await site.core.auditLog();
  await site.close();
  await assert.rejects(restoreCopy({ from: newest, folder: join(dir, 'drill-wrong'), passphrase: 'test only not the right words' }), (e) => e instanceof RestoreRefused && /^Wrong passphrase/.test(e.message));
  const out = await restoreCopy({ from: newest, folder: join(dir, 'drill'), passphrase: TEST_PASSPHRASE });
  assert.match(out.text, /^Restored\./);
  const a = SqliteAdapter.open(out.file);
  const restored = await a.getAll('audit');
  await a.close();
  assert.deepEqual(await verifyChain(restored), { ok: true });
  assert.equal(out.mark, trailMark(restored));
  assert.ok(restored.some((e) => e.action === 'test.marker'), 'what was done after turning it on is in the copy');
  assert.ok(audit.length >= restored.length);
});

test('a folder that has gone (USB stick out) is said plainly, and the next check tries again', async () => {
  const clock = { now: Date.parse(END) + HOUR };
  const file = join(dir, 'gone', DATA_NAME);
  const folder = join(dir, 'stick-2');
  mkdirSync(folder);
  const notes = [];
  const timers = fakeTimers();
  const site = await start(file, clock, timers, notes);
  await site.consoleLine(`auto backup ${folder}`);
  await site.consoleLine(TEST_PASSPHRASE);
  assert.match(await site.consoleLine(TEST_PASSPHRASE), /^Automatic backup is on\./);
  rmSync(folder, { recursive: true });
  await timers.pass(clock, 25);
  assert.ok(notes.some((x) => /^Automatic backup failed: /m.test(x)), 'the window is told');
  assert.match(await site.banner(), /^Warning: the last automatic backup could not be made/m);
  mkdirSync(folder);
  await timers.pass(clock, 1);
  assert.equal(autoCopies(folder).length, 1, 'tried again an hour later, once the folder is back');
  assert.doesNotMatch(await site.banner(), /^Warning: the last automatic backup could not be made/m);
  assert.match(await site.consoleLine('auto backup off'), /^Automatic backup is off\./);
  await timers.pass(clock, 48);
  assert.equal(autoCopies(folder).length, 1, 'off means off');
  await site.close();
});
