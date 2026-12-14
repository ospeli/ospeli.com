// A locked copy of the site's data: a backup file that cannot be read without the passphrase
// the site chose (issue ospeli/ospeli#93, step 1 and 2). Node's standard library only, and only
// well-known constructions, used as their documentation describes:
//   - the key comes from the passphrase through scrypt (N = 2^17, r = 8, p = 1, a random
//     16-byte salt for every file);
//   - the data is sealed with AES-256-GCM (a random 12-byte nonce for every file); the first two
//     lines of the file (format name and settings) are covered by the same seal;
//   - the file ends with a SHA-256 of everything before it. That is not a secret and adds no
//     protection: it is how "this file was damaged" is told apart from "wrong passphrase".
// Nothing here is home-made cryptography. There is no back door: without the passphrase the
// copy cannot be opened, by the site or by Ospeli.
//
// File layout:  "OSPELI-LOCKED-1\n"  one line of JSON settings "\n"  sealed bytes  16-byte tag  32-byte SHA-256
import { scryptSync, pbkdf2, randomBytes, createCipheriv, createDecipheriv, createHash, timingSafeEqual, generateKeyPairSync, createPublicKey, createPrivateKey, diffieHellman, hkdfSync, sign, verify } from 'node:crypto';
import { promisify } from 'node:util';
import { writeFileSync, readFileSync, unlinkSync } from 'node:fs';

const MAGIC = Buffer.from('OSPELI-LOCKED-1\n', 'latin1');
const TAG = 16; const SUM = 32; const SALT = 16; const NONCE = 12;
const N_NEW = 2 ** 17; // work factor for new files (about 130 MB of memory and under a second)
const N_MIN = 2 ** 15; const N_MAX = 2 ** 18; // what a file may ask of this computer when it is opened
export const MIN_PASSPHRASE = 12;
export const MAX_COPY_BYTES = 1024 ** 3; // the copy is sealed in memory; a bigger data file needs another way

export class NotLockedCopyError extends Error {}
export class DamagedCopyError extends Error {}
export class WrongPassphraseError extends Error {}
// An automatic copy whose signature does not check against the key sealed with the site's passphrase:
// someone who held a copy, but not the passphrase, wrote it (ospeli/ospeli#458). A kind of damaged.
export class NotThisSiteError extends DamagedCopyError {}
// A locked file of the other kind: an app export handed to `open backup`, or a server copy handed to
// `open export`. Said plainly, never called damaged (4 Dec).
export class AppExportError extends NotLockedCopyError {}
export class ServerCopyError extends NotLockedCopyError {}

// The app's locked export (web/app/core/locked-file.js): PBKDF2-SHA-256, held to the same limits as there.
const ROUNDS_MIN = 600000; const ROUNDS_MAX = 5000000;
const pbkdf2Async = promisify(pbkdf2);

// The passphrase as typed, in one Unicode form, so the same words typed on another keyboard open the file.
const passBytes = (passphrase) => Buffer.from(String(passphrase).normalize('NFKC'), 'utf8');
const keyFrom = (passphrase, salt, N) => scryptSync(passBytes(passphrase), salt, 32, { N, r: 8, p: 1, maxmem: 256 * N * 8 });
const sha256 = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };

export function passphraseProblem(passphrase) {
  const p = String(passphrase ?? '').normalize('NFKC');
  if ([...p].length < MIN_PASSPHRASE) return `A passphrase needs at least ${MIN_PASSPHRASE} characters. Four or five unrelated words work well.`;
  if (/^(.)\1*$/u.test(p) || /^(0123456789|1234567890|123456789012|abcdefghijkl)/i.test(p)) return 'That passphrase is too easy to guess. Four or five unrelated words work well.';
  return null;
}

// Seal bytes with a passphrase. `N` is for tests of the work-factor limits only.
export function seal(plain, passphrase, { N = N_NEW, made = new Date().toISOString() } = {}) {
  const salt = randomBytes(SALT); const nonce = randomBytes(NONCE);
  const head = Buffer.concat([MAGIC, Buffer.from(`${JSON.stringify({ kdf: 'scrypt', N, r: 8, p: 1, salt: salt.toString('base64'), cipher: 'aes-256-gcm', nonce: nonce.toString('base64'), made })}\n`, 'utf8')]);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(passphrase, salt, N), nonce);
  cipher.setAAD(head);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const sealed = Buffer.concat([head, body, cipher.getAuthTag()]);
  return Buffer.concat([sealed, sha256(sealed)]);
}

