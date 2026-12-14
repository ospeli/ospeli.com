#!/usr/bin/env node
// Put a copy back (pilot pack P16, the restore drill):
//   node tools/ospeli-server/restore.mjs COPY FOLDER [--replace]
// COPY is a file made with `backup FILE` or `locked backup FILE` at the server window. FOLDER is
// the data folder to restore into; the data goes into FOLDER/site.db. Run it while Ospeli is OFF.
//
// The rules this file keeps:
// - Everything is checked BEFORE anything is written into FOLDER: the copy opens (with its
//   passphrase if it is locked), the database file is whole, the event log runs 1, 2, 3 ... with
//   no gaps, and the audit trail's self-check passes. A copy that fails any check is refused in
//   plain words and FOLDER is left exactly as it was.
// - FOLDER must be empty or not there yet. With --replace, the files already in it are moved
//   aside to FOLDER.before-restore-TIME, never deleted. A folder a running server uses is refused.
// - The passphrase is used and forgotten: never printed, logged or written anywhere.
// - The restore is not added to the audit trail: the trail is the copy's own, so the mark written
//   on the copy's label still matches it.
// While a copy is checked, its opened (unlocked) bytes sit in a working file beside FOLDER, readable
// by this account only, and are then moved into FOLDER or deleted (deleted, not wiped).
import { readFileSync, writeFileSync, statSync, lstatSync, readdirSync, mkdirSync, renameSync, unlinkSync, existsSync, realpathSync, chmodSync, rmdirSync } from 'node:fs';
import { dirname, resolve, join, sep, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openChecked as openLocked, NOT_SIGNED_WORDS, NotLockedCopyError, AppExportError, DamagedCopyError, NotThisSiteError, autoKeyCodeOf, WrongPassphraseError, MAX_COPY_BYTES } from './locked-copy.mjs';
import { verifyChain, trailMark } from '../../web/app/core/audit.js';

export const DATA_NAME = 'site.db'; // the name server.mjs uses in its own data folder
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_FOLDER = resolve(HERE, 'data');
const WEB_ROOT = resolve(HERE, '..', '..', 'web');
const LOCKED_MAGIC = Buffer.from('OSPELI-LOCKED-1\n', 'latin1');
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const TABLES = ['entities', 'events', 'audit', 'meta'];

export class RestoreRefused extends Error {}
const refuse = (text) => { throw new RestoreRefused(text); };
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

export const isLockedCopy = (file) => {
  try { const b = readFileSync(file).subarray(0, LOCKED_MAGIC.length); return b.equals(LOCKED_MAGIC); } catch { return false; }
};

// Is a server running on this data file? It holds the file with an exclusive lock.
function inUse(file) {
  let db;
  try { db = new DatabaseSync(file); db.exec('BEGIN IMMEDIATE; ROLLBACK;'); return false; } catch (err) { return /locked|busy/i.test(String(err?.message)); } finally { try { db?.close(); } catch { /* nothing open */ } }
}

// Read a database file without changing it and check it the way the server will use it.
function checkData(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') return { damaged: true };
    const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    if (!TABLES.every((t) => have.has(t))) return { notOurs: true };
    const rows = (t) => db.prepare(`SELECT k, v FROM ${t} ORDER BY k`).all().map((r) => JSON.parse(r.v));
    const entities = rows('entities'); const events = rows('events'); const audit = rows('audit');
    const meta = new Map(rows('meta').map((r) => [r.id, r.value]));
    return { entities, events, audit, setup: meta.get('setup') };
  } catch {
    return { damaged: true };
  } finally { try { db?.close(); } catch { /* nothing open */ } }
}

