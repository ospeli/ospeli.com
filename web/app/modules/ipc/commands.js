// Infection prevention operations (area C3): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests and
// on a site's own server.
//
// Slice 1: hand hygiene and environment audit rounds by area (opportunities observed, done and
// missed; checklist items met, not met or not seen), isolation rooms as a room state (free, in use,
// being cleaned, closed), a round asked for in an area, and follow-up actions from a round on the
// shared action object (ACTION_SOURCES below: owner role, due date, done, checked; the module writes
// no action command of its own). Four measures, two guide rules and the guide switch.
//
// Operations only: nothing about a patient. No patient code, no infection status, no diagnosis, no
// reason a room is in use, and no clinical decision. Rounds count what was seen in an area, never
// who: the role that recorded it is kept, never a person, and nobody observed is named or ranked.
// An audit observation and a room state are witness facts (the core's witness rule, #227): a
// person who was there records them, and an agent is refused outright. An agent may only propose a
// round be asked for, naming the guide rule it follows, and only while the guide is on. Nothing
// here calls a model.

import {
  CommandError, ALL_ROLES, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS, isSynthetic, MIN, DAY, OUTSIDE_WARDS,
} from '../../core/kit.js';
import { currentWords } from '../../core/model.js';
import { localDate, addDays } from '../../core/slots.js';
import { deriveActions, isOpen, isOverdue, ACTION_EVENT_TYPES } from '../../core/actions.js';
import {
  GUIDE_SUBJECT, ROUND_ID_PATTERN, EVENT_TYPES, AUDITS, AUDIT_IDS, ENV_ITEMS, ENV_ITEM_IDS, ITEM_RESULTS, MAX_OPPORTUNITIES, MINUTES_PICKS, VOID_REASONS, VOID_DAYS,
  ASK_REASONS, ROOM_STATES, ROOM_STATE_IDS, CLOSE_REASONS, ISOLATION_ROOMS, ROOM_IDS, AUDIT_DEPARTMENTS, ASK_FROM_DAY, GUIDE_RULES,
  guideOn, deriveIpc, nextId, monthBounds, handHygiene, environmentScore, isolationAvailability, areasAudited, ruleAreaNotAudited, ruleNoIsolationFree,
} from './logic.js';

export const id = 'ipc';
export const PREFIX = 'ospeli_ipc_';
export const EVENT_PREFIX = 'ipc.';

const RECORDERS = ['ward-nurse', 'ae-nic', 'ipc-nurse', 'ipc-lead'];
const ROOM_SETTERS = ['ward-nurse', 'ae-nic', 'ipc-nurse'];
const IPC = ['ipc-nurse', 'ipc-lead'];
const LEAD = ['ipc-lead'];

// Follow-up actions from an audit round, on the shared action object. Round ids (ipc-00001) fit the
// default source id shape (a short prefix and digits).
export const ACTION_SOURCES = [{ kind: 'audit', roles: RECORDERS, checkRoles: IPC }];

const NO_TARGET = 'No target set: track the trend. A site sets its own; any target shown would be an example setting, not a standard.';
export const KPIS = [
  { id: 'hand-hygiene-compliance', name: 'Hand hygiene compliance', unit: '%',
    definition: 'Hand hygiene actions done, divided by hand hygiene opportunities observed, in audit rounds recorded in the period, by area or for the whole site. Shown beside it: the opportunities (n), the rounds, the minutes watched, and how many rounds were at night (19:00 to 07:00) or at a weekend, because a high figure from a few daytime rounds is not the same as a high figure.',
    counts: 'Opportunities where hand hygiene was done.', outOf: 'Opportunities observed.',
    leavesOut: 'Rounds taken back (entered by mistake, wrong area, counted twice). Never split by person or staff group.',
    source: 'World Health Organization, "My 5 Moments for Hand Hygiene" observation method (WHO Guidelines on Hand Hygiene in Health Care, 2009). Direct observation is open to bias: Jeanes A et al., Am J Infect Control 2019;47(3):313-22 (PMID 30322815, doi:10.1016/j.ajic.2018.08.004)', target: null, targetText: NO_TARGET },
  { id: 'environment-score', name: 'Environment audit score', unit: '%',
    definition: 'Checklist items recorded "met", divided by items recorded "met" or "not met", in environment rounds recorded in the period. Items recorded "not seen" are counted beside it, not in it.',
    counts: 'Items met.', outOf: 'Items checked (met or not met).', leavesOut: 'Items not seen; rounds taken back.',
    source: 'local definition (the items are example items; monitoring, audit and feedback is core component 6 of the WHO core components of infection prevention and control programmes, 2016, named as the basis for the check)', target: null, targetText: NO_TARGET },
  { id: 'isolation-room-availability', name: 'Isolation rooms free', unit: '%',
    definition: 'Isolation rooms whose last recorded state is "free and clean", divided by isolation rooms in service (a state recorded, and not closed), at the moment of reading. Closed rooms and rooms with no state yet are counted beside it.',
    counts: 'Rooms free and clean now.', outOf: 'Rooms in service now.', leavesOut: 'Closed rooms; rooms with no state recorded. Never who is in a room or why.',
    source: 'local definition (no published standard found)', target: null, targetText: NO_TARGET },
  { id: 'areas-audited', name: 'Areas audited this month', unit: '%',
    definition: 'Areas on the audit list with at least one hand hygiene round recorded in the current calendar month (the site\'s calendar), divided by areas on the list.',
    counts: 'Areas with a hand hygiene round this month.', outOf: 'Areas on the audit list (every ward, and the departments the site lists).', leavesOut: 'Rounds taken back.',
    source: 'local definition (one round a month per area is an example setting; WHO core component 6, monitoring, audit and feedback, as the basis)', target: null, targetText: NO_TARGET },
];
const COMING_LATER = [
  { id: 'outbreak-board', name: 'Outbreak board: closed areas, restrictions, cleans due, supplies and a daily status' },
  { id: 'room-requests', name: 'Ask for an isolation room, and the time to a room (asked to in the room)' },
  { id: 'spc', name: 'Audit results on run charts with limits, by area and month' },
  { id: 'moments', name: 'Hand hygiene by moment (the five moments), still never by person' },
  { id: 'terminal-clean', name: 'A terminal clean asked for from the cleaning team when a room is freed' },
  { id: 'bed-board-rooms', name: 'Isolation rooms joined to the single rooms on the bed board' },
];
const NOT_FOR = 'Operations only: Ospeli records audit counts by area and the state of each isolation room. It holds nothing about a patient, no infection status or diagnosis, and never who is in a room or why. It does not decide who needs isolation. Audits measure areas, never a person.';
const OFFLINE = 'No connection: the counts are kept on this phone until you save, even if the page reloads. Save when back in signal, or note them on paper.';
const DOUBLE_TAP_MS = 2 * MIN;