// Check the outside of a locked file and read its settings line. Nothing secret is used here.
function readHead(file) {
  if (!Buffer.isBuffer(file) || file.length < MAGIC.length || !file.subarray(0, MAGIC.length).equals(MAGIC)) throw new NotLockedCopyError('not a locked copy');
  if (file.length < MAGIC.length + 2 + TAG + SUM) throw new DamagedCopyError('cut short');
  const sealed = file.subarray(0, file.length - SUM);
  if (!timingSafeEqual(sha256(sealed), file.subarray(file.length - SUM))) throw new DamagedCopyError('changed since it was written');
  const lineEnd = sealed.indexOf(0x0a, MAGIC.length);
  if (lineEnd < 0 || lineEnd - MAGIC.length > 2048) throw new DamagedCopyError('settings line');
  let s;
  try { s = JSON.parse(sealed.subarray(MAGIC.length, lineEnd).toString('utf8')); } catch { throw new DamagedCopyError('settings line'); }
  const salt = typeof s?.salt === 'string' ? Buffer.from(s.salt, 'base64') : Buffer.alloc(0);
  const nonce = typeof s?.nonce === 'string' ? Buffer.from(s.nonce, 'base64') : Buffer.alloc(0);
  // A signed automatic copy (#458) ends its sealed part with a 64-byte Ed25519 signature of everything
  // before it; the settings line says so, and that line is covered by the seal and the signature.
  if (s?.kdf === AUTO_KDF && s.sig === AUTO_SIG) {
    if (sealed.length < lineEnd + 1 + TAG + SIG) throw new DamagedCopyError('cut short');
    return { s, sealed: sealed.subarray(0, sealed.length - SIG), signature: sealed.subarray(sealed.length - SIG), lineEnd, salt, nonce };
  }
  return { s, sealed, lineEnd, salt, nonce };
}
function unseal({ sealed, lineEnd, nonce }, key) {
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG });
  decipher.setAAD(sealed.subarray(0, lineEnd + 1));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG));
  try { return Buffer.concat([decipher.update(sealed.subarray(lineEnd + 1, sealed.length - TAG)), decipher.final()]); } catch { throw new WrongPassphraseError('wrong passphrase'); }
}

// Open sealed bytes. Throws NotLockedCopyError (some other file), DamagedCopyError (the file
// changed since it was written, or was cut short) or WrongPassphraseError. Returns the bytes
// only when the seal holds: nothing half-opened ever comes back.
// An app export (#93, 4 Dec) throws AppExportError, a kind of NotLockedCopyError.
export function open(file, passphrase) { return openChecked(file, passphrase).plain; }
// The same, and whether a signature was checked (security read, 14 Dec): { plain, signed }.
//   signed true:  an automatic copy whose signature checked against the key sealed with the passphrase.
//   signed false: an automatic copy in the layout from before signing (#458). It opens with the
//                 passphrase, but anyone who has held one such copy could have written it, whatever the
//                 site's setting is today; a "sig" it claims was checked by no key, so it counts for nothing.
//   signed null:  a locked backup a person made with the passphrase (nothing to sign).
// The callers that put a copy back (`open backup`, restore.mjs) say `false` in plain words.
export function openChecked(file, passphrase) {
  const h = readHead(file); const { s } = h;
  if (s?.kdf === 'pbkdf2-sha256') throw new AppExportError('a locked export from the app');
  if (s?.kdf === AUTO_KDF) return openAuto(h, passphrase);
  return { plain: openWithPassphrase(h, passphrase), signed: null };
}
// What `open backup` and restore.mjs say for an automatic copy that carries no checked signature.
export const NOT_SIGNED_WORDS = 'This automatic copy is not signed: it is in the layout from before Ospeli signed its copies, so opening it with the passphrase does not prove this site\'s Ospeli wrote it. Someone who once held an old copy could have made it. Before using this data, compare the mark for the audit trail with the mark written down for this copy, and the key code with the recovery paper.';
function openWithPassphrase(h, passphrase) {
  const { s, salt, nonce } = h;
  // The settings are read from the file, so they are held to what this version writes: a file
  // cannot ask this computer for more work or memory than N_MAX, or for another cipher.
  if (s?.kdf !== 'scrypt' || s.cipher !== 'aes-256-gcm' || s.r !== 8 || s.p !== 1 || !Number.isInteger(s.N) || s.N < N_MIN || s.N > N_MAX || (s.N & (s.N - 1)) !== 0
    || salt.length !== SALT || nonce.length !== NONCE) throw new DamagedCopyError('settings');
  return unseal(h, keyFrom(passphrase, salt, s.N));
}

