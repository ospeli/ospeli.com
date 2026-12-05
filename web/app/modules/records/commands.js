// Health records and information (area C5): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests and
// on a site's own server.
//
// Slice 1: a records clerk finds a paper folder by its code, sees where it was last, says where it
// is now and passes it on; a request for a folder has a clock from asked to delivered.
// Operations only: where a folder is, and requests for it. Nothing about what is inside a folder:
// no diagnosis, notes, results, letters or codes. A folder is its own Ospeli-made code (fo-00012,
// shown "Folder F12"), never a hospital record number, and holds no patient code. There is no typed
// text anywhere (every input is a pick, an id or a time). Every event records the role, never a
// person. Counts are of folders and requests, never of clerks.

import { CommandError, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, EVENT_SEQS, isSynthetic, OUTSIDE_WARDS, MIN, DAY } from '../../core/kit.js';
import {
  LIBRARY, GUIDE_SUBJECT, FOLDER_PATTERN, REQUEST_PATTERN, folderLabel, requestLabel, folderId, requestId, STEPS, STATES, CANCEL_REASONS,
  UNDO_MINUTES, SAME_MOVE_MINUTES, UNDOABLE, READ_TYPES, GUIDE_RULES, COUNTS, KPIS as RECORD_KPIS, guideOn, deriveRecords, lastPlaces, sameRecent, undoFor,
  waitingRequests, countsAt, retrievalTime, ruleMissingSearch, ruleLongWait, nextId,
} from './logic.js';

export const id = 'records';
export const PREFIX = 'ospeli_records_';
export const EVENT_PREFIX = 'records.';
export const KPIS = RECORD_KPIS;

const RECORDS = ['records-clerk', 'records-manager'];
const REQUESTERS = ['clinic-receptionist', 'clinic-nurse', 'unit-clerk', 'ward-nurse'];
const ASK = [...RECORDS, ...REQUESTERS];

const COMING_LATER = 'Coming later: clinic pull list, coding queue, release of information.';
const NOT_PLANNED = 'Not planned: duplicate review. It needs names and dates of birth, which Ospeli never holds.';
const NOT_FOR = 'Operations only: where a paper folder is, and requests for it. Ospeli holds nothing written inside a folder, no patient name, record number or date of birth, and no staff names: every step records the role. Not an electronic health record. Counts folders and requests, never people.';

const FOLDER = { type: 'string', pattern: FOLDER_PATTERN, maxLength: 8, description: 'A folder code, for example fo-00012 (shown "Folder F12"). Ospeli makes these codes; never a hospital record number.' };
const REQUEST = { type: 'string', pattern: REQUEST_PATTERN, maxLength: 8, description: 'A request code, for example rq-00003. ospeli_records_requests lists the requests waiting.' };
const PLACE = { ...ID, description: 'A place id: a department or a ward of this site, for example dept-outpatients or ward-a1. ospeli_records_requests lists them under "places".' };
const enumOf = (o, what) => ({ type: 'string', enum: Object.keys(o), description: `${what}: ${Object.entries(o).map(([k, v]) => `${k} (${v})`).join(', ')}.` });
const WRITE_OUT = { type: 'object', required: ['status'], properties: {
  status: WRITE_STATUS, events: EVENT_SEQS, proposal: { type: 'object' },
  already: { type: 'boolean', description: 'True when the same step was saved in the last two minutes (a double tap): nothing new was written.' },
  request: { type: 'string' }, words: { type: 'string' } } };

const ms = (iso) => Date.parse(iso);
const conflict = (msg) => new CommandError('conflict', msg);
const ev = (type, subject, actor, core, data) => ({ type, subject, actorRole: actor.role, at: core.now(), data });
const mine = (events) => events.filter((e) => READ_TYPES.includes(e.type));
const synth = (core) => isSynthetic(core);

