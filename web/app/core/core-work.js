// The core's engineering commands (ospeli_assets_list, ospeli_workorders_*), one group of the command
// layer (core/command-registry.js holds the rules every command runs under). Read in when one of them is
// first needed (pilot-1 cold-start gate); core/commands.js reads every group in at once.
import {
  PRIORITIES, TEAMS, OUTCOMES, WO_STATES, ALL_FAULTS, faultsFor, teamFor, mayReportOn, deriveWorkOrders, nextWorkOrderId, openDuplicate, agoText,
  suggestNext, slaText, teamOfRole, SUGGEST_RULE,
} from './workorders.js';
import { CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, idsHint, OUTSIDE_WARDS, OMITTED, OMITTED_NOTE, omittedOut, narrowed } from './kit.js';
import { currentWords } from './model.js';

// Engineering (backlog item 7): report a fault, run the work-order queue. Command-first.
const WO_ID = { type: 'string', pattern: '^wo-[0-9]{5}$' };
const WO_ID_IN = { ...WO_ID, description: 'The work order\'s id, wo- and five digits, for example wo-00001. ospeli_workorders_list gives the ids.' };
const TEAM_IN = { type: 'string', enum: Object.keys(TEAMS), description: `The team that does the job: ${Object.entries(TEAMS).map(([k, v]) => `${k} (${v})`).join(', ')}.` };
const OWN_EQUIPMENT_ONLY = 'Your role reports faults on its own department\'s equipment only. For anything else, ask a facilities technician or the operations manager.';
const REPEAT_WORDS = 'Failed again after a fix: how many earlier work orders for the same fault on the same asset were closed as Fixed in the 30 days before this report. 1 or more is a repeat fault. Not counted: a work order closed as No fault found or Escalated, a different fault, "Other fault", and a second report while a work order is still open (a duplicate).';
const WO_SCHEMA = {
  type: 'object', required: ['id', 'assetId', 'title', 'priority', 'state', 'reportedAt', 'dueAt', 'overdue', 'repeat'],
  properties: {
    id: WO_ID, assetId: ID, assetName: { type: 'string' }, locationId: ID, locationName: { type: 'string' },
    title: { type: 'string' }, team: { type: 'string', enum: Object.keys(TEAMS) }, priority: { type: 'string', enum: Object.keys(PRIORITIES) },
    state: { type: 'string', enum: Object.keys(WO_STATES) }, reportedAt: TIME, reportedByRole: { type: 'string' },
    assignedAt: { type: ['string', 'null'] },
    startedAt: { type: ['string', 'null'], description: 'When the job was started (state started, shown as In progress). No person is recorded, only the role.' }, startedByRole: { type: ['string', 'null'] },
    completedAt: { type: ['string', 'null'] }, outcome: { type: ['string', 'null'] },
    dueAt: { ...TIME, description: 'Reported time plus the fix target for its priority (urgent 4 h, high 24 h, routine 72 h; examples, set locally). The clock stops when the job is closed, not when someone attends.' },
    overdue: { type: 'boolean' }, overdueByMinutes: { type: 'integer', minimum: 0, description: 'Minutes past the due time; 0 when not overdue.' }, metSla: { type: ['boolean', 'null'] },
    repeat: { type: 'integer', minimum: 0, description: REPEAT_WORDS },
  },
};
const WO_WRITE_OUTPUT = {
  type: 'object', required: ['status'],
  properties: {
    status: { type: 'string', enum: ['done', 'proposed'] }, workOrderId: WO_ID, state: { type: 'string', enum: Object.keys(WO_STATES) },
    repeat: { type: 'integer', minimum: 0, description: REPEAT_WORDS }, events: { type: 'array', items: { type: 'integer' } },
    proposal: { type: 'object', description: 'When an agent asked: the proposal waiting for a person.' },
  },
};

async function placesById(core) {
  const all = await core.listEntities();
  return new Map(all.filter((e) => ['ward', 'department', 'building', 'site'].includes(e.type)).map((e) => [e.id, e]));
}
// What a wardOf answers for a real target that sits in no ward (a department, plant, a lift, a
// vehicle). The agent gate refuses it unless the agent is allowed on every ward of the site (#26).
// An id that is not there gets the same answer, so a refusal never tells an agent which ids exist (#126).

