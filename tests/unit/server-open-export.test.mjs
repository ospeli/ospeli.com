// Security and audit, 4 Dec (swarm run 6); ospeli/ospeli#93, "the server window opening an app
// export". Since 19 Nov the app's Data page saves a locked export (PBKDF2-SHA-256 + AES-256-GCM,
// web/app/core/locked-file.js), and only a browser over https or on this computer can open it. A
// site whose phones reach the server over plain http (#92) had no way to open its own locked export
// at the server window, and `open backup` called such a file "damaged", which is untrue and alarming.
// The server window now has `open export FILE NEW`: it asks for the passphrase and writes the export,
// unlocked, to the new file NEW, ready for Import on the Data page.
// What must hold, tried here against a throwaway server on this computer:
// - the export opens with its passphrase, byte for byte, into a NEW file only this account can read;
//   the running data is not touched; the passphrase is never stored, recorded or echoed;
// - a wrong passphrase and a damaged file are told apart, and nothing is written for either;
// - a file cannot ask this computer for more work than Ospeli writes, or fewer rounds;
// - an app export given to `open backup`, or a server copy given to `open export`, is named for what
//   it is, never called damaged;
// - nothing lands on a file already there or in the folder Ospeli hands to browsers.
// Passphrases here are made at test time and thrown away. Synthetic data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { sealText } = await import('../../web/app/core/locked-file.js');
const { openExport, DamagedCopyError, WrongPassphraseError, NotLockedCopyError } = await import('../../tools/ospeli-server/locked-copy.mjs');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-open-export-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
let n = 0;
async function start(extra = {}) {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: END, clock: () => new Date(t.now += 1000), ...extra });
  sites.push(site);
  return site;
}
const fresh = () => `test ${randomBytes(9).toString('base64url')} only`;
const TEXT = JSON.stringify({ format: 'ospeli-export', version: 1, entities: [{ id: 'ward-a1', name: 'Ward A1 (synthetic example)' }], note: 'café ☕' });
async function appExport(name, pass, opts) {
  const file = join(dir, name);
  writeFileSync(file, await sealText(TEXT, pass, opts));
  return file;
}
async function openIt(site, from, to, pass) {
  assert.match(await site.consoleLine(`open export ${from} ${to}`), /^Type the passphrase for this export/);
  assert.equal(site.secretNext(), true, 'the window is told the next line is a passphrase, so it keeps it out of its history');
  return site.consoleLine(pass);
}
const has = (buf, text) => buf.includes(Buffer.from(text, 'utf8'));

test('the app\'s locked export opens at the server window into a new file, byte for byte, and the running data is not changed', async () => {
  const site = await start();
  const pass = fresh();
  const from = await appExport('a.ospeli-locked', pass);
  const before = { entities: await site.core.listEntities() };
  const to = join(dir, 'a-opened.json');
  const said = await openIt(site, from, to, pass);
  assert.match(said, /^Opened\./);
  assert.match(said, /NOT locked/);
  assert.match(said, /Import/);
  assert.ok(!said.includes(pass), 'the passphrase is not repeated back');
  assert.equal(readFileSync(to, 'utf8'), TEXT, 'the export comes back exactly');
  if (process.platform !== 'win32') assert.equal((statSync(to).mode & 0o777).toString(8), '600');
  assert.deepEqual(await site.core.listEntities(), before.entities, 'the running data is not changed');
  const audit = await site.core.auditLog();
  assert.equal(audit.at(-1).action, 'data.export-opened');
  assert.ok(!JSON.stringify(audit).includes(pass), 'the passphrase is not in the audit trail');
  await site.core.queue;
  assert.ok(!has(readFileSync(site.file), pass), 'the passphrase is not in the data file');
  assert.equal(site.secretNext(), false);
  assert.match(await site.consoleLine('help'), /open export FILE NEW/);
});

