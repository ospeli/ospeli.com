// Staffing and rosters (area C1): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests and
// on a site's own server.
//
// Slice 1. The roster itself is the shared roster or shift object (core/rosters.js): this pack
// adds two teams (SHIFT_TEAMS) and gets ospeli_rosters_* for planning, counting who is there at the
// start of a shift, and late changes. On top of it the module adds gaps on shifts that have not
// started (raised by a person, marked covered by a person: staff pool, extra hours, agency, moved
// from another area), three reads for the screens (gaps today and tomorrow, the week, the overview
// by unit), four measures and a guide of two fixed rules with one switch.
// Measure flows, never people: counts of places by staff role. No name, staff number, phone or
// person's hours anywhere; nothing ranks staff. Every write records the app role, never a person.
// People decide, Ospeli suggests: an agent's write is a proposal a person accepts. Nothing here
// calls a model.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS,
  isSynthetic, placeOrNull, OUTSIDE_WARDS, OMITTED, OMITTED_NOTE, omittedOut, MIN, HOUR,
} from '../../core/kit.js';
import { currentWords } from '../../core/model.js';
import { SHIFT_ID_PATTERN, DATE_PATTERN, ROSTER_EVENT_TYPES, COVER_TYPES, staffingOf, localDate, addDays, validDate, shiftMoments, nextId, RECORD_EARLY_MINUTES, LATE_CHANGE_HOURS_AFTER_END } from '../../core/rosters.js';
import {
  SHIFT_TEAMS, GRADE_WORDS, GAP_COVER, GAP_COVER_KEYS, CLOSE_REASONS, UNCOVER_REASONS, GAP_ID_PATTERN, GAP_EVENT_TYPES, GUIDE_RULES, KPIS as KPI_DEFS, NO_TARGET, SOON_HOURS,
  deriveStaffing, gapLeft, gapState, GAP_STATE_WORDS, gapsOf, shiftWord, dayWord, gradeCount, fillRate, unfilledHours, coveredBeforeStart, timeToCover, timeToCover90, byUnit,
  guideOn, ruleGapsSoon, ruleNotCounted,
} from './logic.js';

export { SHIFT_TEAMS };
export const id = 'staffing';
export const PREFIX = 'ospeli_staffing_';
export const EVENT_PREFIX = 'staffing.';
export const KPIS = KPI_DEFS.map((k) => ({ ...k, targetText: NO_TARGET }));

const GAP_ROLES = ['ward-nurse', 'ae-nic', 'staffing-coordinator', 'unit-manager'];
const GUIDE_ROLES = ['staffing-coordinator', 'unit-manager'];
const REPEAT = 2 * MIN; // the same raise or cover again within this time is a double tap
export const NOT_FOR = 'Operations only. A roster here is staffing levels by staff role: places needed, filled and covered. It holds no names, staff numbers or any person\'s hours, never scores or ranks staff, and does not work out how many staff patients need: the numbers needed are set locally.';
const PLANNED = [
  { id: 'credentials', text: 'Credentials in date, as counts by unit: planned' },
  { id: 'trends', text: 'Trends with control limits: planned, needs more weeks of history' },
  { id: 'wisn', text: 'Staff needed by workload (WHO WISN method): planned' },
];
const pickList = (o) => Object.entries(o).map(([k, w]) => `${k} (${w})`).join(', ');

// ---- reading the record ----
async function ctx(core, events = null) {
  const [evs, ents] = await Promise.all([events ?? core.events({ type: [...ROSTER_EVENT_TYPES, ...GAP_EVENT_TYPES, 'staffing.guide-set'] }), core.listEntities()]);
  const mine = events ? evs.filter((e) => ROSTER_EVENT_TYPES.includes(e.type) || e.type.startsWith(EVENT_PREFIX)) : evs;
  const entities = new Map(ents.map((e) => [e.id, e]));
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = core.now();
  const placeName = (pid) => { const p = entities.get(pid); return p ? currentWords(p.name) : 'a place no longer on this site'; };
  return { core, events: mine, entities, offsetMinutes, now, today: localDate(now, offsetMinutes), placeName, st: deriveStaffing(mine) };
}
// What an agent may see: shifts on its wards; a department only when it may see every ward (#126).
function seenBy(c, allowed) {
  if (!allowed) return null;
  const wards = [...c.entities.values()].filter((e) => e.type === 'ward').map((e) => e.id);
  const everyWard = wards.length > 0 && wards.every((w) => allowed.has(w));
  return (s) => { const p = c.entities.get(s.placeId); return p?.type === 'ward' ? allowed.has(p.id) : everyWard; };
}
async function gateOfPlace(core, pid) {
  const p = pid ? await placeOrNull(core, pid) : null;
  if (!p) return null;
  return p.type === 'ward' ? p.id : OUTSIDE_WARDS;
}
const wardOfShift = async (core, input) => { const s = (await ctx(core)).st.shifts.get(input.shiftId); return s ? gateOfPlace(core, s.placeId) : null; };
const wardOfGap = async (core, input) => { const c = await ctx(core); const g = c.st.gaps.get(input.gapId); return g ? gateOfPlace(core, g.placeId) : null; };

const unitsOf = (c, seen) => [...new Set([...c.st.patterns.values()].map((p) => p.placeId))]
  .filter((pid) => !seen || seen({ placeId: pid })).map((pid) => ({ id: pid, name: c.placeName(pid), type: c.entities.get(pid)?.type ?? null }));

