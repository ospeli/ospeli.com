// Security read, 14 Dec 2026 (night 13). Since ospeli/ospeli#458 an automatic copy is signed, and a
// copy whose key says "signed" is refused when its signature does not check. But a copy in the layout
// from before signing still opens with the site's passphrase, on any computer, whatever the site's
// setting is today. So someone who has held ONE old-layout copy (its first line holds the old half
// that locks and the old passphrase-sealed half that opens) can still write a different file that
// opens with the site's passphrase, also after the site turned automatic backup on again with the
// same passphrase; and nothing at `open backup` or restore.mjs said the copy was not signed.
// Now opening says which it was (`openChecked` -> signed true / false / null), and `open backup` and
// restore.mjs say in plain words when an automatic copy carries no signature that was checked.
// Made-up data only. TEST_PASSPHRASE is for this test only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { restoreCopy, DATA_NAME } = await import('../../tools/ospeli-server/restore.mjs');
const locked = await import('../../tools/ospeli-server/locked-copy.mjs');
const { makeAutoKey, sealToKey, seal, open } = locked;

const END = '2026-11-08T12:00:00.000Z';
const TEST_PASSPHRASE = 'test only kettle harbour pine ribbon';
const N = 2 ** 15;
const NOT_SIGNED = /not signed/i;
const dir = mkdtempSync(join(tmpdir(), 'ospeli-unsigned-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
const timers = { setInterval: () => ({ unref() { return this; } }), clearInterval: () => {} };
const MAGIC = 'OSPELI-LOCKED-1\n';
const settingsOf = (file) => JSON.parse(file.subarray(MAGIC.length, file.indexOf(10, MAGIC.length)).toString('utf8'));

// The layout from before #458, made by hand: the half that opens sealed alone, no signing half.
function oldSetting() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    lockedKey: seal(privateKey.export({ type: 'pkcs8', format: 'der' }), TEST_PASSPHRASE, { N }).toString('base64') };
}

test('opening says whether an automatic copy\'s signature was checked: true, false, or null for a locked backup', () => {
  assert.equal(typeof locked.openChecked, 'function', 'locked-copy.mjs has openChecked');
  const signed = locked.openChecked(sealToKey(Buffer.from('a'), makeAutoKey(TEST_PASSPHRASE, { N })).file, TEST_PASSPHRASE);
  assert.equal(signed.plain.toString(), 'a'); assert.equal(signed.signed, true);
  const old = oldSetting();
  const unsigned = locked.openChecked(sealToKey(Buffer.from('b'), old).file, TEST_PASSPHRASE);
  assert.equal(unsigned.plain.toString(), 'b'); assert.equal(unsigned.signed, false);
  const byHand = locked.openChecked(seal(Buffer.from('c'), TEST_PASSPHRASE, { N }), TEST_PASSPHRASE);
  assert.equal(byHand.plain.toString(), 'c'); assert.equal(byHand.signed, null);
  assert.equal(open(sealToKey(Buffer.from('b'), old).file, TEST_PASSPHRASE).toString(), 'b', 'open() answers as before');
});

test('a forged old-layout file that claims a signature is not said to be signed', () => {
  // The forger holds one old copy: its first line gives the old half that locks and its sealed half.
  const line = settingsOf(sealToKey(Buffer.from('x'), oldSetting()).file);
  const theirs = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const forged = sealToKey(Buffer.from('records changed by someone else'), { publicKey: line.site, lockedKey: line.lockedKey, signKey: theirs }).file;
  assert.equal(settingsOf(forged).sig, 'ed25519', 'the forged file says it is signed');
  const got = locked.openChecked(forged, TEST_PASSPHRASE);
  assert.equal(got.signed, false, 'no key sealed with the passphrase checked that signature');
});

test('restore.mjs and open backup say when an automatic copy is not signed, and say nothing of it for a signed one or a locked backup', async () => {
  const file = join(dir, 'site', DATA_NAME);
  const folder = join(dir, 'usb-stick');
  mkdirSync(folder);
  const clock = { now: Date.parse(END) + 3600e3 };
  const site = await startServer({ file, port: 0, end: END, clock: () => new Date(clock.now), timers, notify: () => {}, consoleMode: 'none' });
  sites.push(site);
  await site.consoleLine(`auto backup ${folder}`);
  await site.consoleLine(TEST_PASSPHRASE);
  await site.consoleLine(TEST_PASSPHRASE);
  const genuine = join(folder, readdirSync(folder).find((f) => /^ospeli-auto-/.test(f)));

  // A signed copy: restored and opened with no "not signed" line.
  const ok = await restoreCopy({ from: genuine, folder: join(dir, 'restored-signed'), passphrase: TEST_PASSPHRASE });
  assert.equal(ok.signed, true);
  assert.doesNotMatch(ok.text, NOT_SIGNED);

  // The same data in the old layout, as a forger holding one old copy could write it.
  const data = locked.openChecked(readFileSync(genuine), TEST_PASSPHRASE).plain;
  const forged = join(dir, 'old-layout.locked');
  writeFileSync(forged, sealToKey(data, oldSetting()).file);
  const done = await restoreCopy({ from: forged, folder: join(dir, 'restored-unsigned'), passphrase: TEST_PASSPHRASE });
  assert.equal(done.signed, false);
  assert.match(done.text, NOT_SIGNED, `restore says the copy is not signed:\n${done.text}`);
  assert.match(done.text, /does not prove/i);

  await site.consoleLine(`open backup ${forged} ${join(dir, 'opened-unsigned.db')}`);
  assert.match(await site.consoleLine(TEST_PASSPHRASE), NOT_SIGNED);
  await site.consoleLine(`open backup ${genuine} ${join(dir, 'opened-signed.db')}`);
  assert.doesNotMatch(await site.consoleLine(TEST_PASSPHRASE), NOT_SIGNED);

  // A locked backup made by a person with the passphrase: nothing about signatures.
  await site.consoleLine(`locked backup ${join(dir, 'by-hand.locked')}`);
  await site.consoleLine(TEST_PASSPHRASE);
  await site.consoleLine(TEST_PASSPHRASE);
  const hand = await restoreCopy({ from: join(dir, 'by-hand.locked'), folder: join(dir, 'restored-by-hand'), passphrase: TEST_PASSPHRASE });
  assert.equal(hand.signed, null);
  assert.doesNotMatch(hand.text, NOT_SIGNED);
  await site.close();
});
