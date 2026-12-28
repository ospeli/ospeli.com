// Critical care capacity (area A8): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests
// and on a site's own server.
//
// The patient is the shared patient code (core/codes.js): a referral is opened with the shared
// ospeli_codes_open (kind "critical-care-stay", where it came from as the service), and this module
// writes no code command of its own. Its own events (critcare.*) record the unit's beds (staffed or
// not, closed or open), a bed held for an expected admission, admission to a bed, ready to step down, ward bed asked for, left the unit,
// and referrals that ended without a bed here.
//
// Operations only: Ospeli records what people decided. It never decides admission, readiness to
// step down, or which patient goes first. No severity score, diagnosis or clinical detail; no typed
// text at all (every input is a pick or an id). Measures the unit's flow, never a person.

import { CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, WRITE_STATUS, EVENT_SEQS, isSynthetic, everyWardOrOutside, MIN, HOUR, DAY } from '../../core/kit.js';
import { CODE_ID_PATTERN, nextCodeId, codeLabel } from '../../core/codes.js';
import {
  CODE_KIND, GUIDE_SUBJECT, UNIT_NAME, BEDS, BED_IDS, bedWord, FROM, CLOSE_REASONS, DESTINATIONS, TRANSFER_REASONS, END_REASONS, STEP_DOWN_LIMIT_HOURS, OUT_OF_HOURS, HOLD_IN, HOLD_MINUTES, RELEASE_REASONS, holdToAdmit,
  UNDO_MINUTES, UNDOABLE, READ_TYPES, touches, guideOn, deriveUnit, countsOf, occupancy, stepDownDelay, outOfHours, turnedAway, bedWait, wardOffer, waitingNow,
  GUIDE_RULES, ruleStepDownOverLimit, ruleOutOfHoursRising,
} from './logic.js';

export const id = 'critical-care';
export const PREFIX = 'ospeli_critcare_';
export const EVENT_PREFIX = 'critcare.';

const NURSE = ['cc-nic'];
const UNIT = ['cc-nic', 'cc-manager'];
const UNDO_ROLES = ['cc-nic', 'cc-manager', 'bed-manager'];

// The patient code: one kind of episode, a referral to the unit. Where it came from is the service.
export const CODE_KINDS = [
  { id: CODE_KIND, word: 'Critical care referral', services: FROM, sources: ['referral', 'transfer-in'], placeTypes: ['department', 'ward'],
    openRoles: UNIT, stageRoles: UNIT, closeRoles: UNIT,
    stages: [{ id: 'cc.referred', word: 'Referred, waiting for a bed', after: [] }], openStage: 'cc.referred' },
];

const NO_TARGET = 'No target set: track the trend.';
export const KPIS = [
  { id: 'cc-occupancy', name: 'Critical care occupancy', unit: '%',
    definition: 'Occupied bed-hours divided by open bed-hours (beds not closed) in the period: an average over time. Beside it, the same over staffed bed-hours; that one can go over 100%, which means patients were in beds marked not staffed. The board shows the count right now.',
    counts: 'Hours each bed had a patient (admitted here until left the unit).', outOf: 'Hours each bed was open (and, beside it, open and not marked "not staffed").',
    leavesOut: 'Closed beds. A bed with no staffing record counts as staffed.', source: 'local definition (the area spec\'s occupied bed-days over staffed bed-days, worked out in hours)', target: null, targetText: NO_TARGET },
  { id: 'cc-step-down-delay', name: 'Step-down delay', unit: 'hours',
    definition: `Hours between "ready to step down" (the clinical team's decision, recorded) and "left the unit" for a ward, median, for moves to a ward in the period; with the number over ${STEP_DOWN_LIMIT_HOURS} hours (an example setting, not a standard).`,
    counts: 'Moves to a ward with both times recorded.', outOf: 'Moves to a ward in the period.',
    leavesOut: 'Moves to a ward with no "ready" recorded (their number is shown beside it); transfers out and other moves.', source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'cc-out-of-hours', name: 'Out-of-hours moves to a ward', unit: '%',
    definition: `Moves from the unit to a ward between ${OUT_OF_HOURS.from}:00 and 0${OUT_OF_HOURS.to - 1}:59 site time, divided by all moves to a ward, in the period. The window is an example setting; published studies began it between 16:00 and 22:00.`,
    counts: 'Moves to a ward out of hours (site time).', outOf: 'All moves to a ward in the period.', leavesOut: 'Transfers out and other moves.',
    source: 'Vollam S et al., Intensive Care Med 2018;44(7):1115-29, PMID 29938369, doi:10.1007/s00134-018-5245-2 (the measure; the window is set locally)', target: null, targetText: NO_TARGET },
  { id: 'cc-turned-away', name: 'Referrals turned away for capacity', unit: '%',
    definition: 'Referrals ended as "turned away: no bed" or "turned away: no staff", divided by those plus referrals admitted to a bed here, in the period. Beside it: transfers out to another hospital for no bed or no staff.',
    counts: 'Referrals turned away for no bed or no staff.', outOf: 'Referrals turned away for capacity plus admissions here.',
    leavesOut: 'Referrals that ended for other reasons, or are still waiting.', source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'cc-bed-wait', name: 'Wait for a critical care bed', unit: 'hours',
    definition: 'Hours from the referral being recorded to the patient being admitted to a bed here, median, for admissions in the period.',
    counts: 'Admissions here with their referral time.', outOf: 'Admissions here in the period.', leavesOut: 'Referrals still waiting (listed on the board) and referrals that ended.',
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'cc-ward-offer', name: 'Ward bed asked to offered', unit: 'hours',
    definition: 'Hours between "ward bed asked for" and "ward bed offered" (the patient flow coordinator found a ward bed), median, for offers recorded in the period. Timed from the latest ask: when an offer falls through and a ward bed is asked for again, the clock starts again. Beside it: patients with a ward bed asked for and no offer yet. Shown on the step-down tracker.',
    counts: 'Ward beds offered in the period, each with the ask before it.', outOf: 'Ward beds offered in the period.',
    leavesOut: 'Asks with no offer yet (their number is shown beside it), offers undone, and asks ended by "ready" withdrawn or the patient leaving.', source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'cc-hold', name: 'Bed held to admitted', unit: 'hours',
    definition: 'Hours between "bed held" for an expected admission (the charge nurse kept an empty bed for a referral) and the patient coming into that bed, median, for admissions in the period. A held bed is not counted as free, so this is how long beds sit empty waiting for an expected patient. Beside it: holds that ended unused in the period, and beds held now. Shown on Update unit.',
    counts: 'Admissions in the period into a bed held for that patient, each with the hold before it.', outOf: 'Admissions in the period that had a held bed.',
    leavesOut: 'Admissions with no hold; holds undone; holds that ended unused (released, the referral ended, or the patient went to another bed: their number is shown beside it).', source: 'local definition', target: null, targetText: NO_TARGET },
];
export const PLANNED = [
  { id: 'planned-admissions', name: 'Planned admissions', note: 'Coming later: beds booked for planned surgery today and tomorrow need the theatres module.' },
  { id: 'bed-board-link', name: 'The unit on the bed board', note: 'Coming later: this hospital\'s bed board has no critical care unit yet, so the unit\'s beds are kept on this page.' },
];
const NOT_FOR = 'Operations only. Does not decide admission to critical care, readiness to step down, or which patient goes first: the clinical team decides; Ospeli records the time. Holds no clinical detail, scores or diagnoses. Never scores clinicians or units.';