// ---- the record, read once per call ----
async function state(core, fresh = null) {
  const [events, ents] = await Promise.all([fresh ? fresh.filter((e) => EVENT_TYPES.includes(e.type)) : core.events({ type: EVENT_TYPES }), core.listEntities()]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = core.now();
  const byId = new Map(ents.map((e) => [e.id, e]));
  const areas = ents.filter((e) => e.type === 'ward' || (e.type === 'department' && AUDIT_DEPARTMENTS.includes(e.id)))
    .sort((a, b) => (a.type === b.type ? 0 : a.type === 'ward' ? -1 : 1))
    .map((e) => ({ id: e.id, name: currentWords(e.name), kind: e.type }));
  const rooms = ISOLATION_ROOMS.filter((r) => byId.has(r.placeId)).map((r) => ({ ...r, placeName: currentWords(byId.get(r.placeId).name) }));
  return { events, now, offsetMinutes, today: localDate(now, offsetMinutes), byId, areas, rooms, view: deriveIpc(events) };
}
const hhmm = (st, iso) => (iso ? new Date(Date.parse(iso) + st.offsetMinutes * MIN).toISOString().slice(11, 16) : null);
const dateOf = (st, iso) => localDate(iso, st.offsetMinutes);
const areaName = (st, id) => st.areas.find((a) => a.id === id)?.name || id;
// For an agent: only the wards it may see (departments are outside every ward).
const mayAgentSee = (wards, placeId, st) => !wards || (st.byId.get(placeId)?.type === 'ward' && wards.has(placeId));
const ratio = (x) => ({ value: x.value, numerator: x.numerator, denominator: x.denominator });
const lastDate = (st, rs) => (rs.length ? dateOf(st, rs.at(-1).at) : null);

const NULLABLE = (t) => ({ type: [t, 'null'] });
const AREA = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$', maxLength: 64, description: 'An area: a ward or a listed department id, for example ward-a1 or dept-emergency. ospeli_ipc_board lists the areas.' };
const ROUND = { type: 'string', pattern: ROUND_ID_PATTERN, maxLength: 20, description: 'An audit round id, for example ipc-00001. ospeli_ipc_results lists the rounds.' };
const AUDIT = { type: 'string', enum: AUDIT_IDS, description: `${AUDIT_IDS.join(' or ')}.` };
const RATIO_OUT = { type: 'object', required: ['value', 'numerator', 'denominator'], properties: { value: NULLABLE('number'), numerator: { type: 'integer' }, denominator: { type: 'integer' } } };
const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'], description: 'A share from 0 to 1; null when nothing was counted.' },
  numerator: NULLABLE('number'), denominator: NULLABLE('number'), beside: { type: 'object', description: 'The counts shown beside the figure (coverage, left out, not recorded).' },
  definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' }, source: { type: 'string' }, targetText: { type: 'string' } } };
const ROOM_OUT = { type: 'object', required: ['id', 'name', 'placeId', 'state'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, placeId: { type: 'string' }, placeName: { type: 'string' },
  state: { type: ['string', 'null'], description: 'free, in-use, cleaning or closed; null when no state is recorded yet.' }, stateWord: { type: 'string' },
  reason: NULLABLE('string'), since: { type: ['string', 'null'] }, minutesInState: NULLABLE('integer'), byRole: NULLABLE('string') } };
const SUGGESTION_OUT = { type: 'object', required: ['rule', 'id', 'text', 'why', 'basis'], properties: {
  rule: { type: 'string' }, id: { type: 'string' }, text: { type: 'string' }, why: { type: 'string' }, basis: { type: 'string' }, areaId: { type: 'string' },
  propose: { type: ['object', 'null'], description: 'The command and input a person (or an agent, as a proposal) would send to act on it.' } } };
const PICKS = () => ({
  audits: Object.entries(AUDITS).map(([id, word]) => ({ id, word })), envItems: ENV_ITEMS.map((i) => ({ ...i })), itemResults: { ...ITEM_RESULTS },
  minutes: [...MINUTES_PICKS], maxOpportunities: MAX_OPPORTUNITIES, roomStates: Object.entries(ROOM_STATES).map(([id, s]) => ({ id, word: s.word })),
  closeReasons: [...CLOSE_REASONS], voidReasons: [...VOID_REASONS], askReasons: [...ASK_REASONS],
});
function suggestions(st, wards = null) {
  if (!guideOn(st.events)) return [];
  const areas = st.areas.filter((a) => mayAgentSee(wards, a.id, st));
  const rooms = st.rooms.filter((r) => mayAgentSee(wards, r.placeId, st));
  return [...ruleAreaNotAudited(st.view, { areas, today: st.today, offsetMinutes: st.offsetMinutes }), ...ruleNoIsolationFree(st.view, rooms)];
}
function roomOut(st, r) {
  const s = st.view.rooms.get(r.id);
  return { id: r.id, name: r.name, placeId: r.placeId, placeName: r.placeName, state: s?.state ?? null, stateWord: s ? ROOM_STATES[s.state].word : 'Not recorded yet',
    reason: s?.reason ?? null, since: s?.since ?? null, minutesInState: s ? Math.max(0, Math.floor((Date.parse(st.now) - Date.parse(s.since)) / MIN)) : null, byRole: s?.byRole ?? null };
}
const askOut = (st, a) => ({ id: a.id, audit: a.audit, auditWord: AUDITS[a.audit], reason: a.reason, sourceRule: a.sourceRule, date: dateOf(st, a.at), byRole: a.byRole });

// ---- the board: the phone screen's one read ----
async function board(core, input, wards) {
  const st = await state(core);
  const { since, until, month } = monthBounds(st.today, st.offsetMinutes);
  let areas = st.areas.filter((a) => mayAgentSee(wards, a.id, st) && (!input.areaId || a.id === input.areaId));
  const cut = page(areas, input.limit, 40);
  areas = cut.items.map((a) => {
    const p = { since, until, areaId: a.id, offsetMinutes: st.offsetMinutes };
    const hh = handHygiene(st.view, p); const env = environmentScore(st.view, p);
    const mine = (audit) => st.view.live.filter((r) => r.areaId === a.id && r.audit === audit && r.at >= since && r.at < until);
    return { ...a, handHygiene: { ...ratio(hh), rounds: hh.rounds, lastDate: lastDate(st, mine('hand-hygiene')) }, environment: { ...ratio(env), rounds: env.rounds, lastDate: lastDate(st, mine('environment')) },
      asks: st.view.asks.filter((x) => x.areaId === a.id && !x.answeredBy).map((x) => askOut(st, x)) };
  });
  const rooms = st.rooms.filter((r) => mayAgentSee(wards, r.placeId, st));
  const on = guideOn(st.events);
  return {
    asOf: st.now, synthetic: await isSynthetic(core), today: st.today, month,
    areas, total: cut.total, truncated: cut.truncated,
    rooms: rooms.map((r) => roomOut(st, r)), availability: isolationAvailability(st.view, rooms),
    guide: { on, suggestions: suggestions(st, wards) }, picks: PICKS(), offlineNote: OFFLINE, note: NOT_FOR,
  };
}

// ---- results: the measures, each area by month, each round with its follow-up actions ----
async function results(core, input) {
  const st = await state(core);
  const days = input.days ?? 28;
  const since = new Date(Date.parse(st.now) - days * DAY).toISOString();
  const short = input.format === 'short';
  const p = { since, until: st.now, offsetMinutes: st.offsetMinutes };
  const hh = handHygiene(st.view, p); const env = environmentScore(st.view, p);
  const av = isolationAvailability(st.view, st.rooms); const cov = areasAudited(st.view, { areas: st.areas, today: st.today, offsetMinutes: st.offsetMinutes });
  const values = {
    'hand-hygiene-compliance': { ...ratio(hh), beside: { opportunities: hh.denominator, rounds: hh.rounds, minutesWatched: hh.minutes, nightRounds: hh.night, weekendRounds: hh.weekend } },
    'environment-score': { ...ratio(env), beside: { rounds: env.rounds, notSeen: env.notSeen, failedItems: env.failed } },
    'isolation-room-availability': { ...ratio(av), beside: { inUse: av.inUse, cleaning: av.cleaning, closed: av.closed, notRecorded: av.notRecorded } },
    'areas-audited': { ...ratio(cov), beside: { notAudited: cov.notAudited } },
  };
  const kpis = KPIS.map((k) => {
    const v = values[k.id];
    const base = { id: k.id, name: k.name, unit: k.unit, value: v.value, numerator: v.numerator, denominator: v.denominator, beside: v.beside, targetText: k.targetText };
    return short ? base : { ...base, definition: k.definition, counts: k.counts, outOf: k.outOf, leavesOut: k.leavesOut, source: k.source };
  });
  const thisMonth = monthBounds(st.today, st.offsetMinutes);
  const lastMonth = monthBounds(addDays(`${thisMonth.month}-01`, -1), st.offsetMinutes);
  const byArea = st.areas.map((a) => {
    const at = (b) => ({ ...b, areaId: a.id, offsetMinutes: st.offsetMinutes });
    const h1 = handHygiene(st.view, at(thisMonth)); const h0 = handHygiene(st.view, at(lastMonth)); const e1 = environmentScore(st.view, at(thisMonth));
    return { id: a.id, name: a.name, thisMonth: { handHygiene: { ...ratio(h1), rounds: h1.rounds }, environment: { ...ratio(e1), rounds: e1.rounds } }, lastMonth: { handHygiene: { ...ratio(h0), rounds: h0.rounds } } };
  });
  const acts = deriveActions(await core.events({ type: ACTION_EVENT_TYPES })).all;
  const rounds = st.view.list.filter((r) => r.at >= since).sort((a, b) => (a.at < b.at ? 1 : -1));
  const cut = page(rounds, input.limit, 40);
  const nowMs = Date.parse(st.now);
  const roundRows = cut.items.map((r) => {
    const mine = acts.filter((a) => a.sources.some((s) => s.kind === 'audit' && s.id === r.id));
    return {
      id: r.id, audit: r.audit, auditWord: AUDITS[r.audit], areaId: r.areaId, areaName: areaName(st, r.areaId), date: dateOf(st, r.at), clock: hhmm(st, r.at), byRole: r.byRole,
      ...(r.audit === 'hand-hygiene' ? { opportunities: r.opportunities, done: r.done, missed: r.missed, minutes: r.minutes, score: r.done / r.opportunities }
        : { met: r.met, notMet: r.notMet, notSeen: r.notSeen, failed: ENV_ITEM_IDS.filter((i) => r.items[i] === 'not-met'), score: r.met / (r.met + r.notMet) }),
      voided: r.voided ? { reason: r.voided.reason, date: dateOf(st, r.voided.at) } : null,
      mayVoid: !r.voided && nowMs - Date.parse(r.at) <= VOID_DAYS * DAY,
      actions: { total: mine.length, open: mine.filter(isOpen).length, overdue: mine.filter((a) => isOverdue(a, st.today)).length, done: mine.filter((a) => a.status === 'done').length },
    };
  });
  const on = guideOn(st.events);
  return {
    asOf: st.now, synthetic: await isSynthetic(core), today: st.today, period: { since, until: st.now, days }, month: thisMonth.month,
    kpis, byArea, rounds: roundRows, total: cut.total, truncated: cut.truncated,
    guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions: suggestions(st) },
    ...(short ? {} : { comingLater: COMING_LATER.map((x) => ({ ...x })), picks: PICKS(), settings: { askFromDay: ASK_FROM_DAY, voidDays: VOID_DAYS, note: 'Example settings, not standards: a site sets its own.' } }),
    note: NOT_FOR,
  };
}