// restoreCopy({ from, folder, passphrase, replace }) -> { file, events, lastEvent, auditEntries, mark, movedAside, text }
// Throws RestoreRefused with the words to show a person; nothing in FOLDER has changed then.
export async function restoreCopy({ from, folder = DEFAULT_FOLDER, passphrase = null, replace = false } = {}) {
  if (typeof from !== 'string' || !from) refuse('Say which copy to restore. Nothing was written.');
  if (typeof folder !== 'string' || !folder) refuse('Say which data folder to restore into. Nothing was written.');
  from = resolve(from); folder = resolve(folder);
  const target = join(folder, DATA_NAME);

  // The copy.
  let st;
  try { st = statSync(from); } catch { refuse(`There is no file ${from}. Nothing was written.`); }
  if (!st.isFile()) refuse(`${from} is not a file. Nothing was written.`);
  if (st.size > MAX_COPY_BYTES) refuse(`${from} is larger than this version can restore (1 GB). Nothing was written.`);

  // The folder: checked before the copy is opened, so a person is told at once.
  let there = false;
  try { there = lstatSync(folder); } catch { /* not there yet: good */ }
  if (there && !there.isDirectory()) refuse(`${folder} is a file, not a folder. Nothing was written. Give a folder.`);
  const parent = dirname(folder);
  let realParent;
  try { realParent = realpathSync(parent); } catch { refuse(`The folder ${parent} does not exist. Nothing was written.`); }
  const served = existsSync(WEB_ROOT) ? realpathSync(WEB_ROOT) : WEB_ROOT;
  const realFolder = there ? realpathSync(folder) : join(realParent, basename(folder));
  if (realFolder === served || realFolder.startsWith(served + sep)) refuse('That folder holds the files Ospeli gives to every browser that asks, so data restored there could be read by anyone on the network. Nothing was written. Give a place outside it.');
  const held = there ? readdirSync(folder) : [];
  if (held.length && existsSync(target) && inUse(target)) refuse(`Ospeli is running on ${target}. Nothing was changed. Stop Ospeli first (Ctrl and C in its window), then restore again.`);
  if (held.length && !replace) refuse(`${folder} already holds files (${held.length}). Nothing was changed. To keep them and restore anyway, add --replace: the files there now are moved to a new folder beside it, not deleted. Or give an empty folder.`);

  // Open the copy in memory.
  let plain = readFileSync(from);
  let locked = false;
  let signed = null; // an automatic copy: was its signature checked? (null: not an automatic copy)
  const keyCode = autoKeyCodeOf(plain); // an automatic copy's key code (#459), read before it is opened
  if (plain.subarray(0, LOCKED_MAGIC.length).equals(LOCKED_MAGIC)) {
    locked = true;
    if (!passphrase) refuse('This copy is locked and needs its passphrase. Nothing was written.');
    try { ({ plain, signed } = openLocked(plain, passphrase)); } catch (err) {
      if (err instanceof WrongPassphraseError) refuse('Wrong passphrase. The copy itself is whole. Nothing was written. Check the passphrase on the recovery sheet and try again.');
      if (err instanceof NotThisSiteError) refuse("This copy was not written by this site's Ospeli: its signature does not match the key sealed with the site's passphrase, so someone may have changed it. Nothing was written. Try another copy, and tell whoever looks after the copies.");
      if (err instanceof DamagedCopyError) refuse('This copy is damaged: it has changed since Ospeli wrote it, or part of it is missing. It cannot be opened with any passphrase. Nothing was written. Try another copy.');
      if (err instanceof AppExportError) refuse(`${from} is a locked export from the app, not a copy of the server's data. Nothing was written. Open it at the server window with: open export FILE NEWFILE`);
      if (err instanceof NotLockedCopyError) refuse(`${from} is not a copy made by Ospeli. Nothing was written.`);
      refuse(`${from} could not be opened. Nothing was written.`);
    }
  }
  if (!plain.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
    refuse(locked ? 'This copy opened but what is inside is damaged. Nothing was written. Try another copy.' : `${from} is not a copy made by Ospeli (not a backup or a locked backup). Nothing was written.`);
  }

  // Check it in a working file beside the folder, for this account only.
  const staged = `${folder}.restore-${randomBytes(6).toString('hex')}.part`;
  let movedAside = null;
  try {
    writeFileSync(staged, plain, { flag: 'wx', mode: 0o600 });
    const d = checkData(staged);
    if (d.damaged) refuse('This copy is damaged: the database inside it does not hold together. Nothing was written. Try another copy.');
    if (d.notOurs) refuse(`${from} is not a copy made by Ospeli (the tables Ospeli keeps are not in it). Nothing was written.`);
    if (!d.entities.length || d.setup !== 'done') refuse('This copy was made before the site was set up, or while it was being set up, so Ospeli would start it again from the beginning. Nothing was written. Try another copy.');
    const gap = d.events.findIndex((e, i) => e?.seq !== i + 1);
    if (gap >= 0) refuse(`This copy is damaged: its event log has a gap at event ${gap + 1}. Nothing was written. Try another copy.`);
    if (!d.audit.length) refuse('This copy has no audit trail, so it cannot be checked. Nothing was written. Try another copy.');
    const chain = await verifyChain(d.audit);
    if (!chain.ok) refuse(`The audit trail in this copy did not pass its self-check (entry ${chain.at}). Nothing was written. Try another copy, and tell the person who decides about restores.`);

    // Checked. Now, and only now, the folder changes.
    if (held.length) {
      movedAside = `${folder}.before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      if (existsSync(movedAside)) refuse(`${movedAside} is already there. Nothing was changed. Try again in a moment.`);
      renameSync(folder, movedAside);
    }
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      renameSync(staged, target);
      try { chmodSync(target, 0o600); } catch { /* a disk with no such setting */ }
    } catch (err) {
      if (movedAside) { try { rmEmpty(folder); renameSync(movedAside, folder); movedAside = null; } catch { /* said below */ } }
      throw new RestoreRefused(`The restored data could not be written to ${target} (${err.code || 'the file could not be written'}). ${movedAside ? `The files that were there are in ${movedAside}.` : 'Nothing was changed.'}`);
    }
    if (sha(readFileSync(target)) !== sha(plain)) refuse(`The file written to ${target} is not the same as the copy. Do not start Ospeli on it. Nothing was changed elsewhere${movedAside ? `; the files that were there are in ${movedAside}` : ''}.`);

    const last = d.events[d.events.length - 1] || null;
    const mark = trailMark(d.audit);
    const start = folder === DEFAULT_FOLDER ? 'node tools/ospeli-server/server.mjs' : `node tools/ospeli-server/server.mjs --data ${target}`;
    const text = [
      `Restored. The data is in ${target}.`,
      `Checked before it was written: the file is whole; ${d.entities.length} places and things; ${d.events.length} events${last ? ` (the newest is number ${last.seq}, ${String(last.at).slice(0, 16).replace('T', ' ')} UTC, ${last.type})` : ''}; ${d.audit.length} audit entries, and the self-check passed.`,
      `Mark for the audit trail in the restored data: ${mark}`,
      'Compare it with the mark written on the copy\'s label. If they are not the same, do not use this data; tell the person who decides about restores.',
      ...(keyCode ? [`Key code of this automatic copy: ${keyCode}. Compare it with the key code on the recovery paper. If they are not the same, this copy was not made with the site's own setting; tell the person who decides about restores.`] : []),
      ...(signed === false ? [NOT_SIGNED_WORDS] : []),
      ...(movedAside ? [`The files that were in ${folder} were moved to ${movedAside}. Nothing was deleted.`] : []),
      `To run Ospeli on it: ${start}`,
      'At the start Ospeli says it found no record of the newest audit entry beside the data file. That is expected after a restore.',
    ].join('\n');
    return { file: target, events: d.events.length, lastEvent: last, auditEntries: d.audit.length, mark, movedAside, locked, keyCode, signed, text };
  } finally {
    try { unlinkSync(staged); } catch { /* moved into the folder, or never made */ }
  }
}
function rmEmpty(folder) { try { rmdirSync(folder); } catch { /* not there, or not empty: then the move back fails and says so */ } }