function gapOut(c, g) {
  const st = gapState(g, c.st.shifts.get(g.shiftId));
  return { gapId: g.id, grade: g.grade, gradeWord: GRADE_WORDS[g.grade] || g.grade, count: g.count, covered: g.covered, left: gapLeft(g), state: st, stateName: GAP_STATE_WORDS[st],
    raisedAt: g.raisedAt, raisedByRole: g.raisedByRole, coveredAt: g.coveredAt, closedReason: g.closedReason,
    covers: g.covers.map((x) => ({ at: x.at, cover: x.cover, coverWord: GAP_COVER[x.cover], count: x.count, byRole: x.byRole })),
    takenBack: g.takenBack.map((x) => ({ at: x.at, cover: x.cover, coverWord: GAP_COVER[x.cover], count: x.count, byRole: x.byRole, reason: x.reason })) };
}
function shiftOut(c, s, { short = false } = {}) {
  const t = Date.parse(c.now);
  const recorded = s.state === 'recorded';
  const rows = staffingOf(s);
  const gaps = gapsOf(c.st, s.id);
  const roles = rows.map((r) => {
    const mine = gaps.filter((g) => g.grade === r.staffRole);
    return { grade: r.staffRole, gradeWord: GRADE_WORDS[r.staffRole] || r.staffRole, needed: r.needed, filled: r.filled, notCovered: r.notCovered,
      own: r.own, staffPool: r.staffPool, extraHours: r.extraHours, agency: r.agency, moved: r.moved,
      openGaps: recorded ? 0 : mine.reduce((n, g) => n + gapLeft(g), 0), covered: mine.reduce((n, g) => n + g.covered, 0),
      ...(short ? {} : { gaps: mine.map((g) => gapOut(c, g)) }) };
  });
  const sum = (k) => roles.reduce((n, r) => n + (r[k] ?? 0), 0);
  return {
    shiftId: s.id, placeId: s.placeId, placeName: c.placeName(s.placeId), team: s.team, date: s.date, day: dayWord(s.date, c.today), shift: shiftWord(s),
    start: s.start, end: s.end, startAt: s.startAt, endAt: s.endAt, state: s.state, started: t >= Date.parse(s.startAt), ended: t >= Date.parse(s.endAt),
    mayCount: !recorded && t >= Date.parse(s.startAt) - RECORD_EARLY_MINUTES * MIN && t <= Date.parse(s.endAt) + LATE_CHANGE_HOURS_AFTER_END * HOUR,
    mayRaise: !recorded && t < Date.parse(s.endAt),
    needed: sum('needed'), filled: recorded ? sum('filled') : null, notCovered: recorded ? sum('notCovered') : null, openGaps: sum('openGaps'), roles,
  };
}
const byStart = (a, b) => (a.startAt < b.startAt ? -1 : a.startAt > b.startAt ? 1 : a.id < b.id ? -1 : 1);
function suggestions(c, seen, placeId = null) {
  if (!guideOn(c.events)) return { on: false, suggestions: [] };
  const only = (s) => (!placeId || s.placeId === placeId) && (!seen || seen(s));
  const o = { now: c.now, offsetMinutes: c.offsetMinutes, placeName: c.placeName, seen: only };
  return { on: true, suggestions: [...ruleNotCounted(c.st, o), ...ruleGapsSoon(c.st, o)] };
}
// Places raised as gaps and not covered, on this unit's shifts today and tomorrow that have not ended
// and are not counted yet (once counted, the count says it).
function openGapsNow(c, placeId) {
  const t = Date.parse(c.now); const last = addDays(c.today, 1);
  let n = 0;
  for (const g of c.st.gaps.values()) {
    const s = c.st.shifts.get(g.shiftId);
    if (s.placeId === placeId && s.state !== 'recorded' && s.date <= last && Date.parse(s.endAt) > t) n += gapLeft(g);
  }
  return n;
}
function placeIn(c, pid) {
  if (pid && !c.entities.has(pid)) throw new CommandError('not-found', 'No place with that id. ospeli_staffing_gaps lists the units with a roster, for example ward-a1.');
}

