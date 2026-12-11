// ospeli/ospeli#459 point 2: someone who can write beside the data file can swap both halves of the
// automatic backup's key (FILE.auto-backup) for a pair sealed under another passphrase; every later
// copy then opens only with that passphrase, and the site finds out at restore. Signing (#458) does
// not catch it: the signing half is swapped too. Now a short key code is printed at `auto backup` for
// the recovery paper, shown by `status`, and read from a copy at restore, so the swap is seen.
// Made-up data only. TEST_PASSPHRASE is for this test only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { restoreCopy, DATA_NAME } = await import('../../tools/ospeli-server/restore.mjs');
const { makeAutoKey, sealToKey, autoKeyCode, autoKeyCodeOf, seal } = await import('../../tools/ospeli-server/locked-copy.mjs');

const END = '2026-11-08T12:00:00.000Z';
const HOUR = 3600e3;
const TEST_PASSPHRASE = 'test only kettle harbour pine ribbon';
const OTHER_PASSPHRASE = 'test only someone else lantern quarry';
const CODE = /\b[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}\b/;
const dir = mkdtempSync(join(tmpdir(), 'ospeli-key-code-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
const timers = { setInterval: () => ({ unref() { return this; } }), clearInterval: () => {} };

test('the key code: same for one key, different for a swapped key, read from a copy without the passphrase', () => {
  const a = makeAutoKey(TEST_PASSPHRASE, { N: 2 ** 15 });
  const b = makeAutoKey(OTHER_PASSPHRASE, { N: 2 ** 15 });
  assert.match(autoKeyCode(a.publicKey), /^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
  assert.equal(autoKeyCode(a.publicKey), autoKeyCode(a.publicKey));
  assert.notEqual(autoKeyCode(a.publicKey), autoKeyCode(b.publicKey));
  assert.equal(autoKeyCodeOf(sealToKey(Buffer.from('x'), a).file), autoKeyCode(a.publicKey));
  assert.equal(autoKeyCodeOf(seal(Buffer.from('x'), TEST_PASSPHRASE, { N: 2 ** 15 })), null, 'a locked backup has no key code');
  assert.equal(autoKeyCodeOf(Buffer.from('not a copy')), null);
});

test('auto backup prints the key code for the paper; status shows it; a swapped setting shows another; restore and open backup show the copy\'s code', async () => {
  const clock = { now: Date.parse(END) + HOUR };
  const file = join(dir, 'site', DATA_NAME);
  const folder = join(dir, 'usb-stick');
  mkdirSync(folder);
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(clock.now), timers, notify: () => {}, consoleMode: 'none' });
  sites.push(site);
  await site.consoleLine(`auto backup ${folder}`);
  await site.consoleLine(TEST_PASSPHRASE);
  const on = await site.consoleLine(TEST_PASSPHRASE);
  const paper = CODE.exec(on.split('\n').find((l) => /key code/i.test(l)) || '')?.[0];
  assert.ok(paper, `auto backup gives a key code for the paper:\n${on}`);
  assert.match(await site.consoleLine('auto backup'), new RegExp(`Key code: ${paper}\\.`));

  // Someone swaps the setting beside the data file for a key sealed under another passphrase.
  const setting = JSON.parse(readFileSync(`${file}.auto-backup`, 'utf8'));
  const theirs = makeAutoKey(OTHER_PASSPHRASE, { N: 2 ** 15 });
  writeFileSync(`${file}.auto-backup`, JSON.stringify({ ...setting, ...theirs }));
  await site.close();
  const again = await startServer({ file, port: 0, end: END, clock: () => new Date(clock.now), timers, notify: () => {}, consoleMode: 'none' });
  sites.push(again);
  const status = await again.consoleLine('auto backup');
  assert.match(status, /Key code: /);
  assert.ok(!status.includes(paper), 'status shows a different code, so a person comparing with the paper sees the swap');

  // The genuine copy at restore shows the paper's code.
  const copy = readdirSync(folder).find((f) => /^ospeli-auto-/.test(f));
  const done = await restoreCopy({ from: join(folder, copy), folder: join(dir, 'restored'), passphrase: TEST_PASSPHRASE });
  assert.equal(done.keyCode, paper);
  assert.match(done.text, new RegExp(`Key code of this automatic copy: ${paper}\\.`));
  await again.consoleLine(`open backup ${join(folder, copy)} ${join(dir, 'opened.db')}`);
  const opened = await again.consoleLine(TEST_PASSPHRASE);
  assert.match(opened, new RegExp(`Key code of this automatic copy: ${paper}\\.`));
  await again.close();
});