// ---- the record ----
const ev = (type, subject, actor, core, data = null) => ({ type, subject, actorRole: actor.role, at: core.now(), data });
const mine = (events) => events.filter((e) => READ_TYPES.includes(e.type));
async function siteInfo(core) {
  const ents = await core.listEntities();
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const wards = ents.filter((e) => e.type === 'ward').map((w) => ({ id: w.id, name: w.name })).sort((a, b) => (a.id < b.id ? -1 : 1));
  return { offsetMinutes, wards };
}
const synth = (core) => isSynthetic(core);
const label = codeLabel;

const CODE = { type: 'string', pattern: CODE_ID_PATTERN, maxLength: 20, description: 'The patient code of the referral, for example pc-00001. ospeli_critcare_board lists them.' };
const BED = { type: 'string', enum: BED_IDS, description: `One of the unit's beds: ${BED_IDS.join(', ')}.` };
const WARD = { ...ID, description: 'A ward id, for example ward-a1. ospeli_critcare_board lists the wards.' };
const enumOf = (o, what) => ({ type: 'string', enum: Object.keys(o), description: `${what}: ${Object.entries(o).map(([k, v]) => `${k} (${v})`).join(', ')}.` });
const WRITE_OUT = { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: { type: 'object' } } };

const HOLD_IN_INPUT = { type: 'integer', enum: HOLD_MINUTES, description: `When the patient is expected, in minutes from now: ${HOLD_MINUTES.join(', ')} (${Object.values(HOLD_IN).join(', ').toLowerCase()}).` };
const conflict = (msg, detail = null) => new CommandError('conflict', msg, detail);
const stayOr = (unit, code) => { const s = unit.stays.get(code); if (!s) throw new CommandError('not-found', 'No critical care referral has that code. ospeli_critcare_board lists the referrals and patients in the unit.'); return s; };
const bedOf = (unit, bedId) => unit.beds.get(bedId);
const heldWord = (unit, b) => `${b.word} is held for ${label(b.heldFor)}`;

// A write: check against the log (in precheck, and again inside appendChecked on the fresh log), then append.
function write({ name, summary, roles, input, check, make, audit, example, agents, witness }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(agents === false ? { agents: false } : {}), ...(witness ? { witness } : {}),
    input: { type: 'object', additionalProperties: false, ...input },
    output: WRITE_OUT,
    target: (inp) => ({ id: inp.code || inp.bedId || GUIDE_SUBJECT, word: inp.code ? 'patient' : inp.bedId ? 'bed' : 'guide' }),
    wardOf: (core) => everyWardOrOutside(core), // the unit is site-wide until it is a ward on the bed board
    async precheck(core, inp, ctx) { const events = mine(await core.events({ type: READ_TYPES })); await check(core, inp, events, deriveUnit(events), ctx); },
    async run(core, inp, ctx) {
      const recs = await core.appendChecked(async (all) => {
        const events = mine(all);
        const unit = deriveUnit(events);
        await check(core, inp, events, unit, ctx);
        return make(core, inp, ctx.actor, unit, events);
      });
      const [what, subject, data] = audit(inp);
      await core.recordAs(ctx.actor, what, subject, data);
      return { status: 'done', events: recs.map((r) => r.seq) };
    },
    example,
  };
}

const wardCheck = async (core, wardId) => {
  const w = await core.getEntity(wardId);
  if (!w || w.type !== 'ward') throw new CommandError('not-found', `wardId must be one of this site's wards: ${(await siteInfo(core)).wards.map((x) => x.id).join(', ')}.`);
};