// ---- what each write decides: refuse (throw), or { out, events, audit } ----
const invalid = (why, detail = null) => new CommandError('invalid-input', why, detail);
const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
const ev = (type, subject, role, at, data) => ({ type, subject, actorRole: role, at, data });
function mayOnTeam(c, s, role) {
  const team = c.st.teams.get(s.team);
  const ok = !role || team.recordRoles.includes(role) || team.planRoles.includes(role);
  if (!ok) throw new CommandError('forbidden', `This role does not work with the ${team.word.toLowerCase()}'s roster. That is for: ${[...new Set([...team.recordRoles, ...team.planRoles])].join(', ')}.`);
}
function shiftOr404(c, sid, seen = null) {
  const s = c.st.shifts.get(sid);
  if (!s || (seen && !seen(s))) throw new CommandError('not-found', 'No shift with that id on this module\'s roster. ospeli_staffing_gaps lists today\'s and tomorrow\'s shifts.');
  return s;
}
function gapOr404(c, gid, seen = null) {
  const g = c.st.gaps.get(gid);
  if (!g || (seen && !seen(c.st.shifts.get(g.shiftId)))) throw new CommandError('not-found', 'No gap with that id. ospeli_staffing_gaps lists the open ones.');
  return g;
}
const COUNTED = 'This shift has been counted at its start, so the count is the record now. Mark cover on the shift instead (ospeli_rosters_late_change, up, with the way it was covered).';
const DECIDE = {
  raise(c, input, role, seen) {
    const s = shiftOr404(c, input.shiftId, seen);
    mayOnTeam(c, s, role);
    if (s.state === 'recorded') throw conflict(COUNTED, { state: 'recorded' });
    if (Date.parse(c.now) >= Date.parse(s.endAt)) throw conflict('This shift has ended. A gap is raised on a shift that has not ended.');
    const r = s.roles.find((x) => x.staffRole === input.grade);
    if (!r) throw invalid(`This shift has these staff roles: ${s.roles.map((x) => x.staffRole).join(', ')}.`, { grades: s.roles.map((x) => x.staffRole) });
    const t = Date.parse(c.now);
    const twin = gapsOf(c.st, s.id).find((g) => !g.closedAt && g.grade === input.grade && g.count === input.count && g.raisedByRole === role && t - Date.parse(g.raisedAt) < REPEAT);
    if (twin) return { out: { gapId: twin.id, state: gapState(twin, s) }, events: [] };
    const open = gapsOf(c.st, s.id).filter((g) => g.grade === input.grade).reduce((n, g) => n + gapLeft(g), 0);
    if (open + input.count > r.needed) throw invalid(`The shift needs ${r.needed} ${GRADE_WORDS[r.staffRole].toLowerCase()} in all and ${open} already open as gaps, so at most ${r.needed - open} more.`, { needed: r.needed, open });
    const gid = nextId(c.events, 'staffing.gap-raised', 'gap')();
    const data = { shiftId: s.id, grade: input.grade, count: input.count };
    return { out: { gapId: gid, state: 'open' }, events: [ev('staffing.gap-raised', gid, role, c.now, data)], audit: ['staffing.gap-raised', gid, { ...data, placeId: s.placeId }] };
  },
  cover(c, input, role, seen) {
    const g = gapOr404(c, input.gapId, seen);
    const s = c.st.shifts.get(g.shiftId);
    mayOnTeam(c, s, role);
    const count = input.count ?? 1;
    const t = Date.parse(c.now);
    const twin = g.covers.find((x) => x.byRole === role && x.cover === input.cover && x.count === count && t - Date.parse(x.at) < REPEAT);
    if (twin) return { out: { gapId: g.id, state: gapState(g, s), left: gapLeft(g) }, events: [] };
    if (g.closedAt) throw conflict('This gap was closed.', { state: 'closed' });
    if (!gapLeft(g)) throw conflict('This gap is already covered.', { state: 'covered' });
    if (s.state === 'recorded') throw conflict(COUNTED, { state: 'counted' });
    if (count > gapLeft(g)) throw invalid(`Only ${gapLeft(g)} left to cover on this gap.`, { left: gapLeft(g) });
    const data = { cover: input.cover, count };
    const left = gapLeft(g) - count;
    return { out: { gapId: g.id, state: left ? 'open' : 'covered', left }, events: [ev('staffing.gap-covered', g.id, role, c.now, data)], audit: ['staffing.gap-covered', g.id, data] };
  },
  close(c, input, role, seen) {
    const g = gapOr404(c, input.gapId, seen);
    const s = c.st.shifts.get(g.shiftId);
    mayOnTeam(c, s, role);
    if (g.closedAt) return { out: { gapId: g.id, state: 'closed', left: 0 }, events: [] };
    if (!gapLeft(g)) throw conflict('This gap is already covered, so there is nothing to close.', { state: 'covered' });
    if (s.state === 'recorded') throw conflict(COUNTED, { state: 'counted' });
    return { out: { gapId: g.id, state: 'closed', left: 0 }, events: [ev('staffing.gap-closed', g.id, role, c.now, { reason: input.reason })], audit: ['staffing.gap-closed', g.id, { reason: input.reason }] };
  },
  uncover(c, input, role, seen) {
    const g = gapOr404(c, input.gapId, seen);
    const s = c.st.shifts.get(g.shiftId);
    mayOnTeam(c, s, role);
    const t = Date.parse(c.now);
    const twin = g.takenBack.find((x) => x.byRole === role && x.reason === input.reason && t - Date.parse(x.at) < REPEAT);
    if (twin && !g.covers.length) return { out: { gapId: g.id, state: gapState(g, s), left: gapLeft(g) }, events: [] };
    if (g.closedAt) throw conflict('This gap was closed.', { state: 'closed' });
    if (s.state === 'recorded') throw conflict(COUNTED, { state: 'counted' });
    if (!g.covers.length) throw conflict('Nothing to take back: no cover is marked on this gap.', { state: gapState(g, s) });
    const last = g.covers.at(-1);
    return { out: { gapId: g.id, state: 'open', left: gapLeft(g) + last.count }, events: [ev('staffing.gap-cover-taken-back', g.id, role, c.now, { reason: input.reason })],
      audit: ['staffing.gap-cover-taken-back', g.id, { reason: input.reason, cover: last.cover, count: last.count }] };
  },
};
function write(verb) {
  return {
    async precheck(core, input, { actor, wards } = {}) { const c = await ctx(core); DECIDE[verb](c, input, actor?.role, seenBy(c, wards)); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (evs) => { res = DECIDE[verb](await ctx(core, evs), input, actor.role, null); return res.events; });
      if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
      return { status: 'done', ...res.out, events: recs.map((r) => r.seq) };
    },
  };
}

