// The core's bed and KPI commands (ospeli_beds_*, ospeli_kpi_*), one group of the command layer
// (core/command-registry.js holds the rules every command runs under). Read in when one of them is
// first needed, so a clinic's first screen does not read them (pilot-1 cold-start gate); core/commands.js
// reads every group in at once. The same commands, answers and refusals as before the split.
import { CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, idsHint } from './kit.js';
import { BED_STATES, deriveBoard, bedActions, actionEvents, countStates, canHold } from './beds.js';
import { AHEAD_COMMANDS } from './core-beds-ahead.js';
import { KPIS, kpiById, computeKpi, formatKpi, meetsTarget } from './kpi.js';
import { commandByName, ACTION_COMMANDS, BED_WRITES } from './command-registry.js';

const STATE = { type: 'string', enum: Object.keys(BED_STATES) };
// Inputs that say what they mean (issue #105).
// One KPI reading as the tile shows it (issue #105): the number, its unit, the tile's text and the target.
const KPI_READING = {
  name: { type: 'string' }, value: { type: ['number', 'null'], description: 'The number, unrounded. null when there is no data in the period.' },
  unit: { type: 'string', description: 'What value counts: %, days, hours, minutes or count.' },
  display: { type: 'string', description: 'The exact text on the tile a person sees, for example 2.8 h or No data.' },
  onTarget: { type: ['boolean', 'null'], description: 'true or false against the KPI\'s target; null when it has no target or no data.' },
  targetText: { type: 'string', description: 'The target in words, as on the tile.' },
  diagnostic: { type: 'boolean', description: 'true for a diagnostic (issue #32): shown to understand a pattern, never a target. Do not propose actions whose aim is to change it.' },
  evidence: { type: ['string', 'null'], description: 'How strong the evidence is for using this number as a target, where it has been weighed (for example contested); null otherwise.' },
};
const kpiReading = (kpi, res) => { const value = res.value ?? null; return { name: kpi.name, value, unit: kpi.unit, display: formatKpi(kpi, value), onTarget: meetsTarget(kpi, value), targetText: kpi.targetText, diagnostic: kpi.diagnostic === true, evidence: kpi.evidence ?? null }; };
async function kpiWindow(core, days = 7) {
  const [events, beds, sites] = await Promise.all([core.events(), core.listEntities('bed'), core.listEntities('site')]);
  const until = core.now();
  const since = new Date(Date.parse(until) - days * 864e5).toISOString();
  return { events, days, opts: { since, until, bedCount: beds.length, utcOffsetMinutes: sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0 } };
}
const BED_ID = { ...ID, description: 'The bed\'s id, for example ward-a1-bed-01. ospeli_beds_board and ospeli_beds_find_free give the ids.' };

const BED_STATE_SCHEMA = {
  type: 'object',
  required: ['id', 'name', 'wardId', 'state'],
  properties: {
    id: ID, name: { type: 'string' }, wardId: ID, state: STATE,
    since: { type: ['string', 'null'] }, encounter: { type: ['string', 'null'] },
    expectedAt: { type: ['string', 'null'], description: 'The leaving time the ward team gave; null when nobody has given one.' }, noNurse: { type: 'boolean', description: 'true: marked as having no nurse, so it cannot be held for a patient.' }, reason: { type: ['string', 'null'] }, sideRoom: { type: 'boolean' },
  },
};

const WRITE_OUTPUT = {
  type: 'object',
  required: ['status'],
  properties: {
    status: { type: 'string', enum: ['done', 'proposed'] },
    bedId: ID,
    state: STATE,
    events: { type: 'array', items: { type: 'integer' }, description: 'Sequence numbers of the events written.' },
    proposal: { type: 'object', description: 'When an agent asked: the proposal waiting for a person.' },
  },
};

// Bed actions (core/beds.js) and the state each one leaves the bed in.
// When a patient goes home is the clinical team's call: an agent may not flag it or take the flag off
// (agents: false; agents.md rule 8, ospeli/ospeli#502).

const bedOut = (b, info) => ({
  id: b.id, name: info.name, wardId: info.parentId, state: b.state, since: b.since, encounter: b.encounter,
  expectedAt: b.timeSet ? b.expectedAt : null, noNurse: b.noNurse, reason: b.reason, sideRoom: !!info.sideRoom,
});