export const COMMANDS = [
  {
    name: 'ospeli_critcare_board',
    summary: 'The critical care unit now, for the charge nurse\'s phone and the bed meeting: each bed (open or closed, staffed or not, occupied by which patient code, ready to step down), the counts, referrals waiting for a bed with their wait, patients ready to step down waiting for a ward bed with hours waiting, and the guide\'s suggestions. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    // The unit is not a ward on the bed board, so no ward gate can run for it: like the unit's
    // writes, its reads (patient codes, referrals, measures) are for an agent allowed on every ward (7 Dec).
    siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: { limit: LIMIT(50, 200, 'referrals and patients ready to step down, each list') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'unit', 'beds', 'counts', 'referrals', 'ready', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, unit: { type: 'string' }, beds: { type: 'array' }, counts: { type: 'object' }, referrals: { type: 'array' }, ready: { type: 'array' },
      recent: { type: 'array', description: 'Left the unit or turned away in the last 12 hours, newest first (for Undo).' },
      total: TOTAL, truncated: TRUNCATED, wards: { type: 'array' }, picks: { type: 'object' }, guide: { type: 'object' }, planned: { type: 'array' }, note: { type: 'string' } } },
    async run(core, input) {
      const now = core.now(); const nowMs = Date.parse(now);
      const [events, info] = await Promise.all([core.events({ type: READ_TYPES }), siteInfo(core)]);
      const unit = deriveUnit(events);
      const { referrals, ready } = waitingNow(unit.stays, now);
      const limit = input.limit ?? 50;
      const stayOf = (code) => (code ? unit.stays.get(code) : null);
      // The latest event a person may still undo on each bed or patient (nothing later touched it).
      const lastTouch = new Map();
      for (const e of events) if (e.type.startsWith('critcare.') && !unit.undone.has(e.seq) && e.type !== 'critcare.undone') for (const k of touches(e)) lastTouch.set(k, e);
      const undoFor = (key) => { const e = lastTouch.get(key); return e && UNDOABLE[e.type] && nowMs - Date.parse(e.at) <= UNDO_MINUTES * MIN && touches(e).every((k) => lastTouch.get(k) === e) ? { seq: e.seq, type: e.type, command: UNDOABLE[e.type] } : null; };
      const beds = [...unit.beds.values()].map((b) => {
        const s = stayOf(b.code);
        return { id: b.id, word: b.word, closed: b.closed, reason: b.reason, reasonWord: b.reason ? CLOSE_REASONS[b.reason] : null, staffed: b.staffed,
          code: b.code, label: b.code ? label(b.code) : null, since: b.since, readyAt: s?.readyAt ?? null, wardAskedAt: s?.wardAskedAt ?? null, wardId: s?.wardId ?? null, offeredAt: s?.offeredAt ?? null, offeredWardId: s?.offeredWardId ?? null,
          heldFor: b.heldFor, heldLabel: b.heldFor ? label(b.heldFor) : null, heldAt: b.heldAt, expectedAt: b.expectedAt,
          undo: [undoFor(b.id), b.code ? undoFor(b.code) : null].filter(Boolean).sort((x, y) => y.seq - x.seq)[0] || null };
      });
      const row = (x) => ({ code: x.code, label: label(x.code), from: x.from, fromWord: FROM[x.from], referredAt: x.referredAt, waitMinutes: x.waitMinutes, bedId: x.bedId,
        bedWord: x.bedId ? bedWord(x.bedId) : null, readyAt: x.readyAt, wardAskedAt: x.wardAskedAt, wardId: x.wardId, offeredAt: x.offeredAt, offeredWardId: x.offeredWardId, overLimit: !!x.readyAt && x.waitMinutes > STEP_DOWN_LIMIT_HOURS * 60,
        heldBedId: x.heldBedId ?? null, heldBedWord: x.heldBedId ? bedWord(x.heldBedId) : null, heldAt: x.heldAt ?? null, expectedAt: x.expectedAt ?? null, undo: undoFor(x.code) });
      const recent = [...unit.stays.values()].filter((x) => (x.leftAt && nowMs - Date.parse(x.leftAt) <= 12 * HOUR) || (x.endedAt && x.endReason !== 'closed' && nowMs - Date.parse(x.endedAt) <= 12 * HOUR))
        .sort((a, b) => ((a.leftAt || a.endedAt) < (b.leftAt || b.endedAt) ? 1 : -1)).slice(0, 10)
        .map((x) => ({ code: x.code, label: label(x.code), state: x.state, at: x.leftAt || x.endedAt, destination: x.destination, destinationWord: x.destination ? DESTINATIONS[x.destination] : null,
          wardTo: x.wardTo, reason: x.reason || x.endReason, reasonWord: x.reason ? TRANSFER_REASONS[x.reason] : END_REASONS[x.endReason] || null, undo: undoFor(x.code) }));
      const on = guideOn(events);
      const suggestions = [];
      if (on) {
        const r1 = ruleStepDownOverLimit(unit.stays, now);
        if (r1) suggestions.push({ ...r1, words: GUIDE_RULES[0].words, basis: GUIDE_RULES[0].basis, codes: r1.codes.map((c) => ({ ...c, label: label(c.code) })) });
        const r2 = ruleOutOfHoursRising(events, { now, offsetMinutes: info.offsetMinutes });
        if (r2) suggestions.push({ ...r2, words: r2.silent ? r2.note : GUIDE_RULES[1].words, basis: GUIDE_RULES[1].basis });
      }
      return {
        asOf: now, synthetic: await synth(core), unit: UNIT_NAME, offsetMinutes: info.offsetMinutes, beds, counts: { ...countsOf(unit.beds), held: [...unit.beds.values()].filter((b) => !b.closed && b.heldFor).length },
        referrals: referrals.slice(0, limit).map(row), ready: ready.slice(0, limit).map(row), recent,
        total: referrals.length + ready.length, truncated: referrals.length > limit || ready.length > limit, wards: info.wards,
        picks: { from: { ...FROM }, closeReasons: { ...CLOSE_REASONS }, destinations: { ...DESTINATIONS }, transferReasons: { ...TRANSFER_REASONS }, endReasons: { ...END_REASONS }, holdIn: { ...HOLD_IN }, releaseReasons: { ...RELEASE_REASONS }, undoMinutes: UNDO_MINUTES, stepDownLimitHours: STEP_DOWN_LIMIT_HOURS },
        guide: { on, rules: GUIDE_RULES, suggestions }, planned: PLANNED, note: NOT_FOR,
      };
    },
    example: { input: { limit: 10 } },
  },
  {
    name: 'ospeli_critcare_measures',
    summary: 'The unit\'s measures for a period, each worked out again from the record with its definition, what it counts, what it leaves out and its source: occupancy (over open and over staffed bed-hours), step-down delay, out-of-hours moves to a ward, referrals turned away for capacity, the wait for a bed, ward bed asked to offered, and bed held to admitted. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: this many days up to now. Default 30.' } } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'since', 'until', 'kpis'], properties: { asOf: TIME, synthetic: SYNTHETIC, since: TIME, until: TIME, kpis: { type: 'array' }, note: { type: 'string' } } },
    async run(core, input) {
      const now = core.now();
      const [events, info] = await Promise.all([core.events({ type: READ_TYPES }), siteInfo(core)]);
      const until = new Date(Date.parse(now) + 1).toISOString();
      const since = new Date(Date.parse(now) - (input.days ?? 30) * DAY).toISOString();
      const p = { since, until, offsetMinutes: info.offsetMinutes };
      const values = { 'cc-occupancy': occupancy(events, p), 'cc-step-down-delay': stepDownDelay(events, p), 'cc-out-of-hours': outOfHours(events, p), 'cc-turned-away': turnedAway(events, p), 'cc-bed-wait': bedWait(events, p), 'cc-ward-offer': wardOffer(events, p), 'cc-hold': holdToAdmit(events, p) };
      return { asOf: now, synthetic: await synth(core), since, until, kpis: KPIS.map((k) => ({ ...k, ...values[k.id] })), note: NOT_FOR };
    },
    example: { input: { days: 7 } },
  },
  write({
    name: 'ospeli_critcare_set_staffed',
    summary: 'Mark one of the unit\'s beds staffed or not staffed. It never closes the bed: a bed with no staff stays open and is counted as "not staffed"; an occupied bed can be marked not staffed and is shown so. Undo within 10 minutes with ospeli_critcare_undo.',
    roles: UNIT, input: { required: ['bedId', 'staffed'], properties: { bedId: BED, staffed: { type: 'boolean', description: 'true: staffed. false: not staffed.' } } },
    check: async (core, inp, ev_, unit) => { if (bedOf(unit, inp.bedId).staffed === inp.staffed) throw conflict(`${bedWord(inp.bedId)} is already marked ${inp.staffed ? 'staffed' : 'not staffed'}.`); },
    make: (core, inp, actor) => [ev(inp.staffed ? 'critcare.bed-staffed' : 'critcare.bed-unstaffed', inp.bedId, actor, core)],
    audit: (inp) => ['critcare.bed-staffed-set', inp.bedId, { staffed: inp.staffed }],
    example: { input: { bedId: 'ccu-bed-03', staffed: false } },
  }),
  write({
    name: 'ospeli_critcare_close_bed',
    summary: 'Close an empty bed of the unit, with a reason picked from the list. Not for staffing: a bed with no staff stays open and is marked not staffed. Refused on a bed with a patient.',
    roles: UNIT, input: { required: ['bedId', 'reason'], properties: { bedId: BED, reason: enumOf(CLOSE_REASONS, 'Why') } },
    check: async (core, inp, ev_, unit) => { const b = bedOf(unit, inp.bedId); if (b.closed) throw conflict(`${b.word} is already closed.`); if (b.code) throw conflict(`${b.word} has a patient. Only an empty bed can be closed.`);
      if (b.heldFor) throw conflict(`${heldWord(unit, b)}. Release the hold first.`); },
    make: (core, inp, actor) => [ev('critcare.bed-closed', inp.bedId, actor, core, { reason: inp.reason })],
    audit: (inp) => ['critcare.bed-closed', inp.bedId, { reason: inp.reason }],
    example: { input: { bedId: 'ccu-bed-08', reason: 'equipment' } },
  }),
  write({
    name: 'ospeli_critcare_reopen_bed',
    summary: 'Reopen a closed bed of the unit, so it counts as open again.',
    roles: UNIT, input: { required: ['bedId'], properties: { bedId: BED } },
    check: async (core, inp, ev_, unit) => { if (!bedOf(unit, inp.bedId).closed) throw conflict(`${bedWord(inp.bedId)} is not closed.`); },
    make: (core, inp, actor) => [ev('critcare.bed-reopened', inp.bedId, actor, core)],
    audit: (inp) => ['critcare.bed-reopened', inp.bedId, {}],
    example: { input: { bedId: 'ccu-bed-08' }, needs: 'A closed bed. ospeli_critcare_board shows which beds are closed.' },
  }),
  write({
    name: 'ospeli_critcare_admit', witness: true, // #316: a patient in a unit bed is seen, as ospeli_beds_admit
    summary: 'Record that a referred patient (a patient code waiting for a bed) is now in one of the unit\'s open, empty beds. The clinical team decides who is admitted; Ospeli records the time. Open the referral first with ospeli_codes_open (kind critical-care-stay).',
    roles: NURSE, input: { required: ['code', 'bedId'], properties: { code: CODE, bedId: BED } },
    check: async (core, inp, ev_, unit) => {
      const s = stayOr(unit, inp.code);
      if (s.state !== 'waiting') throw conflict(`${label(inp.code)} is not waiting for a bed.`);
      const b = bedOf(unit, inp.bedId);
      if (b.closed) throw conflict(`${b.word} is closed. Reopen it first, or pick another bed.`);
      if (b.code) throw conflict(`${b.word} already has a patient. Pick an empty bed.`);
      if (b.heldFor && b.heldFor !== inp.code) throw conflict(`${heldWord(unit, b)}. Release that hold first, or pick another bed.`);
    },
    make: (core, inp, actor) => [ev('critcare.admitted', inp.code, actor, core, { bedId: inp.bedId })],
    audit: (inp) => ['critcare.admitted', inp.code, { bedId: inp.bedId }],
    example: { input: { code: 'pc-00001', bedId: 'ccu-bed-01' }, needs: 'A referral waiting for a bed and an empty open bed. ospeli_critcare_board lists both.' },
  }),
  write({
    name: 'ospeli_critcare_hold_bed',
    summary: 'Admissions expected: hold one of the unit\'s open, empty beds for a referral that is waiting (the team has accepted the patient, who is on the way), with when the patient is expected (a pick: 30, 60, 120 or 240 minutes). A held bed is not counted as free, can be given only to that referral, and cannot be closed until the hold is released. One hold per referral. The clinical team decides; Ospeli records the hold. Undo within 10 minutes with ospeli_critcare_undo; release with ospeli_critcare_release_hold.',
    roles: UNIT, input: { required: ['code', 'bedId', 'expectedInMinutes'], properties: { code: CODE, bedId: BED, expectedInMinutes: HOLD_IN_INPUT } },
    check: async (core, inp, ev_, unit) => {
      const s = stayOr(unit, inp.code);
      if (s.state !== 'waiting') throw conflict(`${label(inp.code)} is not waiting for a bed.`);
      if (s.heldBedId) throw conflict(`${bedWord(s.heldBedId)} is already held for ${label(inp.code)}. Release it first.`);
      const b = bedOf(unit, inp.bedId);
      if (b.closed) throw conflict(`${b.word} is closed. Reopen it first, or pick another bed.`);
      if (b.code) throw conflict(`${b.word} has a patient. Hold an empty bed.`);
      if (b.heldFor) throw conflict(`${heldWord(unit, b)}.`);
    },
    make: (core, inp, actor) => [ev('critcare.bed-held', inp.code, actor, core, { bedId: inp.bedId, expectedAt: new Date(Date.parse(core.now()) + inp.expectedInMinutes * MIN).toISOString() })],
    audit: (inp) => ['critcare.bed-held', inp.code, { bedId: inp.bedId, expectedInMinutes: inp.expectedInMinutes }],
    example: { input: { code: 'pc-00001', bedId: 'ccu-bed-01', expectedInMinutes: 60 }, needs: 'A referral waiting for a bed and an empty open bed. ospeli_critcare_board lists both.' },
  }),
  write({
    name: 'ospeli_critcare_release_hold',
    summary: 'Release the bed held for a referral that is still waiting, with a reason picked from the list (not coming now, the bed is needed for another patient, other). The bed counts as free again; the referral keeps waiting. Undo within 10 minutes with ospeli_critcare_undo.',
    roles: UNIT, input: { required: ['code', 'reason'], properties: { code: CODE, reason: enumOf(RELEASE_REASONS, 'Why') } },
    check: async (core, inp, ev_, unit) => { const s = stayOr(unit, inp.code); if (s.state !== 'waiting' || !s.heldBedId) throw conflict(`No bed is held for ${label(inp.code)}.`); },
    make: (core, inp, actor, unit) => [ev('critcare.hold-released', inp.code, actor, core, { bedId: unit.stays.get(inp.code).heldBedId, reason: inp.reason })],
    audit: (inp) => ['critcare.hold-released', inp.code, { reason: inp.reason }],
    example: { input: { code: 'pc-00001', reason: 'not-coming' }, needs: 'A referral with a bed held. ospeli_critcare_board lists them.' },
  }),
  write({
    name: 'ospeli_critcare_end_referral',
    summary: 'Record that a referral waiting for a bed ended without a bed here: turned away for no bed or no staff (counted in "referrals turned away for capacity"), no longer needed (the team\'s decision), or other.',
    roles: UNIT, input: { required: ['code', 'reason'], properties: { code: CODE, reason: enumOf(END_REASONS, 'How it ended') } },
    check: async (core, inp, ev_, unit) => { if (stayOr(unit, inp.code).state !== 'waiting') throw conflict(`${label(inp.code)} is not waiting for a bed.`); },
    make: (core, inp, actor) => [ev('critcare.referral-ended', inp.code, actor, core, { reason: inp.reason })],
    audit: (inp) => ['critcare.referral-ended', inp.code, { reason: inp.reason }],
    example: { input: { code: 'pc-00001', reason: 'no-bed' }, needs: 'A referral waiting for a bed. ospeli_critcare_board lists them.' },
  }),
  write({
    name: 'ospeli_critcare_mark_ready',
    summary: 'Record that the clinical team has decided a patient in the unit is ready to step down to a ward. Ospeli only records the decision and starts the step-down clock; it never judges readiness. Undo with ospeli_critcare_withdraw_ready.',
    roles: NURSE, input: { required: ['code'], properties: { code: CODE } },
    check: async (core, inp, ev_, unit) => { const s = stayOr(unit, inp.code); if (s.state !== 'in-unit') throw conflict(`${label(inp.code)} is not in the unit.`); if (s.readyAt) throw conflict(`${label(inp.code)} is already marked ready to step down.`); },
    make: (core, inp, actor, unit) => [ev('critcare.ready', inp.code, actor, core, { bedId: unit.stays.get(inp.code).bedId })],
    audit: (inp) => ['critcare.ready', inp.code, {}],
    example: { input: { code: 'pc-00001' }, needs: 'A patient in the unit. ospeli_critcare_board lists the beds with their patient codes.' },
  }),
  write({
    name: 'ospeli_critcare_withdraw_ready',
    summary: 'Withdraw "ready to step down" for a patient still in the unit (the team changed its decision). The step-down clock stops; a later "ready" starts it again.',
    roles: NURSE, input: { required: ['code'], properties: { code: CODE } },
    check: async (core, inp, ev_, unit) => { const s = stayOr(unit, inp.code); if (s.state !== 'in-unit' || !s.readyAt) throw conflict(`${label(inp.code)} is not marked ready to step down.`); },
    make: (core, inp, actor, unit) => [ev('critcare.ready-withdrawn', inp.code, actor, core, { bedId: unit.stays.get(inp.code).bedId })],
    audit: (inp) => ['critcare.ready-withdrawn', inp.code, {}],
    example: { input: { code: 'pc-00001' }, needs: 'A patient marked ready to step down. ospeli_critcare_board lists them.' },
  }),
  write({
    name: 'ospeli_critcare_ward_bed_asked',
    summary: 'Record that a ward bed has been asked for, for a patient ready to step down, and which ward. Shown on the step-down list for the patient flow coordinator. It does not book a bed on the bed board.',
    roles: ['cc-nic', 'bed-manager'], input: { required: ['code', 'wardId'], properties: { code: CODE, wardId: WARD } },
    check: async (core, inp, ev_, unit) => {
      const s = stayOr(unit, inp.code);
      if (s.state !== 'in-unit' || !s.readyAt) throw conflict(`${label(inp.code)} is not marked ready to step down. Mark ready first.`);
      await wardCheck(core, inp.wardId);
      if (s.wardId === inp.wardId) throw conflict(`A bed on that ward is already asked for ${label(inp.code)}.`);
    },
    make: (core, inp, actor, unit) => [ev('critcare.ward-bed-asked', inp.code, actor, core, { bedId: unit.stays.get(inp.code).bedId, wardId: inp.wardId })],
    audit: (inp) => ['critcare.ward-bed-asked', inp.code, { wardId: inp.wardId }],
    example: { input: { code: 'pc-00001', wardId: 'ward-a1' }, needs: 'A patient marked ready to step down. ospeli_critcare_board lists them.' },
  }),
  write({
    name: 'ospeli_critcare_ward_bed_offered',
    summary: 'Record that a ward has offered a bed for a patient ready to step down (the patient flow coordinator found it), and which ward: it may differ from the ward asked. Shown on the step-down tracker and timed from the ask. It does not book or move anything on the bed board. Undo within 10 minutes with ospeli_critcare_undo; if the offer falls through, ask for a ward bed again.',
    roles: ['bed-manager', 'cc-nic'], input: { required: ['code', 'wardId'], properties: { code: CODE, wardId: { ...WARD, description: 'The ward that offered the bed, for example ward-a1. ospeli_critcare_board lists the wards.' } } },
    check: async (core, inp, ev_, unit) => {
      const s = stayOr(unit, inp.code);
      if (s.state !== 'in-unit' || !s.readyAt) throw conflict(`${label(inp.code)} is not marked ready to step down.`);
      if (!s.wardAskedAt) throw conflict(`No ward bed is asked for ${label(inp.code)} yet. Record the ask first.`);
      if (s.offeredAt) throw conflict(`A ward bed is already offered for ${label(inp.code)}. If it fell through, ask for a ward bed again.`);
      await wardCheck(core, inp.wardId);
    },
    make: (core, inp, actor, unit) => [ev('critcare.ward-bed-offered', inp.code, actor, core, { bedId: unit.stays.get(inp.code).bedId, wardId: inp.wardId })],
    audit: (inp) => ['critcare.ward-bed-offered', inp.code, { wardId: inp.wardId }],
    example: { input: { code: 'pc-00001', wardId: 'ward-a1' }, needs: 'A patient ready to step down with a ward bed asked for. ospeli_critcare_board lists them.' },
  }),
  write({
    name: 'ospeli_critcare_record_left', witness: true, // #316: a patient gone from the unit is seen, as ospeli_beds_mark_vacated
    summary: 'Record that a patient left the unit, and where to: a ward (step down, with the ward), a transfer to another hospital (with a reason: no bed, no staff, specialist care, other), or other. The bed becomes empty. Undo within 10 minutes with ospeli_critcare_undo.',
    roles: ['cc-nic', 'bed-manager'], input: { required: ['code', 'destination'], properties: {
      code: CODE, destination: enumOf(DESTINATIONS, 'Where to'), wardId: { ...WARD, description: 'With destination "ward": which ward.' }, reason: enumOf(TRANSFER_REASONS, 'With destination "transfer-out": why') } },
    check: async (core, inp, ev_, unit) => {
      if (stayOr(unit, inp.code).state !== 'in-unit') throw conflict(`${label(inp.code)} is not in the unit.`);
      if (inp.destination === 'ward') { if (!inp.wardId) throw new CommandError('invalid-input', 'Say which ward: wardId, for example ward-a1.'); await wardCheck(core, inp.wardId); } else if (inp.wardId) throw new CommandError('invalid-input', 'wardId goes only with destination "ward".');
      if (inp.destination === 'transfer-out' && !inp.reason) throw new CommandError('invalid-input', `Say why: reason, one of ${Object.keys(TRANSFER_REASONS).join(', ')}.`);
      if (inp.destination !== 'transfer-out' && inp.reason) throw new CommandError('invalid-input', 'reason goes only with destination "transfer-out".');
    },
    make: (core, inp, actor, unit) => [ev('critcare.left', inp.code, actor, core, { bedId: unit.stays.get(inp.code).bedId, destination: inp.destination, ...(inp.wardId ? { wardId: inp.wardId } : {}), ...(inp.reason ? { reason: inp.reason } : {}) })],
    audit: (inp) => ['critcare.left', inp.code, { destination: inp.destination, ...(inp.wardId ? { wardId: inp.wardId } : {}), ...(inp.reason ? { reason: inp.reason } : {}) }],
    example: { input: { code: 'pc-00001', destination: 'ward', wardId: 'ward-a1' }, needs: 'A patient in the unit. ospeli_critcare_board lists the beds with their patient codes.' },
  }),
  write({
    name: 'ospeli_critcare_undo',
    summary: `Undo a step tapped by mistake on this page, within ${UNDO_MINUTES} minutes, when nothing has happened to that bed or patient since. Nothing is erased: the step and the undo both stay in the record, and the board and measures are worked out again. People only.`,
    // Any role that may take an undoable step may undo it (the patient flow coordinator too, for a ward bed asked or
    // left the unit); the check below still refuses a step whose own command that role may not run.
    roles: UNDO_ROLES, agents: false, input: { required: ['seq'], properties: { seq: { type: 'integer', minimum: 1, description: 'The step to undo: its "undo.seq" on ospeli_critcare_board. Only a step your role may take.' } } },
    check: async (core, inp, events, unit, { actor }) => {
      const e = events.find((x) => x.seq === inp.seq);
      if (!e || !UNDOABLE[e.type]) throw new CommandError('not-found', 'There is no step with that number to undo. ospeli_critcare_board gives "undo.seq" where an undo is possible.');
      if (unit.undone.has(e.seq)) throw conflict('That step is already undone.');
      if (Date.parse(core.now()) - Date.parse(e.at) > UNDO_MINUTES * MIN) throw conflict(`Too late to undo: only within ${UNDO_MINUTES} minutes.`);
      const later = events.some((x) => x.seq > e.seq && x.type.startsWith('critcare.') && x.type !== 'critcare.undone' && !unit.undone.has(x.seq) && touches(x).some((k) => touches(e).includes(k)));
      if (later) throw conflict('Something has happened to that bed or patient since, so it cannot be undone here.');
      if (!COMMANDS.find((c) => c.name === UNDOABLE[e.type])?.roles.includes(actor.role)) throw new CommandError('forbidden', 'Your role cannot undo that step.');
    },
    make: (core, inp, actor, unit, events) => [ev('critcare.undone', events.find((x) => x.seq === inp.seq).subject, actor, core, { seq: inp.seq, undid: events.find((x) => x.seq === inp.seq).type })],
    audit: (inp) => ['critcare.undone', String(inp.seq), { seq: inp.seq }],
    example: { input: { seq: 1 }, needs: 'A step saved in the last 10 minutes. ospeli_critcare_board gives "undo.seq".' },
  }),
  write({
    name: 'ospeli_critcare_guide_set',
    summary: 'Switch the critical care guide on or off for this site. The guide is two fixed rules (patients waiting to step down over the limit; out-of-hours moves to a ward rising) that suggest; a person decides. With it off everything else works the same. People only.',
    roles: ['cc-manager'], agents: false, input: { required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    check: async (core, inp, events) => { if (guideOn(events) === inp.on) throw conflict(`The guide is already ${inp.on ? 'on' : 'off'}.`); },
    make: (core, inp, actor) => [ev('critcare.guide-set', GUIDE_SUBJECT, actor, core, { on: inp.on })],
    audit: (inp) => ['critcare.guide-set', GUIDE_SUBJECT, { on: inp.on }],
    example: { input: { on: false } },
  }),
];

