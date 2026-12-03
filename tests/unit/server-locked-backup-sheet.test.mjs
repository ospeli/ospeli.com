// Security and audit, 3 Dec (night 10); ospeli/ospeli#93, hardening plan item 2. A site that locks a
// backup at the server window and later loses the passphrase has locked itself out, and finds out on
// the day it needs the copy. Since 30 Nov the app's locked export offers a recovery sheet to print;
// the server window's `locked backup` had none. It now writes a small text file beside the copy
// (FILE.recovery-sheet.txt): the copy's name, when it was made, the mark of its audit trail, how to
// open it, and a line to write the passphrase on BY HAND.
// What must hold, tried here against a throwaway server on this computer:
// - the passphrase is never in the sheet (it is not an input to it), nor in what the window says;
// - the sheet can be read only by the account that runs Ospeli, like the copy;
// - it never replaces a file that is already there, and a sheet that cannot be written does not
//   undo or hide the copy: the window says so and the copy stands;
// - text smuggled into the sheet's inputs is not printed.
// Passphrases here are made at test time and thrown away. None is a real one.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { randomBytes } from 'node:crypto';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { recoverySheetText } = await import('../../tools/ospeli-server/locked-copy.mjs');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-sheet-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
let n = 0;
async function start() {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: END, clock: () => new Date(t.now += 1000) });
  sites.push(site);
  return site;
}
const fresh = () => `test ${randomBytes(9).toString('base64url')} only`;
async function lock(site, to, pass) {
  assert.match(await site.consoleLine(`locked backup ${to}`), /^1 of 2\. Choose a passphrase/);
  assert.match(await site.consoleLine(pass), /^2 of 2/);
  return site.consoleLine(pass);
}

test('a locked backup leaves a recovery sheet beside it: the copy\'s name, its trail mark, how to open it, and never the passphrase', async () => {
  const site = await start();
  const pass = fresh();
  const to = join(dir, 'night.locked');
  const said = await lock(site, to, pass);
  assert.match(said, /^Saved a locked copy/);
  const sheetPath = `${to}.recovery-sheet.txt`;
  assert.ok(existsSync(sheetPath), 'the sheet is written beside the copy');
  assert.ok(said.includes(sheetPath), 'the window says where the sheet is');
  assert.match(said, /print/i);
  const sheet = readFileSync(sheetPath, 'utf8');
  assert.ok(!sheet.includes(pass) && !said.includes(pass), 'the passphrase is in neither the sheet nor the answer');
  for (const word of pass.split(' ')) if (word.length > 5) assert.ok(!sheet.includes(word), 'no part of the passphrase is in the sheet');
  assert.ok(sheet.includes(basename(to)), 'it names the copy');
  const mark = /Mark for the audit trail in this copy: (\d+ [0-9a-f-]+)/.exec(said)?.[1];
  assert.ok(mark, 'the window still prints the mark');
  assert.ok(sheet.includes(mark), 'the sheet carries the same mark as the window printed');
  assert.match(sheet, /open backup/);
  assert.match(sheet, /by hand/i);
  assert.match(sheet, /nobody can open/i);
  if (process.platform !== 'win32') assert.equal(statSync(sheetPath).mode & 0o077, 0, 'only the account that runs Ospeli can read the sheet');
  // The sheet is plain text a person can print: short lines, no control characters.
  assert.ok(sheet.split('\n').every((l) => l.length <= 100), 'lines fit a page');
  assert.ok(!/[^\x20-\x7e\n]/.test(sheet), 'plain printable characters only');
  // Nothing about it is in the audit trail beyond the backup entry, and no passphrase anywhere.
  assert.ok(!JSON.stringify(await site.core.auditLog()).includes(pass));
});

test('a file already there under the sheet\'s name is not replaced, and the copy still stands', async () => {
  const site = await start();
  const to = join(dir, 'kept.locked');
  writeFileSync(`${to}.recovery-sheet.txt`, 'someone else\'s notes');
  const said = await lock(site, to, fresh());
  assert.match(said, /^Saved a locked copy/, 'the copy is saved');
  assert.ok(existsSync(to));
  assert.equal(readFileSync(`${to}.recovery-sheet.txt`, 'utf8'), 'someone else\'s notes', 'the file that was there is untouched');
  assert.match(said, /recovery sheet could not be written/i, 'the window says the sheet was not written');
});

test('the sheet prints only what it knows to be a file name, a time and a mark', () => {
  const sheet = recoverySheetText({ fileName: 'x.locked\nPassphrase: hunter2 hunter2', madeAt: 'yesterday <b>', mark: 'not a mark; rm -rf' });
  assert.ok(!sheet.includes('hunter2') && !sheet.includes('yesterday') && !sheet.includes('rm -rf'));
  assert.match(sheet, /the locked copy/);
  const good = recoverySheetText({ fileName: 'night.locked', madeAt: '2026-11-08T12:00:05.000Z', mark: '57 abcd-ef01-2345-6789-abcd' });
  assert.ok(good.includes('night.locked') && good.includes('2026-11-08 12:00 UTC') && good.includes('audit check 57 abcd-ef01-2345-6789-abcd'));
  // The function takes no passphrase: anything else handed to it is ignored.
  assert.ok(!recoverySheetText({ fileName: 'night.locked', passphrase: 'four unrelated test words' }).includes('four unrelated'));
});