// The places a folder may be sent to or asked for at: the site's departments and wards (not the library).
async function siteInfo(core) {
  const ents = await core.listEntities();
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const library = ents.find((e) => e.id === LIBRARY && e.type === 'department') || null;
  const places = ents.filter((e) => (e.type === 'department' || e.type === 'ward') && e.id !== LIBRARY)
    .map((e) => ({ id: e.id, name: e.name, kind: e.type })).sort((a, b) => (a.kind === b.kind ? (a.name < b.name ? -1 : 1) : a.kind === 'department' ? -1 : 1));
  const names = new Map(ents.filter((e) => e.type === 'department' || e.type === 'ward').map((e) => [e.id, e.name]));
  return { offsetMinutes, library, places, nameOf: (pid) => (pid === LIBRARY ? (library?.name || 'Health records library') : names.get(pid) || 'A place no longer listed') };
}
const placeList = (info) => info.places.map((p) => `${p.id}`).slice(0, 12).join(', ') + (info.places.length > 12 ? ', …' : '');
const needLibrary = (info) => { if (!info.library) throw conflict('This site has no health records library (dept-records) in its hospital model, so no folder can be tracked here yet. An older example hospital lacks it: reset the example under Data.'); };
const folderOr = (state, fid) => { const f = state.folders.get(fid); if (!f) throw new CommandError('not-found', 'No folder has that code. Folder codes look like fo-00012 (shown "Folder F12"); ospeli_records_requests lists folders asked for.'); return f; };
const placeCheck = (info, pid) => {
  if (pid === LIBRARY) throw new CommandError('invalid-input', 'That is the library itself. To bring a folder back use step "back"; to put it on the shelf use step "filed".');
  if (!info.places.some((p) => p.id === pid)) throw new CommandError('invalid-input', `to must be one of this site's departments or wards, for example ${placeList(info)}.`);
};

// A write: checked against the log in precheck, and again inside appendChecked on the fresh log.
// check returns null to go on, or { already: {...} } when the same step was saved moments ago:
// then nothing is written and the answer says so (a double tap saves once).
function write({ name, summary, roles, input, check, make, audit, example, agents, witness, target, wardOf }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(agents === false ? { agents: false } : {}), ...(witness ? { witness: true } : {}),
    input: { type: 'object', additionalProperties: false, ...input },
    output: WRITE_OUT,
    target: target || ((inp) => ({ id: inp.folder || inp.request || GUIDE_SUBJECT, word: inp.folder ? 'folder' : inp.request ? 'request' : 'guide' })),
    // Folders are site-wide (the library, clinics and departments): only an agent allowed on every ward may propose.
    wardOf: wardOf || (() => OUTSIDE_WARDS),
    async precheck(core, inp, ctx) {
      const events = mine(await core.events({ type: READ_TYPES }));
      const r = await check(core, inp, events, deriveRecords(events), await siteInfo(core), ctx);
      if (r?.already && ctx.actor?.type === 'agent') throw conflict('That was saved moments ago; nothing to propose.');
    },
    async run(core, inp, ctx) {
      const info = await siteInfo(core);
      let already = null;
      const recs = await core.appendChecked(async (all) => {
        const events = mine(all);
        const state = deriveRecords(events);
        const r = await check(core, inp, events, state, info, ctx);
        if (r?.already) { already = r.already; return []; }
        return make(core, inp, ctx.actor, state, events);
      });
      if (already) return { status: 'done', already: true, events: [], ...already };
      const [what, subject, data] = audit(inp, recs);
      await core.recordAs(ctx.actor, what, subject, data);
      return { status: 'done', events: recs.map((r) => r.seq), ...(what === 'records.request-made' ? { request: recs[0].subject } : {}) };
    },
    example,
  };
}

const moveRow = (m, info) => ({
  seq: m.seq, at: m.at, step: m.step, stepWord: m.step === 'missing' ? 'Cannot find' : m.step === 'found' ? 'Found' : STEPS[m.step],
  from: m.from, fromName: m.from ? info.nameOf(m.from) : null, to: m.to, toName: m.to ? info.nameOf(m.to) : null, role: m.actorRole,
});