// ---- schemas ----
const SHIFT_ID = { type: 'string', pattern: SHIFT_ID_PATTERN, maxLength: 20, description: 'A shift id, for example shift-00001: from ospeli_staffing_gaps or ospeli_staffing_week.' };
const GAP_ID = { type: 'string', pattern: GAP_ID_PATTERN, maxLength: 20, description: 'A gap id, for example gap-00001: from ospeli_staffing_gaps.' };
const GRADE = { type: 'string', enum: Object.keys(GRADE_WORDS), description: `A staff role (grade) of the shift: ${pickList(GRADE_WORDS)}. A role, never a person.` };
const PLACE = { ...ID, description: 'Only this unit (a ward or the emergency department), for example ward-a1.' };
const DATE = { type: 'string', pattern: DATE_PATTERN, maxLength: 10 };
const ROLE_OUT = { type: 'object', required: ['grade', 'needed'], properties: { grade: { type: 'string' }, gradeWord: { type: 'string' }, needed: { type: 'integer' },
  filled: { type: ['integer', 'null'], description: 'How many were there (after late changes). null: not counted yet.' }, notCovered: { type: ['integer', 'null'] },
  own: { type: ['integer', 'null'] }, staffPool: { type: ['integer', 'null'] }, extraHours: { type: ['integer', 'null'] }, agency: { type: ['integer', 'null'] }, moved: { type: ['integer', 'null'] },
  openGaps: { type: 'integer', description: 'Places raised as gaps and not yet covered (0 once the shift is counted: the count says it).' }, covered: { type: 'integer' }, gaps: { type: 'array' } } };
const SHIFT_OUT = { type: 'object', required: ['shiftId', 'placeId', 'date', 'state', 'roles'], properties: {
  shiftId: { type: 'string' }, placeId: { type: 'string' }, placeName: { type: 'string' }, team: { type: 'string' }, date: { type: 'string' }, day: { type: 'string', description: 'today, tomorrow, yesterday or the date.' },
  shift: { type: 'string', description: 'day, night, or the times.' }, start: { type: 'string' }, end: { type: 'string' }, startAt: TIME, endAt: TIME,
  state: { type: 'string', enum: ['planned', 'recorded'] }, started: { type: 'boolean' }, ended: { type: 'boolean' },
  mayCount: { type: 'boolean', description: 'true: who is there can be counted now (ospeli_rosters_record).' }, mayRaise: { type: 'boolean', description: 'true: a gap can be raised (not counted, not ended).' },
  needed: { type: 'integer' }, filled: { type: ['integer', 'null'] }, notCovered: { type: ['integer', 'null'] }, openGaps: { type: 'integer' }, roles: { type: 'array', items: ROLE_OUT } } };
const GUIDE_OUT = { type: 'object', required: ['on', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' },
  suggestions: { type: 'array', items: { type: 'object', required: ['rule', 'id', 'text', 'why', 'basis'] } } } };
const WRITE_OUT = { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, gapId: GAP_ID, state: { type: 'string', enum: Object.keys(GAP_STATE_WORDS) },
  left: { type: 'integer', minimum: 0 }, events: { ...EVENT_SEQS, description: 'Sequence numbers of the events written. Empty when the same thing was already saved.' }, proposal: PROPOSAL_OUT } };
const UNITS = { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, type: { type: ['string', 'null'] } } } };