async function wardOfAsset(core, assetId) {
  const a = await core.getEntity(assetId);
  if (!a || a.type !== 'asset') return OUTSIDE_WARDS;
  const place = await core.getEntity(a.parentId);
  return place?.type === 'ward' ? place.id : OUTSIDE_WARDS;
}
// Issue #24: one open work order for a fault on an asset. A second report of the same fault is
// refused, and the answer names the work order that is already open.
function alreadyOpen(events, input, now) {
  const w = openDuplicate(deriveWorkOrders(events, now), input.assetId, input.fault);
  if (!w) return null;
  return new CommandError('conflict', `${w.id.toUpperCase()} is already open for this fault on this asset (reported ${agoText(w.reportedAt, now)}). No new work order was opened.`, { existing: w.id });
}
async function wardOfWorkOrder(core, input) {
  const rep = (await core.events({ type: 'asset.fault-reported' })).find((e) => e.data?.workOrder === input.workOrderId);
  return rep ? wardOfAsset(core, rep.subject) : OUTSIDE_WARDS;
}

function woOut(w, assets, places, now, short = false) {
  const a = assets.get(w.assetId); const loc = a ? places.get(a.parentId) : null;
  const full = { ...w, assetName: currentWords(a?.name ?? w.assetId), locationId: a?.parentId ?? null, locationName: currentWords(loc?.name ?? ''),
    overdueByMinutes: w.overdue ? Math.max(0, Math.round((Date.parse(now) - Date.parse(w.dueAt)) / 60000)) : 0 };
  if (!short) return full;
  const { id, assetId, assetName, locationName, title, team, priority, state, reportedAt, dueAt, overdue, overdueByMinutes, repeat } = full;
  return { id, assetId, assetName, locationName, title, team, priority, state, reportedAt, dueAt, overdue, overdueByMinutes, repeat };
}

function workOrderWrite({ name, summary, roles, to, extra = {}, required = [], build, guard }) {
  // One set of checks for a person's action, an agent's proposal and a dry run (issue #72).
  const check = (events, input, now) => {
    const w = deriveWorkOrders(events, now).get(input.workOrderId);
    if (!w) throw new CommandError('not-found', `No work order ${input.workOrderId}.`);
    if (input.expectedState && w.state !== input.expectedState) throw new CommandError('conflict', 'This work order changed since you opened it.', { state: w.state });
    if (w.state === 'completed') throw new CommandError('conflict', 'This work order is already completed.', { state: w.state });
    if (guard) guard(w);
    return w;
  };
  return {
    name, summary, kind: 'write', roles, approval: true,
    input: {
      type: 'object', additionalProperties: false, required: ['workOrderId', ...required],
      properties: { workOrderId: WO_ID_IN, ...extra,
        expectedState: { type: 'string', enum: Object.keys(WO_STATES), description: 'The state the caller last saw. If the work order has changed since, the command is refused (conflict).' } },
    },
    output: WO_WRITE_OUTPUT,
    wardOf: wardOfWorkOrder,
    async snapshot(core, input) {
      const w = deriveWorkOrders(await core.events(), core.now()).get(input.workOrderId);
      return { seenState: input.expectedState ?? w?.state ?? null };
    },
    async precheck(core, input) { check(await core.events(), input, core.now()); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        const w = check(events, input, core.now());
        return [build(w, input, actor.role, core.now())];
      });
      return { status: 'done', workOrderId: input.workOrderId, state: to, events: recs.map((r) => r.seq) };
    },
  };
}

