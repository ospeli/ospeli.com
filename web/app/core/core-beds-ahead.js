// The commands of "Beds at 2 p.m." (core/beds-ahead.js holds the sum): the count and its log, what the
// owner did about a warning, a patient added to (or taken off) the waiting list, and nurse cover.
// Read in with the bed board's other commands (core/core-beds.js). Every write is people only: whether a
// patient needs a ward bed, and whether a bed has a nurse, is for the people there to say; an agent may
// read the count and may never propose a discharge or a leaving time (agents.md rule 8).
import { CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, isSynthetic } from './kit.js';
import { deriveBoard, encounterLabel, isMaternityWard } from './beds.js';
import { AHEAD_DONE, OFF_LIST_REASONS, LOG_DAYS, OWNER_ROLE, aheadRecord, aheadAt, aheadLog, aheadScore, aheadWords } from './beds-ahead.js';

const ADD_ROLES = ['bed-manager', 'ae-nic', 'ward-nurse', 'unit-clerk'];
const AGAIN_MS = 2 * 60e3; // the same ward asked for again this soon may be a double tap: ask first
const conflict = (why, detail) => new CommandError('conflict', why, detail);
const ev = (core, actor, type, subject, data = null) => ({ type, subject, actorRole: actor.role, at: core.now(), data });

async function places(core) {
  const [beds, wards, sites] = await Promise.all([core.listEntities('bed'), core.listEntities('ward'), core.listEntities('site')]);
  const site = sites.find((s) => s.utcOffsetMinutes != null) || sites[0];
  return { beds, wards, siteId: site?.id || 'site', 
    // No clock set for the site: this device's own, as the screen does (core/site-clock.js).
    offset: site?.utcOffsetMinutes ?? -new Date(core.now()).getTimezoneOffset() };
}
function needBeds(p) { const ok = new Set(p.wards.filter((w) => !isMaternityWard(w)).map((w) => w.id)); if (!p.beds.some((b) => ok.has(b.parentId))) throw conflict('This site has no ward beds set up outside maternity, so there is nothing to count.'); }

const N = { type: 'integer', minimum: 0 };
const COUNTS = {
  empty: { ...N, description: 'Empty beds with a nurse that are clean, or should be clean by 2 p.m. Counted.' },
  toClean: { ...N, description: 'How many of empty are still to be cleaned.' },
  leaving: { ...N, description: 'Patients whose ward team gave a leaving time early enough for the bed to be cleaned by 2 p.m. Counted.' },
  waiting: { ...N, description: 'Patients waiting for a ward bed with no bed held for them, or held one with no nurse. Taken away.' },
  heldNoNurse: { ...N, description: 'How many of waiting are held a bed that has no nurse.' },
  noNurse: { ...N, description: 'Empty beds, and beds whose patient is going home by 2 p.m., marked as having no nurse. Not counted.' },
  dirtyLate: { ...N, description: 'Empty beds that are unlikely to be clean by 2 p.m. Not counted.' },
  pastTime: { ...N, description: 'Patients still in a bed after their planned leaving time. Not counted until the ward updates the time.' },
  noTime: { ...N, description: 'Patients expected to go home with no leaving time given. Not counted.' },
  leavingLate: { ...N, description: 'Patients leaving by 2 p.m. but too late for the bed to be cleaned by then. Not counted.' },
  leavingAfter: { ...N, description: 'Patients leaving today after 2 p.m. Not counted.' },
};
const DONE = { type: 'array', items: { type: 'string', enum: Object.keys(AHEAD_DONE) } };