async function loadBoard(core, events) {
  const [beds, wards] = await Promise.all([core.listEntities('bed'), core.listEntities('ward')]);
  return { beds, wards, info: new Map(beds.map((b) => [b.id, b])), board: deriveBoard(beds, events ?? await core.events()) };
}

// A wrong ward id says which ids would work. An agent is only told about the wards it may see.
function noWard(wardId, wards, allowed) {
  const can = wards.filter((w) => !allowed || allowed.has(w.id)).map((w) => ({ id: w.id, name: w.name }));
  return new CommandError('not-found', `No ward ${wardId}. ${can.length ? `Use one of: ${idsHint(can)}.` : 'No ward is open to this caller.'}`, { wards: can });
}

async function wardOfBed(core, input) {
  const bed = await core.getEntity(input.bedId);
  return bed?.type === 'bed' ? bed.parentId : null;
}

async function checkBedWrite(core, w, input, events) {
  const info = await core.getEntity(input.bedId);
  if (!info || info.type !== 'bed') throw new CommandError('not-found', `No bed ${input.bedId}.`);
  const { board } = await loadBoard(core, events);
  const bed = board.beds.get(info.id);
  if (input.expectedState && bed.state !== input.expectedState) {
    throw new CommandError('conflict', 'This bed changed since you opened it.', { state: bed.state });
  }
  if (!bedActions(bed).includes(w.action)) {
    throw new CommandError('conflict', `A bed marked "${BED_STATES[bed.state].short}" cannot do that.`, { state: bed.state });
  }
  if (input.expectedAt != null && !(Date.parse(input.expectedAt) > Date.parse(core.now()))) {
    throw new CommandError('invalid-input', 'The leaving time must be later than now. Leave it empty if nobody knows it yet.');
  }
  if (w.action === 'allocate') {
    if (bed.noNurse) throw new CommandError('conflict', 'This bed is marked "No nurse", so it cannot be held. Mark the nurse back first.', { noNurse: true });
    const wait = board.waiting.find((x) => x.encounter === input.encounter);
    if (!wait) throw new CommandError('conflict', 'That patient is not waiting for a bed.');
    if (wait.allocatedBed) throw new CommandError('conflict', 'That patient already has a bed held.', { bedId: wait.allocatedBed });
  }
  // A patient added by hand (not from the emergency department's own record) arrives with no route recorded.
  const added = w.action === 'admit' && board.waiting.find((x) => x.encounter === bed.encounter)?.added === true;
  return { info, bed, route: added ? 'not-recorded' : undefined };
}

function bedWriteCommand(w) {
  return {
    name: w.name,
    summary: w.summary,
    kind: 'write',
    roles: w.roles,
    approval: true,
    ...(w.agents === false ? { agents: false } : {}),
    ...(w.witness ? { witness: w.witness } : {}),
    input: {
      type: 'object', additionalProperties: false, required: ['bedId', ...(w.required || [])],
      properties: {
        bedId: BED_ID,
        ...(w.extra || {}),
        expectedState: { ...STATE, description: 'The state the caller last saw. If the bed has changed since, the command is refused (conflict).' },
      },
    },
    output: WRITE_OUTPUT,
    wardOf: wardOfBed,
    // What a person needs to check an agent's proposal later: the bed state the agent saw.
    async snapshot(core, input) {
      const { board } = await loadBoard(core);
      return { seenState: input.expectedState ?? board.beds.get(input.bedId)?.state ?? null };
    },
    // The checks a person's action passes. An agent's proposal passes the same ones before it
    // is queued, and so does a dry run (issue #72).
    async precheck(core, input) { await checkBedWrite(core, w, input); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        const { info, bed, route } = await checkBedWrite(core, w, input, events);
        return actionEvents(w.action, bed, info.parentId, actor.role, core.now(), { ...input, route });
      });
      return { status: 'done', bedId: input.bedId, state: w.to, events: recs.map((r) => r.seq) };
    },
    example: null, // filled below
  };
}

