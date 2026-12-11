// ospeli/ospeli#458: an automatic copy could be forged without the passphrase. The half that locks is
// not secret (it is beside the data file and in every copy), so anyone holding ONE automatic copy could
// write a different file that opened with the site's passphrase. Copies are now signed with Ed25519;
// the half that checks is sealed with the passphrase beside the half that opens.
// The first test is the security read's failing test (docs/audit/2026-12-10-failing-tests/
// auto-copy-forged-without-passphrase.test.mjs in ospeli/ospeli), ported here with N = 2^15: the
// audit copy asked for 2^12, below what open() accepts, so it stopped in makeAutoKey before the check.
// Made-up data only. TEST_PASSPHRASE is for this test only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeAutoKey, sealToKey, saveToKey, open, seal, DamagedCopyError, NotThisSiteError, WrongPassphraseError } from '../../tools/ospeli-server/locked-copy.mjs';

const TEST_PASSPHRASE = 'test only kettle harbour pine ribbon';
const MAGIC = 'OSPELI-LOCKED-1\n';
const N = 2 ** 15;
const settingsOf = (file) => JSON.parse(file.subarray(MAGIC.length, file.indexOf(10, MAGIC.length)).toString('utf8'));
const site = makeAutoKey(TEST_PASSPHRASE, { N });

test('a file made by someone who holds one automatic copy but not the passphrase does not open as the site\'s copy', () => {
  const genuine = sealToKey(Buffer.from('the site\'s own data'), site).file;
  assert.equal(open(genuine, TEST_PASSPHRASE).toString(), 'the site\'s own data');

  const line = settingsOf(genuine);
  const forged = sealToKey(Buffer.from('records changed by someone else'), { publicKey: line.site, lockedKey: line.lockedKey }).file;

  let opened = null;
  try { opened = open(forged, TEST_PASSPHRASE).toString(); } catch { /* refused: what is wanted */ }
  assert.equal(opened, null, `the forged file opened with the site's passphrase and gave: "${opened}"`);
  assert.throws(() => open(forged, TEST_PASSPHRASE), NotThisSiteError);
});

test('a forger who signs with a key of their own is refused', () => {
  const line = settingsOf(sealToKey(Buffer.from('x'), site).file);
  const theirs = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const forged = sealToKey(Buffer.from('records changed by someone else'), { publicKey: line.site, lockedKey: line.lockedKey, signKey: theirs }).file;
  assert.throws(() => open(forged, TEST_PASSPHRASE), NotThisSiteError);
});

test('another site\'s signed copy with this site\'s locked key is refused', () => {
  const other = makeAutoKey('test only another site passphrase', { N });
  const line = settingsOf(sealToKey(Buffer.from('x'), site).file);
  const forged = sealToKey(Buffer.from('records changed by someone else'), { publicKey: line.site, lockedKey: line.lockedKey, signKey: other.signKey }).file;
  assert.throws(() => open(forged, TEST_PASSPHRASE), NotThisSiteError);
});

test('a genuine copy with its signature changed is refused (the outside sum made to match)', async () => {
  const { createHash } = await import('node:crypto');
  const genuine = sealToKey(Buffer.from('the site\'s own data'), site).file;
  const inner = Buffer.from(genuine.subarray(0, genuine.length - 32));
  inner[inner.length - 5] ^= 0x01; // a byte of the signature
  const changed = Buffer.concat([inner, createHash('sha256').update(inner).digest()]);
  assert.throws(() => open(changed, TEST_PASSPHRASE), NotThisSiteError);
});

test('a genuine copy with its signature cut off and the settings line put back without "sig" is refused', async () => {
  const { createHash } = await import('node:crypto');
  const genuine = sealToKey(Buffer.from('the site\'s own data'), site).file;
  // Re-seal is impossible without the key, so the forger can only drop the signature: the settings
  // line is then changed too, and the copy cannot open (seal or signature).
  const s = settingsOf(genuine); delete s.sig;
  const headEnd = genuine.indexOf(10, MAGIC.length) + 1;
  const rest = genuine.subarray(headEnd, genuine.length - 32 - 64);
  const inner = Buffer.concat([Buffer.from(MAGIC), Buffer.from(`${JSON.stringify(s)}\n`), rest]);
  const cut = Buffer.concat([inner, createHash('sha256').update(inner).digest()]);
  assert.throws(() => open(cut, TEST_PASSPHRASE), DamagedCopyError);
});

test('a genuine signed copy still says wrong passphrase for a wrong passphrase', () => {
  const genuine = sealToKey(Buffer.from('the site\'s own data'), site).file;
  assert.throws(() => open(genuine, 'test only not the right words'), WrongPassphraseError);
});

test('saveToKey writes a signed copy that opens, and the key file holds a signing half that is Ed25519', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-458-'));
  const to = join(dir, 'copy.locked');
  saveToKey(Buffer.from('the site\'s own data'), to, site);
  const file = readFileSync(to);
  assert.equal(settingsOf(file).sig, 'ed25519');
  assert.equal(open(file, TEST_PASSPHRASE).toString(), 'the site\'s own data');
  assert.ok(typeof site.signKey === 'string' && !/PRIVATE KEY/.test(site.signKey));
});

test('a setting made before #458 (no signing half, the opening half sealed alone) still writes and opens copies', async () => {
  // The old layout, made by hand: the X25519 private key sealed alone, as makeAutoKey did before.
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const old = {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    lockedKey: seal(privateKey.export({ type: 'pkcs8', format: 'der' }), TEST_PASSPHRASE, { N }).toString('base64'),
  };
  const copy = sealToKey(Buffer.from('an older copy'), old).file;
  assert.equal(settingsOf(copy).sig, undefined);
  assert.equal(open(copy, TEST_PASSPHRASE).toString(), 'an older copy');
  assert.equal(createPublicKey(privateKey).asymmetricKeyType, 'x25519');
});

test('restore.mjs refuses a forged automatic copy in plain words and writes nothing', async () => {
  const { writeFileSync, existsSync } = await import('node:fs');
  const { restoreCopy, RestoreRefused } = await import('../../tools/ospeli-server/restore.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-458-restore-'));
  const line = settingsOf(sealToKey(Buffer.from('x'), site).file);
  const forged = sealToKey(Buffer.from('SQLite format 3\0 changed by someone else'), { publicKey: line.site, lockedKey: line.lockedKey }).file;
  writeFileSync(join(dir, 'forged.locked'), forged);
  await assert.rejects(restoreCopy({ from: join(dir, 'forged.locked'), folder: join(dir, 'restored'), passphrase: TEST_PASSPHRASE }),
    (err) => err instanceof RestoreRefused && /not written by this site's Ospeli/.test(err.message) && /Nothing was written/.test(err.message));
  assert.equal(existsSync(join(dir, 'restored', 'site.db')), false);
});