export const COMMANDS = [
  {
    name: 'ospeli_staffing_gaps',
    summary: `Today's and tomorrow's shifts for each unit with a roster (a night that started yesterday and is still running included), in start order: for each staff role, places needed, and either how many were there (once counted at the start, with how cover came: own staff, extra hours, staff pool, agency, moved from another area) or the gaps raised and still open. Also the units, and the guide's suggestions (empty while the guide is off). Counts by role only, never people. Read-only.`,
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { placeId: PLACE, limit: LIMIT(60, 300, 'shifts') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'today', 'units', 'shifts', 'total', 'truncated', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, today: { type: 'string' }, units: UNITS, shifts: { type: 'array', items: SHIFT_OUT }, total: TOTAL, truncated: TRUNCATED,
      counts: { type: 'object', description: 'openGaps (places raised and not covered on shifts not counted yet), shortNow (places not covered on counted shifts still running or to come), notCounted (started shifts not counted).' },
      guide: GUIDE_OUT, coverTypes: { type: 'array' }, closeReasons: { type: 'array' }, uncoverReasons: { type: 'array' }, note: { type: 'string' }, omitted: OMITTED, omittedNote: OMITTED_NOTE } },
    wardOf: (core, input) => (input.placeId ? gateOfPlace(core, input.placeId) : null),
    async run(core, input, { wards: allowed } = {}) {
      const c = await ctx(core);
      placeIn(c, input.placeId);
      const seen = seenBy(c, allowed);
      const t = Date.parse(c.now); const last = addDays(c.today, 1);
      const matching = [...c.st.shifts.values()].filter((s) => (!input.placeId || s.placeId === input.placeId) && s.date <= last && Date.parse(s.endAt) > t).sort(byStart);
      const mine = seen ? matching.filter(seen) : matching;
      const cut = page(mine, input.limit, 60);
      const shifts = cut.items.map((s) => shiftOut(c, s));
      const counts = { openGaps: 0, shortNow: 0, notCounted: 0 };
      for (const s of mine.map((x) => shiftOut(c, x, { short: true }))) {
        counts.openGaps += s.openGaps;
        if (s.state === 'recorded') counts.shortNow += s.notCovered; else if (s.started) counts.notCounted++;
      }
      const omitted = omittedOut(allowed, matching.length - mine.length, ['shift', 'shifts'], !!input.placeId);
      return {
        asOf: c.now, synthetic: await isSynthetic(core), today: c.today, units: unitsOf(c, seen), shifts, total: cut.total, truncated: cut.truncated, counts,
        guide: { ...suggestions(c, seen, input.placeId), rules: GUIDE_RULES.map((r) => ({ ...r })) },
        coverTypes: GAP_COVER_KEYS.map((k) => ({ id: k, word: GAP_COVER[k] })), closeReasons: [...CLOSE_REASONS], uncoverReasons: [...UNCOVER_REASONS], note: NOT_FOR,
        ...(omitted.omitted != null ? { omitted: omitted.omitted } : {}), ...(omitted.note ? { omittedNote: omitted.note } : {}),
      };
    },
    example: { input: { placeId: 'ward-a1' } },
  },
  {
    name: 'ospeli_staffing_week',
    summary: 'The roster for a run of days (default 7 from today) for one unit or every unit: each shift with places needed by staff role, filled and not covered once counted, and open gaps before that. Counts by role only, never people. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      placeId: PLACE, from: { ...DATE, description: 'First day, YYYY-MM-DD on the site\'s own calendar. Default today.' },
      days: { type: 'integer', minimum: 1, maximum: 14, description: 'How many days, 1 to 14. Default 7.' },
      format: FORMAT('each shift with its totals and each role\'s numbers', 'each role\'s gaps too'), limit: LIMIT(200, 500, 'shifts') } },
    output: { type: 'object', required: 'asOf synthetic from to units shifts total truncated'.split(' '), properties: {
      asOf: TIME, synthetic: SYNTHETIC, from: { type: 'string' }, to: { type: 'string' }, today: { type: 'string' }, units: UNITS, shifts: { type: 'array', items: SHIFT_OUT },
      counts: { type: 'object' }, total: TOTAL, truncated: TRUNCATED, note: { type: 'string' }, omitted: OMITTED, omittedNote: OMITTED_NOTE } },
    wardOf: (core, input) => (input.placeId ? gateOfPlace(core, input.placeId) : null),
    async run(core, input, { wards: allowed } = {}) {
      const c = await ctx(core);
      placeIn(c, input.placeId);
      const from = input.from ?? c.today;
      if (!validDate(from)) throw invalid('from is a real date, YYYY-MM-DD.');
      const to = addDays(from, (input.days ?? 7) - 1);
      const seen = seenBy(c, allowed);
      const matching = [...c.st.shifts.values()].filter((s) => (!input.placeId || s.placeId === input.placeId) && s.date >= from && s.date <= to).sort(byStart);
      const mine = seen ? matching.filter(seen) : matching;
      const cut = page(mine, input.limit, 200);
      const counts = { shifts: mine.length, counted: 0, withShortRole: 0, openGaps: 0 };
      for (const s of mine.map((x) => shiftOut(c, x, { short: true }))) {
        if (s.state === 'recorded') { counts.counted++; if (s.notCovered) counts.withShortRole++; }
        counts.openGaps += s.openGaps;
      }
      const omitted = omittedOut(allowed, matching.length - mine.length, ['shift', 'shifts'], !!input.placeId);
      return {
        asOf: c.now, synthetic: await isSynthetic(core), from, to, today: c.today, units: unitsOf(c, seen),
        shifts: cut.items.map((s) => shiftOut(c, s, { short: input.format === 'short' })), counts, total: cut.total, truncated: cut.truncated, note: NOT_FOR,
        ...(omitted.omitted != null ? { omitted: omitted.omitted } : {}), ...(omitted.note ? { omittedNote: omitted.note } : {}),
      };
    },
    example: { input: { placeId: 'ward-a1', format: 'short' } },
  },
  {
    name: 'ospeli_staffing_overview',
    summary: 'Staffing at a glance for the last days (default 28): the four measures, each with its definition, what it counts and leaves out, and its source (fill rate, unfilled hours, gaps covered before the shift, time to cover a gap), the same by unit, the guide\'s suggestions with their reasons and basis (empty while off), and what is planned. Units and staff roles, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: the last this many days, today included, up to now. Default 28.' },
      format: FORMAT('the values without their definitions', 'each value with its definition and source') } },
    output: { type: 'object', required: 'asOf synthetic from to kpis byUnit guide planned note'.split(' '), properties: {
      asOf: TIME, synthetic: SYNTHETIC, from: { type: 'string' }, to: { type: 'string' },
      kpis: { type: 'array', items: { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: { id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'] } } } },
      byUnit: { type: 'array' }, guide: GUIDE_OUT, planned: { type: 'array' }, note: { type: 'string' }, omitted: OMITTED, omittedNote: OMITTED_NOTE } },
    async run(core, input, { wards: allowed } = {}) {
      const c = await ctx(core);
      const seen = seenBy(c, allowed);
      const from = addDays(c.today, -((input.days ?? 28) - 1));
      const since = shiftMoments(from, '00:00', '23:59', c.offsetMinutes).startAt; const until = c.now;
      const o = { since, until, now: c.now, seen };
      const f = fillRate(c.st, o); const u = unfilledHours(c.st, o); const b = coveredBeforeStart(c.st, o); const tc = timeToCover(c.st, o); const t90 = timeToCover90(c.st, o);
      const values = {
        'staffing-fill-rate': { value: f.value, numerator: f.numerator, denominator: f.denominator, beside: `${f.recorded} shifts counted; ${f.notRecorded} started and not counted` },
        'staffing-unfilled-hours': { value: u.value, numerator: u.numerator, denominator: u.denominator, beside: u.share == null ? 'No counted shifts' : `${u.share} % of the place-hours needed` },
        'staffing-covered-before-start': { value: b.value, numerator: b.numerator, denominator: b.denominator, beside: `${b.numerator} of ${b.denominator} gaps` },
        'staffing-time-to-cover': { value: tc.value, numerator: tc.numerator, denominator: null, beside: t90.value == null ? `${tc.numerator} gaps covered` : `${tc.numerator} gaps covered; 90th percentile ${t90.value} h` },
      };
      const short = input.format === 'short';
      const omitted = omittedOut(allowed, seen ? [...c.st.shifts.values()].filter((s) => !seen(s)).length : 0, ['shift', 'shifts']);
      return {
        asOf: c.now, synthetic: await isSynthetic(core), from, to: c.today,
        kpis: KPIS.map((k) => ({ ...(short ? { id: k.id, name: k.name, unit: k.unit } : { ...k }), ...values[k.id] })),
        // Each unit with its gaps open now on today's and tomorrow's shifts, the most open gaps first.
        byUnit: byUnit(c.st, o).map((r) => ({ ...r, placeName: c.placeName(r.placeId), openGaps: openGapsNow(c, r.placeId) })).sort((a, b) => b.openGaps - a.openGaps),
        guide: { ...suggestions(c, seen), rules: GUIDE_RULES.map((r) => ({ ...r })) }, planned: PLANNED.map((p) => ({ ...p })), note: NOT_FOR,
        ...(omitted.omitted != null ? { omitted: omitted.omitted } : {}), ...(omitted.note ? { omittedNote: omitted.note } : {}),
      };
    },
    example: { input: { format: 'short' } },
  },
  {
    name: 'ospeli_staffing_gap_raise',
    summary: `Raise a gap on a shift that has not been counted yet: one staff role (grade) and how many places nobody is booked for (1 up to the number needed, less any gaps already open). By picks only, no names, no reasons about a person. Once the shift is counted at its start the count is the record and cover is a late change on the shift. The same raise again within two minutes is already saved. An agent's call becomes a proposal for a person.`,
    kind: 'write', roles: GAP_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['shiftId', 'grade', 'count'], properties: {
      shiftId: SHIFT_ID, grade: GRADE, count: { type: 'integer', minimum: 1, maximum: 99, description: 'How many places of that role are not covered.' } } },
    output: WRITE_OUT,
    target: (input) => ({ id: `${input.shiftId}:${input.grade}`, word: 'gap' }),
    wardOf: wardOfShift,
    ...write('raise'),
    example: { input: { shiftId: 'shift-00001', grade: 'registered-nurse', count: 1 }, needs: 'A shift that is not counted and has not ended, with that staff role: ospeli_staffing_gaps lists today\'s and tomorrow\'s shifts with their ids (shift-00001 is an example id).' },
  },
  {
    name: 'ospeli_staffing_gap_cover',
    summary: `Mark a gap covered, all or part of it (count, default 1), and how: ${pickList(GAP_COVER)}. A person decides and records it; Ospeli contacts nobody. Refused once the shift is counted (then use a late change on the shift). The same cover again within two minutes is already saved. An agent's call becomes a proposal for a person.`,
    kind: 'write', roles: GAP_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['gapId', 'cover'], properties: {
      gapId: GAP_ID, cover: { type: 'string', enum: GAP_COVER_KEYS, description: pickList(GAP_COVER) },
      count: { type: 'integer', minimum: 1, maximum: 99, description: 'How many places this covers. Default 1.' } } },
    output: WRITE_OUT,
    target: (input) => ({ id: input.gapId, word: 'gap' }),
    wardOf: wardOfGap,
    ...write('cover'),
    example: { input: { gapId: 'gap-00001', cover: 'staffPool' }, needs: 'An open gap on a shift not counted yet: ospeli_staffing_gap_raise makes one and ospeli_staffing_gaps lists them (gap-00001 is an example id).' },
  },
  {
    name: 'ospeli_staffing_gap_close',
    summary: `Close an open gap without cover, with a reason: ${CLOSE_REASONS.join(', ')}. Nothing about a person. A closed gap is left out of the measures. An agent's call becomes a proposal for a person.`,
    kind: 'write', roles: GAP_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['gapId', 'reason'], properties: {
      gapId: GAP_ID, reason: { type: 'string', enum: CLOSE_REASONS, description: CLOSE_REASONS.join(', ') } } },
    output: WRITE_OUT,
    target: (input) => ({ id: input.gapId, word: 'gap' }),
    wardOf: wardOfGap,
    ...write('close'),
    example: { input: { gapId: 'gap-00001', reason: 'Raised in error' }, needs: 'An open gap on a shift not counted yet: ospeli_staffing_gap_raise makes one and ospeli_staffing_gaps lists them (gap-00001 is an example id).' },
  },
  {
    name: 'ospeli_staffing_gap_uncover',
    summary: `Take back the last cover marked on a gap, with a reason: ${UNCOVER_REASONS.join(', ')}. The cover and the take-back both stay in the log; the gap is open again and every measure is as if the cover had not been marked. Refused once the shift is counted (then use a late change on the shift). The same take-back again within two minutes is already saved. An agent's call becomes a proposal for a person.`,
    kind: 'write', roles: GAP_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['gapId', 'reason'], properties: {
      gapId: GAP_ID, reason: { type: 'string', enum: UNCOVER_REASONS, description: UNCOVER_REASONS.join(', ') } } },
    output: WRITE_OUT,
    target: (input) => ({ id: input.gapId, word: 'gap' }),
    wardOf: wardOfGap,
    ...write('uncover'),
    example: { input: { gapId: 'gap-00001', reason: 'Marked covered by mistake' }, needs: 'A gap with a cover marked, on a shift not counted yet: ospeli_staffing_gap_cover marks one and ospeli_staffing_gaps lists them (gap-00001 is an example id).' },
  },
  {
    name: 'ospeli_staffing_guide_set',
    summary: `Switch the staffing guide on or off for this site. The guide is two fixed rules (open gaps on shifts starting in the next ${SOON_HOURS} hours; a running shift not counted) that suggest; people decide. With it off every screen, list and measure works the same. People only (staffing coordinator, unit manager).`,
    kind: 'write', roles: GUIDE_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) {
      if (guideOn(await core.events({ type: 'staffing.guide-set' })) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
    },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('staffing.guide-set', 'staffing-guide', actor.role, core.now(), { on: input.on })];
      });
      await core.recordAs(actor, 'staffing.guide-set', 'staffing-guide', { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// Examples that need a gap or a shift not counted yet: made the way a person makes them on screen.
export async function prepareExample(core, command, { run }) {
  if (!['ospeli_staffing_gap_raise', 'ospeli_staffing_gap_cover', 'ospeli_staffing_gap_close', 'ospeli_staffing_gap_uncover'].includes(command.name)) return {};
  const { shifts } = await run('ospeli_staffing_gaps', { limit: 300 }, 'staffing-coordinator');
  const s = shifts.find((x) => x.mayRaise && !x.started && x.roles.some((r) => r.needed > r.openGaps));
  if (!s) return {};
  const grade = s.roles.find((r) => r.needed > r.openGaps).grade;
  if (command.name === 'ospeli_staffing_gap_raise') return { shiftId: s.shiftId, grade };
  const { gapId } = await run('ospeli_staffing_gap_raise', { shiftId: s.shiftId, grade, count: 1 }, 'staffing-coordinator');
  if (command.name === 'ospeli_staffing_gap_uncover') await run('ospeli_staffing_gap_cover', { gapId, cover: 'staffPool' }, 'staffing-coordinator');
  return { gapId };
}

// ---- synthetic history: Example General Hospital's ward nursing and emergency department rosters ----
// Generic patterns only, entirely fictional: each ward and the emergency department has a day and a
// night pattern, planned from the start of the history to a week ahead. Most shifts are counted at
// their start; a few are left uncounted. Gaps are raised a day or two ahead, more on nights and
// weekends; most are covered before the start (staff pool most often, then extra hours, agency,
// moved from another area), some are not and show as places not covered at the count, and a few
// are covered by a late change during the shift. At the end: open gaps today and tomorrow night.
const NEEDS = {
  ward: { day: { 'registered-nurse': 5, 'nursing-assistant': 3 }, night: { 'registered-nurse': 4, 'nursing-assistant': 2 } },
  maternity: { day: { midwife: 5, 'nursing-assistant': 2 }, night: { midwife: 4, 'nursing-assistant': 1 } },
  ed: { day: { 'registered-nurse': 9, 'nursing-assistant': 3 }, night: { 'registered-nurse': 7, 'nursing-assistant': 2 } },
};
export function seed({ r, startMs, endMs, entities }) {
  const off = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const wards = entities.filter((e) => e.type === 'ward');
  const ed = entities.find((e) => e.type === 'department' && /emergency/i.test(e.name || ''));
  const units = [...wards.map((w) => ({ id: w.id, team: 'ward-nursing', needs: /matern/i.test(w.name || '') ? NEEDS.maternity : NEEDS.ward })), ...(ed ? [{ id: ed.id, team: 'ed-nursing', needs: NEEDS.ed }] : [])];
  if (!units.length) return [];
  const iso = (ms) => new Date(ms).toISOString();
  const first = localDate(iso(startMs), off); const today = localDate(iso(endMs), off);
  const lastDay = addDays(today, 7);
  const out = [];
  const push = (t, type, subject, actorRole, data) => { if (t < endMs) out.push({ t, type, subject, actorRole, data }); };
  let nPat = 0; let nShift = 0; let nGap = 0;
  const pad = (n) => String(n).padStart(5, '0');
  for (const u of units) {
    for (const sh of SHIFT_TEAMS[0].shifts) {
      const pid = `spat-${pad(++nPat)}`;
      const roles = Object.entries(u.needs[sh.id]).map(([staffRole, needed]) => ({ staffRole, needed }));
      push(startMs, 'roster.pattern-set', pid, 'unit-manager', { team: u.team, placeId: u.id, start: sh.start, end: sh.end, weekdays: [1, 2, 3, 4, 5, 6, 7], roles });
      u[sh.id] = { pid, roles, sh };
    }
  }
  // Planned in weeks, a week or more ahead of each shift, by the unit manager.
  for (let date = first; date <= lastDay; date = addDays(date, 1)) {
    for (const u of units) {
      for (const which of ['day', 'night']) {
        const { pid, roles, sh } = u[which];
        const m = shiftMoments(date, sh.start, sh.end, off);
        if (Date.parse(m.startAt) < startMs) continue; // the history starts with whole shifts
        const sid = `shift-${pad(++nShift)}`;
        const plannedAt = Math.max(startMs, Date.parse(m.startAt) - 8 * 864e5);
        if (plannedAt >= endMs) continue;
        push(plannedAt, 'roster.planned', sid, 'unit-manager', { patternId: pid, date, start: sh.start, end: sh.end, startAt: m.startAt, endAt: m.endAt, roles });
        const startT = Date.parse(m.startAt);
        const weekend = [6, 7].includes(new Date(`${date}T00:00:00Z`).getUTCDay() || 7);
        const isToday = date === today; const isTomorrow = date === addDays(today, 1);
        // Gaps, a day or two ahead: more at night and at the weekend.
        const extra = {}; // cover that arrived before the start, by role and way
        const short = {}; // places still not covered at the start
        const raised = {};
        const nGaps = r.weighted([[0, 6], [1, which === 'night' || weekend ? 5 : 2], [2, which === 'night' && weekend ? 3 : 1]]) + (isTomorrow && which === 'night' ? 2 : 0);
        for (let k = 0; k < nGaps; k++) {
          const role = r.weighted(roles.map((x) => [x, x.staffRole === 'nursing-assistant' ? 1 : 3]));
          if ((raised[role.staffRole] || 0) >= role.needed) continue;
          raised[role.staffRole] = (raised[role.staffRole] || 0) + 1;
          const raisedAt = startT - r.int(10, 44) * 3600e3 - r.int(0, 59) * 60e3;
          if (raisedAt >= endMs || raisedAt < startMs) continue;
          const gid = `gap-${pad(++nGap)}`;
          const raiser = r.weighted([[u.team === 'ed-nursing' ? 'ae-nic' : 'ward-nurse', 3], ['staffing-coordinator', 2], ['unit-manager', 1]]);
          push(raisedAt, 'staffing.gap-raised', gid, raiser, { shiftId: sid, grade: role.staffRole, count: 1 });
          const coveredAt = raisedAt + r.lognormal(6, 0.8) * 3600e3;
          const way = r.weighted([['staffPool', 5], ['extraHours', 3], ['agency', 1], ['moved', 1]]);
          if (r.chance(isTomorrow || isToday ? 0.4 : 0.78) && coveredAt < startT - 15 * 60e3) {
            push(coveredAt, 'staffing.gap-covered', gid, 'staffing-coordinator', { cover: way, count: 1 });
            if (coveredAt < endMs) { extra[role.staffRole] = extra[role.staffRole] || {}; extra[role.staffRole][way] = (extra[role.staffRole][way] || 0) + 1; continue; }
          }
          short[role.staffRole] = (short[role.staffRole] || 0) + 1;
        }
        // Counted at the start by the nurse in charge, except a few never counted (and the shift still to come).
        const countAt = startT + r.int(5, 40) * 60e3;
        if (countAt >= endMs || (r.chance(0.04) && date !== first)) continue;
        // The first ward's shift running now is not counted yet, so a nurse in charge opening the page
        // has a count to do (and the guide's "not counted" rule shows). Drawn the same as the rest, so the
        // other shifts' numbers do not move.
        const notYet = u === units[0] && startT <= endMs && endMs < Date.parse(m.endAt) && endMs < countAt + 6 * 3600e3;
        const counts = roles.map((x) => {
          const cover = extra[x.staffRole] || {};
          const covered = Object.values(cover).reduce((n, v) => n + v, 0);
          const own = Math.max(0, x.needed - covered - (short[x.staffRole] || 0) - (r.chance(0.06) ? 1 : 0));
          return { staffRole: x.staffRole, own, ...cover };
        });
        const counter = u.team === 'ed-nursing' ? 'ae-nic' : 'ward-nurse';
        if (!notYet) push(countAt, 'roster.recorded', sid, counter, { roles: counts });
        // Some shortfalls are covered during the shift (a late change, up).
        for (const c of counts) {
          const need = roles.find((x) => x.staffRole === c.staffRole).needed;
          const have = ['own', 'staffPool', 'extraHours', 'agency', 'moved'].reduce((n, k) => n + (c[k] || 0), 0);
          if (have < need && r.chance(0.35)) {
            const way = r.weighted([['staffPool', 3], ['extraHours', 2], ['moved', 1]]);
            if (!notYet) push(countAt + r.int(60, 240) * 60e3, 'roster.late-change', sid, counter, { staffRole: c.staffRole, cover: way, change: 1, reason: way === 'moved' ? 'Moved in from another area' : 'Extra cover arranged' });
          }
        }
      }
    }
  }
  return out.filter((e) => e.t >= startMs && e.t < endMs).sort((a, b) => a.t - b.t);
}
