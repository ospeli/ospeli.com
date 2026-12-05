// Health records and information (area C5): pure functions. Derive where each paper folder is and
// the requests for folders from the event log, work out each count and measure, and run the guide
// rules. No screen code, no storage, no clock: `now` is passed in.
//
// Operations only: where a folder is, and requests for it. Nothing about what is inside a folder.
// A folder is its own Ospeli-made code ("fo-00012", shown "Folder F12"): never a hospital record
// number, never joined to a patient code. Every event records the role that acted, never a person.
// Counts are of folders and requests, never of clerks.

import { median, MIN, DAY } from '../../core/kit.js';

export const LIBRARY = 'dept-records';
export const GUIDE_SUBJECT = 'records-guide';
export const FOLDER_PATTERN = '^fo-[0-9]{5}$';
export const REQUEST_PATTERN = '^rq-[0-9]{5}$';
const FOLDER_RE = new RegExp(FOLDER_PATTERN);
const REQUEST_RE = new RegExp(REQUEST_PATTERN);
export const isFolder = (x) => typeof x === 'string' && FOLDER_RE.test(x);
export const isRequest = (x) => typeof x === 'string' && REQUEST_RE.test(x);
export const folderLabel = (id) => `Folder F${Number(String(id).slice(3))}`;
export const requestLabel = (id) => `Request R${Number(String(id).slice(3))}`;
export const folderId = (n) => `fo-${String(n).padStart(5, '0')}`;
export const requestId = (n) => `rq-${String(n).padStart(5, '0')}`;

// The three moves a clerk records, in the words on the buttons.
export const STEPS = { sent: 'Sent to', back: 'Back in library: to file', filed: 'Filed on shelf' };
// Where a folder stands now.
export const STATES = { filed: 'On the shelf', 'to-file': 'Back in library, to file', out: 'Out of the library', missing: 'Cannot find' };
// Why a request was cancelled: a pick list.
export const CANCEL_REASONS = { 'not-needed': 'No longer needed', 'asked-twice': 'Asked for twice', 'wrong-folder': 'Wrong folder asked for', other: 'Other' };

// Example settings, not standards. A site sets its own.
export const UNDO_MINUTES = 10;
export const SAME_MOVE_MINUTES = 2; // the same move again within this many minutes is a double tap: saved once
export const MISSING_DAYS = 2; // guide rule 1
export const WAIT_MINUTES = 60; // guide rule 2

export const UNDOABLE = {
  'records.folder-moved': 'ospeli_records_folder_move',
  'records.folder-missing': 'ospeli_records_folder_missing',
  'records.folder-found': 'ospeli_records_folder_missing',
};
export const MOVE_TYPES = Object.keys(UNDOABLE);
export const READ_TYPES = ['records.folder-registered', ...MOVE_TYPES, 'records.request-made', 'records.request-cancelled', 'records.undone', 'records.guide-set'];

export const GUIDE_RULES = [
  { id: 'missing-search', words: `A folder marked "cannot find" for more than ${MISSING_DAYS} days: search the last three places it was recorded.`,
    basis: `Example setting, not a standard: ${MISSING_DAYS} days. A rule that suggests; a person decides where to look.` },
  { id: 'long-wait', words: `A request waiting more than ${WAIT_MINUTES} minutes is shown first to the records manager.`,
    basis: `Example setting, not a standard: ${WAIT_MINUTES} minutes. A rule that suggests; a person decides what to do.` },
];