// ---- writes ----
const ev = (type, subject, role, at, data) => ({ type, subject, actorRole: role, at, data });
const invalid = (why, detail = null) => new CommandError('invalid-input', why, detail);
const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
function areaOr404(st, areaId) {
  const a = st.areas.find((x) => x.id === areaId);
  if (!a) throw new CommandError('not-found', `No audit area with that id. Areas are the wards and these departments: ${AUDIT_DEPARTMENTS.join(', ')}. ospeli_ipc_board lists them.`);
  return a;
}
const areaWard = async (core, input) => ((await core.getEntity(input.areaId))?.type === 'ward' ? input.areaId : OUTSIDE_WARDS);

function decideRound(st, input, role) {
  areaOr404(st, input.areaId);
  let data;
  if (input.audit === 'hand-hygiene') {
    if (input.items !== undefined) throw invalid('items is for an environment round. A hand hygiene round sends opportunities, done and minutes.');
    for (const f of ['opportunities', 'done', 'minutes']) if (input[f] === undefined) throw invalid(`A hand hygiene round needs ${f}: opportunities observed (1 to ${MAX_OPPORTUNITIES}), done (how many had hand hygiene), minutes watched.`);
    if (input.done > input.opportunities) throw invalid(`done (${input.done}) is more than opportunities (${input.opportunities}). Missed is opportunities minus done.`);
    data = { audit: 'hand-hygiene', areaId: input.areaId, opportunities: input.opportunities, done: input.done, minutes: input.minutes };
  } else {
    for (const f of ['opportunities', 'done', 'minutes']) if (input[f] !== undefined) throw invalid(`${f} is for a hand hygiene round. An environment round sends items.`);
    const items = input.items || {};
    const vals = Object.values(items);
    if (!vals.some((v) => v === 'met' || v === 'not-met')) throw invalid(`Record at least one item as met or not met. Items: ${ENV_ITEM_IDS.join(', ')}.`);
    data = { audit: 'environment', areaId: input.areaId, items: Object.fromEntries(ENV_ITEM_IDS.filter((i) => items[i]).map((i) => [i, items[i]])) };
  }
  // A double tap (the same round from the same role within two minutes) answers with the round already saved.
  const nowMs = Date.parse(st.now);
  const same = st.view.live.find((r) => r.byRole === role && r.areaId === data.areaId && r.audit === data.audit && nowMs - Date.parse(r.at) < DOUBLE_TAP_MS
    && (data.audit === 'hand-hygiene' ? r.opportunities === data.opportunities && r.done === data.done && r.minutes === data.minutes : JSON.stringify(r.items) === JSON.stringify(data.items)));
  const score = data.audit === 'hand-hygiene' ? { value: data.done / data.opportunities, numerator: data.done, denominator: data.opportunities }
    : (() => { const v = Object.values(data.items); const m = v.filter((x) => x === 'met').length; const n = m + v.filter((x) => x === 'not-met').length; return { value: m / n, numerator: m, denominator: n }; })();
  if (same) return { events: [], out: { roundId: same.id, score, already: true } };
  const rid = nextId(st.events, 'ipc.round-recorded', 'ipc');
  return { events: [ev('ipc.round-recorded', rid, role, st.now, data)], out: { roundId: rid, score },
    audit: ['ipc.round-recorded', rid, { audit: data.audit, areaId: data.areaId }] };
}
function decideVoid(st, input, role) {
  const r = st.view.rounds.get(input.roundId);
  if (!r) throw new CommandError('not-found', 'No audit round with that id. ospeli_ipc_results lists the rounds.');
  if (r.voided) throw conflict(`This round was already taken back (${r.voided.reason}).`);
  if (Date.parse(st.now) - Date.parse(r.at) > VOID_DAYS * DAY) throw conflict(`A round can be taken back for ${VOID_DAYS} days (example setting). This one is older: record a new round instead.`);
  // Only the role that recorded the round, or the infection prevention team, takes it back: a ward cannot
  // remove an audit of itself that the infection prevention team recorded (#296 panel blocker 3).
  if (role && role !== r.byRole && !IPC.includes(role)) {
    throw new CommandError('forbidden', 'This round was recorded by another role. Only the role that recorded it, or the infection prevention team (Infection prevention nurse, Infection prevention lead), may take it back. Ask them, or record a new round.');
  }
  return { events: [ev('ipc.round-voided', r.id, role, st.now, { reason: input.reason })], out: { roundId: r.id }, audit: ['ipc.round-voided', r.id, { reason: input.reason }] };
}
function decideRoom(st, input, role) {
  const room = st.rooms.find((r) => r.id === input.roomId);
  if (!room) throw new CommandError('not-found', 'No isolation room with that id. ospeli_ipc_board lists the rooms.');
  if (input.state === 'closed' && !input.reason) throw invalid(`A closed room needs a reason, picked from: ${CLOSE_REASONS.join(', ')}.`);
  if (input.state !== 'closed' && input.reason) throw invalid('A reason is only for a closed room.');
  const now = st.view.rooms.get(room.id);
  if (input.expectedState !== undefined && (now?.state ?? null) !== input.expectedState && !(now?.state === input.state)) {
    throw conflict(`This room changed since you looked: it is now ${now ? ROOM_STATES[now.state].word.toLowerCase() : 'not recorded'}. Look again before changing it.`, { state: now?.state ?? null });
  }
  if (now?.state === input.state && (now.reason ?? null) === (input.reason ?? null)) return { events: [], out: { roomId: room.id, state: input.state } };
  const data = { state: input.state, ...(input.reason ? { reason: input.reason } : {}) };
  return { events: [ev('ipc.room-state', room.id, role, st.now, data)], out: { roomId: room.id, state: input.state }, audit: ['ipc.room-state', room.id, data] };
}
function decideAsk(st, input, role, actor) {
  areaOr404(st, input.areaId);
  // An agent may only propose from a rule of the guide, and only while the guide is on.
  if (actor?.type === 'agent' && !input.sourceRule) throw new CommandError('forbidden', `An agent may ask for a round only by naming the guide rule it follows (sourceRule: ${GUIDE_RULES.map((g) => g.id).join(', ')}). A person decides.`);
  if (input.sourceRule) {
    if (!guideOn(st.events)) throw conflict('The guide is off, so no round is asked for from its rules. A person may still ask without a rule.');
    // The rule's condition for this area, checked now (the day of the month only decides when the
    // guide starts showing it): no hand hygiene round yet this calendar month.
    const holds = input.sourceRule === 'area-not-audited' && input.audit === 'hand-hygiene'
      && areasAudited(st.view, { areas: [{ id: input.areaId }], today: st.today, offsetMinutes: st.offsetMinutes }).numerator === 0;
    if (!holds) throw conflict('That guide rule does not hold for this area now: it already has a hand hygiene round this month (the rule is about hand hygiene rounds only).');
  }
  const open = st.view.asks.find((a) => a.areaId === input.areaId && a.audit === input.audit && !a.answeredBy);
  if (open) throw conflict(`A ${AUDITS[input.audit].toLowerCase()} round is already asked for in this area (${open.id}, ${dateOf(st, open.at)}).`, { existing: open.id });
  const aid = nextId(st.events, 'ipc.round-asked', 'ask');
  const data = { areaId: input.areaId, audit: input.audit, reason: input.reason, ...(input.sourceRule ? { sourceRule: input.sourceRule } : {}) };
  return { events: [ev('ipc.round-asked', aid, role, st.now, data)], out: { askId: aid }, audit: ['ipc.round-asked', aid, data] };
}