// Open the app's locked export (made on the Data page with WebCrypto, web/app/core/locked-file.js)
// here, with Node's own PBKDF2, so a site whose browsers cannot open it (plain http, #92) still can
// (#93, 4 Dec). The same answers as open(); returns the export's bytes only when the seal holds.
// The key is made off the main thread so the server keeps answering while it works.
export async function openExport(file, passphrase) {
  const h = readHead(file); const { s, salt, nonce } = h;
  if (s?.kdf === 'scrypt' || s?.kdf === AUTO_KDF) throw new ServerCopyError('a locked copy from the server window');
  if (s?.kdf !== 'pbkdf2-sha256' || s.cipher !== 'aes-256-gcm' || !Number.isInteger(s.rounds) || s.rounds < ROUNDS_MIN || s.rounds > ROUNDS_MAX
    || salt.length !== SALT || nonce.length !== NONCE) throw new DamagedCopyError('settings');
  return unseal(h, await pbkdf2Async(passBytes(passphrase), salt, s.rounds, 32, 'sha256'));
}

// Write a locked copy and prove at once that it opens: the file is read back from the disk,
// opened with the same passphrase and compared with what went in. A copy that does not pass is
// deleted and the call fails, so a site never learns a year later that its copies cannot be
// opened. `sealFn` exists so a test can show the check catches a bad file.
export function saveLocked(plain, to, passphrase, { sealFn = seal } = {}) {
  if (plain.length > MAX_COPY_BYTES) throw new Error('too large for a locked copy');
  writeFileSync(to, sealFn(plain, passphrase), { flag: 'wx', mode: 0o600 }); // never over a file that is already there
  try {
    const back = open(readFileSync(to), passphrase);
    if (!timingSafeEqual(sha256(back), sha256(plain))) throw new Error('the copy does not match the data');
  } catch (err) {
    try { unlinkSync(to); } catch { /* nothing to remove */ }
    throw Object.assign(new Error('The locked copy did not pass its check and was removed.'), { cause: err, code: 'check-failed' });
  }
  return { bytes: plain.length };
}

// ---- Automatic copies (ospeli/ospeli#372) ----
// The server writes a locked copy every day with nobody there to type a passphrase, so it must be
// able to lock a copy without being able to open one. That is what a key pair is for; again only
// well-known constructions, used as Node's documentation describes:
//   - `auto backup` makes an X25519 key pair once. The half that locks (the public key) is kept
//     beside the data file. The half that opens (the private key) is sealed at once with the
//     passphrase, exactly as a locked copy is (scrypt and AES-256-GCM, above), and the plain private
//     key is never written anywhere.
//   - each copy gets a new X25519 key pair of its own; X25519 between it and the site's public key,
//     then HKDF-SHA-256, gives that copy's AES-256-GCM key (the ECIES pattern). The copy's own
//     private key is thrown away at once.
//   - every copy carries the passphrase-sealed private key in its settings line, so a copy on a USB
//     stick opens on a new laptop with the passphrase alone. The same file layout and the same
//     open(): restore.mjs and `open backup` need nothing new.
// Someone who takes the laptop gets the public key, which opens nothing.
const AUTO_KDF = 'x25519-hkdf-sha256';
const AUTO_INFO = Buffer.from('ospeli automatic copy 1', 'utf8');
const AUTO_SIG = 'ed25519'; const SIG = 64;
const MAX_LOCKED_KEY = 1024;
const spki = (key) => key.export({ type: 'spki', format: 'der' });
const copyKey = (shared, ephDer, siteDer) => Buffer.from(hkdfSync('sha256', shared, Buffer.concat([ephDer, siteDer]), AUTO_INFO, 32));

// makeAutoKey(passphrase) -> { publicKey, lockedKey, signKey } (base64), to keep beside the data file.
// The sealed private key is opened again at once, so a key that says "made" is one that opens.
// Signing (ospeli/ospeli#458): the public half that locks is not secret, so locking alone proves
// nothing about who wrote a copy. An Ed25519 pair is made as well: the half that signs (`signKey`)
// stays beside the data file, for this account only; the half that checks is sealed with the
// passphrase beside the half that opens, so only someone who knew the passphrase could have put it
// there. Someone who holds copies but not the passphrase cannot sign a copy that checks. (Someone who
// takes the server computer gets the signing half: that is the laptop-theft row, #93, not this one.)
export function makeAutoKey(passphrase, { N = N_NEW } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const signer = generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'der' });
  const inner = Buffer.from(JSON.stringify({ v: 2, open: priv.toString('base64'), check: spki(signer.publicKey).toString('base64') }), 'utf8');
  const lockedKey = seal(inner, passphrase, { N });
  if (!timingSafeEqual(sha256(open(lockedKey, passphrase)), sha256(inner))) throw new Error('the key did not open again');
  priv.fill(0); inner.fill(0);
  return { publicKey: spki(publicKey).toString('base64'), lockedKey: lockedKey.toString('base64'), signKey: signer.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') };
}