const ms = (iso) => Date.parse(iso);

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'records.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// Replay the log. Returns { folders: Map(id -> folder), requests: Map(id -> request), undone: Set(seq) }.
// A folder: { id, place, state: filed|to-file|out|missing, since, missingSince, moves: [{ seq, at, type, step, from, to, actorRole }] }.
// A request: { id, folder, to, neededBy, madeAt, state: waiting|delivered|cancelled, deliveredAt, deliveredBy (seq), cancelledAt, reason }.
// A request is delivered by the move that sends its folder to the place that asked (or "found" there).
// Events that do not fit the record (an unknown folder, a step from the wrong state) are left out.
export function deriveRecords(events) {
  const undone = new Set();
  for (const e of events) if (e.type === 'records.undone' && Number.isInteger(e.data?.seq)) undone.add(e.data.seq);
  const folders = new Map();
  const requests = new Map();
  const deliver = (folder, to, at, seq) => {
    for (const r of requests.values()) if (r.state === 'waiting' && r.folder === folder && r.to === to) Object.assign(r, { state: 'delivered', deliveredAt: at, deliveredBy: seq });
  };
  for (const e of events) {
    if (e.seq != null && undone.has(e.seq)) continue;
    const d = e.data || {};
    const f = folders.get(d.folder);
    switch (e.type) {
      case 'records.folder-registered':
        if (isFolder(d.folder) && !folders.has(d.folder)) {
          folders.set(d.folder, { id: d.folder, place: typeof d.home === 'string' ? d.home : LIBRARY, state: 'filed', since: e.at, missingSince: null, moves: [] });
        }
        break;
      case 'records.folder-moved': {
        if (!f || f.state === 'missing' || typeof d.to !== 'string') break;
        if (d.step === 'sent' && d.to !== LIBRARY) Object.assign(f, { place: d.to, state: 'out', since: e.at });
        else if (d.step === 'back' && f.state === 'out') Object.assign(f, { place: LIBRARY, state: 'to-file', since: e.at });
        else if (d.step === 'filed' && f.state === 'to-file') Object.assign(f, { place: LIBRARY, state: 'filed', since: e.at });
        else break;
        f.moves.push({ seq: e.seq ?? null, at: e.at, type: e.type, step: d.step, from: d.from ?? null, to: d.to, actorRole: e.actorRole });
        if (d.step === 'sent') deliver(f.id, d.to, e.at, e.seq ?? null);
        break;
      }
      case 'records.folder-missing':
        if (!f || f.state === 'missing') break;
        Object.assign(f, { state: 'missing', missingSince: e.at });
        f.moves.push({ seq: e.seq ?? null, at: e.at, type: e.type, step: 'missing', from: f.place, to: null, actorRole: e.actorRole });
        break;
      case 'records.folder-found':
        if (!f || f.state !== 'missing' || typeof d.to !== 'string') break;
        Object.assign(f, { place: d.to, state: d.to === LIBRARY ? 'to-file' : 'out', since: e.at, missingSince: null });
        f.moves.push({ seq: e.seq ?? null, at: e.at, type: e.type, step: 'found', from: null, to: d.to, actorRole: e.actorRole });
        if (d.to !== LIBRARY) deliver(f.id, d.to, e.at, e.seq ?? null);
        break;
      case 'records.request-made':
        if (isRequest(e.subject) && !requests.has(e.subject) && isFolder(d.folder) && typeof d.to === 'string') {
          requests.set(e.subject, { id: e.subject, folder: d.folder, to: d.to, neededBy: d.neededBy ?? null, madeAt: e.at, state: 'waiting', deliveredAt: null, deliveredBy: null, cancelledAt: null, reason: null });
        }
        break;
      case 'records.request-cancelled': {
        const r = requests.get(e.subject);
        if (r && r.state === 'waiting') Object.assign(r, { state: 'cancelled', cancelledAt: e.at, reason: d.reason ?? null });
        break;
      }
      default:
    }
  }
  return { folders, requests, undone };
}

// The last places a folder was recorded at, newest first, without repeats (for "Cannot find").
export function lastPlaces(folder, n = 3) {
  const out = [];
  const add = (p) => { if (typeof p === 'string' && !out.includes(p)) out.push(p); };
  add(folder.place);
  for (const m of [...folder.moves].reverse()) { add(m.to); add(m.from); }
  add(LIBRARY);
  return out.slice(0, n);
}

// The same move again within SAME_MOVE_MINUTES (a double tap, or two tabs): the move it repeats, or null.
export function sameRecent(folder, { type, step = null, to = null }, now) {
  const m = folder?.moves[folder.moves.length - 1];
  if (!m || m.type !== type) return null;
  if (step && m.step !== step) return null;
  if (to && m.to !== to) return null;
  return ms(now) - ms(m.at) <= SAME_MOVE_MINUTES * MIN ? m : null;
}

// The step a role may undo on a folder now: its latest move, saved by the same role within UNDO_MINUTES.
export function undoFor(folder, role, now) {
  const m = folder?.moves[folder.moves.length - 1];
  if (!m || m.seq == null || m.actorRole !== role) return null;
  return ms(now) - ms(m.at) <= UNDO_MINUTES * MIN ? m : null;
}

// Requests waiting now, oldest first, with their wait in minutes.
export function waitingRequests(requests, now) {
  return [...requests.values()].filter((r) => r.state === 'waiting')
    .map((r) => ({ ...r, waitMinutes: Math.max(0, Math.round((ms(now) - ms(r.madeAt)) / MIN)) }))
    .sort((a, b) => ms(a.madeAt) - ms(b.madeAt) || (a.id < b.id ? -1 : 1));
}