function writeCommand({ name, summary, roles, people = false, witness = false, required, properties, extraOut = {}, target, wardOf, decide, example }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(people ? { agents: false } : {}), ...(witness ? { witness: true } : {}),
    input: { type: 'object', additionalProperties: false, required, properties },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: PROPOSAL_OUT, ...extraOut } },
    target, wardOf,
    async precheck(core, input, { actor } = {}) { decide(await state(core), input, actor?.role, actor); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (evs) => { res = decide(await state(core, evs), input, actor.role, actor); return res.events; });
      if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
      return { status: 'done', ...res.out, events: recs.map((r) => r.seq) };
    },
    example,
  };
}
const SCORE_OUT = { ...RATIO_OUT, description: 'The round\'s own score at once: done out of opportunities, or items met out of items checked.' };
const roomWard = async (core, input) => {
  const r = ISOLATION_ROOMS.find((x) => x.id === input.roomId);
  return r && (await core.getEntity(r.placeId))?.type === 'ward' ? r.placeId : OUTSIDE_WARDS;
};

export const COMMANDS = [
  {
    name: 'ospeli_ipc_board',
    summary: 'Infection prevention at a glance for the phone: each audit area (wards and listed departments) with this month\'s hand hygiene and environment results and any round asked for; each isolation room\'s state (free and clean, in use, being cleaned, closed) with time in state, never who is in it or why; rooms free now; the guide\'s suggestions (empty while the guide is off); and the pick lists. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { areaId: { ...AREA, description: 'Only this area.' }, limit: LIMIT(40, 100, 'areas') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'today', 'month', 'areas', 'total', 'truncated', 'rooms', 'availability', 'guide', 'picks'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, today: { type: 'string' }, month: { type: 'string' }, total: TOTAL, truncated: TRUNCATED,
      areas: { type: 'array', items: { type: 'object', required: ['id', 'name', 'kind', 'handHygiene', 'environment', 'asks'], properties: {
        id: { type: 'string' }, name: { type: 'string' }, kind: { type: 'string' }, handHygiene: { type: 'object' }, environment: { type: 'object' }, asks: { type: 'array' } } } },
      rooms: { type: 'array', items: ROOM_OUT }, availability: { type: 'object' },
      guide: { type: 'object', required: ['on', 'suggestions'], properties: { on: { type: 'boolean' }, suggestions: { type: 'array', items: SUGGESTION_OUT } } },
      picks: { type: 'object' }, offlineNote: { type: 'string' }, note: { type: 'string' } } },
    async run(core, input, { wards } = {}) { return board(core, input, wards ?? null); },
    example: { input: {} },
  },
  {
    name: 'ospeli_ipc_results',
    summary: 'Audit results for the infection prevention lead: the four measures (hand hygiene compliance with its observation coverage, environment audit score, isolation rooms free, areas audited this month) with definitions and sources; each area this month and last; each round in the period with its counts and its follow-up actions (open, overdue, done); and the guide\'s rules with their basis. Areas, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period for the measures and the rounds: the last this many days. Default 28.' },
      format: FORMAT('figures only', 'with definitions, sources, pick lists and what is coming later'), limit: LIMIT(40, 400, 'rounds') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'period', 'kpis', 'byArea', 'rounds', 'total', 'truncated', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, today: { type: 'string', description: 'The site\'s date today.' }, period: { type: 'object' }, month: { type: 'string' }, kpis: { type: 'array', items: KPI_OUT }, byArea: { type: 'array' },
      rounds: { type: 'array', items: { type: 'object', required: ['id', 'audit', 'areaId', 'date', 'byRole', 'actions'], properties: {
        id: { type: 'string' }, audit: { type: 'string' }, areaId: { type: 'string' }, date: { type: 'string' }, byRole: { type: 'string' }, actions: { type: 'object' } } } },
      total: TOTAL, truncated: TRUNCATED,
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array', items: SUGGESTION_OUT } } },
      comingLater: { type: 'array' }, picks: { type: 'object' }, settings: { type: 'object' }, note: { type: 'string' } } },
    async run(core, input) { return results(core, input); },
    example: { input: { format: 'short' } },
  },
  writeCommand({
    name: 'ospeli_ipc_round_record', roles: RECORDERS, witness: true,
    summary: `Record one audit round in an area, as seen. Hand hygiene: opportunities observed (1 to ${MAX_OPPORTUNITIES}), how many had hand hygiene done (missed is the rest), and minutes watched; never who was watched. Environment: each checklist item met, not met or not seen (at least one met or not met). Answers with the round's score at once. The same round again within two minutes is a double tap: nothing new is written. People only: a person who was there records it.`,
    required: ['areaId', 'audit'],
    properties: {
      areaId: AREA, audit: AUDIT,
      opportunities: { type: 'integer', minimum: 1, maximum: MAX_OPPORTUNITIES, description: 'Hand hygiene only: opportunities observed.' },
      done: { type: 'integer', minimum: 0, maximum: MAX_OPPORTUNITIES, description: 'Hand hygiene only: opportunities where hand hygiene was done.' },
      minutes: { type: 'integer', minimum: 1, maximum: 240, description: 'Hand hygiene only: minutes watched.' },
      items: { type: 'object', additionalProperties: false, description: `Environment only: ${ENV_ITEMS.map((i) => `${i.id} (${i.word})`).join('; ')}. Each met, not-met or not-seen.`,
        properties: Object.fromEntries(ENV_ITEMS.map((i) => [i.id, { type: 'string', enum: Object.keys(ITEM_RESULTS), description: `${i.word}: met, not-met or not-seen. Leave it out if you did not look.` }])) },
    },
    extraOut: { roundId: { type: 'string' }, score: SCORE_OUT, already: { type: 'boolean', description: 'true: the same round was saved a moment ago (a double tap); nothing new was written.' } },
    wardOf: areaWard, decide: decideRound,
    example: { input: { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 20, done: 17, minutes: 20 } },
  }),
  writeCommand({
    name: 'ospeli_ipc_round_void', roles: RECORDERS, people: true,
    summary: `Take back an audit round entered by mistake, with a reason picked from a list, within ${VOID_DAYS} days (an example setting). It stays in the log, marked, and leaves every measure. Only the role that recorded the round, or the infection prevention team (ipc-nurse, ipc-lead), may take it back. People only.`,
    required: ['roundId', 'reason'],
    properties: { roundId: ROUND, reason: { type: 'string', enum: VOID_REASONS, description: `Pick one: ${VOID_REASONS.join(', ')}.` } },
    extraOut: { roundId: { type: 'string' } },
    decide: decideVoid,
    example: { input: { roundId: 'ipc-00001', reason: 'Entered by mistake' }, needs: 'A round recorded in the last 7 days and not taken back: ospeli_ipc_results lists the rounds (mayVoid).' },
  }),
  writeCommand({
    name: 'ospeli_ipc_room_set', roles: ROOM_SETTERS, witness: true,
    summary: `Set an isolation room's state as seen: free (free and clean), in-use, cleaning (being cleaned) or closed (with a reason picked from: ${CLOSE_REASONS.join(', ')}). A room's state only: never who is in it or why. The same state again writes nothing. Send expectedState to be refused if someone changed it since you looked. People only: a person who was there records it.`,
    required: ['roomId', 'state'],
    properties: { roomId: { type: 'string', enum: ROOM_IDS, description: 'An isolation room id, for example iso-a1-1. ospeli_ipc_board lists the rooms.' },
      state: { type: 'string', enum: ROOM_STATE_IDS, description: `${ROOM_STATE_IDS.join(', ')}.` },
      reason: { type: 'string', enum: CLOSE_REASONS, description: 'Only with closed.' },
      expectedState: { type: ['string', 'null'], enum: [...ROOM_STATE_IDS, null], description: 'The state you last saw (null: not recorded yet).' } },
    extraOut: { roomId: { type: 'string' }, state: { type: 'string' } },
    target: (input) => ({ id: input.roomId, word: 'isolation room' }), wardOf: roomWard, decide: decideRoom,
    example: { input: { roomId: 'iso-a1-1', state: 'free' } },
  }),
  writeCommand({
    name: 'ospeli_ipc_round_ask', roles: IPC,
    summary: `Ask for an audit round in an area, with a reason picked from a list; it shows on that area's audit screen until a round of that kind is recorded there. An agent may only propose it, naming the guide rule it follows (sourceRule), and only while the guide is on and the rule holds for that area (no hand hygiene round there yet this month); a person accepts or declines. One open ask per area and kind.`,
    required: ['areaId', 'audit', 'reason'],
    properties: { areaId: AREA, audit: AUDIT, reason: { type: 'string', enum: ASK_REASONS, description: `Pick one: ${ASK_REASONS.join(', ')}.` },
      sourceRule: { type: 'string', enum: GUIDE_RULES.map((g) => g.id), description: 'The guide rule this follows. Required for an agent.' } },
    extraOut: { askId: { type: 'string' } },
    target: (input) => ({ id: `${input.areaId}:${input.audit}`, word: 'audit area' }), wardOf: areaWard, decide: decideAsk,
    example: { input: { areaId: 'ward-b2', audit: 'hand-hygiene', reason: 'Not audited this month', sourceRule: 'area-not-audited' } },
  }),
  {
    name: 'ospeli_ipc_guide_set',
    summary: 'Switch the infection prevention guide on or off for this site. The guide is two fixed rules (an area with no hand hygiene round this month; no isolation room free) that suggest; a person decides. With it off, nothing is suggested, an agent\'s proposal from its rules is refused, and everything else works the same. People only.',
    kind: 'write', roles: LEAD, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: 'ipc.guide-set' })) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === 'ipc.guide-set')) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('ipc.guide-set', GUIDE_SUBJECT, actor.role, core.now(), { on: input.on })];
      });
      await core.recordAs(actor, 'ipc.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// The example that needs a round: a ward nurse records one on ward A1.
export async function prepareExample(core, command, { run }) {
  if (command.name !== 'ospeli_ipc_round_void') return {};
  const { roundId } = await run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 12, done: 10, minutes: 20 }, 'ward-nurse');
  return { roundId };
}

