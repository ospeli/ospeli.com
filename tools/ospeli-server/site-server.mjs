// The Ospeli site server, first version (backlog A8, docs/AGENT-API-SPEC.md section 3).
// The same core and command registry as the browser app, on the site's own computer, with an
// HTTP API so the site's own bots and scripts can read and propose.
//
// The rules this file keeps:
// - Who is calling comes from the key or the device cookie and nothing else. A call made with
//   an agent key is recorded as that agent, with via "api", and can never be recorded as a person.
// - People act at the server's own console (the window it runs in), recorded as a person in a
//   role with via "console", or from a device a person connected at that console with a one-time
//   code, recorded as a person in that device's role with via "app" and the device's label.
//   Neither is a named sign-in.
// - Agent access is Off until a person switches it on. Agents read and propose; a person
//   accepts or declines. Refused calls are recorded without storing what the agent typed.
// - Nothing leaves the site: the server listens on this computer only unless told otherwise,
//   and it calls nobody.
import { createServer } from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer as createTlsServer } from 'node:https';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { mkdirSync, chmodSync, statSync, lstatSync, realpathSync, readFileSync, writeFileSync, unlinkSync, existsSync, renameSync, readdirSync } from 'node:fs';
import { readFile, stat, realpath } from 'node:fs/promises';
import { dirname, resolve, extname, sep, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Core, proposalWhy } from '../../web/app/core/core.js';
import { canonical } from '../../web/app/core/audit.js';
import { ROLES, roleById } from '../../web/app/core/model.js';
import { loadSyntheticHospital, setupUnfinished, currentHour, EXAMPLES } from '../../web/app/core/generator.js';
import { ownDefaults, ownProblem, ownAnswers, ownName, ownHoursWords, writeOwnSetup, OWN_CLINICS, OWN_DAYS, OWN_LIMIT_OFF, OWN_MAX_SITES, OWN_SITE_KEY } from '../../web/app/core/own-setup.js';
import {
  runCommand, commandByName, describeCommand, listCommands, agentAccess, agentList, auditRefusal, flushRefusals, takeCounts, REFUSAL_KEEP_MS, CommandError, DECLINE_REASONS, MAX_AGENT_DAYS,
} from '../../web/app/core/commands.js';
import { deviceLabelNamesPerson, personalDetailIn } from '../../web/app/core/processmap.js';
import { SITE_META } from '../../web/app/core/site.js';
import { SqliteAdapter, StoreInUseError } from './store.mjs';
import { buildOpenApi } from './openapi.mjs';
import { siteCertExists } from './site-cert.mjs';
import { startTrustPage } from './trust-page.mjs';
import { saveLocked, openChecked as openLockedChecked, NOT_SIGNED_WORDS, openExport as openLockedExport, passphraseProblem, recoverySheetText, makeAutoKey, saveToKey, autoKeyCode, autoKeyCodeOf, NotLockedCopyError, AppExportError, ServerCopyError, DamagedCopyError, NotThisSiteError, WrongPassphraseError, MAX_COPY_BYTES } from './locked-copy.mjs';

// What the console may say about the trail (issue #79): a self-check on a plain chain of check
// codes catches accidental damage. It cannot show removed or rewritten entries, so say so, and
// never report a pass on an empty or replaced trail without saying that too.
const auditLine = (check) => {
  const replaced = check.replaced ? ` The history on this computer was replaced on ${String(check.replaced.at).slice(0, 10)}.` : '';
  if (!check.entries) return `Audit trail: no entries yet, so there is nothing to check.${replaced}`;
  return `Audit trail: ${check.entries} ${check.entries === 1 ? 'entry' : 'entries'}. Self-check passed (this does not show whether the newest entries were removed).${replaced}`;
};

// A trail mark (issue #73): the number of the newest audit entry and the first 80 bits of its
// check code (SHA-256, the one the chain already uses), written so a person can copy it onto
// paper or send it somewhere off this computer. Ospeli keeps no copy: a mark kept here could be
// rewritten with the trail. Checked later, it shows whether the entries up to that number are
// still the ones that were there, which the self-check alone cannot show.
const MARK_HEX = 20;
const markOf = (entry) => `${entry.seq} ${entry.hash.slice(0, MARK_HEX).match(/.{4}/g).join('-')}`;
const MARK_SHAPE = /^audit check (\d{1,9})[ ,:]+([0-9a-f]{4}(?:[ -]?[0-9a-f]{4}){4})$/i;
// The trail head (issue #73): the newest entry's number and check code, kept in a small file
// beside the data file (FILE.trail-head), outside the audit table, and moved on after every write
// to the trail. When the server starts it compares the trail with it, so newest entries removed
// or a trail emptied or rewritten while the server was off are announced at once, not only when
// someone types audit check with a mark they kept. Anyone who can change the data file can change
// this file too, so it catches a careless edit, not a careful one; the mark a person keeps off the
// computer is still the check that counts.
const HEAD_FORMAT = 'ospeli-trail-head-1';
// The automatic daily backup (#372): how often, how many kept, how often the server looks.
const AUTO_FORMAT = 'ospeli-auto-backup-1';
const AUTO_EVERY = 24 * 3600e3;
const AUTO_CHECK = 3600e3;
const AUTO_KEEP = 7;
const AUTO_NAME = /^ospeli-auto-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z\.locked$/;
const headFileOf = (file) => `${resolve(file)}.trail-head`;
function readHead(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (err) { return err.code === 'ENOENT' ? null : { unreadable: true }; }
  try {
    const h = JSON.parse(text);
    return h && h.format === HEAD_FORMAT && Number.isInteger(h.seq) && h.seq >= 0 && typeof h.hash === 'string' ? h : { unreadable: true };
  } catch { return { unreadable: true }; }
}
// found: a removal or change found at a start and not yet looked into by a person (audit seen).
// It is kept in the head file, so every later start says so again: before 7 Dec the head moved on
// to the cut trail at once and the second start after a removal was silent.
const FOUND_KINDS = ['shorter', 'changed'];
const foundOf = (head) => {
  const f = head && !head.unreadable ? head.found : null;
  if (!f || !FOUND_KINDS.includes(f.kind) || typeof f.mark !== 'string' || !/^\d{1,9} [0-9a-f-]{24}$/.test(f.mark) || typeof f.on !== 'string' || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(f.on)) return null;
  const n = (x) => (Number.isInteger(x) && x >= 0 ? x : 0);
  return { kind: f.kind, had: n(f.had), now: n(f.now), at: n(f.at), mark: f.mark, on: f.on };
};
function writeHead(path, newest, at, found = null) {
  const tmp = `${path}.${process.pid}.tmp`;
  const head = { format: HEAD_FORMAT, seq: newest ? newest.seq : 0, hash: newest ? newest.hash : '', at, ...(found ? { found } : {}) };
  try { unlinkSync(tmp); } catch { /* none left over */ }
  writeFileSync(tmp, `${JSON.stringify(head)}\n`, { flag: 'wx', mode: 0o600 });
  try { chmodSync(tmp, 0o600); renameSync(tmp, path); } catch (err) { try { unlinkSync(tmp); } catch { /* nothing to remove */ } throw err; }
}
// What the trail looks like against the head Ospeli last left: null when they agree.
function headProblem(head, log) {
  if (head === null) return log.length ? { kind: 'missing' } : null;
  if (head.unreadable) return { kind: 'unreadable' };
  if (head.seq === 0) return null;
  const mark = markOf(head);
  if (log.length < head.seq) return { kind: 'shorter', had: head.seq, now: log.length, mark };
  const entry = log[head.seq - 1];
  if (!entry || entry.seq !== head.seq || entry.hash !== head.hash) return { kind: 'changed', at: head.seq, mark };
  return null;
}
const SEEN_WORDS = 'Ospeli says this at every start until someone has looked into it and typed: audit seen';
const headLine = (p) => (p.earlier
  ? `Audit trail: at an earlier start (${p.on.slice(0, 16).replace('T', ' ')} UTC) Ospeli found that ${p.kind === 'shorter' ? `entries had been removed from the data file while it was off (${p.had} before, ${p.now} after)` : `the trail had been changed at or before entry ${p.at} while it was off`}. Tell the person who looks after this server. The last mark Ospeli knew then: ${p.mark}. ${SEEN_WORDS}`
  : p.kind === 'shorter'
  ? `Audit trail: ${p.now} ${p.now === 1 ? 'entry' : 'entries'}, but Ospeli last left ${p.had}. Entries were removed from the data file while Ospeli was off. Tell the person who looks after this server. Found when Ospeli started. The last mark Ospeli knew: ${p.mark}. ${SEEN_WORDS}`
  : p.kind === 'changed'
    ? `Audit trail: entry ${p.at} is not the one Ospeli last left. The trail was changed at or before entry ${p.at} while Ospeli was off. Tell the person who looks after this server. Found when Ospeli started. The last mark Ospeli knew: ${p.mark}. ${SEEN_WORDS}`
    : `Audit trail: no record of the newest entry was found beside the data file (${p.kind === 'unreadable' ? 'the record there could not be read' : 'the first start with this version, a copied data file, or the record was removed'}), so Ospeli could not see whether entries were removed while it was off. It keeps one from now.`);
const brokenLine = (check) => `Audit trail: BROKEN at entry ${check.at} (${check.reason}). Tell the person who looks after this server.`;

// An agent's reads are rolled up per key and fixed interval of this many minutes (#81 point 2).
// Local default, not a standard.
export const READ_ROLLUP_MINUTES = 5;
const PENDING_READS = 'agent-reads-pending';
// A read that names a patient stays its own entry: a stay's id (enc-…), a patient code (pc-…), or
// a patient's number to find. Any input field or value of that shape counts.
const PATIENT_CODE = /^(?:enc|pc)-\d+$/i;
const namesPatient = (input) => Object.entries(input || {}).some(([k, v]) => k === 'find' || /encounter/i.test(k) || [v].flat().some((x) => typeof x === 'string' && PATIENT_CODE.test(x)));