export const COMMANDS = [
  {
    name: 'ospeli_records_folder_find',
    summary: 'Where one paper folder is: its last place and since when, its last three moves, requests waiting for it and, when it cannot be found, the last three places to check. For the records clerk on the phone. An agent gets counts only (number of moves and of requests waiting), never one folder\'s moves. Read-only.',
    kind: 'read', roles: RECORDS, approval: false,
    input: { type: 'object', additionalProperties: false, required: ['folder'], properties: { folder: FOLDER, format: FORMAT('counts only: number of moves and of requests waiting (always so for an agent)', 'last place, last three moves, requests waiting and Undo') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'folder', 'label', 'format'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, folder: { type: 'string' }, label: { type: 'string' }, format: { type: 'string' }, moveCount: { type: 'integer' }, waitingCount: { type: 'integer' },
      state: { type: 'string' }, stateWord: { type: 'string' }, place: { type: 'string' }, placeName: { type: 'string' }, since: TIME, sinceMinutes: { type: 'integer' },
      moves: { type: 'array' }, requests: { type: 'array' }, checkPlaces: { type: 'array' }, undo: { type: ['object', 'null'] }, note: { type: 'string' } } },
    async run(core, input, { actor }) {
      const now = core.now();
      const [events, info] = await Promise.all([core.events({ type: READ_TYPES }), siteInfo(core)]);
      const state = deriveRecords(mine(events));
      const f = folderOr(state, input.folder);
      const waiting = waitingRequests(state.requests, now).filter((r) => r.folder === f.id);
      const base = { asOf: now, synthetic: await synth(core), folder: f.id, label: folderLabel(f.id), moveCount: f.moves.length, waitingCount: waiting.length };
      if (actor?.type === 'agent' || input.format === 'short') return { ...base, format: 'short', note: 'Counts only. A person sees where the folder is on screen.' };
      const u = undoFor(f, actor.role, now);
      return {
        ...base, format: 'detailed', state: f.state, stateWord: STATES[f.state], place: f.place, placeName: info.nameOf(f.place), since: f.state === 'missing' ? f.missingSince : f.since,
        sinceMinutes: Math.max(0, Math.round((ms(now) - ms(f.state === 'missing' ? f.missingSince : f.since)) / MIN)),
        moves: f.moves.slice(-3).reverse().map((m) => moveRow(m, info)),
        requests: waiting.map((r) => ({ request: r.id, label: requestLabel(r.id), to: r.to, toName: info.nameOf(r.to), madeAt: r.madeAt, waitMinutes: r.waitMinutes, neededBy: r.neededBy })),
        checkPlaces: f.state === 'missing' ? lastPlaces(f).map((p) => ({ id: p, name: info.nameOf(p) })) : [],
        undo: u ? { seq: u.seq, command: UNDOABLE[u.type], words: moveRow(u, info).stepWord + (u.step === 'sent' || u.step === 'found' ? ` ${info.nameOf(u.to)}` : ''), at: u.at, minutesLeft: Math.max(0, UNDO_MINUTES - Math.floor((ms(now) - ms(u.at)) / MIN)) } : null,
        note: NOT_FOR,
      };
    },
    example: { input: { folder: 'fo-00001' } },
  },
  {
    name: 'ospeli_records_requests',
    summary: 'Requests for paper folders still waiting, oldest first, with how long each has waited, where it is needed and by when, and whether the folder is on the shelf, out or cannot be found. Also the places a folder can be asked for at. For the records clerk\'s pull and for the clinic or ward that asked. Read-only.',
    kind: 'read', roles: ASK, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { limit: LIMIT(50, 200, 'requests') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'libraryReady', 'requests', 'total', 'truncated', 'places'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, libraryReady: { type: 'boolean' }, requests: { type: 'array' }, total: TOTAL, truncated: TRUNCATED,
      places: { type: 'array' }, picks: { type: 'object' }, offsetMinutes: { type: 'integer' }, note: { type: 'string' } } },
    async run(core, input) {
      const now = core.now();
      const [events, info] = await Promise.all([core.events({ type: READ_TYPES }), siteInfo(core)]);
      const state = deriveRecords(mine(events));
      const all = waitingRequests(state.requests, now);
      const p = page(all, input.limit, 50);
      return {
        asOf: now, synthetic: await synth(core), libraryReady: !!info.library, offsetMinutes: info.offsetMinutes,
        requests: p.items.map((r) => { const f = state.folders.get(r.folder); return { request: r.id, label: requestLabel(r.id), folder: r.folder, folderLabel: folderLabel(r.folder), to: r.to, toName: info.nameOf(r.to), madeAt: r.madeAt, waitMinutes: r.waitMinutes, neededBy: r.neededBy, folderState: f?.state ?? null, folderStateWord: f ? STATES[f.state] : null }; }),
        total: p.total, truncated: p.truncated, places: info.places, picks: { cancelReasons: { ...CANCEL_REASONS }, steps: { ...STEPS }, states: { ...STATES } }, note: NOT_FOR,
      };
    },
    example: { input: { limit: 10 } },
  },
  {
    name: 'ospeli_records_overview',
    summary: 'The records manager\'s first screen: four counts with their definitions and the oldest of each (requests waiting, folders out longest, filing backlog, folders missing), Record retrieval time for the period (median, 90th percentile and how many, with requests still waiting beside it), and the guide\'s suggestions with their reasons. Counts of folders and requests, never of people. Read-only.',
    kind: 'read', roles: RECORDS, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period for Record retrieval time: this many days up to now. Default 30.' } } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'libraryReady', 'counts', 'kpis', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, libraryReady: { type: 'boolean' }, counts: { type: 'array' }, longestOut: { type: 'array' }, kpis: { type: 'array' },
      since: TIME, until: TIME, guide: { type: 'object' }, comingLater: { type: 'string' }, notPlanned: { type: 'string' }, note: { type: 'string' } } },
    async run(core, input) {
      const now = core.now();
      const [raw, info] = await Promise.all([core.events({ type: READ_TYPES }), siteInfo(core)]);
      const events = mine(raw);
      const state = deriveRecords(events);
      const c = countsAt(state, now);
      const oldestWords = {
        waiting: (o) => `${requestLabel(o.id)} for ${folderLabel(o.folder)}`, out: (o) => folderLabel(o.id), backlog: (o) => folderLabel(o.id), missing: (o) => folderLabel(o.id),
      };
      const counts = COUNTS.map((k) => ({ ...k, count: c[k.id].count, oldest: c[k.id].oldest ? { ...c[k.id].oldest, words: oldestWords[k.id](c[k.id].oldest) } : null }));
      const longestOut = [...state.folders.values()].filter((f) => f.state === 'out').sort((a, b) => ms(a.since) - ms(b.since)).slice(0, 5)
        .map((f) => ({ folder: f.id, label: folderLabel(f.id), placeName: info.nameOf(f.place), days: Math.floor((ms(now) - ms(f.since)) / DAY) }));
      const until = new Date(ms(now) + 1).toISOString();
      const since = new Date(ms(now) - (input.days ?? 30) * DAY).toISOString();
      const kpis = KPIS.map((k) => ({ ...k, ...retrievalTime(events, { since, until }) }));
      const on = guideOn(events);
      const suggestions = [];
      if (on) {
        const r1 = ruleMissingSearch(state, now);
        if (r1) suggestions.push({ rule: r1.rule, words: GUIDE_RULES[0].words, basis: GUIDE_RULES[0].basis, folders: r1.folders.map((x) => ({ ...x, label: folderLabel(x.folder), places: x.places.map((pid) => ({ id: pid, name: info.nameOf(pid) })) })) });
        const r2 = ruleLongWait(state, now);
        if (r2) suggestions.push({ rule: r2.rule, words: GUIDE_RULES[1].words, basis: GUIDE_RULES[1].basis, requests: r2.requests.map((x) => ({ ...x, label: requestLabel(x.request), folderLabel: folderLabel(x.folder), toName: info.nameOf(x.to) })) });
      }
      return {
        asOf: now, synthetic: await synth(core), libraryReady: !!info.library, counts, longestOut, since, until, kpis,
        guide: { on, rules: GUIDE_RULES, suggestions }, comingLater: COMING_LATER, notPlanned: NOT_PLANNED, note: NOT_FOR,
      };
    },
    example: { input: { days: 7 } },
  },
  write({
    name: 'ospeli_records_request',
    summary: 'Ask for a paper folder to be brought to a clinic, department or ward, by a time or as soon as possible. The request\'s clock runs from now until the records clerk sends the folder to that place. Asking for the same folder for the same place twice within two minutes saves once.',
    roles: ASK,
    input: { required: ['folder', 'to'], properties: { folder: FOLDER, to: PLACE, neededBy: { ...TIME, description: 'When it is needed by, within the next 14 days. Leave out for "as soon as possible".' } } },
    wardOf: async (core, inp) => ((await core.getEntity(inp.to))?.type === 'ward' ? inp.to : OUTSIDE_WARDS),
    check: async (core, inp, events, state, info) => {
      needLibrary(info);
      const f = folderOr(state, inp.folder);
      placeCheck(info, inp.to);
      if (inp.neededBy != null) {
        const t = ms(inp.neededBy); const n = ms(core.now());
        if (!(t > n - 5 * MIN && t < n + 14 * DAY)) throw new CommandError('invalid-input', 'neededBy must be a time from now to 14 days ahead, or left out for "as soon as possible".');
      }
      const open = [...state.requests.values()].find((r) => r.state === 'waiting' && r.folder === f.id && r.to === inp.to);
      if (open) {
        if (ms(core.now()) - ms(open.madeAt) <= SAME_MOVE_MINUTES * MIN) return { already: { request: open.id, words: `${folderLabel(f.id)} is already asked for there: saved once.` } };
        throw conflict(`${folderLabel(f.id)} is already asked for there (${requestLabel(open.id)}), waiting since ${open.madeAt}.`);
      }
      if (f.state === 'out' && f.place === inp.to) throw conflict(`${folderLabel(f.id)} is already there.`);
      return null;
    },
    make: (core, inp, actor, state, events) => {
      const rid = nextId(events, 'records.request-made', requestId);
      return [ev('records.request-made', rid, actor, core, { request: rid, folder: inp.folder, to: inp.to, ...(inp.neededBy ? { neededBy: new Date(ms(inp.neededBy)).toISOString() } : {}) })];
    },
    audit: (inp, recs) => ['records.request-made', recs[0].subject, { folder: inp.folder, to: inp.to }],
    example: { input: { folder: 'fo-00001', to: 'dept-outpatients' } },
  }),
  write({
    name: 'ospeli_records_request_cancel',
    summary: 'Cancel a request for a folder that is still waiting, with a reason picked from the list. A cancelled request is left out of Record retrieval time. The folder does not move.',
    roles: ASK,
    input: { required: ['request', 'reason'], properties: { request: REQUEST, reason: enumOf(CANCEL_REASONS, 'Why') } },
    target: (inp) => ({ id: inp.request, word: 'request' }),
    check: async (core, inp, events, state) => {
      const r = state.requests.get(inp.request);
      if (!r) throw new CommandError('not-found', 'No request has that code. ospeli_records_requests lists the requests waiting.');
      if (r.state === 'cancelled' && ms(core.now()) - ms(r.cancelledAt) <= SAME_MOVE_MINUTES * MIN) return { already: { request: r.id, words: 'Already cancelled: saved once.' } };
      if (r.state !== 'waiting') throw conflict(`${requestLabel(r.id)} is not waiting: it was ${r.state}.`);
      return null;
    },
    make: (core, inp, actor) => [ev('records.request-cancelled', inp.request, actor, core, { request: inp.request, reason: inp.reason })],
    audit: (inp) => ['records.request-cancelled', inp.request, { reason: inp.reason }],
    example: { input: { request: 'rq-00001', reason: 'not-needed' }, needs: 'A request still waiting. ospeli_records_requests lists them; ospeli_records_request makes one.' },
  }),
  write({
    name: 'ospeli_records_folder_move',
    summary: 'Record that a person moved a paper folder: "sent" to a clinic, department or ward (which delivers any request for it there and stops its clock), "back" in the library to file, or "filed" on the shelf. Where it came from is taken from the record. The same move again within two minutes saves once. People only: a person who handled the folder records this. Undo within 10 minutes with ospeli_records_undo.',
    roles: RECORDS, witness: true,
    input: { required: ['folder', 'step'], properties: { folder: FOLDER, step: enumOf(STEPS, 'The move'), to: { ...PLACE, description: 'With step "sent" only: the department or ward it was sent to.' } } },
    check: async (core, inp, events, state, info) => {
      needLibrary(info);
      const f = folderOr(state, inp.folder);
      const L = folderLabel(f.id);
      if (inp.step === 'sent') { if (!inp.to) throw new CommandError('invalid-input', 'Say where it was sent: to, a department or ward id, for example dept-outpatients.'); placeCheck(info, inp.to); } else if (inp.to) throw new CommandError('invalid-input', 'to goes only with step "sent": "back" and "filed" are in the library.');
      const to = inp.step === 'sent' ? inp.to : LIBRARY;
      if (sameRecent(f, { type: 'records.folder-moved', step: inp.step, to }, core.now())) return { already: { words: `${L}: already saved.` } };
      if (f.state === 'missing') throw conflict(`${L} is marked "cannot find". Record where it was found first (ospeli_records_folder_missing with missing false).`);
      if (inp.step === 'sent' && f.state === 'out' && f.place === inp.to) throw conflict(`${L} is already there.`);
      if (inp.step === 'back' && f.state !== 'out') throw conflict(`${L} is already in the library.`);
      if (inp.step === 'filed' && f.state === 'filed') throw conflict(`${L} is already on the shelf.`);
      if (inp.step === 'filed' && f.state === 'out') throw conflict(`${L} is out of the library. Record it back in the library first.`);
      return null;
    },
    make: (core, inp, actor, state) => [ev('records.folder-moved', inp.folder, actor, core, { folder: inp.folder, from: state.folders.get(inp.folder).place, to: inp.step === 'sent' ? inp.to : LIBRARY, step: inp.step })],
    audit: (inp) => ['records.folder-moved', inp.folder, { step: inp.step, ...(inp.to ? { to: inp.to } : {}) }],
    example: { input: { folder: 'fo-00001', step: 'sent', to: 'dept-outpatients' } },
  }),
  write({
    name: 'ospeli_records_folder_missing',
    summary: 'Record that a paper folder cannot be found (missing true), or that it was found and where (missing false, with to: the library or a department or ward). "Cannot find" keeps the last three places it was recorded, to check. People only: a person who looked records this. Undo within 10 minutes with ospeli_records_undo.',
    roles: RECORDS, witness: true,
    input: { required: ['folder', 'missing'], properties: { folder: FOLDER, missing: { type: 'boolean', description: 'true: cannot find it. false: found.' }, to: { ...ID, description: 'With missing false only: where it was found: dept-records (the library) or a department or ward.' } } },
    check: async (core, inp, events, state, info) => {
      needLibrary(info);
      const f = folderOr(state, inp.folder);
      const L = folderLabel(f.id);
      if (inp.missing) {
        if (inp.to) throw new CommandError('invalid-input', 'to goes only with missing false (where it was found).');
        if (f.state === 'missing') { if (sameRecent(f, { type: 'records.folder-missing' }, core.now())) return { already: { words: `${L}: already saved.` } }; throw conflict(`${L} is already marked "cannot find".`); }
        return null;
      }
      if (!inp.to) throw new CommandError('invalid-input', 'Say where it was found: to, dept-records (the library) or a department or ward id.');
      if (inp.to !== LIBRARY) placeCheck(info, inp.to);
      if (f.state !== 'missing') { if (sameRecent(f, { type: 'records.folder-found', to: inp.to }, core.now())) return { already: { words: `${L}: already saved.` } }; throw conflict(`${L} is not marked "cannot find".`); }
      return null;
    },
    make: (core, inp, actor) => [inp.missing ? ev('records.folder-missing', inp.folder, actor, core, { folder: inp.folder }) : ev('records.folder-found', inp.folder, actor, core, { folder: inp.folder, to: inp.to })],
    audit: (inp) => [inp.missing ? 'records.folder-missing' : 'records.folder-found', inp.folder, inp.missing ? {} : { to: inp.to }],
    example: { input: { folder: 'fo-00001', missing: true } },
  }),
  write({
    name: 'ospeli_records_undo',
    summary: `Undo a folder's last move (sent, back, filed, cannot find or found) saved by your role in the last ${UNDO_MINUTES} minutes. Nothing is erased: the move and the undo both stay in the record; a request the move delivered is waiting again. People only.`,
    roles: RECORDS, agents: false,
    input: { required: ['seq'], properties: { seq: { type: 'integer', minimum: 1, description: 'The move to undo: "undo.seq" on ospeli_records_folder_find.' } } },
    target: (inp) => ({ id: String(inp.seq), word: 'move' }),
    check: async (core, inp, events, state, info, { actor }) => {
      const e = events.find((x) => x.seq === inp.seq);
      if (!e || !UNDOABLE[e.type]) throw new CommandError('not-found', 'There is no folder move with that number. ospeli_records_folder_find gives "undo.seq" where an undo is possible.');
      if (state.undone.has(e.seq)) throw conflict('That move is already undone.');
      const f = state.folders.get(e.data?.folder);
      const last = f?.moves[f.moves.length - 1];
      if (!last || last.seq !== e.seq) throw conflict('That folder has moved since, so this move cannot be undone here.');
      if (e.actorRole !== actor.role) throw new CommandError('forbidden', 'Only the role that saved a move can undo it here.');
      if (ms(core.now()) - ms(e.at) > UNDO_MINUTES * MIN) throw conflict(`Too late to undo: only within ${UNDO_MINUTES} minutes.`);
      return null;
    },
    make: (core, inp, actor, state, events) => { const e = events.find((x) => x.seq === inp.seq); return [ev('records.undone', e.data.folder, actor, core, { folder: e.data.folder, seq: inp.seq })]; },
    audit: (inp) => ['records.undone', String(inp.seq), { seq: inp.seq }],
    example: { input: { seq: 1 }, needs: 'A folder move saved by the same role in the last 10 minutes. ospeli_records_folder_find gives "undo.seq".' },
  }),
  write({
    name: 'ospeli_records_guide_set',
    summary: 'Switch the records guide on or off for this site. The guide is two fixed rules (a folder that cannot be found for more than 2 days: search its last three places; a request waiting more than 60 minutes: shown first to the records manager) that suggest; a person decides. With it off everything else works the same. People only.',
    roles: ['records-manager'], agents: false,
    input: { required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    check: async (core, inp, events) => { if (guideOn(events) === inp.on) throw conflict(`The guide is already ${inp.on ? 'on' : 'off'}.`); return null; },
    make: (core, inp, actor) => [ev('records.guide-set', GUIDE_SUBJECT, actor, core, { on: inp.on })],
    audit: (inp) => ['records.guide-set', GUIDE_SUBJECT, { on: inp.on }],
    example: { input: { on: false } },
  }),
];

