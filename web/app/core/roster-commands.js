// Commands for the shared roster or shift object (core/rosters.js). One set for every module that
// rosters a team at a place: a module adds its teams as configuration (SHIFT_TEAMS) and gets these
// commands, the audit entries and the agent rules without writing them again. No team, no commands.
//
// Measure flows, never people: a shift is counts by staff role. No field takes a name, a staff
// number, a phone, a person's hours or typed text; every input refuses fields it does not know.
// People decide, Ospeli suggests: an agent may read, and may propose a pattern or a plan, which
// waits for a person and is checked again when the person accepts. Recording who is there at the
// start of a shift, and a late change to it, are things a person saw: people only, by the witness
// rule (ospeli/ospeli#227, the one registry flag witness: true in core/commands.js).
// The same step sent again (a double tap, a resend after a lost answer) answers done and writes nothing.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS,
  isSynthetic, placeOrNull, OUTSIDE_WARDS, OMITTED, OMITTED_NOTE, omittedOut, MIN, HOUR,
} from './kit.js';
import { roleById, currentWords } from './model.js';
import {
  PATTERN_ID_PATTERN, SHIFT_ID_PATTERN, DATE_PATTERN, HHMM_PATTERN, STAFF_ROLE_PATTERN, MAX_PLAN_DAYS, MAX_ROLES, MAX_COUNT,
  RECORD_EARLY_MINUTES, LATE_CHANGE_HOURS_AFTER_END, COVER_TYPES, COVER_KEYS, NOT_COVERED, LATE_REASONS, ALL_LATE_REASONS, SHIFT_STATES, ROSTER_EVENT_TYPES, ROSTER_KPIS,
  rosterCatalogue, deriveRosters, validDate, weekdayOf, addDays, daysBetween, localDate, shiftMoments, nextId, samePattern, staffingOf, hasUnfilledRole, rosterKpis,
} from './rosters.js';

const REPEAT = 2 * MIN; // the same late change again within this time is a double tap unless the caller says otherwise
const MAX_KPI_DAYS = 366;
const roleNames = (ids) => ids.map((r) => roleById(r)?.name || r).join(', ');
const PEOPLE_ONLY = 'People only: a person who was there records this. An agent cannot have seen who is on a shift. A person records it on screen.';