// Examples that need a record in place: open a referral (and admit or mark ready) with the commands.
export async function prepareExample(core, command, { run }) {
  const n = command.name;
  if (!/^ospeli_critcare_(admit|hold_bed|release_hold|end_referral|mark_ready|withdraw_ready|ward_bed_asked|ward_bed_offered|record_left|reopen_bed|undo)$/.test(n)) return {};
  if (n === 'ospeli_critcare_reopen_bed') { await run('ospeli_critcare_close_bed', { bedId: 'ccu-bed-08', reason: 'equipment' }, 'cc-nic').catch(() => {}); return { bedId: 'ccu-bed-08' }; }
  if (n === 'ospeli_critcare_undo') { const out = await run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-07', staffed: !(await bedStaffed(core, 'ccu-bed-07')) }, 'cc-nic'); return { seq: out.events[0] }; }
  const { code } = await run('ospeli_codes_open', { kind: CODE_KIND, service: 'ed', source: 'referral' }, 'cc-nic');
  if (n === 'ospeli_critcare_end_referral') return { code };
  if (n === 'ospeli_critcare_admit' || n === 'ospeli_critcare_hold_bed' || n === 'ospeli_critcare_release_hold') {
    const board = await run('ospeli_critcare_board', {}, 'cc-nic');
    const free = board.beds.find((b) => !b.closed && !b.code && !b.heldFor);
    if (!free) return { code, bedId: null };
    if (n === 'ospeli_critcare_hold_bed') return { code, bedId: free.id, expectedInMinutes: 60 };
    if (n === 'ospeli_critcare_release_hold') { await run('ospeli_critcare_hold_bed', { code, bedId: free.id, expectedInMinutes: 60 }, 'cc-nic'); return { code }; }
    return { code, bedId: free.id };
  }
  const board = await run('ospeli_critcare_board', {}, 'cc-nic');
  let free = board.beds.find((b) => !b.closed && !b.code && !b.heldFor);
  if (!free) {
    const full = board.beds.find((b) => b.code);
    await run('ospeli_critcare_record_left', { code: full.code, destination: 'other' }, 'cc-nic');
    free = full;
  }
  await run('ospeli_critcare_admit', { code, bedId: free.id }, 'cc-nic');
  if (n === 'ospeli_critcare_withdraw_ready' || n === 'ospeli_critcare_ward_bed_asked' || n === 'ospeli_critcare_ward_bed_offered') await run('ospeli_critcare_mark_ready', { code }, 'cc-nic');
  if (n === 'ospeli_critcare_ward_bed_offered') await run('ospeli_critcare_ward_bed_asked', { code, wardId: 'ward-a1' }, 'cc-nic');
  return { code };
}
async function bedStaffed(core, bedId) { return deriveUnit(mine(await core.events({ type: READ_TYPES }))).beds.get(bedId).staffed; }

// ---- synthetic history: thirty days of Example General Hospital's eight-bed critical care unit ----
// Entirely fictional, generic patterns only: referrals from the emergency department, theatres and
// wards; most beds full; a short wait for a bed, longer when the unit is full, and some referrals
// turned away for no bed or no staff; stays of a few days; "ready to step down" then a wait for a
// ward bed that is longer some days than others, with the ward's offer part way through; a few moves to a ward at night; a few transfers
// out; beds held for admissions expected from theatres and other hospitals; bed 7 marked not staffed some nights (sometimes while occupied); bed 8 left empty.
export function seed({ r, startMs, endMs, entities, events }) {
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  const wards = entities.filter((e) => e.type === 'ward').map((w) => w.id);
  if (!site || !wards.length) return [];
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { if (t <= endMs) out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  let next = Number(nextCodeId(events.map((e) => ({ type: e.type, subject: e.subject }))).slice(3));
  next = Math.max(next, 5001); // well clear of the codes the shared object's own examples and tests name
  // Bed 8 is left empty in the history, so the unit is never shown entirely full on a fresh example hospital.
  const free = new Map(BEDS.filter((b) => b.id !== 'ccu-bed-08').map((b) => [b.id, startMs])); // bed -> time it is free from
  push(startMs + 5 * MIN, 'critcare.guide-set', GUIDE_SUBJECT, 'cc-manager', { on: true });
  // Staffing: bed 7 not staffed for some nights; bed 8 closed for a day.
  for (let d = 2; d < 28; d += r.int(3, 6)) {
    const t = startMs + d * DAY + 19 * HOUR; push(t, 'critcare.bed-unstaffed', 'ccu-bed-07', 'cc-nic'); push(t + r.int(10, 14) * HOUR, 'critcare.bed-staffed', 'ccu-bed-07', 'cc-nic');
  }
  let t = startMs + 2 * HOUR;
  while (t < endMs - HOUR) {
    t += r.lognormal(8 * HOUR, 0.6);
    if (t >= endMs) break;
    const code = `pc-${String(next++).padStart(5, '0')}`;
    const from = r.weighted([['ed', 4], ['theatres', 3], ['ward', 3], ['other-hospital', 1]]);
    push(t, 'code.opened', code, r.pick(['cc-nic', 'cc-manager']), { kind: CODE_KIND, service: from, source: from === 'other-hospital' ? 'transfer-in' : 'referral' });
    push(t + 1000, 'code.stage', code, 'cc-nic', { stage: 'cc.referred' });
    // The bed that frees first (not bed 8 on its closed day).
    const [bedId, freeAt] = [...free.entries()].sort((a, b) => a[1] - b[1])[0];
    const wait = Math.max(freeAt - t, 0) + r.lognormal(1.2 * HOUR, 0.7);
    if (wait > 10 * HOUR || r.chance(0.04)) { push(t + Math.min(wait, 6 * HOUR), 'critcare.referral-ended', code, 'cc-nic', { reason: r.chance(0.7) ? 'no-bed' : r.chance(0.5) ? 'no-staff' : 'not-needed' }); continue; }
    const admitAt = t + wait;
    if (admitAt >= endMs) continue; // still waiting at the end
    // Admissions expected: from theatres or another hospital the bed is held once it is free, part way to the
    // admission, expected within 1 or 2 hours (no new random draw, so the rest of the history is unchanged).
    if ((from === 'theatres' || from === 'other-hospital') && admitAt - Math.max(t, freeAt) > 20 * MIN) {
      const heldAt = Math.max(t, freeAt) + 0.4 * (admitAt - Math.max(t, freeAt));
      push(heldAt, 'critcare.bed-held', code, 'cc-nic', { bedId, expectedAt: new Date(heldAt + (from === 'theatres' ? 120 : 60) * MIN).toISOString() });
    }
    push(admitAt, 'critcare.admitted', code, 'cc-nic', { bedId });
    const readyAt = admitAt + r.lognormal(2.5 * DAY, 0.5);
    let leftAt;
    if (r.chance(0.08)) {
      leftAt = admitAt + r.lognormal(1.5 * DAY, 0.5);
      push(leftAt, 'critcare.left', code, 'cc-nic', { bedId, destination: 'transfer-out', reason: r.weighted([['no-bed', 2], ['no-staff', 1], ['specialist-care', 3]]) });
    } else {
      push(readyAt, 'critcare.ready', code, 'cc-nic', { bedId });
      const wardId = r.pick(wards);
      const askedAt = readyAt + r.lognormal(0.7 * HOUR, 0.5);
      leftAt = readyAt + r.lognormal(5 * HOUR, 0.8);
      // Asked only while the patient is still here (same draws as before, so the rest of the history is unchanged).
      if (askedAt < leftAt) push(askedAt, 'critcare.ward-bed-asked', code, 'cc-nic', { bedId, wardId });
      // The ward's offer, part way between the ask and the move (no new random draw, so the rest of the history is unchanged).
      if (leftAt > askedAt + 20 * MIN) push(askedAt + 0.6 * (leftAt - askedAt), 'critcare.ward-bed-offered', code, 'bed-manager', { bedId, wardId });
      push(leftAt, 'critcare.left', code, r.chance(0.8) ? 'cc-nic' : 'bed-manager', { bedId, destination: 'ward', wardId });
    }
    free.set(bedId, leftAt + r.lognormal(1 * HOUR, 0.4));
  }
  return out;
}