// Examples that need a record in place, put there with the commands as a person would.
export async function prepareExample(core, command, { run }) {
  if (command.name === 'ospeli_records_request_cancel') {
    const out = await run('ospeli_records_request', { folder: 'fo-00002', to: 'dept-outpatients' }, 'clinic-receptionist');
    return { request: out.request };
  }
  if (command.name === 'ospeli_records_undo') {
    const out = await run('ospeli_records_folder_move', { folder: 'fo-00002', step: 'sent', to: 'dept-primary-care' }, 'records-clerk');
    return { seq: out.events[0] };
  }
  return {};
}

// ---- synthetic history: thirty days of Example General Hospital's health records library ----
// Entirely fictional, generic patterns only. About 400 paper folders, all on the shelf at the start.
// On working hours most days, clinics, the emergency department and wards ask for folders; the clerk
// sends each after a wait of minutes to a few hours; a folder stays out a day or more, comes back,
// and waits a few hours to be filed. A few cannot be found for a while (some still missing); a few
// requests are cancelled; a few folders stay out a long time. Folders F1 and F2 are left on the
// shelf and never asked for, so the published examples run as written.
export function seed({ r, startMs, endMs, entities }) {
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  const has = (pid) => entities.some((e) => e.id === pid);
  if (!site || !has(LIBRARY)) return [];
  const off = site.utcOffsetMinutes * MIN;
  const wards = entities.filter((e) => e.type === 'ward').map((w) => [w.id, 1]);
  const places = [['dept-outpatients', 8], ['dept-primary-care', 3], ['dept-emergency', 2], ['dept-imaging', 1], ['dept-surgery', 1], ...wards].filter(([pid]) => has(pid));
  const out = [];
  const push = (t, type, subject, actorRole, data) => { if (t <= endMs) out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const N = 400;
  const freeAt = new Array(N + 1).fill(startMs + 30 * MIN); // when each folder is back on the shelf and free to be asked for
  for (let i = 1; i <= N; i++) push(startMs + 10 * MIN + i * 1000, 'records.folder-registered', folderId(i), 'records-manager', { folder: folderId(i), home: LIBRARY });
  let rq = 0;
  const HOUR = 60 * MIN;
  for (let day = 0; day < 31; day++) {
    // Local midnight of the day, then requests between 07:00 and 16:59 local.
    const local0 = Math.floor((startMs + off) / DAY) * DAY + day * DAY;
    const dow = new Date(local0).getUTCDay();
    const n = dow === 0 || dow === 6 ? r.int(2, 5) : r.int(14, 24);
    const times = Array.from({ length: n }, () => local0 - off + (7 + r.next() * 10) * HOUR).sort((a, b) => a - b);
    for (const t of times) {
      if (t < startMs + HOUR || t > endMs) continue;
      let fi = 0;
      for (let tries = 0; tries < 12 && !fi; tries++) { const k = r.int(3, N); if (freeAt[k] <= t) fi = k; }
      if (!fi) continue;
      const fid = folderId(fi);
      const rid = requestId(++rq);
      const to = r.weighted(places);
      const asker = to.startsWith('ward-') ? r.pick(['ward-nurse', 'unit-clerk']) : r.pick(['clinic-receptionist', 'clinic-nurse', 'records-clerk']);
      const neededBy = r.chance(0.5) ? { neededBy: new Date(t + r.int(1, 4) * HOUR).toISOString() } : {};
      push(t, 'records.request-made', rid, asker, { request: rid, folder: fid, to, ...neededBy });
      if (r.chance(0.03)) { push(t + r.int(5, 90) * MIN, 'records.request-cancelled', rid, asker, { request: rid, reason: r.pick(Object.keys(CANCEL_REASONS)) }); continue; }
      // Late in the window some requests are still waiting: the clerk has not got to them yet.
      if (t > endMs - 3 * HOUR && r.chance(0.4)) { freeAt[fi] = Infinity; continue; }
      let at = t + Math.min(r.lognormal(35 * MIN, 0.8), 6 * HOUR);
      let place = LIBRARY;
      if (r.chance(0.03)) {
        // Cannot find it on the shelf; found some time later (or not yet).
        push(t + r.int(10, 40) * MIN, 'records.folder-missing', fid, 'records-clerk', { folder: fid });
        const found = r.chance(0.3) ? Infinity : t + r.lognormal(1.5 * DAY, 0.7);
        if (found > endMs) {
          // Not found: the clinic stops waiting after a day or two.
          push(t + r.int(20, 50) * HOUR, 'records.request-cancelled', rid, asker, { request: rid, reason: 'not-needed' });
          freeAt[fi] = Infinity; continue;
        }
        push(found, 'records.folder-found', fid, 'records-clerk', { folder: fid, to: LIBRARY });
        place = LIBRARY; at = found + r.int(10, 60) * MIN;
      }
      push(at, 'records.folder-moved', fid, 'records-clerk', { folder: fid, from: place, to, step: 'sent' });
      const back = at + (r.chance(0.04) ? r.lognormal(12 * DAY, 0.3) : r.lognormal(1.2 * DAY, 0.6));
      push(back, 'records.folder-moved', fid, 'records-clerk', { folder: fid, from: to, to: LIBRARY, step: 'back' });
      const filed = back + r.lognormal(5 * HOUR, 0.8);
      push(filed, 'records.folder-moved', fid, r.chance(0.85) ? 'records-clerk' : 'records-manager', { folder: fid, from: LIBRARY, to: LIBRARY, step: 'filed' });
      freeAt[fi] = filed + MIN;
    }
  }
  return out;
}