const WORK_COMMANDS = [
  {
    name: 'ospeli_assets_list',
    summary: 'Assets that can have a fault, with where they are and the faults that can be reported for each. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      locationId: { ...ID, description: 'The id of the ward, department or building the asset is in, for example ward-a1. Leave out for every place.' },
      format: FORMAT('id, name, kind and place only', 'the faults that can be reported for each asset too'), limit: LIMIT(50, 1000, 'assets') } },
    output: { type: 'object', required: ['locations', 'assets', 'total', 'truncated'], properties: {
      total: TOTAL, truncated: TRUNCATED, omitted: OMITTED, note: OMITTED_NOTE,
      locations: { type: 'array', items: { type: 'object', required: ['id', 'name', 'type'], properties: { id: ID, name: { type: 'string' }, type: { type: 'string' } } } },
      assets: { type: 'array', items: { type: 'object', required: ['id', 'name', 'kind', 'locationId'], properties: { id: ID, name: { type: 'string' }, kind: { type: 'string' }, locationId: ID, faults: { type: 'array', items: { type: 'string' } } } } } } },
    wardOf: (core, input) => input.locationId ?? null, // the gate keeps only ids that are wards, by type
    async run(core, input, { wards: allowed }) {
      const [assets, places] = await Promise.all([core.listEntities('asset'), placesById(core)]);
      const here = assets.filter((a) => !input.locationId || a.parentId === input.locationId);
      const cut = page(here.filter((a) => !allowed || allowed.has(a.parentId)), input.limit, 50);
      const keep = cut.items;
      const locIds = new Set(keep.map((a) => a.parentId));
      return {
        total: cut.total, truncated: cut.truncated,
        locations: [...places.values()].filter((p) => locIds.has(p.id)).map((p) => ({ id: p.id, name: currentWords(p.name), type: p.type })),
        assets: keep.map((a) => ({ id: a.id, name: currentWords(a.name), kind: a.kind, locationId: a.parentId, ...(input.format === 'short' ? {} : { faults: faultsFor(a.kind) }) })),
        ...omittedOut(allowed, here.length - cut.total, ['asset', 'assets'], narrowed(input)),
      };
    },
    example: { input: { locationId: 'ward-a1' } },
  },
  {
    name: 'ospeli_workorders_list',
    summary: 'The work-order queue: open (or completed) work orders with priority, team, due time, overdue flag and repeat-fault count (failed again after a fix), overdue and most urgent first. For "what is overdue on this ward" pass overdue: true and locationId; for one team\'s queue and counts pass team. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      state: { type: 'string', enum: ['open', 'completed', 'all'], description: 'open (default) means reported, assigned or in progress.' },
      overdue: { type: 'boolean', description: 'true: only open work orders past their due time. Only with state open (the default).' },
      locationId: { ...ID, description: 'The id of the ward, department or building the asset is in, for example ward-a1. Matches that place only, not the places inside it.' },
      assetId: { ...ID, description: 'One asset, for example asset-a1-sink-1.' },
      team: { ...TEAM_IN, description: `Only the work orders for one team, and the counts for that team: ${Object.entries(TEAMS).map(([k, v]) => `${k} (${v})`).join(', ')}. Leave out for every team.` },
      format: FORMAT('what, where, priority, team, due time and overdue', 'who reported it, assignment and outcome too'),
      limit: LIMIT(20, 500, 'work orders') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'workOrders', 'counts', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, total: TOTAL, truncated: TRUNCATED, workOrders: { type: 'array', items: WO_SCHEMA }, omitted: OMITTED, note: OMITTED_NOTE,
      counts: { type: 'object', required: ['open', 'overdue', 'repeat'], properties: { open: { type: 'integer' }, overdue: { type: 'integer' }, repeat: { type: 'integer', description: 'Open work orders for a fault that came back on the same asset after it was closed as Fixed in the 30 days before the report.' } } } } },
    wardOf: async (core, input) => [input.locationId ?? null, input.assetId ? await wardOfAsset(core, input.assetId) : null],
    async run(core, input, { wards: allowed }) {
      const now = core.now();
      const [events, assetList, places] = await Promise.all([core.events(), core.listEntities('asset'), placesById(core)]);
      const assets = new Map(assetList.map((a) => [a.id, a]));
      const seen = (w) => !allowed || allowed.has(assets.get(w.assetId)?.parentId);
      const matching = [...deriveWorkOrders(events, now).values()]
        .filter((w) => (!input.assetId || w.assetId === input.assetId) && (!input.locationId || assets.get(w.assetId)?.parentId === input.locationId)
          && (!input.team || w.team === input.team));
      const all = matching.filter(seen);
      const open = all.filter((w) => w.state !== 'completed');
      const state = input.state || 'open';
      const inState = (w) => (state === 'all' ? true : state === 'open' ? w.state !== 'completed' && (!input.overdue || w.overdue) : w.state === 'completed');
      const omitted = matching.filter((w) => !seen(w) && inState(w)).length;
      if (input.overdue && state !== 'open') throw new CommandError('invalid-input', 'overdue: true only works with open work orders. For example { "state": "open", "overdue": true }.', { example: { state: 'open', overdue: true } });
      if (input.locationId && !places.has(input.locationId)) {
        const can = [...places.values()].filter((pl) => !allowed || allowed.has(pl.id)).map((pl) => ({ id: pl.id, name: currentWords(pl.name) }));
        throw new CommandError('not-found', `No place ${input.locationId}. ${can.length ? `Use one of: ${idsHint(can)}.` : 'No place is open to this caller.'}`, { locations: can.slice(0, 50) });
      }
      const pick = state === 'all' ? all : state === 'open' ? open.filter((w) => !input.overdue || w.overdue) : all.filter((w) => w.state === 'completed');
      const rank = { urgent: 0, high: 1, routine: 2 };
      pick.sort(state === 'completed' ? (a, b) => (a.completedAt < b.completedAt ? 1 : -1)
        : (a, b) => (b.overdue - a.overdue) || (rank[a.priority] - rank[b.priority]) || (a.dueAt < b.dueAt ? -1 : 1));
      const cut = page(pick, input.limit, 20);
      return {
        asOf: now, synthetic: (await core.getMeta('synthetic', false)) === true,
        workOrders: cut.items.map((w) => woOut(w, assets, places, now, input.format === 'short')),
        total: cut.total, truncated: cut.truncated,
        counts: { open: open.length, overdue: open.filter((w) => w.overdue).length, repeat: open.filter((w) => w.repeat > 0).length },
        ...omittedOut(allowed, omitted, ['work order', 'work orders'], narrowed(input)),
      };
    },
    example: { input: { state: 'open' } },
  },
  {
    name: 'ospeli_workorders_report_fault',
    summary: 'Report a fault on an asset. Opens a work order with a priority and an SLA due time, and says if it is a repeat fault (failed again after a fix). If a work order is already open for the same fault on the same asset, nothing new is opened: the answer is a conflict that names it in detail.existing.',
    // #463: the departments that own equipment report their own (scanners, analysers): the roles that mark it down and back on Diagnostics.
    // Those three roles are held to their own kind of equipment (core/workorders.js mayReportOn), in precheck and in run.
    kind: 'write', roles: ['ward-nurse', 'bed-manager', 'ae-nic', 'estates-tech', 'ops-manager', 'facilities-assistant', 'facilities-manager', 'driver', 'fleet-supervisor', 'radiographer', 'lab-scientist', 'diagnostics-manager'], approval: true,
    input: { type: 'object', additionalProperties: false, required: ['assetId', 'fault', 'priority'], properties: {
      assetId: { ...ID, description: 'The asset\'s id, for example asset-a1-sink-1. ospeli_assets_list gives the assets with their ids and the faults each can have.' }, fault: { type: 'string', enum: ALL_FAULTS, description: 'Pick from the asset\'s faults (ospeli_assets_list). No free text, so no personal details.' },
      priority: { type: 'string', enum: Object.keys(PRIORITIES), description: `How soon it must be answered: ${Object.keys(PRIORITIES).join(', ')}. Each has its own response time (ospeli_kpi_list, late work orders).` } } },
    output: WO_WRITE_OUTPUT,
    wardOf: (core, input) => wardOfAsset(core, input.assetId),
    // The checks a person's report passes, before an agent's proposal is queued or a dry run answers.
    async precheck(core, input, { actor } = {}) {
      const a = await core.getEntity(input.assetId);
      if (!a || a.type !== 'asset') throw new CommandError('not-found', 'No such asset. ospeli_assets_list shows the assets.');
      if (actor && !mayReportOn(actor.role, a.kind)) throw new CommandError('forbidden', OWN_EQUIPMENT_ONLY);
      if (!faultsFor(a.kind).includes(input.fault)) throw new CommandError('invalid-input', `"${input.fault}" is not a fault for ${currentWords(a.name)}.`, { faults: faultsFor(a.kind) });
    },
    // An agent gets the same answer before its proposal is queued, so a duplicate never waits for a person.
    async snapshot(core, input) {
      const dup = alreadyOpen(await core.events(), input, core.now());
      if (dup) throw Object.assign(dup, { refusal: true, reason: 'already-open' });
      return {};
    },
    async run(core, input, { actor }) {
      let id = null;
      const recs = await core.appendChecked(async (events) => {
        const a = await core.getEntity(input.assetId);
        if (!a || a.type !== 'asset') throw new CommandError('not-found', `No asset ${input.assetId}.`);
        if (!mayReportOn(actor.role, a.kind)) throw new CommandError('forbidden', OWN_EQUIPMENT_ONLY);
        if (!faultsFor(a.kind).includes(input.fault)) throw new CommandError('invalid-input', `"${input.fault}" is not a fault for ${currentWords(a.name)}.`, { faults: faultsFor(a.kind) });
        const dup = alreadyOpen(events, input, core.now());
        if (dup) throw dup;
        id = nextWorkOrderId(events);
        return [{ type: 'asset.fault-reported', subject: a.id, actorRole: actor.role, at: core.now(),
          data: { workOrder: id, title: input.fault, trade: teamFor(a.kind, input.fault), priority: input.priority } }];
      });
      const w = deriveWorkOrders(await core.events(), core.now()).get(id);
      return { status: 'done', workOrderId: id, state: 'open', repeat: w?.repeat ?? 0, events: recs.map((r) => r.seq) };
    },
    example: { input: { assetId: 'asset-a1-sink-1', fault: 'Blocked sink', priority: 'routine' } },
  },
  {
    ...workOrderWrite({
      name: 'ospeli_workorders_assign', summary: 'Assign (or re-assign) an open work order to a team. Teams, not named people.',
      roles: ['estates-tech', 'ops-manager'], to: 'assigned', required: ['team'],
      extra: { team: TEAM_IN },
      build: (w, input, role, at) => ({ type: 'workorder.assigned', subject: w.id, actorRole: role, at, data: { asset: w.assetId, trade: input.team } }),
    }),
    example: { input: { workOrderId: 'wo-00001', team: 'estates' } },
  },
  {
    // Issue #83: "Start job". The log keeps the role that started it, never a person.
    witness: true,
    ...workOrderWrite({
      name: 'ospeli_workorders_start',
      summary: 'Start work on an open work order: it shows as In progress, so the rest of the team can see someone is on it. The log keeps the role, never a person. A job in progress can still be assigned to another team or closed. Starting a job that is already in progress, or completed, is refused.',
      roles: ['estates-tech', 'ops-manager'], to: 'started',
      build: (w, input, role, at) => ({ type: 'workorder.started', subject: w.id, actorRole: role, at, data: { asset: w.assetId } }),
      guard: (w) => {
        if (w.state === 'started') throw new CommandError('conflict', `${w.id.toUpperCase()} is already in progress. Close it with an outcome when the work is done, or assign it to another team.`, { state: w.state });
      },
    }),
    example: { input: { workOrderId: 'wo-00001' } },
  },
  {
    // Issue #83: "what should I do next?" The answer is a fixed rule, not AI, and says why.
    name: 'ospeli_workorders_next',
    summary: 'What should this team do next? The suggested work order for a team, by a fixed rule (not AI): highest priority first, then the most late, then the oldest report. The answer says why, and its place in the line ("1 of 7"). skip moves on through the same line ("Pick another"). Jobs in progress are listed apart and never suggested. A person decides which job to start. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      team: { type: 'string', enum: Object.keys(TEAMS), description: 'The team to suggest for: estates is the facilities team, biomed the medical equipment team, contractor the external contractor. Leave out for the team of the caller\'s role (the facilities team for the facilities technician, and for roles with no team of their own).' },
      skip: { type: 'integer', minimum: 0, maximum: 500, description: 'How many jobs to pass over, in the order of the rule. 0 (default) is the suggestion; 1 is the next one. After the last job it starts again at the first.' } } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'team', 'teamName', 'rule', 'workOrder', 'reason', 'position', 'total', 'positionText', 'inProgress'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, team: { type: 'string', enum: Object.keys(TEAMS) }, teamName: { type: 'string' },
      rule: { type: 'string', description: 'The rule in plain words. It is fixed; it is not AI.' },
      workOrder: { ...WO_SCHEMA, type: ['object', 'null'], description: 'The suggested work order, or null when nothing is waiting for this team.' },
      reason: { type: 'string', description: 'Why this one, in plain words. On an agent\'s answer that left jobs out (see note), it says it speaks of the wards this agent may see, never of the whole line.' },
      priorityName: { type: 'string', description: 'The priority in words, for example Urgent.' },
      lateText: { type: 'string', description: 'How late it is against its target, in words: "Late by 2 d 3 h" or "Due in 3 h". Targets are examples, set locally.' },
      position: { type: 'integer', minimum: 0, description: 'The place of this job in the line, from 1. 0 when the line is empty.' },
      total: { ...TOTAL, description: 'How many jobs are waiting for this team (open, not in progress).' },
      positionText: { type: 'string', description: 'For example "2 of 7".' },
      inProgress: { type: 'array', items: WO_SCHEMA, description: 'Jobs this team has started and not closed, the one started first at the top. The role that started each is kept, never a person.' },
      note: { ...OMITTED_NOTE, description: 'Agents only, when jobs waiting for this team were left out of the line because they are outside the wards this agent may see: says so in words, never how many (the line is always for one team).' } } },
    async run(core, input, { actor, wards: allowed }) {
      const now = core.now();
      const team = input.team || teamOfRole(actor.role) || 'estates';
      const [events, assetList, places] = await Promise.all([core.events(), core.listEntities('asset'), placesById(core)]);
      const assets = new Map(assetList.map((a) => [a.id, a]));
      const every = [...deriveWorkOrders(events, now).values()];
      const all = every.filter((w) => !allowed || allowed.has(assets.get(w.assetId)?.parentId));
      const omitted = allowed ? suggestNext(every, { team, now }).total - suggestNext(all, { team, now }).total : 0;
      // When jobs were left out, the reason speaks of the agent's wards only, never of the whole line (#117, 4 Dec).
      const next = suggestNext(all, { team, skip: input.skip || 0, now, where: omitted > 0 ? 'in the wards this agent may see' : null });
      const w = next.workOrder;
      // Not "No job is waiting for this team" as fact when jobs were left out (#117).
      if (!w && omitted > 0) next.reason = 'No job is waiting for this team in the wards this agent may see.';
      return {
        asOf: now, synthetic: (await core.getMeta('synthetic', false)) === true, team, teamName: TEAMS[team], rule: SUGGEST_RULE,
        workOrder: w ? woOut(w, assets, places, now) : null, reason: next.reason,
        ...(w ? { priorityName: PRIORITIES[w.priority]?.name || w.priority, lateText: slaText(w, now) } : {}),
        position: next.position, total: next.total, positionText: `${next.position} of ${next.total}`,
        inProgress: all.filter((x) => x.state === 'started' && x.team === team).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1)).map((x) => woOut(x, assets, places, now)),
        // Always narrowed to one team, so words only, never the number (#117, security read 30 Nov).
        ...omittedOut(allowed, omitted, ['job waiting for this team is', 'jobs waiting for this team are'], true),
      };
    },
    example: { input: { team: 'estates' } },
  },
  {
    witness: true,
    ...workOrderWrite({
      name: 'ospeli_workorders_complete', summary: 'Close a work order with its outcome: fixed, escalated or no fault found.',
      roles: ['estates-tech'], to: 'completed', required: ['outcome'],
      extra: { outcome: { type: 'string', enum: Object.keys(OUTCOMES), description: `How the job ended: ${Object.entries(OUTCOMES).map(([k, v]) => `${k} (${v})`).join(', ')}.` } },
      build: (w, input, role, at) => ({ type: 'workorder.completed', subject: w.id, actorRole: role, at, data: { asset: w.assetId, outcome: input.outcome } }),
    }),
    example: { input: { workOrderId: 'wo-00001', outcome: 'fixed' } },
  },
];

export const COMMANDS = WORK_COMMANDS;
