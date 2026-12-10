// Security read, 10 Dec 2026 (ospeli/ospeli#372, #93). The automatic daily backup keeps its setting
// (the folder and the key that locks) in FILE.auto-backup beside the data file. When that file was
// damaged or removed (a disk fault, a tidy-up, someone who wants no more copies made), the next
// start read it as "never turned on": status said "Automatic backup: OFF", nothing was said at the
// window, and no copies were made from then on. A site finds that out on the day it needs a copy.
// Now a start that finds the trail saying "turned on" with no setting it can read says so at once,
// in the banner and in status, until a person turns it on again or types `auto backup off`.
// All data is made up. TEST_PASSPHRASE is for this test only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, unlinkSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');

const END = '2026-11-08T12:00:00.000Z';
const TEST_PASSPHRASE = 'test only kettle harbour pine ribbon';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-auto-lost-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
async function start(file) {
  const t = { now: Date.parse(END) }; const said = [];
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(t.now += 1000), notify: (x) => said.push(x), timers: { setInterval: () => null, clearInterval: () => {} } });
  sites.push(site);
  return { site, said };
}
async function turnedOn(name) {
  const file = join(dir, `${name}.db`); const folder = join(dir, `${name}-copies`); mkdirSync(folder);
  const { site } = await start(file);
  let out;
  for (const line of [`auto backup ${folder}`, TEST_PASSPHRASE, TEST_PASSPHRASE]) out = await site.consoleLine(line);
  assert.match(out, /^Automatic backup is on/);
  assert.equal(readdirSync(folder).length, 1);
  await site.close();
  return { file, folder };
}
const LOST = /Warning: automatic backup was turned on .* NO automatic copies are being made/s;

for (const [how, harm] of [
  ['damaged', (file) => writeFileSync(`${file}.auto-backup`, '{"format":"ospeli-auto-backup-1","folder":')],
  ['removed', (file) => unlinkSync(`${file}.auto-backup`)],
]) {
  test(`the setting file ${how}: the next start says no copies are being made, at the window, in the banner and in status`, async () => {
    const { file, folder } = await turnedOn(how);
    harm(file);
    const { site, said } = await start(file);
    assert.ok(said.some((x) => LOST.test(x)), `nothing was said at the start; said: ${JSON.stringify(said)}`);
    assert.match(await site.banner(), LOST);
    const status = await site.consoleLine('status');
    assert.match(status, LOST);
    assert.doesNotMatch(status, /Automatic backup: OFF\. A copy is made only when someone types backup/, 'status must not read as if it had never been on');
    assert.equal(readdirSync(folder).length, 1, 'the copies already made are left alone');
    await site.close();
    // Said again at every start until a person decides.
    const again = await start(file);
    assert.ok(again.said.some((x) => LOST.test(x)));
    // Turning it on again ends the warning and copies are made again.
    let out;
    for (const line of [`auto backup ${folder}`, TEST_PASSPHRASE, TEST_PASSPHRASE]) out = await again.site.consoleLine(line);
    assert.match(out, /^Automatic backup is on/);
    assert.doesNotMatch(await again.site.consoleLine('status'), LOST);
    assert.equal(readdirSync(folder).length, 2);
  });
}

test('a person who meant it to be off types auto backup off: recorded as their step, and the warning stops', async () => {
  const { file } = await turnedOn('meant-off');
  writeFileSync(`${file}.auto-backup`, 'not a setting');
  let { site, said } = await start(file);
  assert.ok(said.some((x) => LOST.test(x)));
  assert.match(await site.consoleLine('auto backup off'), /^Automatic backup is off/);
  assert.equal(existsSync(`${file}.auto-backup`), false);
  const log = await site.core.auditLog();
  assert.equal(log.at(-1).action, 'data.auto-backup-off');
  assert.equal(log.at(-1).actorType, 'human');
  await site.close();
  ({ site, said } = await start(file));
  assert.equal(said.some((x) => LOST.test(x)), false);
  assert.match(await site.consoleLine('status'), /Automatic backup: OFF/);
});

test('control: turned off by a person, or never on, says nothing at the next start', async () => {
  const { file } = await turnedOn('control');
  let { site, said } = await start(file);
  assert.match(await site.consoleLine('auto backup off'), /^Automatic backup is off/);
  await site.close();
  ({ site, said } = await start(file));
  assert.equal(said.some((x) => LOST.test(x)), false);
  const fresh = await start(join(dir, 'never.db'));
  assert.equal(fresh.said.some((x) => LOST.test(x)), false);
});