// ---- the command line ----
const USAGE = [
  'Restore a copy (run it while Ospeli is off):',
  '  node tools/ospeli-server/restore.mjs COPY FOLDER [--replace]',
  'COPY    a file made with backup FILE or locked backup FILE at the Ospeli server window',
  `FOLDER  the data folder to restore into (Ospeli's own is ${DEFAULT_FOLDER}); it must be empty or not there yet`,
  '--replace  if FOLDER already holds files, move them aside to a new folder beside it (nothing is deleted)',
  'A locked copy asks for its passphrase.',
].join('\n');

async function readPassphrase() {
  const { createInterface } = await import('node:readline');
  const rl = createInterface({ input: process.stdin, output: process.stdin.isTTY ? process.stderr : undefined, terminal: !!process.stdin.isTTY });
  if (process.stdin.isTTY) process.stderr.write('This copy is locked. Type its passphrase and press Enter.\nIt shows on the screen as you type, so check nobody is watching:\n');
  return new Promise((done) => {
    let got = null;
    rl.once('line', (line) => { got = line; rl.close(); });
    rl.once('close', () => done(got));
  });
}

async function main(argv) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) { console.error(`Ospeli needs Node.js 22.13 or newer. This computer has ${process.versions.node}.`); return 1; }
  if (argv.includes('--help')) { console.log(USAGE); return 0; }
  const unknown = argv.find((a) => a.startsWith('--') && a !== '--replace');
  const words = argv.filter((a) => !a.startsWith('--'));
  if (unknown || words.length !== 2) { console.error(`${unknown ? `restore does not know the option ${unknown}.\n` : ''}${USAGE}`); return 1; }
  const [from, folder] = words;
  try {
    const passphrase = isLockedCopy(from) ? await readPassphrase() : null;
    const out = await restoreCopy({ from, folder, passphrase, replace: argv.includes('--replace') });
    console.log(out.text);
    return 0;
  } catch (err) {
    if (err instanceof RestoreRefused) { console.error(err.message); return 1; }
    console.error(`The restore stopped (${err?.code || 'unexpected error'}). Check that ${resolve(folder)} is as you expect before trying again.`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
  process.exitCode = await main(process.argv.slice(2));
}