export const AHEAD_COMMANDS = [
  {
    name: 'ospeli_beds_ahead',
    summary: 'Beds at 2 p.m.: will the wards run out of beds this afternoon? One sum from the event log, no AI: empty beds with a nurse, plus patients leaving in time, minus patients waiting, minus the usual new patients by 2 p.m. Zero or below is the warning. A count, not a proven forecast. Maternity is left out. It never says who goes home or when, and an agent must never propose a discharge or a leaving time because of it. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: {} },
    output: { type: 'object', required: ['asOf', 'synthetic', 'state', 'warn', 'count', 'before', 'words', 'usual', 'clean', 'wards', 'owner', 'note', ...Object.keys(COUNTS)], properties: {
      asOf: TIME, synthetic: SYNTHETIC, day: { type: 'string' }, targetAt: TIME,
      state: { type: 'string', enum: ['short', 'spare', 'if-staffed', 'not-known', 'past'], description: 'short: zero or below. spare: above zero if everyone leaves on time. if-staffed: above zero, but nurse cover has not been checked today. not-known: too few days of records to say how many new patients are usual. past: 2 p.m. has gone by.' },
      warn: { type: 'boolean' }, count: { type: ['integer', 'null'], description: 'Beds to spare (below zero: short). null while the usual new patients are not known, and from 2 p.m. Read it with state: if-staffed means at most this many.' },
      before: { type: 'integer', description: 'The same sum before the usual new patients are taken away.' }, words: { type: 'string', description: 'The answer in words, for example "3 beds short", "Up to 4 beds to spare" or "Not known yet". Quote these words, not the number alone.' },
      ...COUNTS, anyWardWaiting: { ...N, description: 'How many of waiting asked for no particular ward.' }, oldMarks: { ...N, description: 'How many no-nurse marks were made before today and may be out of date.' },
      usual: { type: 'object', description: 'New patients usually needing a bed between now and 2 p.m.: count is the average of the same hours on earlier weekdays (or weekend days), rounded up; most is the busiest of those days; days is how many there were.' },
      clean: { type: 'object', description: 'Minutes a bed here usually takes to be ready after a patient leaves (median, last 14 days). known false: an example setting of 60.' },
      nurseCoverCheckedAt: { type: ['string', 'null'] }, wardsShort: { type: 'array', items: ID, description: 'Wards with more patients waiting than beds counted, whatever the total says.' },
      wards: { type: 'array', items: { type: 'object', required: ['id', 'name', 'inTotal'], properties: { id: ID, name: { type: 'string' }, inTotal: { type: 'boolean', description: 'false for a maternity ward: its beds are not in the total.' }, ...COUNTS } } },
      owner: { type: 'string', description: 'The one role that answers a warning.' }, note: { type: 'string' } } },
    async run(core) {
      const p = await places(core); needBeds(p);
      const a = aheadAt(aheadRecord(p.beds, p.wards, await core.events(), p.offset), core.now(), { live: true });
      return { ...a, synthetic: await isSynthetic(core), words: aheadWords(a), owner: OWNER_ROLE,
        note: 'A count from what has been entered, not a proven forecast. People decide what to do. Never propose a discharge or a leaving time for a patient.' };
    },
    example: { input: {} },
  },
  {
    name: 'ospeli_beds_ahead_log',
    summary: `The log of Beds at 2 p.m. for the last ${LOG_DAYS} days: the count at 10, 11, 12 and 1 p.m., when it first reached zero or below, what the patient flow coordinator ticked as done, and what 2 p.m. turned out to be. Worked out again from the event log, from what was known at each hour. Read-only.`,
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: { days: { type: 'integer', minimum: 1, maximum: LOG_DAYS, description: `How many days back, today included. Default ${LOG_DAYS}.` } } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'days', 'score', 'note'], properties: { asOf: TIME, synthetic: SYNTHETIC,
      days: { type: 'array', items: { type: 'object', required: ['day', 'checks', 'warning', 'acted', 'outcome'], properties: {
        day: { type: 'string', description: 'The site\'s day, for example 2026-11-09.' },
        checks: { type: 'array', items: { type: 'object', properties: { hour: { type: 'integer' }, count: { type: 'integer', description: 'With state not-known: before any usual new patients are taken away.' }, state: { type: 'string', description: 'As in ospeli_beds_ahead.' }, warn: { type: 'boolean' } } } },
        warning: { type: ['object', 'null'], description: 'The first check that was zero or below.' },
        acted: { type: 'array', items: { type: 'object', properties: { at: TIME, done: DONE, count: { type: ['integer', 'null'] } } } },
        outcome: { type: ['object', 'null'], description: 'At 2 p.m.: clean empty beds with a nurse (empty), patients still waiting (waiting), and count, the first less the second. null until 2 p.m.' } } } },
      score: { type: 'object', description: 'Of the finished days: how many had a warning, how many of those had no bed to spare at 2 p.m., and how many ran out with no warning (missed).' }, note: { type: 'string' } } },
    async run(core, input) {
      const p = await places(core); needBeds(p);
      const days = aheadLog(aheadRecord(p.beds, p.wards, await core.events(), p.offset), core.now(), input.days ?? LOG_DAYS);
      return { asOf: core.now(), synthetic: await isSynthetic(core), days, score: aheadScore(days), note: 'These counts describe days, never people. A warning followed by a quiet 2 p.m. may have been wrong, or may have been answered in time: the log cannot tell which.' };
    },
    example: { input: { days: 7 } },
  },
  {
    name: 'ospeli_beds_ahead_record',
    summary: 'Record what was done about today\'s Beds at 2 p.m. warning, picked from a fixed list, with the numbers as they stood. The patient flow coordinator only. People only.',
    kind: 'write', roles: [OWNER_ROLE], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['done'], properties: { done: { ...DONE, minItems: 1, maxItems: 20, description: `What was done: ${Object.entries(AHEAD_DONE).map(([k, v]) => `${k} (${v})`).join(', ')}.` } } },
    output: { type: 'object', required: ['status', 'done', 'count'], properties: { status: { type: 'string', enum: ['done'] }, done: DONE, count: { type: ['integer', 'null'] } } },
    async run(core, input, { actor }) {
      const p = await places(core); needBeds(p);
      const done = Object.keys(AHEAD_DONE).filter((k) => input.done.includes(k));
      if (!done.length) throw new CommandError('invalid-input', 'Tick at least one thing that was done.');
      let count = null;
      await core.appendChecked((events) => {
        const rec = aheadRecord(p.beds, p.wards, events, p.offset); const a = aheadAt(rec, core.now(), { live: true });
        if (!a.warn && !aheadLog(rec, core.now(), 1)[0]?.warning) throw conflict('There is no warning now and none was kept today, so there is nothing to record.');
        count = a.state === 'past' ? null : a.count ?? a.before;
        const { empty, leaving, waiting, usual } = a;
        return [ev(core, actor, 'beds.ahead-acted', p.siteId, { day: a.day, done, count, ...(count == null ? {} : { empty, leaving, waiting, usual: usual.count }) })];
      });
      return { status: 'done', done, count };
    },
    example: { input: { done: ['nurse-asked', 'ed-told'] }, needs: 'A warning today: ospeli_beds_ahead answers warn true, or ospeli_beds_ahead_log shows one for today.' },
  },
  {
    name: 'ospeli_beds_request',
    summary: 'Add a patient who needs a ward bed to the waiting list, for one ward or any ward. Ospeli gives the next patient number; no name is asked for or kept. People only.',
    kind: 'write', roles: ADD_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, properties: {
      wardId: { type: ['string', 'null'], pattern: ID.pattern, maxLength: 64, description: 'The ward asked for, for example ward-a1. Left out or null: any ward.' },
      again: { type: 'boolean', description: 'Send true only after the command asked whether this is really another patient, and it is.' } } },
    output: { type: 'object', required: ['status', 'encounter', 'label'], properties: { status: { type: 'string', enum: ['done'] }, encounter: ID, label: { type: 'string', description: 'What to write on the site\'s own list, for example Patient 4512.' } } },
    wardOf: (core, input) => input.wardId ?? null,
    async run(core, input, { actor }) {
      const p = await places(core); needBeds(p);
      const wardId = input.wardId ?? null;
      if (wardId && !p.wards.some((w) => w.id === wardId)) throw new CommandError('not-found', `No ward ${wardId}.`);
      let encounter = null;
      await core.appendChecked((events) => {
        const now = Date.parse(core.now()); let top = 0;
        for (const e of events) {
          for (const id of [e.subject, e.data?.encounter]) { const m = /^enc-(\d+)$/.exec(id || ''); if (m) top = Math.max(top, Number(m[1])); }
          if (!input.again && e.type === 'bed.requested' && e.data?.added === true && (e.data.wardId ?? null) === wardId && Math.abs(now - Date.parse(e.at)) < AGAIN_MS) {
            throw conflict(`${encounterLabel(e.subject)} was added for the same ward a moment ago, so nobody was added twice.`, { confirm: 'again', encounter: e.subject });
          }
        }
        encounter = `enc-${String(top + 1).padStart(6, '0')}`;
        return [ev(core, actor, 'bed.requested', encounter, { wardId, added: true })];
      });
      return { status: 'done', encounter, label: encounterLabel(encounter) };
    },
    example: { input: { wardId: 'ward-a1' } },
  },
  {
    name: 'ospeli_beds_request_cancel',
    summary: 'Take a patient off the waiting-for-a-bed list, with a reason. Refused while a bed is held for them: release the bed first. People only.',
    kind: 'write', roles: ['bed-manager', 'ae-nic'], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['encounter', 'reason'], properties: {
      encounter: { ...ID, description: 'The waiting patient\'s encounter id, from ospeli_beds_board waiting.' },
      reason: { type: 'string', enum: Object.keys(OFF_LIST_REASONS), description: `Why: ${Object.entries(OFF_LIST_REASONS).map(([k, v]) => `${k} (${v})`).join(', ')}.` } } },
    output: { type: 'object', required: ['status', 'encounter'], properties: { status: { type: 'string', enum: ['done'] }, encounter: ID } },
    async run(core, input, { actor }) {
      const beds = await core.listEntities('bed');
      await core.appendChecked((events) => {
        const w = deriveBoard(beds, events).waiting.find((x) => x.encounter === input.encounter);
        if (!w) throw conflict('That patient is not waiting for a bed.');
        if (w.allocatedBed) throw conflict('A bed is held for that patient. Release the bed first.', { bedId: w.allocatedBed });
        return [ev(core, actor, 'bed.request-cancelled', input.encounter, { reason: input.reason, wardId: w.wardId ?? null })];
      });
      return { status: 'done', encounter: input.encounter };
    },
    example: { input: { encounter: 'enc-000123', reason: 'not-needed' }, needs: 'A patient waiting with no bed held: enc-000123 is an example id; ospeli_beds_find_free lists who is waiting.' },
  },
  {
    name: 'ospeli_beds_set_nurse',
    summary: 'Mark that a bed has no nurse to look after a patient in it, or that the nurse is back. A bed with no nurse is never counted or offered as free. The mark stays until a person changes it. People only.',
    kind: 'write', roles: ['ward-nurse', 'bed-manager'], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['bedId', 'hasNurse'], properties: {
      bedId: { ...ID, description: 'The bed\'s id, for example ward-a1-bed-01.' }, hasNurse: { type: 'boolean', description: 'false: no nurse for this bed. true: the nurse is back.' } } },
    output: { type: 'object', required: ['status', 'bedId', 'hasNurse'], properties: { status: { type: 'string', enum: ['done'] }, bedId: ID, hasNurse: { type: 'boolean' } } },
    wardOf: async (core, input) => { const b = await core.getEntity(input.bedId); return b?.type === 'bed' ? b.parentId : null; },
    async run(core, input, { actor }) {
      const beds = await core.listEntities('bed');
      if (!beds.some((b) => b.id === input.bedId)) throw new CommandError('not-found', `No bed ${input.bedId}.`);
      await core.appendChecked((events) => {
        if (deriveBoard(beds, events).beds.get(input.bedId).noNurse === !input.hasNurse) throw conflict(input.hasNurse ? 'This bed is not marked as having no nurse.' : 'This bed is already marked as having no nurse.');
        return [ev(core, actor, input.hasNurse ? 'bed.nurse-back' : 'bed.nurse-none', input.bedId)];
      });
      return { status: 'done', bedId: input.bedId, hasNurse: input.hasNurse };
    },
    example: { input: { bedId: 'ward-a1-bed-02', hasNurse: false } },
  },
  {
    name: 'ospeli_beds_nurse_cover_checked',
    summary: 'Record that someone has checked today, with every ward, that each empty bed not marked "No nurse" has a nurse. Until then Beds at 2 p.m. says "up to". The patient flow coordinator only. People only.',
    kind: 'write', roles: [OWNER_ROLE], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, properties: {} },
    output: { type: 'object', required: ['status', 'at'], properties: { status: { type: 'string', enum: ['done'] }, at: TIME } },
    async run(core, input, { actor }) {
      const p = await places(core); needBeds(p);
      const [rec] = await core.appendChecked(() => [ev(core, actor, 'beds.nurse-cover-checked', p.siteId)]);
      return { status: 'done', at: rec.at };
    },
    example: { input: {} },
  },
];