export const SERVER_VERSION = '0.1.0';
export const DEFAULT_PORT = 8787;
const MAX_BODY = 64 * 1024;
const IDEMPOTENCY_MS = 24 * 3600 * 1000;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;
// A change a linked phone kept while it had no connection comes with the time it was tapped (#349).
// The phone's clock is corrected by the difference between its time at sending and the server's when
// that is more than OFFLINE_SKEW_MS. A tap time later than now (past that allowance), before the phone
// last heard from the server, or more than OFFLINE_MAX_MS ago, is not trusted: the change is timed
// when it arrives and marked "time unsure".
const PHONE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const OFFLINE_SKEW_MS = 2 * 60 * 1000;
const OFFLINE_MAX_MS = 24 * 3600 * 1000;
export function offlineTiming(headers, nowMs) {
  const read = (name) => { const v = headers[name]; return typeof v === 'string' && PHONE_TIME.test(v) ? Date.parse(v) : NaN; };
  if (headers['ospeli-tapped-at'] === undefined) return null; // sent at once: timed by the server as ever
  const tapped = read('ospeli-tapped-at');
  const sent = read('ospeli-sent-at');
  const unsure = { at: nowMs, mark: 'time-unsure' };
  if (!Number.isFinite(tapped) || !Number.isFinite(sent)) return unsure;
  const shift = Math.abs(nowMs - sent) > OFFLINE_SKEW_MS ? nowMs - sent : 0;
  const at = tapped + shift;
  const synced = read('ospeli-synced-at');
  if (at > nowMs + OFFLINE_SKEW_MS || (Number.isFinite(synced) && at < synced + shift) || nowMs - at > OFFLINE_MAX_MS) return unsure;
  return { at: Math.min(at, nowMs), mark: 'tapped' };
}
const KEY_SHAPE = /^osk_([0-9a-f]{8})_([A-Za-z0-9_-]{32})$/;
// Devices: a phone or laptop a person connected at the console with a one-time code.
const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const STATIC_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
// Every answer says: do not guess the type, do not show this inside another site's page, and
// other sites may not load it. The app's pages may load only this server's own files; an API
// answer is data and may load nothing at all. (docs/SECURITY.md in ospeli/ospeli, rows H1 to H3.)
const SHARED_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin' };
const STATIC_HEADERS = { ...SHARED_HEADERS, 'Cross-Origin-Opener-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
const API_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SHARED_HEADERS, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };
export const SITE_MARKER = '<meta name="ospeli-site-server" content="1">';
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0 O 1 I L: they are misread on a phone
const CODE_MINUTES = 30;
const CODE_WRONG_TRIES = 5;
const DEVICE_IDLE_DAYS = 30;
const DEVICE_COOKIE = 'ospeli_device';
const DEVICE_SHAPE = /^osd_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/;
const DEVICE_LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,30}$/;
const cleanCode = (text) => String(text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const CONSOLE_ADMIN = 'ops-manager'; // the role console actions on agent access are recorded under

const sha = (text) => createHash('sha256').update(text).digest('hex');
const agentKey = (name) => String(name).trim().toLowerCase();
const STATUS = { 'code-wrong': 403, 'code-old': 410, 'not-connected': 401, 'invalid-input': 400, unauthorized: 401, forbidden: 403, 'agents-off': 403, 'unknown-command': 404, 'not-found': 404, conflict: 409, 'idempotency-key-reused': 409, 'rate-limited': 429 };

// A fixed window per minute, per key (or per address for calls without a valid key).
// The table never forgets a caller inside the minute: when it is full, callers from earlier
// minutes are dropped, and if it is still full a caller it has not seen waits for the next
// minute. So a flood from many addresses cannot wipe anyone's count (issue #96).
export class Limiter {
  constructor(perMinute, clock, max = 5000) { this.per = perMinute; this.clock = clock; this.max = max; this.seen = new Map(); }
  take(id) {
    const now = this.clock().getTime();
    const win = Math.floor(now / 60000);
    const wait = { ok: false, retryAfter: Math.max(1, Math.ceil(((win + 1) * 60000 - now) / 1000)) };
    const rec = this.seen.get(id);
    if (rec && rec.win === win) {
      rec.n += 1;
      return rec.n <= this.per ? { ok: true } : wait;
    }
    if (!rec && this.seen.size >= this.max) {
      for (const [k, r] of this.seen) if (r.win !== win) this.seen.delete(k);
      if (this.seen.size >= this.max) return wait;
    }
    this.seen.set(id, { win, n: 1 });
    return { ok: true };
  }
}

export class StartError extends Error {}

// What the data file holds: an example site, or a site's own setup (P23 shape, #397).
async function siteHeld(core) {
  const gen = await core.getMeta('generator', null);
  if (gen) { const ex = gen.example || 'hospital'; return { example: ex, name: gen.hospital || EXAMPLES[ex]?.name || EXAMPLES.hospital.name, demo: true }; }
  const own = await core.getMeta(OWN_SITE_KEY, null);
  if (own) return { example: 'own', name: own.name, demo: false };
  return { example: null, name: 'no site', demo: false };
}

// `setup site` (#397): the opening hours in one line, "Mon-Fri 08:00-16:00", "Mon Wed Sat 9:00 to 13:00",
// "every day 08:00-16:00". Returns { days, opens, closes } or null when it cannot be read.
export function parseHours(text) {
  const t = String(text).toLowerCase();
  const times = [...t.matchAll(/\b(\d{1,2})[:.](\d{2})\b/g)].map((m) => `${m[1].padStart(2, '0')}:${m[2]}`);
  if (times.length !== 2) return null;
  const words = t.replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ');
  const day = (w) => OWN_DAYS.find(([, name]) => w.startsWith(name.toLowerCase()))?.[0];
  const days = new Set();
  if (/\b(every ?day|daily|all)\b/.test(words)) OWN_DAYS.forEach(([k]) => days.add(k));
  for (const m of words.matchAll(/([a-z]{3,})(?:\s*(?:-|–|\bto\b)\s*([a-z]{3,}))?/g)) {
    const a = day(m[1]); const b = m[2] ? day(m[2]) : null;
    if (!a) continue;
    if (!b) { days.add(a); continue; }
    for (let k = a, i = 0; i < 7; k = (k % 7) + 1, i += 1) { days.add(k); if (k === b) break; }
  }
  return { days: [...days].sort((x, y) => x - y), opens: times[0], closes: times[1] };
}
// The clinic list: numbers on the list shown, or clinic names. Returns clinic NAMES, as the app's own
// set-up keeps them (core/own-setup.js ownServices gives an example clinic's name its example id and any
// other name the site's own clinic id). A name not on the list is passed on as typed, for
// core/own-setup.js to accept or refuse in its own words.
export function parseClinics(text) {
  const plain = (x) => x.toLowerCase().replace(/\s+clinic$/, '').trim();
  const out = [];
  for (const part of String(text).split(/[,;]+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    if (/^\d+$/.test(part)) { const c = OWN_CLINICS[Number(part) - 1]; if (!c) return null; out.push(c.name); continue; }
    const c = OWN_CLINICS.find((x) => x.id === part.toLowerCase() || plain(x.name) === plain(part));
    out.push(c ? c.name : part);
  }
  return [...new Set(out)];
}

export async function startServer({
  file, host = '127.0.0.1', port = DEFAULT_PORT, clock = () => new Date(), callsPerMinute = 120, allowHosts = [], end = null, tls = null,
  // At most this many connections open at once, and this many from one address, so slow or idle
  // connections cannot use the server up. notify(text): a line for the person at the console
  // about something that happened on the network. webRoot: where the app's files are (tests).
  maxConnections = 200, maxPerAddress = 40, notify = () => {}, webRoot = WEB_ROOT,
  // consoleMode: 'terminal' (a person types here), 'piped' (words arrive on the input, one per
  // line, from a service manager or a script) or 'none' (--no-console). Issue #74.
  consoleMode = 'terminal',
  // example: which made-up site an empty data file gets, 'hospital' (the default) or 'polyclinic'
  // (--example polyclinic, ospeli/ospeli#363). Given for a data file that holds another site, the
  // start is refused: nothing is replaced without a person's word (`setup site` replaces on a yes).
  example = null,
  // trustPort: where the "set up this device" page answers (plain http, the site certificate and
  // its steps only) when Ospeli made the site's own certificate. Default: the port after `port`.
  trustPort = null,
  // timers: where the server's own timers come from. Tests hand in ones they move on by hand, so
  // the automatic backup (#372) is checked without waiting a day.
  timers = { setInterval, clearInterval },
} = {}) {
  if (!file) throw new StartError('The server needs a data file.');
  if (example !== null && !Object.hasOwn(EXAMPLES, example)) throw new StartError(`Ospeli knows two example sites: --example hospital (${EXAMPLES.hospital.name}) or --example polyclinic (${EXAMPLES.polyclinic.name}).`);
  // tls: { cert, key } (PEM text the site supplies). With it the server answers over https only.
  if (tls && !(tls.cert && tls.key)) throw new StartError('To use https give both files: --tls-cert FILE --tls-key FILE');
  const secure = !!tls;
  const scheme = secure ? 'https' : 'http';
  // tls.ca: Ospeli made this site's own certificate (site-cert.mjs); each device trusts it once.
  const ownCert = secure && !!tls.ca;
  const onNetwork = host !== '127.0.0.1' && host !== 'localhost' && host !== '::1';
  // Founder decision of 15 Nov (#92), point 3: once this site has its certificate, the network
  // link is never plain http again, whatever option is given.
  if (!secure && onNetwork && siteCertExists(file)) throw new StartError('This site has its own certificate, so Ospeli does not answer other computers over an unencrypted link. Start it without --plain-http.');
  // A folder Ospeli makes for its data is for the account that runs Ospeli only.
  mkdirSync(dirname(resolve(file)), { recursive: true, mode: 0o700 });
  let adapter;
  try {
    adapter = SqliteAdapter.open(file);
  } catch (err) {
    if (err instanceof StoreInUseError) throw new StartError(`Ospeli is already running on this data file (${file}). Use the window it is running in, or close it first.`);
    throw err;
  }
  // Compare the trail with the head Ospeli last left, before anything is written (issue #73);
  // from here on every write to the trail moves the head on.
  const headFile = headFileOf(file);
  const headRead = readHead(headFile);
  const headNow = headProblem(headRead, await adapter.getAll('audit'));
  // A removal or change found now, or one found at an earlier start that nobody has typed
  // "audit seen" for yet. The newer finding replaces the older one.
  let found = headNow && FOUND_KINDS.includes(headNow.kind) ? { ...headNow, on: clock().toISOString() } : foundOf(headRead);
  let trailHead = headNow && FOUND_KINDS.includes(headNow.kind) ? headNow : found ? { ...found, earlier: true } : headNow;
  let headWriteFailed = false;
  const newestOf = (list, from = null) => list.reduce((a, b) => (a === null || b.seq >= a.seq ? b : a), from);
  let newest = newestOf([...adapter.data.audit.values()]);
  const saveHead = () => {
    try { writeHead(headFile, newest, clock().toISOString(), found); headWriteFailed = false; } catch {
      if (!headWriteFailed) notify(`The record of the audit trail's newest entry could not be saved beside the data file (${headFile}), so the next start cannot check for removed entries.`);
      headWriteFailed = true;
    }
  };
  saveHead();
  adapter.onWrite = (stores, added) => {
    if (!stores.includes('audit')) return;
    newest = added ? newestOf(added, newest) : newestOf([...adapter.data.audit.values()]);
    saveHead();
  };
  // The data file holds the site's records and the hashes of keys and device tokens, so only the
  // account that runs Ospeli may read it; the same goes for every copy "backup" saves. A disk
  // that has no such setting keeps its own, and the start screen then says so.
  const ownerOnly = (path) => { try { chmodSync(path, 0o600); } catch { /* reported by openToOthers */ } };
  const openToOthers = (path) => { try { return process.platform !== 'win32' && (statSync(path).mode & 0o077) !== 0; } catch { return false; } };
  ownerOnly(file);
  // While a change kept offline on a phone is carried out, the core's clock gives the time of its tap
  // and its events carry the mark; the record of when it was written keeps the server's own time (#349).
  const tapTime = new AsyncLocalStorage();
  const core = await Core.open({ adapter, clock: () => { const t = tapTime.getStore(); return t ? new Date(t.at) : clock(); } });
  core.recordClock = clock;
  core.eventMark = () => tapTime.getStore()?.mark ?? null;
  // Reads counted but not yet written when Ospeli last stopped without closing (a crash, a power
  // failure) are written now, once: a roll-up already in the trail with the very same detail (it was
  // written, then the stop came before the counts were cleared) is not written again (#81 point 2).
  const leftOver = (await core.getMeta(PENDING_READS, [])) || [];
  for (const w of leftOver) {
    const done = (await core.auditLog()).some((e) => e.action === 'agent.reads' && canonical(e.detail) === canonical(w.detail));
    if (!done) await core.recordAs(w.who, 'agent.reads', null, w.detail);
  }
  if (leftOver.length) await adapter.put('meta', { id: PENDING_READS, value: [] });
  // Refusals counted but not yet in the trail when Ospeli last stopped are written now (#50 item 2).
  await flushRefusals(core);
  // A write cut short by the same kind of stop (ospeli/ospeli#69). Writes run one at a time, so only
  // the newest proposal can be half written: queued, with the stop before its "agent.proposed" trail
  // entry and before the agent was answered. It is taken out, so the queue holds nothing the trail
  // does not; the agent sends it again. A proposal left "accepting" (the stop came during a person's
  // Accept) could never be decided again: it is closed as out of date, as an Accept that did not
  // finish is (#127), since part of it may have been saved.
  const queued = await core.proposals();
  const newestProposal = queued.at(-1);
  if (newestProposal?.status === 'pending' && !(await core.auditLog()).some((e) => e.action === 'agent.proposed' && e.target === newestProposal.id)) {
    await core.updateMeta('agent-proposals', (list) => (list || []).filter((p) => p.id !== newestProposal.id), []);
  }
  for (const p of queued.filter((x) => x.status === 'accepting')) {
    await core.decideProposal(p.id, { type: 'system', role: 'system', via: 'server' }, { status: 'expired', reason: 'Accept did not finish (Ospeli stopped), and part of it may have been saved. Look at the record before doing it again.', command: p.command });
  }
  // Synthetic data only in this version: an empty (or half-loaded) store gets a made-up site, the
  // hospital unless the start word names the polyclinic (#363).
  if ((await core.listEntities()).length === 0 || await setupUnfinished(core)) {
    if ((await core.listEntities()).length) await core.reset('system');
    await loadSyntheticHospital(core, { end: end || currentHour(clock().getTime()), example: example || 'hospital' });
  } else if (example !== null) {
    const held = await siteHeld(core);
    if (held.example !== example) {
      await adapter.close();
      throw new StartError(`This data file (${file}) holds ${held.name}, not ${EXAMPLES[example].name}. Nothing was changed. To run ${EXAMPLES[example].name}, start with a new data file: --data FILE. To open this one, start without --example.`);
    }
  }
  const keyLimiter = new Limiter(callsPerMinute, clock);
  const deviceLimiter = new Limiter(600, clock);
  const pairLimiter = new Limiter(10, clock);
  const anonLimiter = new Limiter(30, clock);
  const synthetic = async () => (await core.getMeta('synthetic', false)) === true; // as kit.js isSynthetic (issue #178)
  // Data that is not marked made-up never travels over an unencrypted network link (#92).
  if (!secure && onNetwork && !(await synthetic())) {
    await adapter.close();
    throw new StartError('The data in this file is not marked as made-up, so Ospeli does not answer other computers over an unencrypted link. Start it without --plain-http, so it uses this site\'s certificate.');
  }
  const person = (role) => ({ type: 'human', role, via: 'console' });
  const asPerson = (name, input, role = CONSOLE_ADMIN) => runCommand(core, name, input, person(role));

  // ---- keys: shown once, stored as a hash, tied to the agent's entry on the site's list ----
  const keys = async () => (await core.getMeta('agent-keys', [])) || [];
  async function issueKey(agentName) {
    const listed = (await agentList(core)).find((r) => agentKey(r.name) === agentKey(agentName));
    if (!listed) throw new CommandError('not-found', `There is no bot called ${agentName}.`);
    const id = randomBytes(4).toString('hex');
    const key = `osk_${id}_${randomBytes(24).toString('base64url')}`;
    const now = core.now();
    await core.updateMeta('agent-keys', (raw) => [
      ...(raw || []).map((k) => (k.agent === agentKey(listed.name) && !k.revokedAt ? { ...k, revokedAt: now } : k)),
      { id, hash: sha(key), agent: agentKey(listed.name), agentAddedAt: listed.addedAt, createdAt: now, revokedAt: null },
    ], []);
    await core.recordAs(person(CONSOLE_ADMIN), 'agents.key-issued', null, { agent: listed.name, keyId: id });
    return { key, id, agent: listed };
  }
  async function revokeKeys(agentName) {
    const now = core.now();
    await core.updateMeta('agent-keys', (raw) => (raw || []).map((k) => (k.agent === agentKey(agentName) && !k.revokedAt ? { ...k, revokedAt: now } : k)), []);
  }
  // Returns { rec, listed } or { fail: reason }. The end date and the dial are checked on every
  // call by the command layer itself.
  async function authenticate(req) {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
    if (!m) return { fail: 'missing' };
    const parts = KEY_SHAPE.exec(m[1]);
    if (!parts) return { fail: 'unknown' };
    const rec = (await keys()).find((k) => k.id === parts[1]);
    // Compare hashes in constant time, also when there is no such key id.
    const given = Buffer.from(sha(m[1]), 'hex');
    const stored = Buffer.from(rec ? rec.hash : sha('no such key'), 'hex');
    if (!timingSafeEqual(given, stored) || !rec) return { fail: 'unknown' };
    if (rec.revokedAt) return { fail: 'revoked' };
    const listed = (await agentList(core)).find((r) => agentKey(r.name) === rec.agent);
    if (!listed || listed.addedAt !== rec.agentAddedAt) return { fail: 'removed' };
    return { rec, listed };
  }

  // ---- devices: a one-time code typed at the console connects a phone or laptop ----
  // The code lives in memory only, one at a time, for 30 minutes, and is cancelled after five
  // wrong tries from anywhere. The device then holds a random token in a cookie scripts cannot
  // read; the server keeps only the token's hash. A device unused for 30 days must connect again.
  const devices = async () => (await core.getMeta('devices', [])) || [];
  const liveDevices = async () => (await devices()).filter((d) => !d.removedAt);
  // When this server last heard from each device (any call with its cookie), to the minute, kept in
  // memory only: the stored lastSeenAt is written at most once an hour. Sent as { label, heardAt } to a
  // device that asks for it (sync with ?devices=<tag it holds>, or none) and only when it differs from
  // what that device holds, so Now can show phones gone quiet by label (#344). Never a role or a person.
  const heard = new Map();
  // #372 (r4): what linked phones are told about this server's automatic backup: on (with the time of
  // the newest copy), off, or turned on and its setting lost. Set once the backup part below has read
  // its setting; until then (the first moments after a start) nothing is said.
  const backupState = { now: () => null };
  const heardList = async () => (await liveDevices()).map((d) => {
    const at = [heard.get(d.id), d.lastSeenAt].filter((x) => typeof x === 'string').sort().at(-1) || null;
    return { label: d.label, heardAt: at ? `${at.slice(0, 16)}:00.000Z` : null };
  });
  let pending = null; // { hash, label, role, expiresAt, wrong }
  async function deviceCode({ label, role }) {
    const all = await liveDevices();
    const name = (label || '').trim() || `Device ${(await devices()).length + 1}`;
    if (!DEVICE_LABEL.test(name)) throw new CommandError('invalid-input', 'Give the device a short label that says where it is, for example front desk tablet (letters, digits, spaces, dots, dashes).');
    if (deviceLabelNamesPerson(name) || personalDetailIn(name)) throw new CommandError('invalid-input', 'That label looks like it names a person. Say where the device is or what it is for, for example front desk tablet.');
    if (all.some((d) => d.label.toLowerCase() === name.toLowerCase())) throw new CommandError('conflict', `There is already a device called ${name}. Pick another label, or type: devices`);
    if (!roleById(role)) throw new CommandError('invalid-input', 'Unknown role.');
    let code = '';
    for (let i = 0; i < 8; i += 1) code += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
    pending = { hash: sha(code), label: name, role, expiresAt: Date.parse(core.now()) + CODE_MINUTES * 60000, wrong: 0 };
    await core.recordAs(person(CONSOLE_ADMIN), 'devices.code-issued', null, { device: name, role });
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, label: name, role };
  }
  // Returns { device, cookie } or throws a CommandError with code 'code-wrong' or 'code-old'.
  async function pairDevice(codeText, from = 'unknown') {
    const now = Date.parse(core.now());
    if (!pending || now > pending.expiresAt) {
      pending = null;
      throw new CommandError('code-old', 'That code is too old. Ask for a new one.');
    }
    const given = Buffer.from(sha(cleanCode(codeText)), 'hex');
    if (!timingSafeEqual(given, Buffer.from(pending.hash, 'hex'))) {
      pending.wrong += 1;
      if (pending.wrong >= CODE_WRONG_TRIES) {
        // The code is cancelled; a person asks for a new one. The trail and the console say so,
        // with the address the last wrong try came from, so guessing on the network is seen.
        const { label } = pending;
        pending = null;
        await core.recordAs({ role: 'system', via: 'app' }, 'devices.code-cancelled', null, { device: label, wrongTries: CODE_WRONG_TRIES, from });
        notify(`The code for "${label}" was cancelled after ${CODE_WRONG_TRIES} wrong tries; the last came from ${from}. No device was connected. If that was not you, someone on your network is guessing. For a new code, type: add device`);
      }
      throw new CommandError('code-wrong', 'That code is not right. Check it and try again.');
    }
    const { label, role } = pending;
    pending = null; // single use
    const id = randomBytes(4).toString('hex');
    const token = `osd_${id}_${randomBytes(32).toString('base64url')}`;
    const at = core.now();
    await core.updateMeta('devices', (raw) => [...(raw || []), { id, label, role, hash: sha(token), addedAt: at, lastSeenAt: at, removedAt: null }], []);
    await core.recordAs({ type: 'human', role, via: 'app', device: label }, 'devices.connected', null, { device: label, deviceId: id });
    return { device: { id, label, role }, token };
  }
  async function removeDevice(which) {
    const all = await liveDevices();
    // A number is the device's place on the list, "#2" always is, and "label" in quotes is always a
    // label. A number that is no place on the list is read as a label. A number that is one device's
    // place and another device's label is not guessed at (issue #95).
    const w = String(which).trim();
    const byLabel = (t) => all.find((x) => x.label.toLowerCase() === t.toLowerCase());
    let d;
    const quoted = /^"(.+)"$/.exec(w);
    if (quoted) d = byLabel(quoted[1]);
    else if (/^#\d+$/.test(w)) d = all[Number(w.slice(1)) - 1];
    else if (/^\d+$/.test(w)) {
      const at = all[Number(w) - 1]; const named = byLabel(w);
      if (at && named && at !== named) {
        throw new CommandError('conflict', `Number ${w} on the list is "${at.label}", and another device is labelled "${named.label}". Nothing was changed. Type remove device #${w} for "${at.label}", or remove device "${named.label}" for the one labelled "${named.label}".`);
      }
      d = at || named;
    } else d = byLabel(w);
    if (!d) throw new CommandError('not-found', `There is no device ${w}. To see the list, type: devices`);
    const at = core.now();
    await core.updateMeta('devices', (raw) => (raw || []).map((x) => (x.id === d.id ? { ...x, removedAt: at } : x)), []);
    await core.recordAs(person(CONSOLE_ADMIN), 'devices.removed', null, { device: d.label, deviceId: d.id });
    return d;
  }
  const cookieOf = (req) => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === DEVICE_COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  };
  // Over https the cookie is marked Secure, so the browser never sends it over plain http.
  const deviceCookie = (token, maxAge) => `${DEVICE_COOKIE}=${token}; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  // Returns { device } or { fail: reason }. Nothing a caller sends besides the cookie counts.
  async function authenticateDevice(req) {
    const value = cookieOf(req);
    if (!value) return { fail: 'missing' };
    const parts = DEVICE_SHAPE.exec(value);
    if (!parts) return { fail: 'unknown' };
    const rec = (await devices()).find((d) => d.id === parts[1]);
    const given = Buffer.from(sha(value), 'hex');
    const stored = Buffer.from(rec ? rec.hash : sha('no such device'), 'hex');
    if (!timingSafeEqual(given, stored) || !rec) return { fail: 'unknown' };
    if (rec.removedAt) return { fail: 'removed', was: rec };
    const now = Date.parse(core.now());
    if (now - Date.parse(rec.lastSeenAt) > DEVICE_IDLE_DAYS * 864e5) return { fail: 'idle', was: rec };
    heard.set(rec.id, core.now());
    if (now - Date.parse(rec.lastSeenAt) > 3600e3) {
      const at = core.now();
      await core.updateMeta('devices', (raw) => (raw || []).map((x) => (x.id === rec.id ? { ...x, lastSeenAt: at } : x)), []);
    }
    return { device: rec };
  }
  // A page on another site must not be able to make this browser act: a request that changes
  // anything must come from a page this server served (Origin's host equals the Host it was
  // called by, which hostAllowed has already checked). A missing or "null" Origin is refused.
  const sameOrigin = (req) => {
    try { const o = new URL(String(req.headers.origin)); return o.protocol === `${scheme}:` && o.host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch { return false; }
  };

  // ---- a refused call from a device leaves a trace (issue #96) ----
  // Recorded: the device's label and role, the command's own name when it is a real one, and a
  // fixed reason. Never what was typed. The same refusal within a minute is counted, and the
  // count is written on the next entry, so a loop cannot flood the trail.
  // A count with no next entry is written on a row of its own (`flushed`), as an agent's is
  // (#50 item 2): the counts are kept beside the trail, not in memory, and written before the
  // 7-day prune and at the next start. Each keeps the row it followed (`row`: who and the fixed
  // detail). The address a made-up cookie came from is kept only as part of a hash.
  const DEVICE_REFUSALS = 'device-refusals';
  const writeDeviceRepeats = (r, flushed) => core.recordAs(r.row.actor, 'device.refused', null, { ...r.row.detail, repeats: { count: r.suppressed, first: r.first, last: r.last }, flushed });
  async function deviceRefused(actor, key, detail) {
    const at = core.now(); const now = Date.parse(at);
    let write = null;
    const pruned = [];
    await core.updateMeta(DEVICE_REFUSALS, (raw) => {
      pruned.length = 0; write = null; // the storage may run this again
      const all = { ...(raw || {}) };
      for (const [k, r] of Object.entries(all)) {
        if (now - Date.parse(r.rowAt) <= REFUSAL_KEEP_MS) continue;
        if (r.suppressed > 0) pruned.push(r); // written below, before it goes
        delete all[k];
      }
      const rec = all[key];
      if (rec && now - Date.parse(rec.rowAt) < 60000) { all[key] = { ...rec, suppressed: (rec.suppressed || 0) + 1, first: rec.first || at, last: at }; return all; }
      if (!rec && Object.keys(all).length >= 2000) {
        for (const [k, r] of Object.entries(all)) if (now - Date.parse(r.rowAt) >= 60000 && !r.suppressed) delete all[k];
        if (Object.keys(all).length >= 2000) return all;
      }
      write = rec?.suppressed ? { count: rec.suppressed, first: rec.first, last: rec.last } : false;
      all[key] = { rowAt: at, suppressed: 0, row: { actor, detail } };
      return all;
    });
    for (const r of pruned) await writeDeviceRepeats(r, 'prune');
    if (write !== null) await core.recordAs(actor, 'device.refused', null, write ? { ...detail, repeats: write } : detail);
  }
  // Device refusals counted but not yet in the trail when Ospeli last stopped are written now.
  for (const [, r] of await takeCounts(core, DEVICE_REFUSALS)) await writeDeviceRepeats(r, 'start');

  // ---- an agent's reads, rolled up (ospeli/ospeli#81 point 2) ----
  // One chained entry per read was about 170,000 entries a day for one agent at 120 calls a
  // minute. Reads with one key in one fixed interval become one chained entry, "agent.reads":
  // { key (the key's public id), from, to (first and last read), count, commands (count per
  // command), unitsSeen }. A read that names a patient, a read that failed, and every proposal,
  // refusal and dry run stay one entry each. The entry is written when the interval has closed
  // (on the key's next read, or by the timer below) or when the server stops. Until then the
  // counts sit in the data file beside the trail, not in it, so a crash loses none: the next
  // start writes them. The entry is written after its reads, so a proposal made inside the
  // interval can come before it in the trail; from and to say when the reads were.
  const ROLLUP_MS = READ_ROLLUP_MINUTES * 60000;
  const readWindows = new Map(); // key id -> { who, win, detail }, the interval still open
  const writing = new Set(); // closed, being written
  const savePending = () => adapter.put('meta', { id: PENDING_READS, value: [...readWindows.values(), ...writing] });
  async function writeClosed(list) {
    for (const w of list) {
      await core.recordAs(w.who, 'agent.reads', null, w.detail);
      writing.delete(w);
    }
    if (list.length) await savePending();
  }
  // Writes every interval that has closed; with all, the open ones too (the server is stopping).
  async function flushReads({ all = false } = {}) {
    const win = Math.floor(Date.parse(core.now()) / ROLLUP_MS);
    const closed = [];
    for (const [k, w] of readWindows) if (all || w.win !== win) { readWindows.delete(k); writing.add(w); closed.push(w); }
    await writeClosed(closed);
  }
  const rollRead = (keyId) => async (who, detail, units) => {
    if (namesPatient(detail.input)) return core.recordAs(who, 'agent.read', null, detail);
    const now = core.now();
    const win = Math.floor(Date.parse(now) / ROLLUP_MS);
    // No await until the count is taken, so reads arriving together are all counted.
    const closed = [];
    const open = readWindows.get(keyId);
    if (open && open.win !== win) { readWindows.delete(keyId); writing.add(open); closed.push(open); }
    let w = readWindows.get(keyId);
    if (!w) {
      w = { who: { type: 'agent', agent: who.agent, role: who.role, via: 'api' }, win, detail: { key: keyId, from: now, to: now, count: 0, commands: {}, unitsSeen: [] } };
      readWindows.set(keyId, w);
    }
    const d = w.detail;
    d.to = now; d.count += 1;
    d.commands[detail.command] = (d.commands[detail.command] || 0) + 1;
    d.unitsSeen = [...new Set([...d.unitsSeen, ...units])].sort();
    await savePending();
    await writeClosed(closed);
    return null;
  };
  const rollTimer = setInterval(() => { flushReads().catch((err) => process.stderr.write(`ospeli-server: ${err?.stack || err}\n`)); }, 30000);
  rollTimer.unref();

  // ---- what a connected device is sent: the site's data, never a key, a token or their hashes ----
  const bootId = randomBytes(6).toString('hex');
  let resets = 0; let rev = 1;
  core.onChange(({ kind }) => { rev += 1; if (kind === 'reset') resets += 1; });
  async function syncAnswer(query) {
    const epoch = `${bootId}.${resets}`;
    const same = query.get('epoch') === epoch;
    if (same && Number(query.get('rev')) === rev) return { ok: true, epoch, rev, unchanged: true };
    const after = (name) => { const n = Number(query.get(name)); return same && Number.isInteger(n) && n > 0 ? n : 0; };
    const [ev, au] = [after('events'), after('audit')];
    const atRev = rev;
    const meta = {};
    for (const id of SITE_META) meta[id] = await core.getMeta(id, null);
    if (Array.isArray(meta['agent-proposals'])) meta['agent-proposals'] = meta['agent-proposals'].map(({ request, ...p }) => p);
    return {
      ok: true, epoch, rev: atRev, full: !same,
      entities: await core.listEntities(),
      events: (await core.events()).filter((e) => e.seq > ev),
      audit: (await core.auditLog()).filter((e) => e.seq > au),
      meta,
    };
  }

  // ---- the app's own files, so a phone can open it from this computer ----
  async function serveStatic(req, res, path) {
    const plain = (status, text, headers = {}) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...STATIC_HEADERS, ...headers }); res.end(text); };
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(405, 'This address takes GET.');
    if (path === '/' || path === '/app') return plain(302, 'The app is at /app/', { Location: '/app/' });
    let rel;
    try { rel = decodeURIComponent(path); } catch { return plain(400, 'Bad address.'); }
    if (rel.includes('\0') || rel.split('/').some((seg) => seg === '..' || seg.startsWith('.'))) return plain(404, 'Not found.');
    if (rel.endsWith('/')) rel += 'index.html';
    const file = resolve(webRoot, `.${rel}`);
    const inApp = (root, f) => ['app', 'brand'].some((d) => f.startsWith(resolve(root, d) + sep)) || ['favicon.svg', 'favicon.ico'].some((n) => f === resolve(root, n));
    const allowed = inApp(webRoot, file);
    const type = STATIC_TYPES[extname(file)];
    if (!allowed || !type) return plain(404, 'Not found.');
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return plain(404, 'Not found.');
    // A link placed inside the app's folder must not lead out of it: where the file really is
    // must also be inside the app's folders (issue #96).
    const [realFile, realRoot] = await Promise.all([realpath(file).catch(() => null), realpath(webRoot).catch(() => null)]);
    if (!realFile || !realRoot || !inApp(realRoot, realFile)) return plain(404, 'Not found.');
    let body = await readFile(realFile);
    // The app's page is told it came from a site server, so it asks for a code instead of
    // loading the made-up hospital into the browser (web/app/app.js).
    if (file === resolve(webRoot, 'app', 'index.html')) body = Buffer.from(body.toString('utf8').replace('<meta charset="utf-8">', `<meta charset="utf-8">\n${SITE_MARKER}`));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...STATIC_HEADERS });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  // ---- answers ----
  const fixFor = (err, cmd, who) => {
    // A refusal from the command's own check (reason "target") is told by its code: an id that
    // does not exist, a record that moved on. It used to fall to the last line whatever it was.
    switch (err.reason === 'target' ? err.code : err.reason || err.code) {
      case 'people-only': return 'Ask a person at the site to do it at the server console. Nothing was changed.';
      case 'people-only-step': return 'This step is for a person to take on screen. Nothing was changed and nothing was queued.';
      case 'dial-off': return 'Ask a person at the site to switch agent access on at the server console (they type: start agents). Nothing was changed.';
      case 'not-listed': case 'ended': return 'Ask a person at the site to add this agent again at the server console (they type: setup agent).';
      case 'site-wide': return 'This key is for some units only, and this command gives numbers for the whole site. Ask a person at the site to give the key every unit, or read your own units (GET /api/v1/whoami lists them).';
      case 'ward-off': case 'ward-not-listed': return 'Use one of your own units (GET /api/v1/whoami lists them), or ask a person at the site to switch this unit on for agents.';
      case 'other-role': case 'role-cannot': return `This key works for ${who ? roleById(who.role)?.name : 'one role'}. GET /api/v1/commands shows the roles each command needs.`;
      case 'invalid-input': return cmd ? `Send a JSON body like ${JSON.stringify({ input: cmd.example?.input ?? {} })}.` : 'Send a JSON body like { "input": { } }.';
      case 'unknown-command': return 'GET /api/v1/commands lists every command.';
      case 'not-found': return 'Use an id from the message, or list first.';
      case 'conflict': case 'already-open': return 'Read the current state again before you send a new request.';
      case 'personal-detail': return 'Take the personal detail out of the text and send it again.';
      default: return 'GET /api/v1/whoami shows what this key may do.';
    }
  };
  async function send(res, status, body, headers = {}) {
    const text = JSON.stringify({ ...body, synthetic: await synthetic() });
    res.writeHead(status, { ...API_HEADERS, ...headers });
    res.end(text);
  }
  const fail = (res, code, message, fix, extra = {}, headers = {}) => send(res, STATUS[code] || 400, { ok: false, error: { code, message, fix, ...extra } }, headers);

  function hostAllowed(req) {
    const name = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
    if (['127.0.0.1', 'localhost', '::1', host, ...allowHosts.map((h) => h.toLowerCase())].includes(name)) return true;
    return host !== '127.0.0.1' && Object.values(networkInterfaces()).flat().some((a) => a.address === name);
  }
  const readBody = (req) => new Promise((done, bad) => {
    let size = 0; const chunks = [];
    // Over the limit: stop keeping it, let it finish, then answer plainly.
    req.on('data', (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); else chunks.length = 0; });
    req.on('end', () => (size > MAX_BODY ? bad(new CommandError('invalid-input', 'The request body is larger than 64 KB.')) : done(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', bad);
  });

  // One request at a time per Idempotency-Key, so two copies of the same retry cannot both queue.
  const inFlight = new Map();
  const oneAtATime = (tag, fn) => {
    const run = (inFlight.get(tag) || Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => {}).finally(() => { if (inFlight.get(tag) === tail) inFlight.delete(tag); });
    inFlight.set(tag, tail);
    return run;
  };

  // Agents stopped, or this agent past its end date: nothing it asks may run (#69).
  const shutOut = async (listed) => !(await agentAccess(core)).allowed || Date.parse(listed.until) <= Date.parse(core.now());

  async function whoami(listed, rec) {
    const access = await agentAccess(core);
    const wards = new Map((await core.listEntities('ward')).map((w) => [w.id, w.name]));
    const ended = Date.parse(listed.until) <= Date.parse(core.now());
    // A shut-out key is told its unit ids only: no unit names, nothing about which are on (#69).
    const out = !access.allowed || ended;
    return {
      agent: listed.name, keyId: rec.id, actorType: 'agent',
      role: listed.role, roleName: roleById(listed.role)?.name || listed.role,
      units: listed.wards.map((id) => (out ? { id } : { id, name: wards.get(id) || id, on: access.wards[id] === true })),
      until: listed.until, ended,
      dial: access.allowed ? 'advise' : 'off',
      canDo: access.allowed && !ended ? 'Read, and propose changes for a person to accept or decline.' : ended ? 'Nothing: this agent passed its end date. A person at the site can add it again.' : 'Nothing yet: agent access is Off for this site. A person at the site can switch it on at the server console.',
      limits: { callsPerMinute, maxBodyBytes: MAX_BODY, idempotencyKeyHours: 24 },
      next: { list: 'GET /api/v1/commands', call: 'POST /api/v1/commands/ospeli_beds_find_free', body: { input: listed.wards[0] ? { wardId: listed.wards[0] } : {} } },
    };
  }

  async function handleCommand(req, res, name, auth) {
    const who = { type: 'agent', agent: auth.listed.name, role: auth.listed.role, via: 'api' };
    const cmd = commandByName(name);
    const refuseInput = async (message) => {
      const err = Object.assign(new CommandError('invalid-input', message), { refusal: true, reason: 'invalid-input' });
      await auditRefusal(core, name, null, who, err);
      return fail(res, 'invalid-input', message, fixFor(err, cmd, who));
    };
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return refuseInput('The body must be JSON, with the header Content-Type: application/json.');
    let body;
    try { body = JSON.parse(await readBody(req) || '{}'); } catch (err) { return refuseInput(err instanceof CommandError ? err.message : 'The body is not valid JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return refuseInput('The body must be a JSON object.');
    // Who is calling comes from the key. A body that tries to say otherwise is refused, not ignored.
    // reason, source and reasonNotAName say why the agent asks and what made the proposal (#81);
    // the core checks them (checkProposalWhy) like the input.
    const BODY_KEYS = ['input', 'dryRun', 'reason', 'source', 'reasonNotAName'];
    const extra = Object.keys(body).filter((k) => !BODY_KEYS.includes(k));
    if (extra.length) return refuseInput('The body may hold only "input", "dryRun", "reason", "source" and "reasonNotAName". Who is calling comes from the key.');
    if ('dryRun' in body && typeof body.dryRun !== 'boolean') return refuseInput('"dryRun" must be true or false.');
    if ('reasonNotAName' in body && typeof body.reasonNotAName !== 'boolean') return refuseInput('"reasonNotAName" must be true or false.');
    const input = body.input ?? {};
    const idem = req.headers['idempotency-key'];
    if (idem !== undefined && !IDEMPOTENCY_KEY.test(idem)) return refuseInput('Idempotency-Key must be 8 to 128 letters, digits, dots, dashes, underscores or colons.');

    const answer = (result, extraBody = {}, headers = {}) => {
      const lean = result?.proposal?.request ? { ...result, proposal: (({ request, ...p }) => p)(result.proposal) } : result;
      return send(res, 200, { ok: true, command: cmd?.name || name, result: lean, ...extraBody, ...(cmd?.freeText ? { untrustedText: describeCommand(cmd.name).freeText } : {}) }, headers);
    };
    const why = { reason: body.reason, source: body.source, reasonNotAName: body.reasonNotAName === true };
    const auditRead = rollRead(auth.rec.id);
    const run = async (request) => answer(await runCommand(core, name, input, who, { dryRun: body.dryRun === true, request, auditRead, ...why }));
    if (idem === undefined || body.dryRun === true || !cmd || cmd.kind === 'read') return run();

    // A retried write: the same key and body gets the proposal queued the first time. Only a
    // queued proposal is remembered (never a refusal), and only as two hashes on the proposal itself.
    const tag = sha(`${auth.rec.id}|${cmd.name}|${idem}`).slice(0, 32);
    // The reason and source are part of the body: the same key with another reason is another request.
    // A body without them hashes as before (#81).
    const bodyHash = sha(canonical(body.reason == null && body.source == null ? input : { input, reason: body.reason ?? null, source: body.source ?? null }));
    return oneAtATime(tag, async () => {
      const now = Date.parse(core.now());
      const earlier = (await core.proposals()).find((p) => p.request?.tag === tag && now - Date.parse(p.at) < IDEMPOTENCY_MS);
      if (!earlier) return run({ tag, bodyHash });
      if (earlier.request.bodyHash !== bodyHash) {
        // Agents stopped or this agent past its end date (#69): the command's own refusal comes
        // first and is recorded as that, so a shut-out key is never told its Idempotency-Key was used.
        // A dry run gives that refusal and can change nothing, even if agents were let in meanwhile.
        if (await shutOut(auth.listed)) await runCommand(core, name, input, who, { dryRun: true, auditRead, ...why });
        const err = Object.assign(new CommandError('conflict', 'This Idempotency-Key was already used with a different body.'), { refusal: true, reason: 'idempotency' });
        await auditRefusal(core, name, null, who, err);
        return fail(res, 'idempotency-key-reused', err.message, 'Use a new Idempotency-Key for a new request. Nothing was queued.');
      }
      // The agent must still be allowed in: reading its own proposals runs every check and leaves a trace.
      await runCommand(core, 'ospeli_proposals_list', { limit: 1 }, who, { auditRead });
      const current = (await core.proposals()).find((p) => p.id === earlier.id);
      return answer({ status: 'proposed', proposal: current }, { replayed: true }, { 'Idempotent-Replay': 'true' });
    });
  }

  // A device's change that was carried out, remembered for ten minutes so the same change sent
  // again with the same Idempotency-Key (its first answer was lost on the way) is answered, not
  // made twice (issue #109). In memory only: a server restart forgets it, and nothing is stored.
  const DEVICE_REPLAY_MS = 10 * 60 * 1000;
  const DEVICE_REPLAY_MAX = 500;
  const deviceAnswers = new Map();
  // A phone's outbox can send a change again hours later (#325). For a day the server remembers
  // that the change was made: its tag (a hash) and the time, not the answer. Such a late repeat is
  // answered "made already" with no result, and nothing is done again. Kept in the data file too,
  // written as soon as the change is made, so a repeat that comes after the site's computer
  // restarted (a power cut) is still recognised (#416). A hash and a time each, nothing else.
  const DEVICE_KEYS_MS = 24 * 3600 * 1000;
  const DEVICE_KEYS_MAX = 5000;
  const DEVICE_KEYS_META = 'device-change-keys'; // [[tag, ms], ...], oldest first; never sent to a device
  const keptKeys = (raw) => (Array.isArray(raw) ? raw.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && /^[0-9a-f]{64}$/.test(x[0]) && Number.isFinite(x[1])) : []);
  const deviceKeys = new Map(keptKeys(await core.getMeta(DEVICE_KEYS_META, [])).map(([tag, at]) => [tag, at])); // tag -> time the change was made
  let keysSaveFailed = false;
  const saveDeviceKeys = async () => {
    try {
      await core.updateMeta(DEVICE_KEYS_META, () => [...deviceKeys]);
      keysSaveFailed = false;
    } catch {
      // The change is made and remembered in memory; only a restart before the phone resends could repeat it.
      if (!keysSaveFailed) notify('The record of changes already made by phones could not be saved in the data file. A phone that sends a change again after a restart may have it made twice.');
      keysSaveFailed = true;
    }
  };
  const deviceChange = (d, name, idem, input, carryOut) => {
    const tag = sha(`${d.id}|${name}|${idem}|${canonical(input)}`);
    return oneAtATime(`device|${tag}`, async () => {
      const now = Date.parse(core.now());
      for (const [k, v] of deviceAnswers) if (now - v.at > DEVICE_REPLAY_MS) deviceAnswers.delete(k);
      for (const [k, at] of deviceKeys) if (now - at > DEVICE_KEYS_MS) deviceKeys.delete(k);
      const earlier = deviceAnswers.get(tag);
      if (earlier) return { answer: earlier.answer, replayed: true };
      if (deviceKeys.has(tag)) return { answer: { ok: true, command: commandByName(name)?.name || name, result: null, replayed: true }, replayed: true };
      const answer = await carryOut();
      deviceAnswers.set(tag, { at: now, answer, key: sha(`${d.id}|${idem}`) });
      while (deviceAnswers.size > DEVICE_REPLAY_MAX) deviceAnswers.delete(deviceAnswers.keys().next().value);
      deviceKeys.set(tag, now);
      while (deviceKeys.size > DEVICE_KEYS_MAX) deviceKeys.delete(deviceKeys.keys().next().value);
      await saveDeviceKeys();
      return { answer, replayed: false };
    });
  };
  // Was this device's change with this key carried out? Asked by the sync after a lost answer
  // (#192 point 3), so the app can say "Saved after all". Only this device's own keys: another
  // device's key, or one this server forgot (ten minutes, a restart), is "unknown", never "saved".
  const keyAnswered = (d, idem) => {
    const key = sha(`${d.id}|${idem}`);
    const now = Date.parse(core.now());
    for (const v of deviceAnswers.values()) if (v.key === key && now - v.at <= DEVICE_REPLAY_MS) return true;
    return false;
  };

  // Calls from a connected device: a person in the device's role, via "app".
  async function handleDevice(req, res, path, m, from) {
    const notConnected = (reason) => fail(res, 'not-connected', 'This device is not connected.', 'Ask the person who looks after Ospeli here for a code (they type: add device).', { reason }, reason === 'missing' ? {} : { 'Set-Cookie': deviceCookie('gone', 0) });
    const badBody = (message) => Object.assign(new CommandError('invalid-input', message), { refusal: true, reason: 'body' });
    const jsonBody = async () => {
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw badBody('The body must be JSON, with the header Content-Type: application/json.');
      let body;
      try { body = JSON.parse(await readBody(req) || '{}'); } catch (err) { throw badBody(err instanceof CommandError ? err.message : 'The body is not valid JSON.'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw badBody('The body must be a JSON object.');
      return body;
    };
    let d = null; // the connected device, once the cookie has been checked
    const commandName = () => (m ? commandByName(m[1])?.name || '(unknown)' : '(none)');
    const asDevice = () => ({ type: 'human', role: d.role, via: 'app', device: d.label });
    try {
      if (path === '/api/v1/devices/pair') {
        if (req.method !== 'POST') return fail(res, 'invalid-input', 'This address takes POST.', 'Open the app in a browser and type the code there.');
        if (!sameOrigin(req)) return fail(res, 'forbidden', 'This call did not come from the Ospeli app on this server.', 'Open the app from the address the server printed.');
        const slot = pairLimiter.take(`pair|${from}`);
        if (!slot.ok) return fail(res, 'rate-limited', 'Too many tries. Wait a minute, then try again.', `Wait ${slot.retryAfter} seconds.`, {}, { 'Retry-After': String(slot.retryAfter) });
        const body = await jsonBody();
        if (typeof body.code !== 'string' || Object.keys(body).length !== 1) throw new CommandError('invalid-input', 'Send { "code": "…" } and nothing else.');
        const { device, token } = await pairDevice(body.code, from);
        return send(res, 200, { ok: true, device: { label: device.label, role: device.role, roleName: roleById(device.role).name } }, { 'Set-Cookie': deviceCookie(token, DEVICE_IDLE_DAYS * 86400) });
      }
      const auth = await authenticateDevice(req);
      if (auth.fail) {
        const slot = anonLimiter.take(`nodevice|${from}`);
        if (!slot.ok) return fail(res, 'rate-limited', 'Too many calls from a device that is not connected.', `Wait ${slot.retryAfter} seconds.`, {}, { 'Retry-After': String(slot.retryAfter) });
        // A made-up cookie, or one from a device that was removed or left unused, is recorded
        // (a browser that simply has no cookie yet is not: that is every first visit).
        if (auth.fail !== 'missing') await deviceRefused({ role: 'system', via: 'app' }, `cookie|${auth.fail}|${auth.was?.id || sha(String(from)).slice(0, 16)}`, { reason: `device-${auth.fail}`, ...(auth.was ? { device: auth.was.label, deviceId: auth.was.id } : {}) });
        return notConnected(auth.fail);
      }
      d = auth.device;
      if (!deviceLimiter.take(d.id).ok) return fail(res, 'rate-limited', 'Too many calls from this device in a minute.', 'Wait a minute, then go on.', {}, { 'Retry-After': '60' });
      if (path === '/api/v1/session') {
        if (req.method !== 'GET') return fail(res, 'invalid-input', 'session takes GET.', 'Send a GET request.');
        // Opening the app renews the cookie, so a device in daily use is not asked for a code
        // again; one left unused for 30 days is.
        return send(res, 200, { ok: true, device: { label: d.label, role: d.role, roleName: roleById(d.role).name }, site: (await siteHeld(core)).name }, { 'Set-Cookie': deviceCookie(cookieOf(req), DEVICE_IDLE_DAYS * 86400) });
      }
      if (path === '/api/v1/sync') {
        if (req.method !== 'GET') return fail(res, 'invalid-input', 'sync takes GET.', 'Send a GET request.');
        const query = new URL(req.url, 'http://site').searchParams;
        const unsure = query.get('unsure');
        if (unsure !== null && !IDEMPOTENCY_KEY.test(unsure)) throw badBody('unsure must be 8 to 128 letters, digits, dots, dashes, underscores or colons.');
        let answer = await syncAnswer(query);
        if (query.has('devices')) {
          const list = await heardList();
          const backup = backupState.now();
          const tag = sha(JSON.stringify({ list, backup })).slice(0, 16);
          if (query.get('devices') !== tag) answer = { ...answer, devices: list, devicesTag: tag, ...(backup ? { backup } : {}) };
        }
        return send(res, 200, unsure === null ? answer : { ...answer, unsure: keyAnswered(d, unsure) ? 'saved' : 'unknown' });
      }
      if (req.method !== 'POST') return fail(res, 'invalid-input', 'Commands take POST.', 'Send POST with a JSON body like { "input": { } }.');
      if (!sameOrigin(req)) {
        await deviceRefused(asDevice(), `${d.id}|other-site`, { command: commandName(), code: 'forbidden', reason: 'other-site' });
        return fail(res, 'forbidden', 'This call did not come from the Ospeli app on this server.', 'Open the app from the address the server printed.');
      }
      const body = await jsonBody();
      // Who is acting comes from the cookie. A body that says anything else is refused.
      if (Object.keys(body).some((k) => k !== 'input')) throw badBody('The body may hold only "input". Who is acting comes from the connected device.');
      const input = body.input ?? {};
      const carryOut = async () => ({ ok: true, command: commandByName(m[1])?.name || m[1], result: await runCommand(core, m[1], input, asDevice()) });
      // The app sends a key with each change and the same key when it sends that change again.
      const idem = req.headers['idempotency-key'];
      // Only a change is remembered. A read is read again each time: a remembered read would be up
      // to ten minutes old, and large read answers would sit in the server's memory (26 Nov).
      if (idem === undefined || commandByName(m[1])?.kind === 'read') {
        if (idem !== undefined && !IDEMPOTENCY_KEY.test(idem)) throw badBody('Idempotency-Key must be 8 to 128 letters, digits, dots, dashes, underscores or colons.');
        return send(res, 200, await carryOut());
      }
      if (!IDEMPOTENCY_KEY.test(idem)) throw badBody('Idempotency-Key must be 8 to 128 letters, digits, dots, dashes, underscores or colons.');
      const timing = offlineTiming(req.headers, Date.parse(clock().toISOString()));
      const { answer, replayed } = await deviceChange(d, m[1], idem, input, timing ? () => tapTime.run(timing, carryOut) : carryOut);
      return send(res, 200, answer, replayed ? { 'Idempotent-Replay': 'true' } : {});
    } catch (err) {
      if (!(err instanceof CommandError)) throw err;
      // A call turned away at the door (wrong role, no such command, input the command does not
      // accept) is recorded; an ordinary "that bed is taken" answer is not a refusal.
      if (d && m && err.refusal) await deviceRefused(asDevice(), `${d.id}|${commandName()}|${err.code}|${err.reason || ''}`, { command: commandName(), code: err.code, reason: err.reason || err.code });
      return fail(res, err.code, err.message, err.code === 'code-old' || err.code === 'code-wrong' ? 'Ask the person who looks after Ospeli here for a code (they type: add device).' : 'Nothing was changed.', err.detail && typeof err.detail === 'object' ? { detail: err.detail } : {});
    }
  }

  const openapi = () => buildOpenApi(listCommands(), { serverVersion: SERVER_VERSION });

  async function handle(req, res) {
    let path;
    try { path = new URL(req.url, 'http://site').pathname.replace(/\/+$/, '') || '/'; } catch { path = '/'; }
    if (!hostAllowed(req)) return fail(res, 'forbidden', 'This address is not one the server answers to.', 'Call the server by the address it printed when it started.');
    const open = { '/api/v1/health': () => ({ ok: true, name: 'ospeli-site-server', version: SERVER_VERSION }), '/api/v1/commands': () => ({ ok: true, commands: listCommands() }), '/api/v1/openapi.json': () => openapi() };
    const from = req.socket.remoteAddress || 'unknown';
    if (open[path]) {
      if (req.method !== 'GET') return fail(res, 'invalid-input', `${path} takes GET.`, 'Send a GET request.');
      const slot = anonLimiter.take(`open|${from}`);
      // The three open routes hold no site data; they share a generous limit per address.
      if (!slot.ok && !anonLimiter.take(`open2|${from}`).ok && !anonLimiter.take(`open3|${from}`).ok && !anonLimiter.take(`open4|${from}`).ok) {
        return fail(res, 'rate-limited', 'Too many calls from this address.', `Wait ${slot.retryAfter} seconds, then go on.`, {}, { 'Retry-After': String(slot.retryAfter) });
      }
      return send(res, 200, open[path]());
    }
    // The app's own files (and nothing else on this computer): /, /app/…, /brand/…, the icon.
    let rawPath = null;
    try { rawPath = new URL(req.url, 'http://site').pathname; } catch { /* an address the parser rejects: the plain 404 below */ }
    if (rawPath !== null && (rawPath === '/' || rawPath === '/app' || rawPath.startsWith('/app/') || rawPath.startsWith('/brand/') || /^\/favicon\.(svg|ico)$/.test(rawPath))) return serveStatic(req, res, rawPath);
    const m = /^\/api\/v1\/commands\/([^/]{1,80})$/.exec(path);
    const hasKey = req.headers.authorization !== undefined;
    const hasCookie = cookieOf(req) !== null;
    if (['/api/v1/devices/pair', '/api/v1/session', '/api/v1/sync'].includes(path) || (m && hasCookie)) {
      // One door per call: an agent key and a device cookie together are refused, so a call can
      // never be read as both an agent and a person.
      if (hasKey) return fail(res, 'invalid-input', hasCookie ? 'This call carries an agent key and a device cookie. Send one of them.' : 'This address is for a connected device, not an agent key.', 'Agents use GET /api/v1/whoami and POST /api/v1/commands/<name> with their key, and no cookie.');
      return handleDevice(req, res, path, m, from);
    }
    if (path !== '/api/v1/whoami' && !m) return fail(res, 'not-found', 'There is nothing at this address.', 'Start with GET /api/v1/health, then GET /api/v1/whoami with your key.');

    // The key decides who is calling. Calls without a valid key are limited per address before
    // anything is written, then recorded as "unlisted" (counted, not one entry each).
    const auth = await authenticate(req);
    if (auth.fail) {
      const slot = anonLimiter.take(`nokey|${from}`);
      if (!slot.ok) return fail(res, 'rate-limited', 'Too many calls without a valid key.', `Wait ${slot.retryAfter} seconds. Then send the header "Authorization: Bearer osk_…".`, {}, { 'Retry-After': String(slot.retryAfter) });
      const message = { missing: 'This call has no key.', unknown: 'This key is not one this site gave out.', revoked: 'This key was replaced or switched off.', removed: 'The agent this key belonged to was removed or added again.' }[auth.fail];
      await auditRefusal(core, '(http)', null, { via: 'api' }, Object.assign(new CommandError('unauthorized', 'A call arrived without a valid key.'), { reason: `key-${auth.fail}` }));
      return fail(res, 'unauthorized', message, 'Send the header "Authorization: Bearer osk_…". A person at the site gets a key at the server console (they type: setup agent, or: new key <name>).', {}, { 'WWW-Authenticate': 'Bearer' });
    }
    const who = { type: 'agent', agent: auth.listed.name, role: auth.listed.role, via: 'api' };
    const slot = keyLimiter.take(auth.rec.id);
    if (!slot.ok) {
      await auditRefusal(core, m ? m[1] : '(http)', null, who, Object.assign(new CommandError('rate-limited', `More than ${callsPerMinute} calls in a minute.`), { reason: 'rate-limit' }));
      return fail(res, 'rate-limited', `This key may make ${callsPerMinute} calls a minute.`, `Wait ${slot.retryAfter} seconds, then go on.`, {}, { 'Retry-After': String(slot.retryAfter) });
    }
    if (path === '/api/v1/whoami') {
      if (req.method !== 'GET') return fail(res, 'invalid-input', 'whoami takes GET.', 'Send a GET request.');
      await rollRead(auth.rec.id)(who, { command: 'whoami' }, []);
      return send(res, 200, { ok: true, whoami: await whoami(auth.listed, auth.rec) });
    }
    if (req.method !== 'POST') return fail(res, 'invalid-input', 'Commands take POST.', `Send POST ${path} with a JSON body like { "input": { } }.`);
    try {
      return await handleCommand(req, res, m[1], auth);
    } catch (err) {
      if (!(err instanceof CommandError)) throw err;
      const cmd = commandByName(m[1]);
      const peopleOnly = err.reason === 'people-only';
      return fail(res, err.code, peopleOnly ? 'This action is for a person. An agent cannot do it over the API.' : err.message, fixFor(err, cmd, who), err.detail && typeof err.detail === 'object' ? { detail: err.detail } : {});
    }
  }

  const onRequest = (req, res) => {
    handle(req, res).catch((err) => {
      // Never the Authorization header, never the body: only what went wrong. The caller is told
      // nothing about the inside of the server.
      process.stderr.write(`ospeli-server: ${err?.stack || err}\n`);
      if (!res.headersSent) res.writeHead(500, API_HEADERS);
      res.end(JSON.stringify({ ok: false, error: { code: 'server-error', message: 'The server could not finish this call.', fix: 'Try again. If it keeps happening, tell the person who looks after this server.' } }));
    });
  };
  let server;
  try {
    // https with the site's own certificate (TLS 1.2 or newer, Node's standard library), or plain http.
    server = secure ? createTlsServer({ cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2' }, onRequest) : createServer(onRequest);
  } catch {
    await adapter.close();
    throw new StartError('Ospeli could not use the certificate and key files. Check that --tls-cert is the certificate, --tls-key is its own key, and both are PEM files.');
  }
  // Connection caps (issue #96): the time-outs below end a slow request; these stop any number
  // of idle connections being held open, in all and from one address.
  server.maxConnections = maxConnections;
  const openFrom = new Map();
  server.on('connection', (socket) => {
    const a = socket.remoteAddress || 'unknown';
    const n = (openFrom.get(a) || 0) + 1;
    if (n > maxPerAddress) { socket.destroy(); return; }
    openFrom.set(a, n);
    socket.once('close', () => { const left = (openFrom.get(a) || 1) - 1; if (left > 0) openFrom.set(a, left); else openFrom.delete(a); });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  try {
    await new Promise((ok, bad) => { server.once('error', bad); server.listen(port, host, ok); });
  } catch (err) {
    await adapter.close();
    if (err.code === 'EADDRINUSE') throw new StartError(`Something else on this computer is already using port ${port}. Start Ospeli on another one, for example: --port ${port + 1}`);
    if (err.code === 'EACCES') throw new StartError(`This computer does not let Ospeli use port ${port}. Try: --port ${DEFAULT_PORT}`);
    throw err;
  }
  const actualPort = server.address().port;
  // With the site's own certificate, the address handed out is one the certificate covers.
  // The usual Wi-Fi ranges first: a virtual adapter (172.x) or a dead one (169.254.x) is not the
  // address phones use.
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  const lan = (ownCert && [...(tls.ips || [])].filter((ip) => ip !== '127.0.0.1').sort((a, b) => rank(a) - rank(b))[0]) || Object.values(networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
  const url = `${scheme}://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${actualPort}`;
  const shareUrl = host === '127.0.0.1' || host === 'localhost' ? null : `${scheme}://${host === '0.0.0.0' || host === '::' ? (lan || '<this computer>') : host}:${actualPort}`;
  // The site's own certificate: a second, plain-http door that hands out the certificate and the
  // steps to trust it, and nothing else (trust-page.mjs). Only when other computers can reach Ospeli.
  let trust = null;
  if (ownCert && shareUrl) {
    try {
      trust = await startTrustPage({
        host, port: trustPort ?? actualPort + 1, ca: tls.ca, name: tls.name,
        appUrl: `${shareUrl}/app/`, httpsUrl: shareUrl, hostAllowed,
      });
    } catch (err) {
      await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
      await adapter.close();
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') throw new StartError(`Ospeli also needs port ${trustPort ?? actualPort + 1} (the one after --port) for the page that sets up a new device, and something else is using it. Start Ospeli on another port, for example: --port ${actualPort + 2}`);
      throw err;
    }
  }
  const trustUrl = trust ? shareUrl.replace(/^https:/, 'http:').replace(/:\d+$/, `:${trust.port}`) : null;
  const fingerprintLines = (fp) => fp.split(':').reduce((rows, pair, i) => { (rows[Math.floor(i / 8)] ||= []).push(pair); return rows; }, []).map((r) => `    ${r.join(' ')}`);
  const certificateText = () => (ownCert ? [
    `This site's certificate: ${tls.name}`,
    ...(trustUrl ? ['To set up a phone or laptop (once per device, about 2 minutes), on that device open:', `    ${trustUrl}`, '  Type it exactly, with http:// at the front.'] : ['Other computers cannot reach Ospeli (it was started for this computer only), so no device needs it now.']),
    'Its fingerprint. Before a device is told to trust the certificate, the fingerprint that device shows must match this one (the first and last rows are enough to compare):',
    '  SHA-256 (iPhone, Android, Mac):',
    ...fingerprintLines(tls.fingerprint),
    '  SHA-1 (Windows calls it Thumbprint):',
    ...fingerprintLines(tls.thumbprint || ''),
    'If a device shows a different one, do not install it on that device: someone on the network may be handing out another certificate.',
    'Devices already set up need nothing more when Ospeli is started again.',
    `The certificate's files are in ${tls.folder}. Keep that folder on this computer only: with its key files, someone on this network could pretend to be this computer.`,
    'They are not in any backup. On a new computer Ospeli makes a new certificate, and each device is set up again.',
  ].join('\n') : secure ? 'Ospeli is using the certificate your IT person gave (--tls-cert). Each phone or computer must already trust it.'
    : 'Ospeli has not made a certificate: it is running for this computer only, or over an unencrypted link. To let phones in over an encrypted link, start it with: --host 0.0.0.0');

  // ---- the console: where people act (recorded as a person, via "console") ----
  const wardsList = async () => (await core.listEntities('ward')).sort((a, b) => (a.name < b.name ? -1 : 1));
  const ago = (at) => { const m = Math.max(0, Math.round((Date.parse(core.now()) - Date.parse(at)) / 60000)); return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  const propNumber = (id) => Number(String(id).replace(/^prop-0*/, ''));
  const propId = (n) => `prop-${String(n).padStart(4, '0')}`;

  async function addAgent({ name, role, wards, days = 30 }) {
    // If bots were stopped while others are on the list, adding one more must not quietly let
    // them all back in: the new bot is listed and gets its key, and the person types "start agents".
    const before = await agentAccess(core);
    const others = (await agentList(core)).filter((r) => agentKey(r.name) !== agentKey(name) && Date.parse(r.until) > Date.parse(core.now()));
    const stayOff = !before.allowed && others.length > 0;
    const out = await asPerson('ospeli_agents_add', { name, role, wards, days });
    if (!stayOff) await asPerson('ospeli_agents_set_access', { allowed: true, wards: { ...before.wards, ...Object.fromEntries(wards.map((w) => [w, true])) } });
    const { key } = await issueKey(out.agent.name);
    const names = new Map((await wardsList()).map((w) => [w.id, w.name]));
    return { key, agent: out.agent, text: [
      ...(stayOff ? [`Bots and scripts are still OFF (${others.length} other bot${others.length === 1 ? ' is' : 's are'} on the list). "${out.agent.name}" is on the list but shut out until you type: start agents`] : []),
      `Bot "${out.agent.name}" ${stayOff ? 'will' : 'may now'} read and suggest as ${out.agent.roleName}${wards.length ? ` on: ${wards.map((w) => names.get(w)).join(', ')}` : ' (no units)'}. It ends in ${days} days.`,
      'Its key. Copy it now; it cannot be shown again:',
      `  ${key}`,
      `Lost it? Type: new key ${out.agent.name}`,
      'Try it from this computer:',
      `  curl ${ownCert ? `--cacert "${resolve(tls.folder, 'site-certificate.crt')}" ` : ''}-H "Authorization: Bearer ${key}" ${url}/api/v1/whoami`,
      'Anything the bot suggests waits here. Type: proposals',
    ].join('\n') };
  }

  const HELP = [
    'Type a word and press Enter:',
    '  setup site           set up your own sites, opening hours and clinics (4 questions, then yes)',
    '  setup agent          let one bot in (4 questions)',
    '  proposals            see changes waiting for a person',
    '  accept 3             say yes to proposal 3',
    `  decline 3            say no to proposal 3 (add a reason number: ${DECLINE_REASONS.map((r, i) => `${i + 1} ${r}`).join(', ')})`,
    '  decline all NAME     say no to everything one bot has waiting',
    '  stop agents          shut out every bot now',
    '  start agents         let the listed bots in again',
    '  agents               the bots on this site\'s list',
    '  new key NAME         a new key for a bot (the old one stops working)',
    '  remove agent NAME    take a bot off the list',
    '  add device           connect a phone or laptop (2 questions, then a code to type on it)',
    '  devices              the phones and laptops connected to this site',
    '  remove device 2      disconnect device 2 on that list',
    '  audit                check the audit trail, show the last entries and a mark to write down',
    '  audit check MARK     see whether the trail still holds the entries a mark was taken from',
    '  audit seen           after a warning that entries were removed or changed: say it has been looked into',
    '  backup FILE          save a copy of all data to FILE',
    '  locked backup FILE   save a copy that cannot be read without a passphrase you choose',
    '  open backup FILE NEW open a locked copy into a new data file NEW (asks for the passphrase)',
    '  open export FILE NEW open a locked export from the app\'s Data page into a new file NEW, to Import',
    '  auto backup FOLDER   a locked copy into FOLDER every day with nobody typing, the newest 7 kept (asks a passphrase once)',
    '  auto backup off      stop the automatic copies (the copies already made stay)',
    '  status               the address, whether bots are on, and the last automatic backup',
    '  certificate          this site\'s certificate: where a new device is set up, and its fingerprint',
    'To turn Ospeli off: press Ctrl and C together.',
  ].join('\n');

  // The trail is checked once when the server starts, not only when someone asks (issue #73).
  const startCheck = await core.auditCheck();
  if (!startCheck.ok) notify(`${brokenLine(startCheck)} Found when Ospeli started.`);
  if (trailHead) notify(headLine(trailHead));

  // Does the trail still hold the entry a mark was taken from? The whole chain is checked first:
  // a mark that matches on a chain that does not hold together proves nothing.
  async function checkMark(seq, hex) {
    const log = await core.auditLog();
    const chain = await core.auditCheck();
    if (!chain.ok) return brokenLine(chain);
    if (seq < 1) return 'A mark starts with an entry number, 1 or more. Type audit to see the mark for now.';
    if (log.length < seq) return `NOT THE SAME. The mark was taken at entry ${seq}, and the trail now has ${log.length === 1 ? '1 entry' : `${log.length} entries`}: entries were removed. Tell the person who looks after this server.`;
    const entry = log[seq - 1];
    const a = Buffer.from(entry.hash.slice(0, MARK_HEX)); const b = Buffer.from(hex);
    if (entry.seq !== seq || a.length !== b.length || !timingSafeEqual(a, b)) return `NOT THE SAME. Entry ${seq} is not the entry this mark was taken from: the trail was changed at or before entry ${seq}, or the mark was copied wrongly (check each character). Tell the person who looks after this server.`;
    const since = log.length - seq;
    return `The same. Entries 1 to ${seq} are the ones that were there when this mark was taken. ${since ? `${since} ${since === 1 ? 'entry has' : 'entries have'} been added since.` : 'Nothing has been added since.'} (This says nothing about the event log, and nothing about entries after ${seq}.)`;
  }

  // The mark of the trail as a copy holds it (issue #73, hardening plan item 3). Read in the same
  // turn as the copy is taken, so no entry can land between the two. A person who keeps the mark
  // with the copy's label, off this computer, can later start Ospeli on that copy and see with
  // `audit check` whether its trail is still the one that was saved. It is printed, never written
  // into the copy: a mark stored beside the trail could be rewritten with it.
  const copyMark = (log, check) => (!log.length ? null : check.ok ? markOf(log[log.length - 1]) : false);
  const copyMarkLines = (mark, to) => (mark === null ? []
    : mark === false ? ['Warning: the audit trail in this copy did not pass its self-check, so no mark is given for it. Type: audit']
      : [`Mark for the audit trail in this copy: ${mark}`,
        'Write the mark on the copy\'s label or keep it with the copy, off this computer; Ospeli keeps no record of it.',
        `To see later that the copy's trail is still the one saved today: start Ospeli on the copy${to ? ` (--data ${to})` : ' (after open backup)'}, then type: audit check ${mark}`]);

  async function banner() {
    const held = await siteHeld(core);
    const access = await agentAccess(core);
    const now = Date.parse(core.now());
    const live = (await agentList(core)).filter((r) => Date.parse(r.until) > now).length;
    return [
      'Ospeli is running on this computer. Leave this window open.',
      ...(held.demo ? [`Data: DEMO (${held.name}, made up; no real patients). Do not load real records.`]
        : held.example === 'own' ? [`Data: your own setup (${held.name}): your sites, opening hours and clinics. No example data. Do not enter real patients' details in this version.`]
          : ['Data: none loaded.']),
      ...(shareUrl && ownCert ? [
        'New phone or laptop? First open this on it (once, about 2 minutes):',
        `    ${trustUrl}`,
        '  Type it exactly, with http:// at the front.',
        `After that, Ospeli is at: ${shareUrl}`,
        `The link is encrypted with this site's own certificate${tls.made === 'new' ? ', made just now' : ''}.`,
        ...(tls.made === 'new' ? ['Devices set up before today, if any, must be set up again.'] : []),
        'To check a device got the right certificate, type: certificate',
      ] : [shareUrl ? `Address for other computers here: ${shareUrl}` : `Address: ${url} (this computer only)`]),
      ...(shareUrl && !ownCert ? ([secure ? 'The link uses https with the certificate you gave. Each phone or computer must already trust that certificate.' : 'Warning: keys and device links travel unencrypted on your network. Use this only on a network you trust, with made-up data.']) : []),
      ...(startCheck.ok ? [] : [`Warning: the audit trail did not pass its self-check when Ospeli started (entry ${startCheck.at}). Type: audit`]),
      ...(!trailHead ? [] : trailHead.kind === 'shorter' || trailHead.kind === 'changed'
        ? [`Warning: the audit trail is not the one Ospeli left when it last ran (${trailHead.kind === 'shorter' ? `${trailHead.had - trailHead.now} newest ${trailHead.had - trailHead.now === 1 ? 'entry' : 'entries'} removed` : `changed at or before entry ${trailHead.at}`}${trailHead.earlier ? `; found at an earlier start, ${trailHead.on.slice(0, 10)}` : ''}). Tell the person who looks after this server. Once someone has looked into it, type: audit seen`]
        : ['Note: no record of the audit trail\'s newest entry was found beside the data file, so removed entries could not be checked at this start. Ospeli keeps one from now.']),
      ...(openToOthers(file) ? ['Warning: other accounts on this computer can read the data file. Keep this computer for the people who look after Ospeli.'] : []),
      ...autoLines(),
      access.allowed ? `Bots and scripts: ON for ${live} bot${live === 1 ? '' : 's'}. They read and suggest; a person here says yes or no.` : 'Bots and scripts: OFF. No bot or script can read or suggest yet.',
      `Data file: ${resolve(file)}`,
      ...(consoleMode === 'none' ? ['No console here. Start Ospeli in a terminal window to let bots in or accept changes.']
        : [consoleMode === 'piped' ? 'No terminal here. Ospeli reads words from its input, one per line, for example: echo proposals' : 'Type a word below and press Enter:',
          '  add device    connect a phone or laptop to this site',
          ...(held.demo && !(!secure && onNetwork) ? ['  setup site    set up your own sites, opening hours and clinics (4 questions)'] : []),
          '  setup agent   let one bot in (4 questions)',
          '  proposals     see changes waiting for a person',
          '  stop agents   shut out every bot now',
          '  help          everything else']),
      consoleMode === 'terminal' ? 'To turn Ospeli off: press Ctrl and C together.' : 'To turn Ospeli off: stop it the way it was started (Ctrl and C, or the service manager).',
    ].join('\n');
  }

  const appUrl = `${shareUrl || url}/app/`;
  const deviceText = (out) => [
    `Code for "${out.label}" (${roleById(out.role).name}):`,
    '',
    `    ${out.code}`,
    '',
    ...(shareUrl && ownCert ? ['On the phone or laptop:', '  1. Join the same Wi-Fi or network as this computer.', `  2. The first time on this device only: open a browser, go to ${trustUrl} and follow it to the end.`, `  3. Go to: ${appUrl}`, '  4. Type the code.', 'Give the code once the device has been set up.']
      : shareUrl ? ['On the phone or laptop:', '  1. Join the same Wi-Fi or network as this computer.', `  2. Open a browser and go to: ${appUrl}`, '  3. Type the code.']
      : ['Phones and other computers cannot reach Ospeli yet: it was started for this computer only.', `  To try it here: open a browser on this computer, go to ${appUrl} and type the code.`,
        '  To let phones in: press Ctrl and C, then start again with:  node tools/ospeli-server/server.mjs --host 0.0.0.0', '  (then type add device again; Ospeli makes this site\'s certificate so the link is encrypted)']),
    `The code works once, for ${CODE_MINUTES} minutes. What is done on that device is recorded as a person in that role, from "${out.label}".`,
    ...(shareUrl && !secure ? ['Warning: this network link is not encrypted. Use it only on a network you trust.'] : []),
  ].join('\n');

  let wizard = null; // the "setup agent" and "add device" questions, one line at a time
  // True while the next line typed is a passphrase, so the window can keep it out of its history.
  const secretNext = () => !!wizard && ['lock-pass1', 'lock-pass2', 'open-pass', 'open-export-pass', 'auto-pass1', 'auto-pass2'].includes(wizard.step);
  // A locked copy: a plain copy is made beside the target for a moment (SQLite writes its own
  // file), sealed in memory, and removed. Then the sealed file is read back and opened, so a
  // copy that says "saved" is a copy that opens (issue #93, the recovery story).
  // Where a copy may be written. Not onto anything already there (a file, or a link that could
  // lead somewhere else), and never inside the folder Ospeli hands out to browsers: a copy saved
  // there was given, whole, to anyone on the network who asked for it by name (deep pass, 23 Nov).
  // Returns the words of the refusal, or null when the place is fine.
  function copyPlaceProblem(to) {
    let there = false;
    try { lstatSync(to); there = true; } catch { /* nothing there: good */ }
    if (there) return `A file called ${to} is already there. Nothing was saved. Give a new name.`;
    let folder; let served;
    try { folder = realpathSync(dirname(to)); } catch { return `The folder for ${to} does not exist. Nothing was saved.`; }
    try { served = realpathSync(webRoot); } catch { served = resolve(webRoot); }
    if (folder === served || folder.startsWith(served + sep)) return 'That folder holds the files Ospeli gives to every browser that asks, so a copy saved there could be read by anyone on the network. Nothing was saved. Give a place outside it.';
    return null;
  }
  async function lockedBackup(to, passphrase) {
    const tmp = `${to}.${randomBytes(6).toString('hex')}.part`;
    let mark = null;
    try {
      const bad = copyPlaceProblem(to);
      if (bad) return bad;
      const check = await core.auditCheck();
      mark = copyMark(await core.auditLog(), check); adapter.backupTo(tmp); ownerOnly(tmp); // one turn: see copyMark
      if (statSync(tmp).size > MAX_COPY_BYTES) return 'The data file is too large for a locked copy in this version. Nothing was saved. Use backup FILE and keep that file on an encrypted disk.';
      saveLocked(readFileSync(tmp), to, passphrase);
      ownerOnly(to);
    } catch (err) {
      return `The locked copy could not be saved to ${to} (${err.code === 'EEXIST' ? 'a file with that name is already there; give a new name' : err.code === 'check-failed' ? 'it did not open again when checked, so it was removed' : err.code || 'the file could not be written'}). Nothing was saved.`;
    } finally {
      try { unlinkSync(tmp); } catch { /* it was never made */ }
    }
    await core.recordAs(person(CONSOLE_ADMIN), 'data.backup', null, { locked: true, checked: true });
    // A recovery sheet beside the copy (#93, 3 Dec): the copy's name, when it was made, its trail
    // mark and how to open it, with a line for the passphrase to be written by hand. The passphrase
    // is not handed to it. A new file only, for this account only; if it cannot be written the copy
    // still stands and the window says so.
    const sheet = `${to}.recovery-sheet.txt`;
    let sheetLines;
    try {
      writeFileSync(sheet, recoverySheetText({ fileName: basename(to), madeAt: core.now(), mark: mark || null }), { flag: 'wx', mode: 0o600 });
      ownerOnly(sheet);
      sheetLines = [`A recovery sheet to print is in ${sheet}`, 'Print it, write the passphrase on it by hand, and keep the paper locked away, apart from the copy.'];
    } catch (err) {
      sheetLines = [`The recovery sheet could not be written to ${sheet} (${err.code === 'EEXIST' ? 'a file with that name is already there' : err.code || 'the file could not be written'}). The locked copy itself is saved.`,
        'Write the passphrase on paper now, with the copy\'s name and today\'s date, and keep it somewhere safe, apart from the file.'];
    }
    return [
      `Saved a locked copy of all data to ${to}.`,
      'Checked: the file was read back and opens with the passphrase you typed.',
      'Without the passphrase nobody can open it: not you, and not Ospeli. There is no reset.',
      ...sheetLines,
      `To use the copy later, type: open backup ${to} NEWFILE`,
      ...copyMarkLines(mark, null),
    ].join('\n');
  }
  async function openBackup(from, to, passphrase) {
    let plain; let keyCode = null; let signed = null;
    try {
      const raw = readFileSync(from);
      keyCode = autoKeyCodeOf(raw); // an automatic copy's key code (#459)
      ({ plain, signed } = openLockedChecked(raw, passphrase));
    } catch (err) {
      if (err instanceof WrongPassphraseError) return 'Wrong passphrase. The file itself is whole. Nothing was written. To try again, type the open backup line again.';
      if (err instanceof NotThisSiteError) return "This file was not written by this site's Ospeli: its signature does not match the key sealed with the site's passphrase, so someone may have changed it. Nothing was written. Try another copy, and tell whoever looks after the copies.";
      if (err instanceof DamagedCopyError) return 'This file is damaged: it has changed since Ospeli wrote it, or part of it is missing. It cannot be opened with any passphrase. Nothing was written. Try another copy.';
      if (err instanceof AppExportError) return `${from} is a locked export from the app, not a copy of this server's data. Nothing was written. To open it, type: open export ${from} NEWFILE`;
      if (err instanceof NotLockedCopyError) return `${from} is not a locked copy made by Ospeli. Nothing was written. (A copy made with backup FILE is not locked: start Ospeli with --data and its name.)`;
      return `${from} could not be read (${err.code || 'not readable'}). Nothing was written.`;
    }
    const bad = copyPlaceProblem(to);
    if (bad) return bad.replace('Nothing was saved', 'Nothing was written');
    try { writeFileSync(to, plain, { flag: 'wx', mode: 0o600 }); ownerOnly(to); } catch (err) {
      return `The opened copy could not be written to ${to} (${err.code === 'EEXIST' ? 'a file with that name is already there; give a new name' : err.code || 'the file could not be written'}). Nothing was written.`;
    }
    await core.recordAs(person(CONSOLE_ADMIN), 'data.backup-opened', null, null);
    return [`Opened. The data is in ${to}, which is NOT locked: anyone who gets that file can read it.`, 'The data Ospeli is running on now was not changed.', ...(keyCode ? [`Key code of this automatic copy: ${keyCode}. Compare it with the key code on the recovery paper.`] : []), ...(signed === false ? [NOT_SIGNED_WORDS] : []), `To run Ospeli on the opened copy: stop Ospeli, then start it with: --data ${to}`].join('\n');
  }
  // The app's locked export, opened here (#93, 4 Dec): for a site whose browsers cannot open it
  // (plain http, #92), or whose browser copy is gone. The export comes out unlocked into a NEW file
  // for Import on the Data page; the data Ospeli runs on is not touched. Like open backup, the
  // passphrase is used and forgotten, and nothing is written unless the seal holds.
  async function openExportFile(from, to, passphrase) {
    let plain;
    try {
      plain = await openLockedExport(readFileSync(from), passphrase);
    } catch (err) {
      if (err instanceof WrongPassphraseError) return 'Wrong passphrase. The file itself is whole. Nothing was written. To try again, type the open export line again.';
      if (err instanceof DamagedCopyError) return 'This file is damaged: it has changed since it was saved, or part of it is missing. It cannot be opened with any passphrase. Nothing was written. Try another copy.';
      if (err instanceof ServerCopyError) return `${from} is a locked copy made at this server window, not an export from the app. Nothing was written. To open it, type: open backup ${from} NEWFILE`;
      if (err instanceof NotLockedCopyError) return `${from} is not a locked export from the app. Nothing was written. (A plain export needs no passphrase: on the Data page, use Import and choose it.)`;
      return `${from} could not be read (${err.code || 'not readable'}). Nothing was written.`;
    }
    const bad = copyPlaceProblem(to);
    if (bad) return bad.replace('Nothing was saved', 'Nothing was written');
    try { writeFileSync(to, plain, { flag: 'wx', mode: 0o600 }); ownerOnly(to); } catch (err) {
      return `The opened export could not be written to ${to} (${err.code === 'EEXIST' ? 'a file with that name is already there; give a new name' : err.code || 'the file could not be written'}). Nothing was written.`;
    }
    await core.recordAs(person(CONSOLE_ADMIN), 'data.export-opened', null, null);
    return [`Opened. The export is in ${to}, which is NOT locked: anyone who gets that file can read it.`,
      'The data Ospeli is running on now was not changed.',
      `To bring it into the app: on the Data page, use Import and choose ${basename(to)}. Then delete ${basename(to)}.`].join('\n');
  }
  // `setup site` (ospeli/ospeli#397): the four answers of a phone's own setup (pilot pack P23) at the
  // server window: site names, opening hours, clinic list, long-wait limit. Checked and written by
  // core/own-setup.js, the same code as on the phone, so both hold the same setup. Nothing is
  // changed until the person types yes; then the example data is replaced, as on the phone.
  const OWN_ROLE = 'outpatient-manager'; // as on the phone: the role that plans clinics and sets the limit
  const clinicWords = (ids) => ids.map((id) => OWN_CLINICS.find((c) => c.id === id)?.name || id).join(', ');
  // #424: the long-wait prompt starts Off (#394), held as OWN_LIMIT_OFF (null); say Off, never null.
  const limitWords = (m) => (m === OWN_LIMIT_OFF ? 'Off' : `${m} min`);
  function ownAsk(step, d, heldName = '') {
    if (step === 'own-sites') return `1 of 4. What are your sites called? Up to ${OWN_MAX_SITES}, with commas between them. Press Enter for: ${d.sites.join(', ')}. (Type cancel to stop.)`;
    if (step === 'own-hours') return `2 of 4. Which days and hours are you open? For example: Mon-Fri 08:00-16:00. Press Enter for: ${ownHoursWords(d)}.`;
    if (step === 'own-clinics') return `3 of 4. Which clinics do you run?\n${OWN_CLINICS.map((c, i) => `  ${i + 1}  ${c.name}`).join('\n')}\nType numbers like 1,3 or the clinics' names, with commas between them. Press Enter for: ${clinicWords(d.clinics)}.`;
    if (step === 'own-limit') return `4 of 4. After how many minutes of waiting should staff check in with someone? Type a number from 5 to 240, or off for no reminder. Press Enter for ${limitWords(d.waitLimit)}.`;
    return [`Ready to set up ${ownName(d.sites)}:`, `  Sites: ${d.sites.join(', ')}`, `  Open: ${ownHoursWords(d)}`, `  Clinics: ${clinicWords(d.clinics)}`, `  Check in with someone waiting after: ${limitWords(d.waitLimit)}`,
      `This replaces everything on this server now (${heldName}): its records, its audit trail and the bots' access start again. Connected phones and laptops stay connected. To keep a copy first, type cancel, then: backup FILE`,
      'Type yes to set up, or anything else to stop.'].join('\n');
  }
  async function ownStep(w, text) {
    const d = w.answers;
    const order = ['own-sites', 'own-hours', 'own-clinics', 'own-limit', 'own-confirm'];
    const next = async () => { w.step = order[order.indexOf(w.step) + 1]; return ownAsk(w.step, d, w.step === 'own-confirm' ? (await siteHeld(core)).name : ''); };
    if (w.step === 'own-sites') {
      const sites = text === '' ? d.sites : text.split(',').map((x) => x.trim());
      const problem = ownProblem({ ...d, sites }, 'sites');
      if (problem) return `${problem} Type the names again, with commas between them, or type cancel.`;
      d.sites = sites; return next();
    }
    if (w.step === 'own-hours') {
      const h = text === '' ? { days: d.days, opens: d.opens, closes: d.closes } : parseHours(text);
      if (!h) return 'Type the days and the opening and closing times, for example: Mon-Fri 08:00-16:00. Or type cancel.';
      const problem = ownProblem({ ...d, ...h }, 'hours');
      if (problem) return `${problem} For example: Mon-Fri 08:00-16:00. Or type cancel.`;
      Object.assign(d, h); return next();
    }
    if (w.step === 'own-clinics') {
      const clinics = text === '' ? d.clinics : parseClinics(text);
      if (!clinics) return `Type numbers from 1 to ${OWN_CLINICS.length}, like 1,3, or the clinics' names. Or type cancel.`;
      const problem = ownProblem({ ...d, clinics }, 'clinics');
      if (problem) return `${problem} Type numbers like 1,3, or type cancel.`;
      d.clinics = clinics; return next();
    }
    if (w.step === 'own-limit') {
      const waitLimit = text === '' ? d.waitLimit : /^off$/i.test(text) ? OWN_LIMIT_OFF : Number(text.replace(/\s*(min|minutes?)$/i, ''));
      if (ownProblem({ ...d, waitLimit })) return `Type a number of minutes from 5 to 240, for example 45, or off for no reminder. Or press Enter for ${limitWords(d.waitLimit)}.`;
      d.waitLimit = waitLimit; return next();
    }
    wizard = null;
    if (!/^y(es)?$/i.test(text)) return 'Stopped. Nothing was changed.';
    return applyOwnSetup(d);
  }
  // #425: the site's own setup removes the made-up mark, and data not marked made-up never travels
  // over an unencrypted network link (#92). A window started with --plain-http on the network
  // refuses the word before any question, so nothing changes and paired devices keep made-up data.
  const plainOnNetwork = !secure && onNetwork;
  const PLAIN_SETUP_REFUSED = ['Ospeli cannot set up your own site in this window: it answers other computers over an unencrypted link (--plain-http), which is for made-up data only. Nothing was changed.',
    'Close this window and restart without --plain-http first, so the link uses this site\'s certificate. Then type: setup site'].join('\n');
  async function applyOwnSetup(answers) {
    if (plainOnNetwork) return PLAIN_SETUP_REFUSED;
    const a = ownAnswers(answers);
    const who = person(OWN_ROLE);
    await core.reset(OWN_ROLE);
    // The site's own clock: this computer's offset from UTC, as a phone uses its own.
    const offsetMinutes = -new Date(core.now()).getTimezoneOffset();
    const out = await writeOwnSetup(core, a, { offsetMinutes, run: (name, input) => runCommand(core, name, input, who) });
    await core.recordAs(who, 'setup.finished', null, { own: true, sites: a.sites.length, days: a.days, opens: a.opens, closes: a.closes, clinics: a.clinics, waitLimit: a.waitLimit, firstPage: 'clinics' });
    return [`${ownName(a.sites)} is set up: ${a.sites.length} ${a.sites.length === 1 ? 'site' : 'sites'}, ${out.sessions} clinic ${out.sessions === 1 ? 'session' : 'sessions'} planned for the next days, no example data.`,
      'Phones and laptops connected to this site show it the next time they look (a few seconds).',
      'To connect a phone for the front desk or a clinic, type: add device'].join('\n');
  }
  async function wizardStep(line) {
    const w = wizard; const text = line.trim();
    if (/^stop (agents|bots)$/i.test(text)) { wizard = null; return consoleLine('stop agents'); }
    if (/^(cancel|stop|quit)$/i.test(text)) { wizard = null; return 'Cancelled. Nothing was changed.'; }
    // A locked copy (#93). The passphrase is used and forgotten: it is never stored, recorded or
    // repeated back, and neither step writes anything until the last answer is in.
    if (w.step === 'lock-pass1') {
      const problem = passphraseProblem(text);
      if (problem) return `${problem} Type another, or type cancel.`;
      w.pass = text; w.step = 'lock-pass2';
      return '2 of 2. Type the same passphrase again.';
    }
    if (w.step === 'lock-pass2') {
      wizard = null;
      if (text !== w.pass) return 'The two did not match. Nothing was saved. To try again, type: locked backup FILE';
      return lockedBackup(w.to, w.pass);
    }
    if (w.step === 'auto-pass1') {
      const problem = passphraseProblem(text);
      if (problem) return `${problem} Type another, or type cancel.`;
      w.pass = text; w.step = 'auto-pass2';
      return '2 of 2. Type the same passphrase again.';
    }
    if (w.step === 'auto-pass2') {
      wizard = null;
      if (text !== w.pass) return 'The two did not match. Nothing was changed. To try again, type: auto backup FOLDER';
      return autoBackupOn(w.folder, w.pass);
    }
    if (w.step === 'open-pass') { wizard = null; return openBackup(w.from, w.to, text); }
    if (w.step === 'open-export-pass') { wizard = null; return openExportFile(w.from, w.to, text); }
    if (w.step.startsWith('own-')) return ownStep(w, text);
    if (w.step === 'device-label') {
      if (text && (!DEVICE_LABEL.test(text) || deviceLabelNamesPerson(text))) return 'Say where the device is or what it is for, not whose it is, for example front desk tablet (letters, digits, spaces, dots, dashes). Or press Enter to skip.';
      if (text && (await liveDevices()).some((d) => d.label.toLowerCase() === text.toLowerCase())) return `There is already a device called ${text}. Pick another label, or press Enter to skip.`;
      w.label = text; w.step = 'device-role';
      return `2 of 2. Which role will use it? It can see and do what that role can.\n${ROLES.map((r, i) => `  ${i + 1}  ${r.name}`).join('\n')}\nType a number.`;
    }
    if (w.step === 'device-role') {
      const r = ROLES[Number(text) - 1];
      if (!r) return `Type a number from 1 to ${ROLES.length}. Or type: cancel`;
      wizard = null;
      const out = await deviceCode({ label: w.label, role: r.id });
      return deviceText(out);
    }
    if (w.step === 'name') {
      if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,40}$/.test(text)) return 'Give the bot a short name that says what it does, for example night-helper (letters, digits, spaces, dots, dashes). Or type: cancel';
      if ((await agentList(core)).some((r) => agentKey(r.name) === agentKey(text))) return `There is already a bot called ${text}. Pick another name, or type cancel and then: remove agent ${text}`;
      w.name = text; w.step = 'role';
      return `2 of 4. Which role does it work for? It can read and suggest what that role can.\n${ROLES.map((r, i) => `  ${i + 1}  ${r.name}`).join('\n')}\nType a number.`;
    }
    if (w.step === 'role') {
      const r = ROLES[Number(text) - 1];
      if (!r) return `Type a number from 1 to ${ROLES.length}. Or type: cancel`;
      w.role = r.id; w.step = 'units'; w.wards = await wardsList();
      return `3 of 4. Which units may it see?\n${w.wards.map((x, i) => `  ${i + 1}  ${x.name}`).join('\n')}\nType numbers like 1,3 or the word all.`;
    }
    if (w.step === 'units') {
      const picks = /^all$/i.test(text) ? w.wards : text.split(/[ ,]+/).filter(Boolean).map((n) => w.wards[Number(n) - 1]);
      if (!picks.length || picks.some((p) => !p)) return `Type numbers from 1 to ${w.wards.length}, like 1,3, or the word all. Or type: cancel`;
      w.units = [...new Set(picks.map((p) => p.id))]; w.step = 'days';
      return `4 of 4. For how many days? Press Enter for 30 (${MAX_AGENT_DAYS} at most).`;
    }
    const days = text === '' ? 30 : Number(text);
    if (!Number.isInteger(days) || days < 1 || days > MAX_AGENT_DAYS) return `Type a number of days from 1 to ${MAX_AGENT_DAYS}, or press Enter for 30.`;
    wizard = null;
    return (await addAgent({ name: w.name, role: w.role, wards: w.units, days })).text;
  }

  async function consoleLine(line) {
    try {
      if (wizard) return await wizardStep(line);
      // "bot" and "agent" are the same word here.
      const text = line.trim().replace(/\s+/g, ' ').replace(/^(setup|stop|start|remove) bots?\b/i, (m0, v) => `${v} agent${/^(stop|start)$/i.test(v) ? 's' : ''}`).replace(/^bots$/i, 'agents');
      const low = text.toLowerCase();
      const bare = { accept: 'Type accept and the number, for example: accept 1', decline: 'Type decline and the number, for example: decline 1', 'new key': 'Type new key and the bot\'s name, for example: new key night-helper', 'remove agent': 'Type remove agent and the bot\'s name, for example: remove agent night-helper', 'remove device': 'Type remove device and its number on the list, for example: remove device 1. To see the list, type: devices', backup: 'Type backup and a file name, for example: backup ospeli-copy.db' }[low];
      if (bare) return bare;
      if (!text) return '';
      if (low === 'help' || low === '?') return HELP;
      if (low === 'status') return banner();
      if (low === 'setup site' || low === 'set up site' || low === 'setup clinic') {
        if (plainOnNetwork) return PLAIN_SETUP_REFUSED;
        wizard = { step: 'own-sites', answers: ownDefaults() }; return ownAsk('own-sites', wizard.answers); }
      if (low === 'certificate' || low === 'cert') return certificateText();
      if (low === 'setup agent' || low === 'setup') { wizard = { step: 'name' }; return '1 of 4. What is the bot called? A short name that says what it does, for example night-helper. (Type cancel to stop.)'; }
      if (low === 'stop agents' || low === 'stop') {
        await asPerson('ospeli_agents_stop_all', {});
        return 'All bots are shut out. No bot can read or suggest.\nTo let the listed bots in again, type: start agents';
      }
      if (low === 'start agents') {
        // Stopping switches every unit off. Starting again switches on the units a person already
        // gave to the bots still on the list, and nothing more.
        const now = Date.parse(core.now());
        const live = (await agentList(core)).filter((r) => Date.parse(r.until) > now);
        const units = [...new Set(live.flatMap((r) => r.wards))];
        await asPerson('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(units.map((w) => [w, true])) });
        return live.length ? `Bots are let in again: ${live.length} on the list, on the units they were given. To see them, type: agents` : 'Bots may come in, but none is on the list yet. Type: setup agent';
      }
      if (low === 'agents') {
        const out = await asPerson('ospeli_agents_list', {});
        const ks = await keys();
        if (!out.agents.length) return `No bots on the list. Bots and scripts: ${out.allowed ? 'ON' : 'OFF'}.\nTo let one in, type: setup agent`;
        return [`Bots and scripts: ${out.allowed ? 'ON' : 'OFF'}.`, ...out.agents.map((a) => {
          const k = ks.find((x) => x.agent === agentKey(a.name) && !x.revokedAt && x.agentAddedAt === a.addedAt);
          return `  ${a.name} · ${a.roleName} · ${a.wards.length} unit${a.wards.length === 1 ? '' : 's'} · ${a.ended ? 'ENDED' : `until ${a.until.slice(0, 10)}`} · ${k ? `key ${k.id}…` : 'no key (type: new key ' + a.name + ')'}`;
        }), out.allowed ? 'To shut every bot out now, type: stop agents' : 'To let them in again, type: start agents'].join('\n');
      }
      let m;
      if (low === 'add device' || low === 'add a device') { wizard = { step: 'device-label' }; return '1 of 2. Where is this device, or what is it for? For example: front desk tablet. (Press Enter to skip. Type cancel to stop.)'; }
      if (low === 'devices') {
        const all = await liveDevices();
        if (!all.length) return 'No phone or laptop is connected. To connect one, type: add device';
        return ['Connected devices:', ...all.map((d, i) => `  ${i + 1}  ${d.label} · ${roleById(d.role)?.name || d.role} · last used ${ago(d.lastSeenAt)}`), 'To disconnect one, type: remove device NUMBER'].join('\n');
      }
      if ((m = /^remove device (.+)$/i.exec(text))) {
        const d = await removeDevice(m[1]);
        return `"${d.label}" is disconnected. It will ask for a new code.`;
      }
      if ((m = /^new key (.+)$/i.exec(text))) {
        const { key, agent } = await issueKey(m[1]);
        return `New key for "${agent.name}". The old one no longer works. Copy it now; it cannot be shown again:\n  ${key}`;
      }
      if ((m = /^remove agent (.+)$/i.exec(text))) {
        const out = await asPerson('ospeli_agents_remove', { name: m[1] });
        await revokeKeys(out.name);
        return `"${out.name}" is off the list and its key no longer works.`;
      }
      if (low === 'proposals') {
        const out = await asPerson('ospeli_proposals_list', { status: 'pending', limit: 20 });
        if (!out.total) return 'Nothing is waiting for a person.';
        return [`${out.total} waiting for a person${out.truncated ? ' (first 20 shown)' : ''}:`, ...out.proposals.map((p) => `  ${propNumber(p.id)}  ${p.agent} (for ${roleById(p.role)?.name}) asks: ${commandByName(p.command)?.summary.split('. ')[0] || p.command}\n     ${JSON.stringify(p.input)} · ${ago(p.at)}${p.agentOnList ? '' : ' · this bot is no longer on the list'}\n     ${[proposalWhy(p).why, proposalWhy(p).from].filter(Boolean).join(' · ')}`),
          'Nothing changes until you say so. Type: accept NUMBER  or  decline NUMBER  or  decline all NAME'].join('\n');
      }
      // Issue #72: one line clears everything one bot has waiting (a confused bot can ask for a lot).
      if ((m = /^decline all (.+)$/i.exec(text))) {
        const name = m[1].trim().toLowerCase();
        const theirs = (await core.proposals()).filter((x) => x.status === 'pending' && x.agent.toLowerCase() === name);
        if (!theirs.length) return `Nothing from "${m[1].trim().slice(0, 40)}" is waiting. To see what is waiting, type: proposals`;
        for (const x of theirs) await asPerson('ospeli_proposals_decline', { id: x.id, reason: DECLINE_REASONS[0] }, x.role);
        return `${theirs.length} ${theirs.length === 1 ? 'proposal' : 'proposals'} from "${theirs[0].agent}" ${theirs.length === 1 ? 'was' : 'were'} declined (${DECLINE_REASONS[0]}). Nothing was changed.`;
      }
      if ((m = /^(accept|decline) #?(\d+)(?: (\d))?$/i.exec(text))) {
        const id = propId(m[2]);
        const p = (await core.proposals()).find((x) => x.id === id);
        if (!p) return `There is no proposal ${m[2]}. To see what is waiting, type: proposals`;
        // Recorded under the role the bot works for: a person at this console acting in that role.
        if (m[1].toLowerCase() === 'accept') {
          const out = await asPerson('ospeli_proposals_accept', { id }, p.role);
          return out.status === 'accepted' ? `Done. Proposal ${m[2]} was accepted and the change is made.` : `Proposal ${m[2]} could not be done any more: ${out.message} Nothing was changed.`;
        }
        const reason = DECLINE_REASONS[m[3] ? Number(m[3]) - 1 : 0];
        if (!reason) return `Reason numbers: ${DECLINE_REASONS.map((r, i) => `${i + 1} ${r}`).join(', ')}. For example: decline ${m[2]} 1`;
        await asPerson('ospeli_proposals_decline', { id, reason }, p.role);
        return `Proposal ${m[2]} was declined (${reason}). Nothing was changed.`;
      }
      if (low === 'audit') {
        const log = await core.auditLog();
        const check = await core.auditCheck();
        const who = (e) => (e.actorType === 'agent' ? `agent ${e.agent}${e.via === 'api' ? ' (over the API)' : ''}` : e.actorType === 'system' ? 'system' : `person, ${roleById(e.actorRole)?.name || e.actorRole}${e.via === 'console' ? ' (at this console)' : e.via === 'app' ? ` (on ${e.device})` : ''}`);
        return [check.ok ? auditLine(check) : brokenLine(check),
          ...log.slice(-8).map((e) => `  ${e.seq}  ${e.at.slice(0, 16).replace('T', ' ')}  ${who(e)}  ${e.action}${e.detail?.command ? ` ${e.detail.command}` : ''}`),
          ...(check.ok && log.length ? [`Mark for the trail as it is now: ${markOf(log[log.length - 1])}`,
            'Write the mark down or send it somewhere off this computer; Ospeli keeps no copy. To see later whether those entries are still the same, type: audit check and the mark'] : [])].join('\n');
      }
      // A person says the warning about a removed or changed trail has been looked into. It is
      // recorded in the trail as their step, and only then does Ospeli stop repeating it.
      if (low === 'audit seen') {
        if (!found) return 'There is no warning about removed or changed audit entries to mark as seen.';
        const was = found;
        await core.recordAs(person(CONSOLE_ADMIN), 'audit.warning-seen', null, { kind: was.kind, mark: was.mark, found: was.on });
        found = null; trailHead = null; saveHead();
        return `Recorded: a person at this window has seen the warning that the audit trail was ${was.kind === 'shorter' ? 'cut short' : 'changed'} (found ${was.on.slice(0, 10)}). Ospeli will not repeat it at the next start. The entry stays in the trail.`;
      }
      if ((m = MARK_SHAPE.exec(text))) return checkMark(Number(m[1]), m[2].replace(/[ -]/g, '').toLowerCase());
      if (/^audit\b/i.test(text)) return 'Type audit to check the trail and see its mark. To check a mark you wrote down, type audit check and the mark, for example: audit check 412 3fa9-c01d-77be-0a1b-22cd';
      if (low === 'auto backup off') return autoBackupOff();
      if (low === 'auto backup' || low === 'auto backup status') return [...autoLines(), ...(auto ? ['To stop it, type: auto backup off'] : [])].join('\n');
      if ((m = /^auto backup (.+)$/i.exec(text))) {
        const folder = resolve(m[1]);
        const bad = autoFolderProblem(folder);
        if (bad) return `${bad} Nothing was changed.`;
        wizard = { step: 'auto-pass1', folder };
        return ['1 of 2. Choose a passphrase for the automatic copies: at least 12 characters; four or five unrelated words work well.',
          'Every automatic copy opens with it, and only with it. It shows on this screen as you type, so check nobody is watching. Ospeli does not keep it.',
          'If it is lost, the copies cannot be opened by anyone. (Type cancel to stop.)'].join('\n');
      }
      if ((m = /^locked backup (.+)$/i.exec(text))) {
        const to = resolve(m[1]);
        const bad = copyPlaceProblem(to);
        if (bad) return bad;
        wizard = { step: 'lock-pass1', to };
        return ['1 of 2. Choose a passphrase for this copy: at least 12 characters; four or five unrelated words work well.', 'It shows on this screen as you type, so check nobody is watching. It is not stored anywhere.', 'If it is lost, the copy cannot be opened by anyone. (Type cancel to stop.)'].join('\n');
      }
      if ((m = /^open backup (\S+) (\S+)$/i.exec(text))) {
        const from = resolve(m[1]); const to = resolve(m[2]);
        if (!existsSync(from)) return `There is no file ${from}. Nothing was written.`;
        const bad = copyPlaceProblem(to);
        if (bad) return bad.replace('Nothing was saved', 'Nothing was written');
        wizard = { step: 'open-pass', from, to };
        return 'Type the passphrase for this copy. (Type cancel to stop.)';
      }
      if ((m = /^open export (\S+) (\S+)$/i.exec(text))) {
        const from = resolve(m[1]); const to = resolve(m[2]);
        if (!existsSync(from)) return `There is no file ${from}. Nothing was written.`;
        const bad = copyPlaceProblem(to);
        if (bad) return bad.replace('Nothing was saved', 'Nothing was written');
        wizard = { step: 'open-export-pass', from, to };
        return 'Type the passphrase for this export. (Type cancel to stop.)';
      }
      if (/^open export\b/i.test(text)) return 'Type open export, the locked export from the app, and a new file name, for example: open export ospeli-export.locked opened-export.json (file names without spaces)';
      if (/^(locked backup|open backup)\b/i.test(text)) return 'Type locked backup and a file name, for example: locked backup ospeli-copy.locked\nTo open one: open backup ospeli-copy.locked opened.db (file names without spaces)';
      if ((m = /^backup (.+)$/i.exec(text))) {
        const to = resolve(m[1]);
        const bad = copyPlaceProblem(to);
        if (bad) return bad;
        // The reason is given in Ospeli's words, never the storage engine's own.
        let mark = null;
        const check = await core.auditCheck();
        try { mark = copyMark(await core.auditLog(), check); adapter.backupTo(to); ownerOnly(to); } catch (err) { return `The copy could not be saved to ${to} (${err.code === 'EEXIST' ? 'a file with that name is already there; give a new name' : err.code === 'EACCES' || err.code === 'EPERM' ? 'this account may not write there' : 'the file could not be written'}). Nothing was saved.`; }
        await core.recordAs(person(CONSOLE_ADMIN), 'data.backup', null, null);
        return `Saved a copy of all data to ${to}. To use it later, start Ospeli with: --data ${to}\nThis copy is not locked: anyone who gets the file can read it. For a copy that needs a passphrase, type: locked backup FILE${mark === null ? '' : `\n${copyMarkLines(mark, to).join('\n')}`}`;
      }
      return `"${text.slice(0, 40)}" is not a word Ospeli knows. Type: help`;
    } catch (err) {
      wizard = null;
      if (err instanceof CommandError) return `That did not work: ${err.message}\nNothing was changed. For the list of words, type: help`;
      throw err;
    }
  }

  // ---- the automatic daily backup (ospeli/ospeli#372) ----
  // Turned on once at this window (`auto backup FOLDER`, a passphrase typed twice); from then on the
  // server checks every hour and, when the newest automatic copy in FOLDER is a day old or there is
  // none, writes a new locked copy there with nobody typing, then keeps the newest AUTO_KEEP and
  // deletes older automatic copies (only files with the automatic copies' own name). The setting and
  // the key that locks (not the one that opens: locked-copy.mjs says how) are kept beside the data
  // file in FILE.auto-backup, so it carries on after a restart.
  const autoFile = `${resolve(file)}.auto-backup`;
  const readAuto = () => {
    try {
      const a = JSON.parse(readFileSync(autoFile, 'utf8'));
      return a?.format === AUTO_FORMAT && typeof a.folder === 'string' && typeof a.publicKey === 'string' && typeof a.lockedKey === 'string' ? a : null;
    } catch { return null; }
  };
  let auto = readAuto();
  // The setting can be lost without anyone deciding it: the file damaged, or removed. Read as "never
  // on", that was silent: status said OFF and no copies were made from then on (security read, 10 Dec).
  // The audit trail knows a person turned it on; when it says so and there is no setting to read (or
  // one that cannot be read), every start, the banner and status say that no copies are being made,
  // until a person turns it on again or types `auto backup off`.
  let autoLost = false;
  if (!auto) {
    const lastWord = (await core.auditLog()).filter((e) => e.action === 'data.auto-backup-on' || e.action === 'data.auto-backup-off').at(-1);
    autoLost = existsSync(autoFile) || lastWord?.action === 'data.auto-backup-on';
  }
  const AUTO_LOST_WORDS = `Warning: automatic backup was turned on at this site, but its setting beside the data file (${autoFile}) is missing or cannot be read, so NO automatic copies are being made. The copies already made are untouched and open with their passphrase as before. To have copies made again, type: auto backup FOLDER (it asks for a passphrase again). If it is meant to be off, type: auto backup off`;
  let autoLastAt = null; // when this run last saved one, in case the folder cannot be listed
  let autoFailed = null; // why the last try failed, until one works
  let autoBusy = false;
  const autoNames = (folder) => { try { return readdirSync(folder).filter((n) => AUTO_NAME.test(n)).sort(); } catch { return []; } };
  const autoNameAt = (ms) => `ospeli-auto-${new Date(ms).toISOString().slice(0, 19).replace(/:/g, '-')}Z.locked`;
  const autoAtOf = (name) => { const x = AUTO_NAME.exec(name); return Date.parse(`${x[1]}T${x[2]}:${x[3]}:${x[4]}Z`); };
  const autoLast = () => {
    const names = auto ? autoNames(auto.folder) : [];
    const listed = names.length ? autoAtOf(names[names.length - 1]) : null;
    return listed === null ? autoLastAt : autoLastAt === null ? listed : Math.max(listed, autoLastAt);
  };
  const utc = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  backupState.now = () => {
    if (!auto) return { auto: autoLost ? 'lost' : 'off' };
    const last = autoLast();
    return { auto: 'on', lastAt: last === null ? null : new Date(last).toISOString(), failing: !!autoFailed };
  };
  function autoLines() {
    if (!auto && autoLost) return [AUTO_LOST_WORDS];
    if (!auto) return ['Automatic backup: OFF. A copy is made only when someone types backup. To have a locked copy made every day with nobody typing (a passphrase is asked once), type: auto backup FOLDER'];
    const last = autoLast();
    return [`Automatic backup: ON, a locked copy every day into ${auto.folder}, the newest ${AUTO_KEEP} kept.`,
      `Key code: ${autoKeyCode(auto.publicKey)}. It should match the recovery paper; if it changed and nobody typed auto backup, someone changed the setting beside the data file.`,
      last === null ? 'Last automatic backup: none yet. Next: within the hour.' : `Last automatic backup: ${utc(last)}. Next: about ${utc(last + AUTO_EVERY)}.`,
      // A setting made before copies were signed (#458): its copies open, but opening one does not prove
      // this site wrote it. Turning it on again makes a new key with a signing half.
      ...(typeof auto.signKey === 'string' ? [] : [`Note: these automatic copies are not signed, so opening one does not prove this site's Ospeli wrote it. To have signed copies, type: auto backup ${auto.folder} (it asks for the passphrase again).`]),
      ...(autoFailed ? [`Warning: the last automatic backup could not be made (${autoFailed}). Ospeli tries again every hour. Check that ${auto.folder} is there (a USB stick plugged in).`] : [])];
  }
  function autoFolderProblem(folder) {
    let st;
    try { st = statSync(folder); } catch { return `There is no folder ${folder}. Make it first, or plug in the USB stick.`; }
    if (!st.isDirectory()) return `${folder} is a file, not a folder.`;
    let served;
    try { served = realpathSync(webRoot); } catch { served = resolve(webRoot); }
    const real = realpathSync(folder);
    if (real === served || real.startsWith(served + sep)) return 'That folder holds the files Ospeli gives to every browser that asks, so copies saved there could be read by anyone on the network. Give a place outside it.';
    return null;
  }
  // Make one automatic copy now. Returns the words for the window; tells the window either way.
  async function autoBackupNow() {
    if (!auto || autoBusy) return null;
    autoBusy = true;
    const now = clock().getTime();
    const to = join(auto.folder, autoNameAt(now));
    const tmp = `${to}.${randomBytes(6).toString('hex')}.part`;
    let mark = null;
    try {
      const bad = autoFolderProblem(auto.folder) || copyPlaceProblem(to);
      if (bad) throw Object.assign(new Error(bad), { words: bad.replace(/ Nothing was saved\..*$/, '').replace(/\.$/, '') });
      const check = await core.auditCheck();
      mark = copyMark(await core.auditLog(), check); adapter.backupTo(tmp); ownerOnly(tmp); // one turn: see copyMark
      if (statSync(tmp).size > MAX_COPY_BYTES) throw Object.assign(new Error('too large'), { words: 'the data file is too large for a locked copy in this version; use backup FILE' });
      saveToKey(readFileSync(tmp), to, auto, { made: new Date(now).toISOString() });
      ownerOnly(to);
    } catch (err) {
      const why = err.words || (err.code === 'EEXIST' ? 'a file with that name is already there' : err.code === 'EACCES' || err.code === 'EPERM' ? 'this account may not write there' : err.code === 'check-failed' ? 'the copy did not pass its check, so it was removed' : err.code || 'the file could not be written');
      if (autoFailed !== why) notify(`Automatic backup failed: ${why}. Nothing was saved. Ospeli tries again every hour.`);
      autoFailed = why;
      return `The automatic copy could not be made (${why}). Nothing was saved.`;
    } finally {
      try { unlinkSync(tmp); } catch { /* it was never made */ }
      autoBusy = false;
    }
    autoFailed = null; autoLastAt = now;
    const names = autoNames(auto.folder);
    for (const old of names.slice(0, Math.max(0, names.length - AUTO_KEEP))) { try { unlinkSync(join(auto.folder, old)); } catch { /* left; tried again next time */ } }
    await core.recordAs({ type: 'system', role: 'system', via: 'server' }, 'data.backup', null, { locked: true, checked: true, automatic: true });
    const said = [`Automatic backup saved: ${to}`, ...(mark ? [`Mark for the audit trail in this copy: ${mark}`] : [])].join('\n');
    notify(said);
    return said;
  }
  async function autoTick() {
    if (!auto) return;
    const last = autoLast();
    if (last === null || clock().getTime() - last >= AUTO_EVERY) await autoBackupNow();
  }
  async function autoBackupOn(folder, passphrase) {
    const bad = autoFolderProblem(folder);
    if (bad) return `${bad} Nothing was changed.`;
    let key;
    try { key = makeAutoKey(passphrase); } catch { return 'The key for the automatic copies could not be made. Nothing was changed.'; }
    const next = { format: AUTO_FORMAT, folder, ...key, made: core.now() };
    try { writeFileSync(autoFile, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 }); ownerOnly(autoFile); } catch (err) {
      return `The setting could not be saved beside the data file (${autoFile}: ${err.code || 'the file could not be written'}). Nothing was changed.`;
    }
    auto = next; autoFailed = null; autoLastAt = null; autoLost = false;
    await core.recordAs(person(CONSOLE_ADMIN), 'data.auto-backup-on', null, { keep: AUTO_KEEP });
    const first = await autoBackupNow();
    return [
      `Automatic backup is on. A locked copy of all data goes into ${folder} every day, with nobody typing, and the newest ${AUTO_KEEP} are kept.`,
      first && /^Automatic backup saved/.test(first) ? `First copy: ${first.replace(/^Automatic backup saved: /, '')}` : `The first copy could not be made yet: ${first}`,
      'Every copy opens with the passphrase you typed, and only with it: not without it, not by Ospeli. There is no reset. Ospeli does not keep it.',
      'Write the passphrase on paper now, with "Ospeli automatic backups" and today\'s date, and keep the paper locked away, apart from the copies.',
      `Write this key code on the same paper: ${autoKeyCode(next.publicKey)}. Every automatic copy and status show it; restore.mjs shows the code of the copy it opens.`,
      `For a copy that survives this computer, the folder should be on a USB stick or another disk that stays plugged in. To put a copy back: node tools/ospeli-server/restore.mjs COPY FOLDER`,
      'To see the last and next copy, type: status. To stop it, type: auto backup off',
    ].join('\n');
  }
  async function autoBackupOff() {
    if (!auto && autoLost) {
      // A person says it is meant to be off: their step is recorded and the warning stops.
      try { unlinkSync(autoFile); } catch (err) { if (err.code !== 'ENOENT') return `The damaged setting beside the data file could not be removed (${err.code}). Nothing was changed.`; }
      autoLost = false;
      await core.recordAs(person(CONSOLE_ADMIN), 'data.auto-backup-off', null, { settingLost: true });
      return 'Automatic backup is off. The copies already made stay where they are. A copy is now made only when someone types backup.';
    }
    if (!auto) return 'Automatic backup is already off. To turn it on, type: auto backup FOLDER';
    const folder = auto.folder;
    try { unlinkSync(autoFile); } catch (err) { if (err.code !== 'ENOENT') return `The setting beside the data file could not be removed (${err.code}). Automatic backup is still on.`; }
    auto = null; autoFailed = null;
    await core.recordAs(person(CONSOLE_ADMIN), 'data.auto-backup-off', null, null);
    return `Automatic backup is off. The copies already made stay in ${folder}. A copy is now made only when someone types backup.`;
  }
  if (autoLost) notify(AUTO_LOST_WORDS);
  // A check now (a copy that fell due while Ospeli was off is made at once), then every hour.
  await autoTick().catch((err) => process.stderr.write(`ospeli-server: ${err?.stack || err}\n`));
  const autoTimer = timers.setInterval(() => autoTick().catch((err) => process.stderr.write(`ospeli-server: ${err?.stack || err}\n`)), AUTO_CHECK);
  autoTimer?.unref?.();

  return {
    core, url, shareUrl, port: actualPort, file,
    banner, consoleLine, secretNext, addAgent, issueKey, openapi, deviceCode, appUrl,
    trustUrl, certificate: ownCert ? { name: tls.name, fingerprint: tls.fingerprint, validTo: tls.validTo, made: tls.made } : null,
    flushReads,
    async close() {
      clearInterval(rollTimer);
      timers.clearInterval(autoTimer);
      if (trust) await trust.close();
      await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
      // Reads still counted in an open interval are written before the file is closed.
      await flushReads({ all: true });
      await core.queue;
      await adapter.close();
    },
  };
}