// ---- synthetic history: thirty days of Example General Hospital's audit rounds and rooms ----
// Entirely fictional, generic patterns only: most areas get one or two hand hygiene rounds a month,
// mostly on weekday mornings and a few at night or at a weekend; compliance a little lower in busy
// areas; an environment round now and then with sharps and clutter the usual misses; one round
// taken back; isolation rooms moving through in use, being cleaned and free, one closed for a
// fault; one round asked for and answered. Two areas are left with no round this month so the
// guide has something to say. Only events up to the end time.
export function seed({ r, startMs, endMs, entities }) {
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  const wards = entities.filter((e) => e.type === 'ward').map((e) => e.id);
  if (!site || !wards.length) return [];
  const off = site.utcOffsetMinutes;
  const areas = [...wards, ...AUDIT_DEPARTMENTS.filter((d) => entities.some((e) => e.id === d))];
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { if (t >= startMs && t <= endMs) out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const localMidnight = (t) => { const l = t + off * MIN; return l - (l % DAY) - off * MIN; };
  let nRound = 0;
  const rid = () => `ipc-${String(++nRound).padStart(5, '0')}`;
  push(startMs + 13 * MIN, 'ipc.guide-set', GUIDE_SUBJECT, 'ipc-lead', { on: true });
  const busy = { 'ward-a1': 0.72, 'dept-emergency': 0.68 };
  const skip = new Set(['ward-b2', 'dept-outpatients']); // no round in the last days: the guide notices
  const rounds = [];
  for (const a of areas) {
    const n = r.int(2, 3);
    for (let i = 0; i < n; i++) {
      const day = localMidnight(startMs + r.int(1, 29) * DAY);
      const night = r.chance(0.12);
      const t = day + (night ? r.int(20, 23) : r.int(9, 15)) * 3600e3 + r.int(0, 59) * MIN;
      if (skip.has(a) && t > endMs - 20 * DAY) continue;
      rounds.push({ t, a });
    }
    if (r.chance(0.6)) rounds.push({ t: localMidnight(startMs + r.int(2, 28) * DAY) + r.int(9, 14) * 3600e3 + r.int(0, 59) * MIN, a, env: true });
  }
  rounds.sort((x, y) => x.t - y.t);
  const role = (a) => (a === 'dept-emergency' ? 'ae-nic' : r.chance(0.5) ? 'ipc-nurse' : 'ward-nurse');
  let voided = false;
  for (const x of rounds) {
    if (x.t < startMs || x.t > endMs) continue;
    const id = rid();
    if (x.env) {
      const items = {};
      for (const it of ENV_ITEM_IDS) items[it] = r.chance(['sharps', 'clean-used'].includes(it) ? 0.3 : 0.08) ? 'not-met' : r.chance(0.05) ? 'not-seen' : 'met';
      if (!Object.values(items).includes('met')) items.sink = 'met';
      push(x.t, 'ipc.round-recorded', id, role(x.a), { audit: 'environment', areaId: x.a, items });
      continue;
    }
    const opportunities = r.int(12, 30);
    const p = busy[x.a] ?? 0.82;
    let done = 0;
    for (let k = 0; k < opportunities; k++) if (r.chance(p)) done++;
    push(x.t, 'ipc.round-recorded', id, role(x.a), { audit: 'hand-hygiene', areaId: x.a, opportunities, done, minutes: r.pick([20, 20, 30, 45]) });
    if (!voided && x.t > startMs + 5 * DAY) { voided = true; push(x.t + 25 * MIN, 'ipc.round-voided', id, 'ipc-nurse', { reason: 'Counted twice' }); }
  }
  // One round asked for, answered by the next environment round there.
  const envFirst = rounds.find((x) => x.env && x.t > startMs + 3 * DAY && x.t <= endMs);
  if (envFirst) push(envFirst.t - 2 * DAY, 'ipc.round-asked', 'ask-00001', 'ipc-lead', { areaId: envFirst.a, audit: 'environment', reason: 'Asked by the infection prevention lead' });
  // Isolation rooms: each moves between in use, being cleaned and free; one closed for a fault near the end.
  for (const room of ISOLATION_ROOMS) {
    if (!entities.some((e) => e.id === room.placeId)) continue;
    const setter = room.placeId === 'dept-emergency' ? 'ae-nic' : 'ward-nurse';
    let t = startMs + r.int(1, 20) * 3600e3;
    let st = r.chance(0.5) ? 'in-use' : 'free';
    push(t, 'ipc.room-state', room.id, setter, { state: st });
    while (t < endMs) {
      if (st === 'in-use') { t += r.lognormal(3.5, 0.6) * DAY; st = 'cleaning'; } else if (st === 'cleaning') { t += r.int(60, 180) * MIN; st = 'free'; } else { t += r.lognormal(0.8, 0.8) * DAY; st = 'in-use'; }
      push(t, 'ipc.room-state', room.id, setter, { state: st });
    }
  }
  push(endMs - 2 * DAY, 'ipc.room-state', 'iso-b1-2', 'ward-nurse', { state: 'closed', reason: 'Ventilation fault' });
  // Keep each room's last state the one the replay ends with: drop room events after the closure.
  return out.filter((e) => !(e.subject === 'iso-b1-2' && e.type === 'ipc.room-state' && e.t > endMs - 2 * DAY)).sort((x, y) => x.t - y.t);
}