// The four counts on the manager's first screen. Each is a count of folders or requests, never of people.
//   waiting  requests asked for and not yet delivered or cancelled; oldest = longest wait in minutes.
//   out      folders whose last place is outside the library; oldest = whole days since they left (or were found there).
//   backlog  folders back in the library and not yet filed; oldest = minutes since they came back.
//   missing  folders marked "cannot find" and not found; oldest = whole days since marked.
export const COUNTS = [
  { id: 'waiting', name: 'Requests waiting', unit: 'requests', definition: 'Requests for a folder asked for and not yet delivered to the place that asked, and not cancelled. Oldest: the longest wait now.', source: 'local definition' },
  { id: 'out', name: 'Folders out longest', unit: 'folders', definition: 'Folders whose last recorded place is outside the library. Oldest: whole days since the folder was sent there (or found there).', source: 'local definition' },
  { id: 'backlog', name: 'Filing backlog', unit: 'folders', definition: 'Folders recorded back in the library and not yet filed on the shelf. Oldest: the longest time since one came back.', source: 'local definition' },
  { id: 'missing', name: 'Folders missing', unit: 'folders', definition: 'Folders marked "cannot find" and not yet found. Oldest: whole days since it was marked.', source: 'local definition' },
];
export function countsAt(state, now) {
  const t = ms(now);
  const list = (st) => [...state.folders.values()].filter((f) => f.state === st);
  const oldestBy = (xs, at) => xs.reduce((o, x) => (!o || ms(at(x)) < ms(at(o)) ? x : o), null);
  const waiting = waitingRequests(state.requests, now);
  const out = list('out'); const backlog = list('to-file'); const missing = list('missing');
  const oOut = oldestBy(out, (f) => f.since); const oBack = oldestBy(backlog, (f) => f.since); const oMiss = oldestBy(missing, (f) => f.missingSince);
  return {
    waiting: { count: waiting.length, oldest: waiting[0] ? { id: waiting[0].id, folder: waiting[0].folder, minutes: waiting[0].waitMinutes } : null },
    out: { count: out.length, oldest: oOut ? { id: oOut.id, days: Math.floor((t - ms(oOut.since)) / DAY) } : null },
    backlog: { count: backlog.length, oldest: oBack ? { id: oBack.id, minutes: Math.round((t - ms(oBack.since)) / MIN) } : null },
    missing: { count: missing.length, oldest: oMiss ? { id: oMiss.id, days: Math.floor((t - ms(oMiss.missingSince)) / DAY) } : null },
  };
}

// The 90th percentile by the nearest-rank method: the value at rank ceil(0.9 n) of the sorted list.
export function p90(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.ceil(0.9 * s.length) - 1];
}

// KPI: Record retrieval time (spec C5). Minutes between the request being made and the folder being sent to (or
// found at) the place that asked, for requests delivered in [since, until): median, p90 and n.
// Cancelled requests are left out. Requests still waiting at `until` are counted beside it (open).
export const KPIS = [
  { id: 'records-retrieval-time', name: 'Record retrieval time', unit: 'minutes',
    definition: 'Minutes from a request for a folder being made to the folder being sent to the place that asked (or found there), for requests delivered in the period: the median, with the 90th percentile (nearest rank) and how many. Requests still waiting are counted beside it, not in it.',
    counts: 'Requests delivered in the period.', outOf: 'Requests delivered in the period.', leavesOut: 'Cancelled requests. Requests still waiting (their number is shown beside it).',
    source: 'local definition (the area spec: "Record requested and delivered: gives retrieval time"; editable default, no published standard found)', target: null, targetText: 'No target set: track the trend.' },
];
export function retrievalTime(events, { since, until }) {
  const state = deriveRecords(events.filter((e) => e.at < until));
  const mins = [];
  let open = 0;
  for (const r of state.requests.values()) {
    if (r.state === 'waiting') open += 1;
    if (r.state === 'delivered' && r.deliveredAt >= since && r.deliveredAt < until) mins.push((ms(r.deliveredAt) - ms(r.madeAt)) / MIN);
  }
  const round = (x) => (x == null ? null : Math.round(x * 10) / 10);
  return { value: round(median(mins)), p90: round(p90(mins)), n: mins.length, open };
}

// Guide rule 1: folders marked "cannot find" for more than MISSING_DAYS days, with the last three places to search.
export function ruleMissingSearch(state, now) {
  const hits = [...state.folders.values()].filter((f) => f.state === 'missing' && ms(now) - ms(f.missingSince) > MISSING_DAYS * DAY)
    .sort((a, b) => ms(a.missingSince) - ms(b.missingSince))
    .map((f) => ({ folder: f.id, days: Math.floor((ms(now) - ms(f.missingSince)) / DAY), places: lastPlaces(f) }));
  return hits.length ? { rule: 'missing-search', folders: hits } : null;
}
// Guide rule 2: requests waiting more than WAIT_MINUTES, oldest first.
export function ruleLongWait(state, now) {
  const hits = waitingRequests(state.requests, now).filter((r) => r.waitMinutes > WAIT_MINUTES).map((r) => ({ request: r.id, folder: r.folder, to: r.to, waitMinutes: r.waitMinutes }));
  return hits.length ? { rule: 'long-wait', requests: hits } : null;
}

// The next free id after the highest in the log.
export function nextId(events, type, make) {
  let n = 0;
  for (const e of events) {
    const id = type === 'records.request-made' ? (e.type === type ? e.subject : null) : (e.type === type ? e.data?.folder : null);
    if (typeof id === 'string' && /^[a-z]{2}-\d{5}$/.test(id)) n = Math.max(n, Number(id.slice(3)));
  }
  return make(n + 1);
}