test('a wrong passphrase and a damaged export are refused in different words, and nothing is written', async () => {
  const site = await start();
  const pass = fresh();
  const from = await appExport('b.ospeli-locked', pass);
  const out1 = join(dir, 'b-wrong.json');
  assert.match(await openIt(site, from, out1, fresh()), /^Wrong passphrase\. The file itself is whole\./);
  assert.ok(!existsSync(out1), 'nothing is written for a wrong passphrase');
  const bytes = readFileSync(from);
  const cases = [
    (b) => { const x = Buffer.from(b); x[Math.floor(x.length / 2)] ^= 0x01; return x; },
    (b) => { const x = Buffer.from(b); x[40] ^= 0x01; return x; },
    (b) => b.subarray(0, b.length - 100),
    (b) => b.subarray(0, 20),
  ];
  for (const [i, damage] of cases.entries()) {
    const bad = join(dir, `b-bad-${i}.ospeli-locked`); const to = join(dir, `b-bad-${i}.json`);
    writeFileSync(bad, damage(bytes));
    assert.match(await openIt(site, bad, to, pass), /^This file is damaged/, `damage ${i}: told it is damaged, even with the right passphrase`);
    assert.ok(!existsSync(to), `damage ${i}: nothing is written`);
  }
  // A changed file with a repaired checksum still does not open, and nothing comes out.
  const forged = Buffer.from(bytes); forged[forged.length - 60] ^= 0x01;
  createHash('sha256').update(forged.subarray(0, forged.length - 32)).digest().copy(forged, forged.length - 32);
  await assert.rejects(openExport(forged, pass), WrongPassphraseError);
});

test('an app export and a server copy are named for what they are, never called damaged', async () => {
  const site = await start();
  const pass = fresh();
  const exp = await appExport('c.ospeli-locked', pass);
  assert.match(await site.consoleLine(`open backup ${exp} ${join(dir, 'c.db')}`), /^Type the passphrase/);
  const said = await site.consoleLine(pass);
  assert.doesNotMatch(said, /damaged/);
  assert.match(said, /locked export from the app/);
  assert.match(said, /open export/);
  assert.ok(!existsSync(join(dir, 'c.db')));

  const copy = join(dir, 'c.locked');
  await site.consoleLine(`locked backup ${copy}`); await site.consoleLine(pass); assert.match(await site.consoleLine(pass), /^Saved a locked copy/);
  const said2 = await openIt(site, copy, join(dir, 'c.json'), pass);
  assert.doesNotMatch(said2, /damaged/);
  assert.match(said2, /open backup/);
  assert.ok(!existsSync(join(dir, 'c.json')));

  const plain = join(dir, 'c-plain.json'); writeFileSync(plain, TEXT);
  assert.match(await openIt(site, plain, join(dir, 'c-plain-out.json'), pass), /is not a locked export/);
  assert.ok(!existsSync(join(dir, 'c-plain-out.json')));
});

test('an export cannot ask this computer for more work than Ospeli writes, or for fewer rounds', async () => {
  const pass = fresh();
  const ok = Buffer.from(await sealText(TEXT, pass));
  assert.equal((await openExport(ok, pass)).toString('utf8'), TEXT);
  const withSettings = (change) => {
    const end = ok.indexOf(0x0a, 16);
    const s = JSON.parse(ok.subarray(16, end).toString('utf8'));
    const sealed = Buffer.concat([ok.subarray(0, 16), Buffer.from(`${JSON.stringify({ ...s, ...change })}\n`), ok.subarray(end + 1, ok.length - 32)]);
    return Buffer.concat([sealed, createHash('sha256').update(sealed).digest()]);
  };
  for (const change of [{ rounds: 2 ** 30 }, { rounds: 1000 }, { rounds: '600000' }, { kdf: 'none' }, { cipher: 'aes-256-ctr' }, { salt: '' }, { nonce: 'AAAA' }]) {
    const started = Date.now();
    await assert.rejects(openExport(withSettings(change), pass), DamagedCopyError, `settings ${JSON.stringify(change)} are refused`);
    assert.ok(Date.now() - started < 1000, `settings ${JSON.stringify(change)} are refused before any heavy work`);
  }
  await assert.rejects(openExport(Buffer.from('{"format":"ospeli-export"}'), pass), NotLockedCopyError);
});

test('an opened export never lands on a file already there, or where browsers can fetch it', async () => {
  const web = mkdtempSync(join(dir, 'web-'));
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>t</title>');
  const site = await start({ webRoot: web });
  const pass = fresh();
  const from = await appExport('d.ospeli-locked', pass);
  assert.match(await site.consoleLine(`open export ${from} ${site.file}`), /already there\. Nothing was written/);
  assert.match(await site.consoleLine(`open export ${from} ${join(web, 'leak.json')}`), /gives to every browser.*Nothing was written/s);
  assert.ok(!existsSync(join(web, 'leak.json')));
  assert.match(await site.consoleLine(`open export ${join(dir, 'missing.ospeli-locked')} ${join(dir, 'x.json')}`), /There is no file/);
  assert.match(await site.consoleLine('open export'), /open export/);
  assert.equal(site.secretNext(), false);
});