export const COMMANDS = [
  {
    name: 'ospeli_beds_board',
    summary: 'Live bed state for every ward (or one ward), the waiting-for-a-bed list and any conflicting events, derived from the event log. To find a free bed for a waiting patient use ospeli_beds_find_free instead: it answers in one short call. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      wardId: { ...ID, description: 'One ward, for example ward-a1. Leave out for every ward.' },
      format: FORMAT('ward counts and the waiting list, no bed list', 'every bed too'),
      limit: LIMIT(200, 2000, 'beds') } },
    output: {
      type: 'object', required: ['asOf', 'synthetic', 'wards', 'beds', 'waiting', 'conflicts', 'total', 'truncated'],
      properties: {
        asOf: TIME, synthetic: SYNTHETIC, total: TOTAL, truncated: TRUNCATED,
        wards: { type: 'array', items: { type: 'object', required: ['id', 'name', 'counts'], properties: { id: ID, name: { type: 'string' }, counts: { type: 'object', description: 'Beds in each state.' }, noNurse: { type: 'integer', description: 'How many of the available beds are marked as having no nurse: take them off available for the beds that can be held.' } } } },
        beds: { type: 'array', items: BED_STATE_SCHEMA },
        waiting: { type: 'array', items: { type: 'object', required: ['encounter', 'decisionAt'], properties: { encounter: ID, wardId: { type: ['string', 'null'] }, decisionAt: TIME, requestedAt: TIME, allocatedBed: { type: ['string', 'null'] } } } },
        conflicts: { type: 'array', items: { type: 'object' }, description: 'Events that were not applied because the bed held someone else.' },
        bedsOmitted: { type: 'boolean', description: 'Present and true on a short answer: beds is empty because the bed list was left out, not because the ward has none. total is the number of beds.' },
        note: { type: 'string', description: 'On a short answer: how to get the bed list.' },
      },
    },
    wardOf: (core, input) => input.wardId ?? null,
    async run(core, input, { wards: allowed }) {
      const { beds, wards, info, board } = await loadBoard(core);
      const keep = (wardId) => (!input.wardId || wardId === input.wardId) && (!allowed || allowed.has(wardId));
      if (input.wardId && !wards.some((w) => w.id === input.wardId)) throw noWard(input.wardId, wards, allowed);
      const wardIds = new Set(wards.map((w) => w.id).filter(keep));
      const all = beds.filter((b) => wardIds.has(b.parentId));
      const cut = input.format === 'short' ? { items: [], total: all.length, truncated: false } : page(all, input.limit, 200);
      return {
        total: cut.total, truncated: cut.truncated,
        asOf: core.now(),
        synthetic: (await core.getMeta('synthetic', false)) === true,
        wards: wards.filter((w) => wardIds.has(w.id)).map((w) => ({
          id: w.id, name: w.name, counts: countStates(beds.filter((b) => b.parentId === w.id).map((b) => board.beds.get(b.id))),
          noNurse: beds.filter((b) => b.parentId === w.id && board.beds.get(b.id).state === 'available' && board.beds.get(b.id).noNurse).length,
        })),
        beds: cut.items.map((b) => bedOut(board.beds.get(b.id), b)),
        waiting: board.waiting.filter((x) => !x.wardId || wardIds.has(x.wardId) || !allowed),
        conflicts: board.conflicts.filter((c) => wardIds.has(info.get(c.bedId)?.parentId)),
        // A short answer says the empty list is by request, not an empty ward (#135).
        ...(input.format === 'short' ? { bedsOmitted: true, note: `Short format: the ${cut.total} beds are left out. Ask again with format "detailed" for every bed.` } : {}),
      };
    },
    example: { input: { wardId: 'ward-a1' } },
  },
  {
    name: 'ospeli_beds_get',
    summary: 'One bed: its state and the commands the caller\'s role may run on it next.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, required: ['bedId'], properties: { bedId: BED_ID } },
    output: { type: 'object', required: ['bed', 'next'], properties: { bed: BED_STATE_SCHEMA, next: { type: 'array', items: { type: 'string' } } } },
    wardOf: wardOfBed,
    async run(core, input, { actor }) {
      const { info, board } = await loadBoard(core);
      const b = info.get(input.bedId);
      if (!b) throw new CommandError('not-found', `No bed ${input.bedId}.`);
      const bed = board.beds.get(b.id);
      const next = bedActions(bed).map((a) => ACTION_COMMANDS[a]).filter((n) => commandByName(n).roles.includes(actor.role));
      return { bed: bedOut(bed, b), next };
    },
    example: { input: { bedId: 'ward-a1-bed-01' } },
  },
  {
    name: 'ospeli_beds_find_free',
    summary: 'Find a free bed for a patient who is waiting: the beds that are available now and not marked as having no nurse (the ward the patient was requested for first), and who has waited longest. One call instead of reading the whole board. It lists; it does not judge whether a bed suits a patient, and it holds nothing. To hold a bed, a person runs ospeli_beds_allocate (an agent\'s allocate becomes a proposal). Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      wardId: { ...ID, description: 'Only look on this ward, for example ward-a1. Leave out to look on every ward the caller may see.' },
      forEncounter: { ...ID, description: 'The waiting patient\'s synthetic encounter id, for example enc-000123. Leave out to see who has waited longest.' },
      limit: { type: 'integer', minimum: 1, maximum: 20, description: 'At most this many beds. Default 5, 20 at most. totalFree and truncated say if there are more.' },
      waitingLimit: { type: 'integer', minimum: 1, maximum: 20, description: 'At most this many waiting patients. Default 3, 20 at most. totalWaiting and waitingTruncated say if there are more.' } } },
    output: {
      type: 'object', required: ['asOf', 'synthetic', 'wardsSearched', 'beds', 'totalFree', 'truncated', 'waiting', 'totalWaiting', 'waitingTruncated', 'order', 'nextStep', 'note'],
      properties: {
        asOf: TIME, synthetic: SYNTHETIC,
        wardsSearched: { type: 'array', items: { type: 'object', required: ['id', 'name'], properties: { id: ID, name: { type: 'string' } } } },
        beds: { type: 'array', items: { type: 'object', required: ['bedId', 'bedName', 'wardId', 'wardName', 'requestedWard', 'sideRoom'], properties: {
          bedId: ID, bedName: { type: 'string' }, wardId: ID, wardName: { type: 'string' },
          requestedWard: { type: 'boolean', description: 'True when this is the ward the patient was requested for.' },
          sideRoom: { type: 'boolean' }, freeSince: { type: ['string', 'null'], description: 'When the bed became available.' } } } },
        totalFree: { type: 'integer', minimum: 0, description: 'Available beds on the wards searched, before the limit.' }, truncated: TRUNCATED,
        waiting: { type: 'array', description: 'Patients waiting with no bed held: the one asked for, or up to waitingLimit (default 3). With wardId, the patients requested for that ward come first; within each group, longest wait first.', items: { type: 'object', required: ['encounter', 'decisionAt', 'waitingMinutes'], properties: {
          encounter: ID, wardId: { type: ['string', 'null'], description: 'The ward requested, if one was.' }, wardName: { type: ['string', 'null'] },
          decisionAt: TIME, waitingMinutes: { type: 'integer', minimum: 0, description: 'Minutes since the decision to admit.' } } } },
        totalWaiting: { type: 'integer', minimum: 0, description: 'Patients waiting with no bed held, in the caller\'s view.' },
        waitingTruncated: { type: 'boolean', description: 'True when more patients are waiting than are listed: call again with a higher waitingLimit.' },
        order: { type: 'string', description: 'How the lists are ordered, in words. An order, not a recommendation.' },
        nextStep: { type: ['object', 'null'], description: 'The command that would hold a listed bed for the first listed patient whom a listed bed fits (a bed on the ward they were requested for, or any bed when none was requested). Null when no listed bed fits a listed patient. A person decides; any listed bed can be used instead.', properties: { command: { type: 'string' }, input: { type: 'object' } } },
        note: { type: 'string' },
      },
    },
    wardOf: (core, input) => input.wardId ?? null,
    size: (out) => ({ returned: out.beds.length, total: out.totalFree }),
    async run(core, input, { wards: allowed }) {
      const { beds, wards, board } = await loadBoard(core);
      if (input.wardId && !wards.some((w) => w.id === input.wardId)) throw noWard(input.wardId, wards, allowed);
      const now = core.now();
      const wardName = new Map(wards.map((w) => [w.id, w.name]));
      const open = wards.filter((w) => (!input.wardId || w.id === input.wardId) && (!allowed || allowed.has(w.id)));
      const openIds = new Set(open.map((w) => w.id));
      // Same view of the waiting list as ospeli_beds_board: an agent sees patients with no ward
      // requested, and patients requested for a ward it may see.
      const queue = board.waiting.filter((x) => !x.allocatedBed && (!allowed || !x.wardId || allowed.has(x.wardId)))
        .sort((a, b) => (input.wardId ? (b.wardId === input.wardId) - (a.wardId === input.wardId) : 0) || (a.decisionAt < b.decisionAt ? -1 : 1));
      const waitCut = page(queue, input.waitingLimit, 3);
      let patients = waitCut.items;
      let waitingTruncated = waitCut.truncated;
      if (input.forEncounter) {
        const one = queue.find((x) => x.encounter === input.forEncounter);
        // The same answer whether the patient does not exist, already has a bed held, or is outside the caller's wards.
        if (!one) throw new CommandError('not-found', `No patient ${input.forEncounter} is waiting for a bed in your view. Leave forEncounter out to see who is waiting.`);
        patients = [one]; waitingTruncated = false;
      }
      const wanted = patients[0]?.wardId ?? null;
      const free = beds.filter((b) => openIds.has(b.parentId) && canHold(board.beds.get(b.id)))
        .map((b) => ({ b, s: board.beds.get(b.id) }))
        .sort((x, y) => ((y.b.parentId === wanted) - (x.b.parentId === wanted)) || ((x.s.since || '') < (y.s.since || '') ? -1 : (x.s.since || '') > (y.s.since || '') ? 1 : 0) || (x.b.name < y.b.name ? -1 : 1));
      const cut = page(free, input.limit, 5);
      const fits = (x, b) => !x.wardId || b.b.parentId === x.wardId;
      const who = patients.find((x) => cut.items.some((b) => fits(x, b)));
      const first = who && cut.items.find((b) => fits(who, b));
      return {
        asOf: now, synthetic: (await core.getMeta('synthetic', false)) === true,
        wardsSearched: open.map((w) => ({ id: w.id, name: w.name })),
        beds: cut.items.map(({ b, s }) => ({ bedId: b.id, bedName: b.name, wardId: b.parentId, wardName: wardName.get(b.parentId) || b.parentId, requestedWard: !!wanted && b.parentId === wanted, sideRoom: !!b.sideRoom, freeSince: s.since ?? null })),
        totalFree: cut.total, truncated: cut.truncated,
        waiting: patients.map((x) => ({ encounter: x.encounter, wardId: x.wardId ?? null, wardName: x.wardId ? wardName.get(x.wardId) || null : null, decisionAt: x.decisionAt, waitingMinutes: Math.max(0, Math.round((Date.parse(now) - Date.parse(x.decisionAt)) / 60000)) })),
        totalWaiting: queue.length, waitingTruncated,
        order: `Beds: the ward the first listed patient was requested for comes first, then the bed that has been free longest. Patients: ${input.wardId ? 'those requested for this ward first, then ' : ''}longest wait first. This is an order, not a recommendation.`,
        nextStep: first && who ? { command: 'ospeli_beds_allocate', input: { bedId: first.b.id, encounter: who.encounter, expectedState: 'available' } } : null,
        note: `Ospeli lists free beds; it does not judge whether a bed suits a patient. A person decides, and an agent's allocate is a proposal a person accepts or declines.${waitingTruncated ? ` ${patients.length} of ${queue.length} waiting patients listed: call again with waitingLimit (up to 20) to see more.` : ''}`,
      };
    },
    example: { input: { wardId: 'ward-a1', limit: 5 } },
  },
  ...BED_WRITES.map(bedWriteCommand),
  ...AHEAD_COMMANDS,
  {
    name: 'ospeli_kpi_list',
    summary: 'Every KPI definition: numerator, denominator, exclusions, source standard, owner and target. Use ospeli_kpi_get for a number. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      format: FORMAT('id, name, unit and target only', 'the full definition'), limit: LIMIT(50, 200, 'KPIs') } },
    output: { type: 'object', required: ['kpis', 'total', 'truncated'], properties: { kpis: { type: 'array', items: { type: 'object', required: ['id', 'name'] } }, total: TOTAL, truncated: TRUNCATED } },
    async run(core, input) {
      const cut = page(KPIS, input.limit, 50);
      const short = ({ id, name, unit, target, diagnostic }) => ({ id, name, ...(unit != null ? { unit } : {}), ...(target != null ? { target } : {}), ...(diagnostic ? { diagnostic } : {}) });
      return { kpis: cut.items.map((k) => (input.format === 'short' ? short(k) : { ...k })), total: cut.total, truncated: cut.truncated };
    },
    example: { input: {} },
  },
  {
    name: 'ospeli_kpi_get',
    summary: 'Calculate one KPI from the event log, with its definition beside the number. The number is for the whole hospital, so an agent must be allowed on every ward of the site to read it.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', enum: KPIS.map((k) => k.id), description: 'The KPI id, for example occupancy. ospeli_kpi_list gives every id with its name and definition.' }, days: { type: 'integer', minimum: 1, maximum: 90, description: 'How many days back to count, ending now. Whole days, 1 to 90. Default 7.' } } },
    output: { type: 'object', required: ['id', 'name', 'value', 'unit', 'display', 'onTarget', 'targetText', 'diagnostic', 'evidence', 'definition', 'since', 'until', 'synthetic'], properties: { id: { type: 'string' }, ...KPI_READING, numerator: { type: ['number', 'null'] }, denominator: { type: ['number', 'null'] }, p90: { type: ['number', 'null'], description: 'The 90th percentile, in the KPI\'s unit, for a time KPI shown as a median (decision-to-bed, bed-turnaround), or, for patient-hours-waiting-bed, of whole waits that ended in the period (patients still waiting are left out); null for the others.' }, waiting: { type: ['integer', 'null'], description: 'patient-hours-waiting-bed only: patients still waiting for a bed at the end of the period.' }, leftWithoutBed: { type: ['integer', 'null'], description: 'patient-hours-waiting-bed only: patients whose wait ended in the period because they left the emergency department without a ward bed.' }, overThreshold: { type: ['integer', 'null'], description: 'patient-hours-waiting-bed only: patients who waited longer than the site\'s threshold; null while no threshold is set (there is no default).' }, byHour: { type: ['array', 'null'], items: { type: 'integer' }, description: 'discharge-timing only: discharges in each hour of the day, 0 to 23, local time.' }, since: TIME, until: TIME, synthetic: SYNTHETIC, definition: { type: 'object' } } },
    async run(core, input) {
      const k = await kpiWindow(core, input.days);
      const res = computeKpi(input.id, k.events, k.opts);
      return { id: input.id, ...kpiReading(kpiById(input.id), res), numerator: res.numerator ?? null, denominator: res.denominator ?? null, p90: res.p90 ?? null,
        waiting: res.waiting ?? null, leftWithoutBed: res.leftWithoutBed ?? null, overThreshold: res.overThreshold ?? null, byHour: res.byHour ?? null, since: k.opts.since, until: k.opts.until,
        synthetic: (await core.getMeta('synthetic', false)) === true, definition: { ...kpiById(input.id) } };
    },
    example: { input: { id: 'occupancy' } },
  },
  {
    name: 'ospeli_kpi_summary',
    summary: 'Every KPI tile in one read: each number with its unit, the text the tile shows and whether it is on target. For "how are we doing?" use this instead of ospeli_kpi_list and one ospeli_kpi_get per KPI. Short by default; format detailed adds each definition. Read-only; it reports numbers and decides nothing. The numbers are for the whole hospital, so an agent must be allowed on every ward of the site to read them.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'How many days back to count, ending now. Whole days, 1 to 90. Default 7, as on the tiles.' },
      format: { type: 'string', enum: ['short', 'detailed'], description: 'short (default): id, name, value, unit, tile text and target. detailed: each KPI\'s full definition too (numerator, denominator, exclusions, source).' } } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'since', 'until', 'days', 'kpis', 'total', 'note'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, since: TIME, until: TIME, days: { type: 'integer' },
      kpis: { type: 'array', items: { type: 'object', required: ['id', 'name', 'value', 'unit', 'display', 'onTarget', 'targetText', 'diagnostic', 'evidence'], properties: { id: { type: 'string' }, ...KPI_READING, definition: { type: 'object', description: 'format detailed only.' } } } },
      total: TOTAL, note: { type: 'string' } } },
    size: (out) => ({ returned: out.kpis.length, total: out.total }),
    async run(core, input) {
      const k = await kpiWindow(core, input.days);
      const kpis = KPIS.map((kpi) => ({ id: kpi.id, ...kpiReading(kpi, computeKpi(kpi.id, k.events, k.opts)), ...(input.format === 'detailed' ? { definition: { ...kpi } } : {}) }));
      return { asOf: core.now(), synthetic: (await core.getMeta('synthetic', false)) === true, since: k.opts.since, until: k.opts.until, days: k.days, kpis, total: kpis.length,
        note: 'Computed from the event log, the same way as the tiles. onTarget is null when a KPI has no target or no data. These numbers describe; a person decides what to do about them.' };
    },
    example: { input: {} },
  },
];