// Lock bytes to the site's public key: no passphrase needed here, and none can be learned from it.
// With `signKey` (every setting made since #458) the copy is signed; a setting made before has none,
// and its copies are written as before (status asks the site to turn automatic backup on again).
export function sealToKey(plain, { publicKey, lockedKey, signKey }, { made = new Date().toISOString() } = {}) {
  const siteDer = Buffer.from(publicKey, 'base64');
  const site = createPublicKey({ key: siteDer, format: 'der', type: 'spki' });
  if (site.asymmetricKeyType !== 'x25519') throw new Error('not an automatic-backup key');
  const eph = generateKeyPairSync('x25519');
  const ephDer = spki(eph.publicKey);
  const key = copyKey(diffieHellman({ privateKey: eph.privateKey, publicKey: site }), ephDer, siteDer);
  const nonce = randomBytes(NONCE);
  const signer = typeof signKey === 'string' ? createPrivateKey({ key: Buffer.from(signKey, 'base64'), format: 'der', type: 'pkcs8' }) : null;
  if (signer && signer.asymmetricKeyType !== 'ed25519') throw new Error('not an automatic-backup signing key');
  const head = Buffer.concat([MAGIC, Buffer.from(`${JSON.stringify({ kdf: AUTO_KDF, eph: ephDer.toString('base64'), site: publicKey, lockedKey, cipher: 'aes-256-gcm', nonce: nonce.toString('base64'), made, ...(signer ? { sig: AUTO_SIG } : {}) })}\n`, 'utf8')]);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(head);
  let sealed = Buffer.concat([head, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  if (signer) sealed = Buffer.concat([sealed, sign(null, sealed, signer)]);
  return { file: Buffer.concat([sealed, sha256(sealed)]), key };
}

function openAuto(h, passphrase) {
  const { s, nonce } = h;
  if (s.cipher !== 'aes-256-gcm' || nonce.length !== NONCE || typeof s.eph !== 'string' || typeof s.site !== 'string' || typeof s.lockedKey !== 'string') throw new DamagedCopyError('settings');
  const locked = Buffer.from(s.lockedKey, 'base64');
  if (locked.length > MAX_LOCKED_KEY) throw new DamagedCopyError('settings');
  let inner;
  try { inner = readHead(locked); } catch { throw new DamagedCopyError('settings'); }
  if (inner.s?.kdf !== 'scrypt') throw new DamagedCopyError('settings');
  let priv = openWithPassphrase(inner, passphrase); // WrongPassphraseError when the passphrase is not this site's
  // Since #458 the sealed part holds the half that opens AND the half that checks the signature
  // (JSON); before, it held the half that opens only (DER, which starts with 0x30, never '{').
  let check = null;
  if (priv[0] === 0x7b) {
    let k;
    try { k = JSON.parse(priv.toString('utf8')); } catch { k = null; } finally { priv.fill(0); }
    if (k?.v !== 2 || typeof k.open !== 'string' || typeof k.check !== 'string') throw new DamagedCopyError('settings');
    priv = Buffer.from(k.open, 'base64');
    try { check = createPublicKey({ key: Buffer.from(k.check, 'base64'), format: 'der', type: 'spki' }); } catch { throw new DamagedCopyError('settings'); }
    if (check.asymmetricKeyType !== 'ed25519') throw new DamagedCopyError('settings');
    // A key that says the copies are signed: a copy with no signature, or one that does not check, was
    // not written by this site's Ospeli, whatever else about it holds.
    if (s.sig !== AUTO_SIG || !h.signature || !verify(null, h.sealed, check, h.signature)) { priv.fill(0); throw new NotThisSiteError('signature'); }
  }
  let key;
  try {
    const privateKey = createPrivateKey({ key: priv, format: 'der', type: 'pkcs8' });
    const siteDer = spki(createPublicKey(privateKey));
    if (privateKey.asymmetricKeyType !== 'x25519' || siteDer.toString('base64') !== s.site) throw new Error('not this copy\'s key');
    const ephDer = Buffer.from(s.eph, 'base64');
    key = copyKey(diffieHellman({ privateKey, publicKey: createPublicKey({ key: ephDer, format: 'der', type: 'spki' }) }), ephDer, siteDer);
  } catch { throw new DamagedCopyError('settings'); } finally { priv.fill(0); }
  try { return { plain: unseal(h, key), signed: check !== null }; } catch { throw new DamagedCopyError('sealed with another key'); }
}

// A short code for the site's automatic-backup key (ospeli/ospeli#459 point 2): someone who can write
// beside the data file could swap the whole key for one sealed under another passphrase, and the site
// would learn it only at restore. The code is printed at `auto backup` for the recovery paper, shown by
// `status`, and read from a copy's plain first line at restore, so a person can compare. Not a secret.
export function autoKeyCode(publicKey) {
  if (typeof publicKey !== 'string' || !publicKey) return null;
  const h = sha256(Buffer.from(publicKey, 'base64')).toString('hex');
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
}
// The key code of an automatic copy, read from its settings line (nothing secret); null for any other file.
export function autoKeyCodeOf(file) {
  try { const { s } = readHead(file); return s?.kdf === AUTO_KDF && typeof s.site === 'string' ? autoKeyCode(s.site) : null; } catch { return null; }
}

// Write an automatic copy and check it at once: read back from the disk and opened with the key it
// was sealed with (held in memory for this check only), then compared with what went in. A copy
// that does not pass is deleted and the call fails.
export function saveToKey(plain, to, auto, { made } = {}) {
  if (plain.length > MAX_COPY_BYTES) throw new Error('too large for a locked copy');
  const { file, key } = sealToKey(plain, auto, { made });
  writeFileSync(to, file, { flag: 'wx', mode: 0o600 });
  try {
    const h = readHead(readFileSync(to));
    if (typeof auto.signKey === 'string' && !(h.signature && verify(null, h.sealed, createPublicKey(createPrivateKey({ key: Buffer.from(auto.signKey, 'base64'), format: 'der', type: 'pkcs8' })), h.signature))) throw new Error('the signature does not check');
    const back = unseal(h, key);
    if (!timingSafeEqual(sha256(back), sha256(plain))) throw new Error('the copy does not match the data');
  } catch (err) {
    try { unlinkSync(to); } catch { /* nothing to remove */ }
    throw Object.assign(new Error('The automatic copy did not pass its check and was removed.'), { cause: err, code: 'check-failed' });
  } finally { key.fill(0); }
  return { bytes: plain.length };
}

// A recovery sheet for a locked copy made at the server window (ospeli/ospeli#93, 3 Dec): plain text
// to print and fill in by hand, so a site that locks a copy is told how to get back in before the
// day it needs to. The passphrase is NOT an input: this function never sees it, so it cannot reach
// the file, a printer queue or a saved PDF. Only a file name, a time and a trail mark in their own
// shapes are printed; anything else handed in is left out.
const SHEET_FILE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/;
const SHEET_TIME = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d):[\d.]+Z$/;
const SHEET_MARK = /^\d{1,9} [0-9a-f]{4}(?:-[0-9a-f]{4}){4}$/;
const SHEET_LINE = `  ${'_'.repeat(62)}`;
export function recoverySheetText({ fileName, madeAt, mark } = {}) {
  const file = typeof fileName === 'string' && SHEET_FILE.test(fileName) ? fileName : null;
  const at = typeof madeAt === 'string' ? SHEET_TIME.exec(madeAt) : null;
  const m = typeof mark === 'string' && SHEET_MARK.test(mark) ? mark : null;
  return [
    'OSPELI: RECOVERY SHEET FOR A LOCKED COPY',
    '',
    'Print this page, fill it in by hand, and keep the paper locked away,',
    'apart from the copy. Anyone who has both can read the data.',
    '',
    `Copy:     ${file || 'the locked copy'}`,
    ...(at ? [`Made:     ${at[1]} ${at[2]} UTC`] : []),
    'Checked:  when it was made, the copy opened with the passphrase typed.',
    ...(m ? [`Mark for the audit trail in this copy: ${m}`] : []),
    '',
    'Passphrase (write it here by hand; Ospeli does not print or keep it):',
    '',
    SHEET_LINE,
    '',
    'Where the copy is kept (for example: the USB stick in the office safe):',
    '',
    SHEET_LINE,
    '',
    'To open the copy:',
    '  1. At the Ospeli server window, type: open backup COPY NEWFILE',
    '     (COPY is where the copy is; NEWFILE is a new file name).',
    '  2. Type the passphrase when Ospeli asks for it.',
    '  3. The data is then in NEWFILE, which is not locked.',
    '     To run Ospeli on it, start Ospeli with: --data NEWFILE',
    ...(m ? ['  4. To see that its audit trail is still the one saved that day,', `     type: audit check ${m}`] : []),
    '',
    'If the passphrase is lost, nobody can open the copy,',
    'and Ospeli cannot reset it.',
    '',
  ].join('\n');
}