// The commands for one catalogue of teams. commands.js calls this once with the modules' packs;
// tests call it with their own.
export function rosterCommands(packs = []) {
  const catalogue = rosterCatalogue(packs, ALL_ROLES);
  const { teams } = catalogue;
  const all = [...teams.values()];
  if (!all.length) return [];
  const teamIds = all.map((t) => t.id);
  const staffWords = Object.assign({}, ...all.map((t) => t.staffRoles));
  const staffIds = Object.keys(staffWords);
  const shiftIds = [...new Set(all.flatMap((t) => [...t.shifts.keys()]))];
  const union = (list) => ALL_ROLES.filter((r) => all.some((t) => t[list].includes(r)));
  const first = all[0];
  const firstShift = [...first.shifts.values()][0];

  const TEAM = { type: 'string', enum: teamIds, description: `The team: ${all.map((t) => `${t.id} (${t.word})`).join(', ')}. ospeli_rosters_teams lists each with its staff roles and default shift times.` };
  const PATTERN_ID = { type: 'string', pattern: PATTERN_ID_PATTERN, maxLength: 20, description: 'A shift pattern id, for example spat-00001: from ospeli_rosters_patterns, or the answer of ospeli_rosters_pattern_set.' };
  const SHIFT_ID = { type: 'string', pattern: SHIFT_ID_PATTERN, maxLength: 20, description: 'A shift id, for example shift-00001: from ospeli_rosters_list.' };
  const DATE = { type: 'string', pattern: DATE_PATTERN, maxLength: 10 };
  const HHMM = { type: 'string', pattern: HHMM_PATTERN, maxLength: 5 };
  const STAFF_ROLE = { type: 'string', enum: staffIds, description: `A staff role the team rosters: ${staffIds.map((id) => `${id} (${staffWords[id]})`).join(', ')}. A role, never a person.` };
  const COUNT = (what) => ({ type: 'integer', minimum: 0, maximum: MAX_COUNT, description: what });
  const PLACE = { ...ID, description: 'Where the team works: a ward or department id, for example ward-a1. Each team says which kinds of place (ospeli_rosters_teams).' };
  const NULLABLE = (t) => ({ type: [t, 'null'] });

  // ---- reading the record ----
  async function ctx(core, events) {
    const [evs, ents] = await Promise.all([events ?? core.events({ type: ROSTER_EVENT_TYPES }), core.listEntities()]);
    const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const now = core.now();
    const rosterEvents = events ? evs.filter((e) => ROSTER_EVENT_TYPES.includes(e.type)) : evs;
    return { core, events: rosterEvents, now, offsetMinutes, today: localDate(now, offsetMinutes), entities: new Map(ents.map((e) => [e.id, e])), d: deriveRosters(rosterEvents, { catalogue }) };
  }
  const placeName = (c, id) => { const p = id ? c.entities.get(id) : null; return p ? currentWords(p.name) : null; };
  const ev = (type, subject, role, at, data = null) => ({ type, subject, actorRole: role, at, data });
  const invalid = (why, detail = null) => new CommandError('invalid-input', why, detail);
  const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
  const teamOf = (id) => {
    const t = teams.get(id);
    if (!t) throw conflict('This team is not set up on this site.');
    return t;
  };
  function may(roles, role, doing, team) {
    if (role && !roles.includes(role)) throw new CommandError('forbidden', `${roleById(role)?.name || 'This role'} cannot ${doing} for the ${team.word.toLowerCase()}. That is for: ${roleNames(roles)}.`, { roles });
  }
  // Recording who is there is a physical fact: the core refuses an agent by the witness flag (#227)
  // and a proposal queued before it expires at Accept; this is the second lock, in the same words.
  function peopleOnly(actor) {
    if (actor?.type === 'agent') throw new CommandError('forbidden', PEOPLE_ONLY, { peopleOnly: true, witness: true });
  }
  const patternOr404 = (c, id) => {
    const p = c.d.patterns.get(id);
    if (!p) throw new CommandError('not-found', 'No shift pattern with that id. ospeli_rosters_patterns lists them.');
    return p;
  };
  const shiftOr404 = (c, id) => {
    const s = c.d.shifts.get(id);
    if (!s) throw new CommandError('not-found', 'No shift with that id has been planned. ospeli_rosters_list lists them.');
    return s;
  };
  function placeFor(c, team, placeId) {
    const p = c.entities.get(placeId);
    if (!p || !['site', 'building', 'department', 'ward'].includes(p.type)) throw new CommandError('not-found', 'No place with that id. Use a ward or department id, for example ward-a1.');
    if (!team.placeTypes.includes(p.type)) throw invalid(`The ${team.word.toLowerCase()} works in a ${team.placeTypes.join(' or ')}, not a ${p.type}.`, { placeTypes: team.placeTypes });
    return p.id;
  }
  // The ward a place is, for the agent gate: a ward is itself; any other real place is outside the
  // wards (only an agent allowed on every ward may name it); an unknown id answers null (not found).
  async function gateOfPlace(core, id) {
    const p = id ? await placeOrNull(core, id) : null;
    if (!p) return null;
    return p.type === 'ward' ? p.id : OUTSIDE_WARDS;
  }
  // What an agent may see of a list: shifts on its wards; places outside a ward only when it is
  // allowed on every ward of the site (#126).
  function seenBy(c, allowed) {
    if (!allowed) return () => true;
    const wards = [...c.entities.values()].filter((e) => e.type === 'ward').map((e) => e.id);
    const everyWard = wards.length > 0 && wards.every((w) => allowed.has(w));
    return (x) => { const p = c.entities.get(x.placeId); return p?.type === 'ward' ? allowed.has(p.id) : everyWard; };
  }
  function neededRoles(team, roles) {
    if (!Array.isArray(roles) || !roles.length) throw invalid('roles lists at least one staff role with the number needed.');
    if (roles.length > MAX_ROLES) throw invalid(`A shift has at most ${MAX_ROLES} staff roles.`);
    const seen = new Set();
    for (const r of roles) {
      if (!team.staffRoles[r.staffRole]) throw invalid(`The ${team.word.toLowerCase()} rosters: ${Object.keys(team.staffRoles).join(', ')}.`, { staffRoles: Object.keys(team.staffRoles) });
      if (seen.has(r.staffRole)) throw invalid(`${r.staffRole} is listed twice.`);
      seen.add(r.staffRole);
    }
    if (!roles.some((r) => r.needed > 0)) throw invalid('At least one staff role needs one person or more.');
    return roles.map((r) => ({ staffRole: r.staffRole, needed: r.needed }));
  }
  const sameRoles = (a, b) => a.length === b.length && a.every((r, i) => r.staffRole === b[i].staffRole && r.needed === b[i].needed);

  // ---- what each write decides: refuse (throw), or { out, events, audit } ----
  // `events: []` means the same thing was already done: the answer is done and nothing is written.
  const DECIDE = {
    pattern_set(c, input, role) {
      const team = teamOf(input.team);
      may(team.planRoles, role, 'set a shift pattern', team);
      const placeId = placeFor(c, team, input.placeId);
      const dflt = input.shift != null ? team.shifts.get(input.shift) : null;
      if (input.shift != null && !dflt) throw invalid(`The ${team.word.toLowerCase()} has these default shifts: ${[...team.shifts.keys()].join(', ')}.`, { shifts: [...team.shifts.keys()] });
      const start = input.start ?? dflt?.start; const end = input.end ?? dflt?.end;
      if (!start || !end) throw invalid('Give a default shift (shift) or a start and an end (HH:MM).');
      if (start === end) throw invalid('start and end are the same. An end before the start runs into the next day.');
      const roles = neededRoles(team, input.roles);
      const weekdays = input.weekdays ? [...new Set(input.weekdays)].sort() : [1, 2, 3, 4, 5, 6, 7];
      if (!weekdays.length) throw invalid('weekdays lists at least one day, 1 (Monday) to 7 (Sunday).');
      let was = null;
      if (input.patternId != null) {
        was = patternOr404(c, input.patternId);
        if (was.team !== team.id || was.placeId !== placeId) throw conflict('A pattern keeps its team and place. For another team or place, set a new pattern (leave out patternId).', { team: was.team, placeId: was.placeId });
      } else was = samePattern(c.d, { team: team.id, placeId, start, end });
      if (was && was.start === start && was.end === end && was.weekdays.join() === weekdays.join() && sameRoles(was.roles, roles)) {
        return { out: { patternId: was.id }, events: [] };
      }
      const id = was?.id ?? nextId(c.events, 'roster.pattern-set', 'spat')();
      const data = { team: team.id, placeId, start, end, weekdays, roles };
      return { out: { patternId: id }, events: [ev('roster.pattern-set', id, role, c.now, data)], audit: ['roster.pattern-set', id, { team: team.id, placeId, start, end, changed: !!was }] };
    },

    plan(c, input, role) {
      const p = patternOr404(c, input.patternId);
      const team = teamOf(p.team);
      may(team.planRoles, role, 'plan shifts', team);
      if (!validDate(input.from) || !validDate(input.to)) throw invalid('from and to are real dates, YYYY-MM-DD.');
      if (input.to < input.from) throw invalid('to is before from.');
      const days = daysBetween(input.from, input.to) + 1;
      if (days > MAX_PLAN_DAYS) throw invalid(`At most ${MAX_PLAN_DAYS} days in one plan. Plan the rest in another call.`, { maxDays: MAX_PLAN_DAYS });
      if (input.from < c.today) throw invalid(`from is in the past. Plan from today (${c.today}) on.`, { today: c.today });
      const planned = new Set([...c.d.shifts.values()].filter((s) => s.patternId === p.id).map((s) => s.date));
      const next = nextId(c.events, 'roster.planned', 'shift');
      const events = []; let skipped = 0;
      for (let i = 0; i < days; i++) {
        const date = addDays(input.from, i);
        if (!p.weekdays.includes(weekdayOf(date))) continue;
        if (planned.has(date)) { skipped++; continue; }
        const m = shiftMoments(date, p.start, p.end, c.offsetMinutes);
        events.push(ev('roster.planned', next(events.length + 1), role, c.now, { patternId: p.id, date, start: p.start, end: p.end, startAt: m.startAt, endAt: m.endAt, roles: p.roles }));
      }
      const out = { patternId: p.id, planned: events.length, alreadyPlanned: skipped, shiftIds: events.map((e) => e.subject) };
      return { out, events, audit: events.length ? ['roster.planned', p.id, { from: input.from, to: input.to, shifts: events.length }] : null };
    },

    record(c, input, role, actor) {
      peopleOnly(actor);
      const s = shiftOr404(c, input.shiftId);
      const team = teamOf(s.team);
      may(team.recordRoles, role, 'record who is on a shift', team);
      const need = new Map(s.roles.map((r) => [r.staffRole, r]));
      const seen = new Set();
      for (const r of input.roles) {
        if (!need.has(r.staffRole)) throw invalid(`This shift needs: ${[...need.keys()].join(', ')}. Record only those.`, { staffRoles: [...need.keys()] });
        if (seen.has(r.staffRole)) throw invalid(`${r.staffRole} is listed twice.`);
        seen.add(r.staffRole);
      }
      const missing = [...need.keys()].filter((k) => !seen.has(k));
      if (missing.length) throw invalid(`Record every staff role of the shift (0 when nobody came). Missing: ${missing.join(', ')}.`, { missing });
      const counts = Object.fromEntries(input.roles.map((r) => [r.staffRole, Object.fromEntries(COVER_KEYS.map((k) => [k, r[k] ?? 0]))]));
      if (s.state === 'recorded') {
        const same = Object.entries(counts).every(([k, c]) => COVER_KEYS.every((x) => s.atStart[k][x] === c[x]));
        if (same) return { out: { shiftId: s.id, state: 'recorded' }, events: [] };
        throw conflict('This shift is already recorded. A change since the start is a late change (ospeli_rosters_late_change). A record made on the wrong shift is taken back first (ospeli_rosters_take_back).', { state: 'recorded' });
      }
      if (Date.parse(c.now) < Date.parse(s.startAt) - RECORD_EARLY_MINUTES * MIN) throw conflict(`This shift has not started. Who is there is recorded from ${RECORD_EARLY_MINUTES} minutes before the start.`, { startAt: s.startAt });
      const roles = s.roles.map((r) => ({ staffRole: r.staffRole, ...counts[r.staffRole] }));
      return { out: { shiftId: s.id, state: 'recorded' }, events: [ev('roster.recorded', s.id, role, c.now, { roles })], audit: ['roster.recorded', s.id, { team: s.team, placeId: s.placeId }] };
    },

    late_change(c, input, role, actor) {
      peopleOnly(actor);
      const s = shiftOr404(c, input.shiftId);
      const team = teamOf(s.team);
      may(team.recordRoles, role, 'record a late change', team);
      if (s.state !== 'recorded') throw conflict('This shift is not recorded yet. Record who is there first (ospeli_rosters_record).', { state: s.state });
      if (!Object.hasOwn(s.now, input.staffRole)) throw invalid(`This shift needs: ${s.roles.map((r) => r.staffRole).join(', ')}.`);
      if (input.change === 0) throw invalid('change is a number up (1) or down (-1), never 0.');
      const dir = input.change > 0 ? 'up' : 'down';
      if (!LATE_REASONS[dir].includes(input.reason)) throw invalid(`A count ${dir} has one of these reasons: ${LATE_REASONS[dir].join(', ')}.`, { reasons: LATE_REASONS[dir] });
      if (input.again !== true) {
        const t = Date.parse(c.now);
        // Only the last change can be the twin: after an undo (the opposite change), the same change again is new.
        const x = s.changes.at(-1);
        const twin = x && t - Date.parse(x.at) < REPEAT && x.byRole === role && x.staffRole === input.staffRole && x.cover === input.cover && x.change === input.change && x.reason === input.reason;
        if (twin) return { out: { shiftId: s.id, state: 'recorded', staffing: staffingOf(s) }, events: [] };
      }
      if (Date.parse(c.now) > Date.parse(s.endAt) + LATE_CHANGE_HOURS_AFTER_END * HOUR) throw conflict(`This shift ended more than ${LATE_CHANGE_HOURS_AFTER_END} hours ago, so a late change can no longer be added.`, { endAt: s.endAt });
      const next = s.now[input.staffRole][input.cover] + input.change;
      if (next < 0) throw conflict(`Only ${s.now[input.staffRole][input.cover]} counted as ${COVER_TYPES[input.cover].toLowerCase()} for this role, so the count cannot go down by ${-input.change}.`);
      if (next > MAX_COUNT) throw invalid(`At most ${MAX_COUNT} of one kind.`);
      const data = { staffRole: input.staffRole, cover: input.cover, change: input.change, reason: input.reason };
      const after = { ...s, now: { ...s.now, [input.staffRole]: { ...s.now[input.staffRole], [input.cover]: next } } };
      return { out: { shiftId: s.id, state: 'recorded', staffing: staffingOf(after) }, events: [ev('roster.late-change', s.id, role, c.now, data)], audit: ['roster.late-change', s.id, data] };
    },

    // A record made by mistake (on the wrong shift, or the wrong count at the start) is taken back by
    // a person: the shift is planned again, out of the measures, with its late changes. Both the
    // record and the take-back stay in the log. People only, like the record itself.
    take_back(c, input, role, actor) {
      peopleOnly(actor);
      const s = shiftOr404(c, input.shiftId);
      const team = teamOf(s.team);
      may(team.recordRoles, role, 'take back a record', team);
      if (s.state !== 'recorded') {
        if (s.takenBack.length) return { out: { shiftId: s.id, state: s.state }, events: [] };
        throw conflict('This shift is not recorded, so there is nothing to take back.', { state: s.state });
      }
      if (Date.parse(c.now) > Date.parse(s.endAt) + LATE_CHANGE_HOURS_AFTER_END * HOUR) throw conflict(`This shift ended more than ${LATE_CHANGE_HOURS_AFTER_END} hours ago, so its record can no longer be taken back.`, { endAt: s.endAt });
      return { out: { shiftId: s.id, state: 'planned' }, events: [ev('roster.record-taken-back', s.id, role, c.now)], audit: ['roster.record-taken-back', s.id, { team: s.team, placeId: s.placeId, lateChanges: s.changes.length }] };
    },
  };

  const STAFFING = { type: 'array', items: { type: 'object', required: ['staffRole', 'needed'], properties: {
    staffRole: { type: 'string' }, staffRoleWord: { type: 'string' }, needed: { type: 'integer' },
    filled: { type: ['integer', 'null'], description: 'How many were there. null: not recorded yet.' },
    notCovered: { type: ['integer', 'null'], description: `${NOT_COVERED}: places needed that nobody filled.` },
    ...Object.fromEntries(COVER_KEYS.map((k) => [k, { type: ['integer', 'null'], description: `${COVER_TYPES[k]}: a count.` }])) } } };
  const WRITE_OUT = { type: 'object', required: ['status'], properties: {
    status: WRITE_STATUS, patternId: PATTERN_ID, shiftId: SHIFT_ID, state: { type: 'string', enum: Object.keys(SHIFT_STATES) },
    planned: { type: 'integer', minimum: 0, description: 'Shifts planned by this call.' }, alreadyPlanned: { type: 'integer', minimum: 0, description: 'Days in the range that already had this pattern\'s shift: nothing new was written for them.' },
    shiftIds: { type: 'array', items: { type: 'string' } }, staffing: STAFFING,
    events: { ...EVENT_SEQS, description: 'Sequence numbers of the events written. Empty when the same thing was already done: nothing was written twice.' }, proposal: PROPOSAL_OUT } };

  function write({ verb, summary, roles, required, properties, witness, wardOf, target, example }) {
    return {
      name: `ospeli_rosters_${verb}`, summary, kind: 'write', roles, approval: true, ...(witness ? { witness } : {}),
      input: { type: 'object', additionalProperties: false, required, properties },
      output: WRITE_OUT,
      ...(target ? { target } : {}),
      wardOf,
      async precheck(core, input, { actor } = {}) { DECIDE[verb](await ctx(core), input, actor?.role, actor); },
      async run(core, input, { actor }) {
        let res = null;
        const recs = await core.appendChecked(async (evs) => { res = DECIDE[verb](await ctx(core, evs), input, actor.role, actor); return res.events; });
        if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
        return { status: 'done', ...res.out, events: recs.map((r) => r.seq) };
      },
      example,
    };
  }
  const wardOfShift = async (core, input) => {
    const s = (await ctx(core)).d.shifts.get(input.shiftId);
    return s ? gateOfPlace(core, s.placeId) : null;
  };

  // ---- what the reads answer with ----
  const SHIFT_OUT = { type: 'object', required: ['id', 'team', 'placeId', 'date', 'start', 'end', 'state'], properties: {
    id: { type: 'string' }, patternId: { type: 'string' }, team: { type: 'string' }, teamWord: NULLABLE('string'), placeId: { type: 'string' }, placeName: NULLABLE('string'),
    date: { type: 'string', description: 'The day the shift starts, on the site\'s own calendar.' }, start: { type: 'string' }, end: { type: 'string' },
    overnight: { type: 'boolean', description: 'true: the shift ends the next day.' }, startAt: TIME, endAt: TIME,
    state: { type: 'string', enum: Object.keys(SHIFT_STATES) }, stateName: { type: 'string' },
    needed: { type: 'integer', description: 'Places needed, all staff roles.' }, filled: { type: ['integer', 'null'], description: 'People there now (after late changes), all staff roles. null: not recorded.' },
    notCovered: { type: ['integer', 'null'], description: 'Places needed that nobody filled, all staff roles (a role over its number does not fill another).' },
    unfilledRole: { type: 'boolean', description: 'true: recorded, and at least one staff role has fewer than needed.' },
    lateChanges: { type: 'integer', minimum: 0 }, takenBack: { type: 'integer', minimum: 0, description: 'Records of this shift taken back by a person (made by mistake). Each stays in the log.' }, recordedAt: NULLABLE('string'), recordedByRole: NULLABLE('string'),
    staffing: STAFFING, staffingAtStart: STAFFING,
    changes: { type: 'array', items: { type: 'object', properties: { at: TIME, staffRole: { type: 'string' }, cover: { type: 'string' }, change: { type: 'integer' }, reason: { type: 'string' }, byRole: { type: 'string', description: 'The role that recorded it. No person is recorded.' } } } },
  } };
  const words = (rows) => rows.map((r) => ({ ...r, staffRoleWord: staffWords[r.staffRole] || r.staffRole }));
  function shiftOut(c, s, { short = false, full = false } = {}) {
    const rows = staffingOf(s, 'now');
    const recorded = s.state === 'recorded';
    const base = {
      id: s.id, team: s.team, placeId: s.placeId, placeName: placeName(c, s.placeId), date: s.date, start: s.start, end: s.end, state: s.state,
      needed: rows.reduce((n, r) => n + r.needed, 0), filled: recorded ? rows.reduce((n, r) => n + r.filled, 0) : null,
      notCovered: recorded ? rows.reduce((n, r) => n + r.notCovered, 0) : null, unfilledRole: hasUnfilledRole(s),
    };
    if (short) return base;
    return {
      ...base, patternId: s.patternId, teamWord: teams.get(s.team)?.word ?? null, overnight: s.overnight, startAt: s.startAt, endAt: s.endAt, stateName: SHIFT_STATES[s.state].name,
      lateChanges: s.changes.length, takenBack: s.takenBack.length, recordedAt: s.recordedAt, recordedByRole: s.recordedByRole, staffing: words(rows),
      ...(full ? { staffingAtStart: words(staffingOf(s, 'atStart')), changes: s.changes.map((x) => ({ ...x })) } : {}),
    };
  }
  const PATTERN_OUT = { type: 'object', properties: {
    id: { type: 'string' }, team: { type: 'string' }, placeId: { type: 'string' }, placeName: NULLABLE('string'), start: { type: 'string' }, end: { type: 'string' },
    overnight: { type: 'boolean' }, weekdays: { type: 'array', items: { type: 'integer' } }, roles: { type: 'array', items: { type: 'object' } }, setAt: TIME, setByRole: { type: 'string' } } };

  const KPI_DATE = (what) => ({ ...DATE, description: `${what}, YYYY-MM-DD on the site's own calendar.` });

  const list = [
    {
      name: 'ospeli_rosters_teams',
      summary: 'The teams this site rosters (a ward\'s nursing team, the emergency department), each with its staff roles, default shift times, the kinds of place it works in, and the roles that plan and record; the ways a gap is covered and the reasons for a late change. Counts by role only: no person is held. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false,
      input: { type: 'object', additionalProperties: false, properties: {} },
      output: { type: 'object', required: ['teams', 'coverTypes', 'lateReasons'], properties: {
        teams: { type: 'array', items: { type: 'object' } }, coverTypes: { type: 'array', items: { type: 'object' } },
        lateReasons: { type: 'object' }, maxPlanDays: { type: 'integer' }, note: { type: 'string' } } },
      async run() {
        return {
          teams: all.map((t) => ({ id: t.id, word: t.word, placeTypes: [...t.placeTypes], staffRoles: Object.entries(t.staffRoles).map(([id, word]) => ({ id, word })),
            shifts: [...t.shifts.values()].map((s) => ({ ...s, overnight: s.end <= s.start })), planRoles: [...t.planRoles], recordRoles: [...t.recordRoles] })),
          coverTypes: [...COVER_KEYS.map((id) => ({ id, word: COVER_TYPES[id] })), { id: 'notCovered', word: NOT_COVERED, worked: true }],
          lateReasons: { up: [...LATE_REASONS.up], down: [...LATE_REASONS.down] }, maxPlanDays: MAX_PLAN_DAYS,
          note: 'A roster here is staffing levels by role. It holds no names, staff numbers or hours of any person.',
        };
      },
      example: { input: {} },
    },
    {
      name: 'ospeli_rosters_patterns',
      summary: 'The shift patterns set for each team and place: start and end, the days of the week, and how many of each staff role are needed. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false,
      input: { type: 'object', additionalProperties: false, properties: {
        team: { ...TEAM, description: `Only this team: ${teamIds.join(', ')}.` }, placeId: { ...PLACE, description: 'Only this place, for example ward-a1.' }, limit: LIMIT(50, 200, 'patterns') } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'patterns', 'total', 'truncated'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, patterns: { type: 'array', items: PATTERN_OUT }, total: TOTAL, truncated: TRUNCATED, omitted: OMITTED, note: OMITTED_NOTE } },
      wardOf: (core, input) => (input.placeId ? gateOfPlace(core, input.placeId) : null),
      async run(core, input, { wards: allowed } = {}) {
        const c = await ctx(core);
        const seen = seenBy(c, allowed);
        const matching = [...c.d.patterns.values()].filter((p) => (!input.team || p.team === input.team) && (!input.placeId || p.placeId === input.placeId));
        const mine = matching.filter(seen);
        const cut = page(mine, input.limit, 50);
        return {
          asOf: c.now, synthetic: await isSynthetic(core), total: cut.total, truncated: cut.truncated,
          patterns: cut.items.map((p) => ({ id: p.id, team: p.team, placeId: p.placeId, placeName: placeName(c, p.placeId), start: p.start, end: p.end, overnight: p.end <= p.start, weekdays: [...p.weekdays], roles: p.roles.map((r) => ({ ...r, staffRoleWord: staffWords[r.staffRole] || r.staffRole })), setAt: p.setAt, setByRole: p.setByRole })),
          ...omittedOut(allowed, matching.length - mine.length, ['pattern', 'patterns'], !!(input.team || input.placeId)),
        };
      },
      example: { input: {} },
    },
    {
      name: 'ospeli_rosters_list',
      summary: 'Shifts in date order, each with places needed, people there (after late changes), places not covered and whether a staff role is short. Filter by place, team, dates, state or only shifts with a role short. Counts by role only, never people. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false,
      input: { type: 'object', additionalProperties: false, properties: {
        placeId: { ...PLACE, description: 'Only this place, for example ward-a1.' }, team: { ...TEAM, description: `Only this team: ${teamIds.join(', ')}.` },
        from: { ...DATE, description: 'Only shifts that start on or after this day, YYYY-MM-DD.' }, to: { ...DATE, description: 'Only shifts that start on or before this day, YYYY-MM-DD.' },
        state: { type: 'string', enum: ['planned', 'recorded', 'all'], description: 'planned (not recorded yet), recorded, or all (default).' },
        unfilled: { type: 'boolean', description: 'true: only recorded shifts with a staff role short.' },
        format: FORMAT('id, place, date, times, state and the totals', 'each staff role with how it was covered, too'),
        limit: LIMIT(50, 500, 'shifts') } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'shifts', 'counts', 'total', 'truncated'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, shifts: { type: 'array', items: SHIFT_OUT }, total: TOTAL, truncated: TRUNCATED, omitted: OMITTED, note: OMITTED_NOTE,
        counts: { type: 'object', description: 'For the same filters, before the limit: planned, recorded and unfilled (recorded with a role short).' } } },
      wardOf: (core, input) => (input.placeId ? gateOfPlace(core, input.placeId) : null),
      async run(core, input, { wards: allowed } = {}) {
        const c = await ctx(core);
        if (input.placeId && !c.entities.has(input.placeId)) throw new CommandError('not-found', 'No place with that id. Use a ward or department id, for example ward-a1.');
        const seen = seenBy(c, allowed);
        const state = input.state || 'all';
        const matching = [...c.d.shifts.values()].filter((s) => (!input.placeId || s.placeId === input.placeId) && (!input.team || s.team === input.team)
          && (!input.from || s.date >= input.from) && (!input.to || s.date <= input.to) && (state === 'all' || s.state === state) && (input.unfilled == null || hasUnfilledRole(s) === input.unfilled));
        const mine = matching.filter(seen).sort((a, b) => (a.startAt < b.startAt ? -1 : a.startAt > b.startAt ? 1 : a.id < b.id ? -1 : 1));
        const counts = { planned: 0, recorded: 0, unfilled: 0 };
        for (const s of mine) { counts[s.state]++; if (hasUnfilledRole(s)) counts.unfilled++; }
        const cut = page(mine, input.limit, 50);
        return {
          asOf: c.now, synthetic: await isSynthetic(core), shifts: cut.items.map((s) => shiftOut(c, s, { short: input.format === 'short' })), counts, total: cut.total, truncated: cut.truncated,
          ...omittedOut(allowed, matching.length - mine.length, ['shift', 'shifts'], !!(input.placeId || input.team || input.from || input.to || input.state || input.unfilled != null)),
        };
      },
      example: { input: { state: 'recorded' } },
    },
    {
      name: 'ospeli_rosters_get',
      summary: 'One shift: each staff role with the number needed, how many were there at the start and now, how the gap was covered (own staff, extra hours, staff pool, agency, moved from another area, not covered), and every late change with its reason. Counts by role only. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false,
      input: { type: 'object', additionalProperties: false, required: ['shiftId'], properties: { shiftId: SHIFT_ID } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'shift'], properties: { asOf: TIME, synthetic: SYNTHETIC, shift: SHIFT_OUT } },
      wardOf: wardOfShift,
      async run(core, input, { wards: allowed } = {}) {
        const c = await ctx(core);
        const s = shiftOr404(c, input.shiftId);
        // The gate has checked the ward; this is the same rule again for a read's own answer.
        if (!seenBy(c, allowed)(s)) throw new CommandError('not-found', 'No shift with that id has been planned. ospeli_rosters_list lists them.');
        return { asOf: c.now, synthetic: await isSynthetic(core), shift: shiftOut(c, s, { full: true }) };
      },
      example: { input: { shiftId: 'shift-00001' }, needs: 'A planned shift. shift-00001 is an example id: ospeli_rosters_list lists them.' },
    },
    {
      name: 'ospeli_rosters_kpis',
      summary: 'Staffing measures for shifts that start in a period, each with its written definition and source: fill rate (places filled up to the number needed, over places needed), shifts with a staff role short, the share of people from the staff pool or agency, and late changes per 100 shifts. Shifts planned but never recorded are counted apart. Places and staff roles only, never a person. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false,
      input: { type: 'object', additionalProperties: false, properties: {
        from: KPI_DATE('First day of the period (default 27 days before today)'), to: KPI_DATE('Last day of the period, included (default today)'),
        placeId: { ...PLACE, description: 'Only this place, for example ward-a1.' }, team: { ...TEAM, description: `Only this team: ${teamIds.join(', ')}.` } } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'from', 'to', 'values', 'kpis'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, from: { type: 'string' }, to: { type: 'string' }, values: { type: 'object' },
        kpis: { type: 'array', items: { type: 'object', required: ['id', 'name', 'unit', 'definition', 'source'], properties: { id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, definition: { type: 'string' }, source: { type: 'string' }, value: { type: ['number', 'null'] } } } },
        omitted: OMITTED, note: OMITTED_NOTE } },
      wardOf: (core, input) => (input.placeId ? gateOfPlace(core, input.placeId) : null),
      async run(core, input, { wards: allowed } = {}) {
        const c = await ctx(core);
        const to = input.to ?? c.today; const from = input.from ?? addDays(to, -27);
        if (!validDate(from) || !validDate(to)) throw invalid('from and to are real dates, YYYY-MM-DD.');
        if (to < from) throw invalid('to is before from.');
        if (daysBetween(from, to) + 1 > MAX_KPI_DAYS) throw invalid(`At most ${MAX_KPI_DAYS} days in one period.`);
        const since = shiftMoments(from, '00:00', '23:59', c.offsetMinutes).startAt;
        const until = shiftMoments(addDays(to, 1), '00:00', '23:59', c.offsetMinutes).startAt;
        const seenAgent = seenBy(c, allowed);
        const match = (s) => (!input.placeId || s.placeId === input.placeId) && (!input.team || s.team === input.team);
        const v = rosterKpis(c.d, { since, until, now: c.now, seen: (s) => match(s) && seenAgent(s) });
        const everyone = allowed ? rosterKpis(c.d, { since, until, seen: match }).shifts : v.shifts;
        const value = { 'roster-fill-rate': v.fillRate, 'roster-unfilled-shifts': v.unfilledShifts, 'roster-staff-pool-agency-share': v.staffPoolAgencyShare, 'roster-late-changes': v.lateChangesPer100 };
        return {
          asOf: c.now, synthetic: await isSynthetic(core), from, to, values: v,
          kpis: ROSTER_KPIS.map((k) => ({ ...k, value: value[k.id] })),
          ...omittedOut(allowed, everyone - v.shifts, ['shift', 'shifts'], !!(input.placeId || input.team)),
        };
      },
      example: { input: {} },
    },
    write({
      verb: 'pattern_set', roles: union('planRoles'),
      summary: 'Set a shift pattern for a team at a place: start and end (or a default shift), the days of the week, and how many of each staff role are needed. The same team, place and times again changes that pattern; shifts already planned keep the numbers they were planned with. Counts by role only. An agent may propose it; a person decides.',
      required: ['team', 'placeId', 'roles'],
      properties: {
        team: TEAM, placeId: PLACE,
        shift: { type: 'string', enum: shiftIds, description: `A default shift of the team, for its times: ${shiftIds.join(', ')}. Or give start and end.` },
        start: { ...HHMM, description: 'Start, HH:MM on the site\'s own clock, for example 07:00.' },
        end: { ...HHMM, description: 'End, HH:MM. At or before the start means the next day (a night shift).' },
        weekdays: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, description: 'The days it runs, 1 (Monday) to 7 (Sunday). Default every day.' },
        roles: { type: 'array', description: `Each staff role and how many are needed, at most ${MAX_ROLES}.`, items: { type: 'object', additionalProperties: false, required: ['staffRole', 'needed'], properties: { staffRole: STAFF_ROLE, needed: COUNT('How many of this role the shift needs.') } } },
        patternId: { ...PATTERN_ID, description: 'Optional: the pattern to change (its team and place stay the same).' },
      },
      wardOf: (core, input) => gateOfPlace(core, input.placeId),
      example: { input: { team: first.id, placeId: 'ward-a1', shift: firstShift.id, roles: [{ staffRole: Object.keys(first.staffRoles)[0], needed: 4 }] } },
    }),
    write({
      verb: 'plan', roles: union('planRoles'),
      summary: `Plan the shifts of a pattern for a range of days (at most ${MAX_PLAN_DAYS}), on the days of the week it runs. A day already planned for that pattern is left as it is, so the same plan sent twice writes nothing. Each shift keeps the numbers needed as they were when it was planned. An agent may propose it; a person decides.`,
      required: ['patternId', 'from', 'to'],
      properties: { patternId: PATTERN_ID, from: { ...DATE, description: 'First day, YYYY-MM-DD on the site\'s own calendar. Not in the past.' }, to: { ...DATE, description: `Last day, included. At most ${MAX_PLAN_DAYS} days from the first.` } },
      wardOf: async (core, input) => { const p = (await ctx(core)).d.patterns.get(input.patternId); return p ? gateOfPlace(core, p.placeId) : null; },
      target: (input) => ({ id: input.patternId, word: 'shift pattern' }),
      example: { input: { patternId: 'spat-00001', from: '2026-12-07', to: '2026-12-20' }, needs: 'A shift pattern. spat-00001 is an example id: ospeli_rosters_patterns lists them. from must be today or later.' },
    }),
    write({
      verb: 'record', roles: union('recordRoles'), witness: true, // #227: who is there, seen by a person who was there
      summary: `Record who is there at the start of a shift, as counts for each staff role: own staff, extra hours, staff pool, agency and moved from another area. What is still missing is worked out as not covered. From ${RECORD_EARLY_MINUTES} minutes before the start. People only: a person saw it. The same record sent twice answers done; a different one is refused (use a late change, or take the record back).`,
      required: ['shiftId', 'roles'],
      properties: {
        shiftId: SHIFT_ID,
        roles: { type: 'array', description: 'Every staff role of the shift, once each, with its counts (0 or left out when none).', items: { type: 'object', additionalProperties: false, required: ['staffRole'], properties: {
          staffRole: STAFF_ROLE, ...Object.fromEntries(COVER_KEYS.map((k) => [k, COUNT(`${COVER_TYPES[k]}: how many.`)])) } } },
      },
      wardOf: wardOfShift,
      target: (input) => ({ id: input.shiftId, word: 'shift' }),
      example: { input: { shiftId: 'shift-00001', roles: [{ staffRole: Object.keys(first.staffRoles)[0], own: 3, staffPool: 1 }] }, needs: 'A planned shift that starts within the hour or has started, with every one of its staff roles: ospeli_rosters_get lists them.' },
    }),
    write({
      verb: 'late_change', roles: union('recordRoles'), witness: true, // #227: a change to who is there, seen likewise
      summary: `Record a change to the count of a recorded shift: one staff role, one way it was covered, up or down, with a reason from the list. Up to ${LATE_CHANGE_HOURS_AFTER_END} hours after the shift ends. People only. The same change by the same role within two minutes is a double tap and writes nothing, unless again: true.`,
      required: ['shiftId', 'staffRole', 'cover', 'change', 'reason'],
      properties: {
        shiftId: SHIFT_ID, staffRole: STAFF_ROLE,
        cover: { type: 'string', enum: COVER_KEYS, description: `Which count changes: ${COVER_KEYS.map((k) => `${k} (${COVER_TYPES[k]})`).join(', ')}.` },
        change: { type: 'integer', minimum: -MAX_COUNT, maximum: MAX_COUNT, description: 'How many up (1) or down (-1). Never 0.' },
        reason: { type: 'string', enum: ALL_LATE_REASONS, description: `Down: ${LATE_REASONS.down.join(', ')}. Up: ${LATE_REASONS.up.join(', ')}.` },
        again: { type: 'boolean', description: 'Send true only when the same change really happened twice within two minutes.' },
      },
      wardOf: wardOfShift,
      target: (input) => ({ id: input.shiftId, word: 'shift' }),
      example: { input: { shiftId: 'shift-00001', staffRole: Object.keys(first.staffRoles)[0], cover: 'own', change: -1, reason: LATE_REASONS.down[1] }, needs: 'A recorded shift (ospeli_rosters_record).' },
    }),
    write({
      verb: 'take_back', roles: union('recordRoles'), witness: true, // #227: undoes a record of who is there, so people only like the record
      summary: `Take back a record made by mistake (on the wrong shift, or a wrong count at the start): the shift is planned again and leaves the measures, with its late changes, so it can be recorded afresh. The record and the take-back both stay in the log. Up to ${LATE_CHANGE_HOURS_AFTER_END} hours after the shift ends. People only. Sent again, it answers done and writes nothing.`,
      required: ['shiftId'],
      properties: { shiftId: SHIFT_ID },
      wardOf: wardOfShift,
      target: (input) => ({ id: input.shiftId, word: 'shift' }),
      example: { input: { shiftId: 'shift-00001' }, needs: 'A recorded shift (ospeli_rosters_record).' },
    }),
  ];
  return list;
}
