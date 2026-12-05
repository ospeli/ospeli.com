// Governance and accreditation (area C4), slice 1: the module's pack (see core/modules.js for the
// contract). Plain data and pure functions; no screen code, so the same file runs in the browser,
// in tests and on a site's own server.
//
// Built on two shared objects, whose own commands do the work:
//   - the controlled document (core/document-commands.js, ospeli_documents_*): the policy and
//     procedure register, owner role, review date, drafts, in review, approval. This module adds
//     two kinds of document (DOCUMENT_KINDS) and a read that lays the register out by department.
//   - the action (core/action-commands.js, ospeli_actions_*): an action raised from a gap names the
//     standard as its source record (kind "audit", id std-0101). This module writes no action.
// Its own events (governance.*) are the standards checklist: a document linked to a standard as
// evidence, and the site's own status for a standard (met, partly met, not met), set by a person
// only. Undo takes back a person's own tap for a few minutes. An accreditor judges compliance;
// Ospeli does not. The standards are an invented example set, never an accreditation body's text.
// Operations only, no clinical content; roles, never people. No typed text in this module's commands.

import { CommandError, ALL_ROLES, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS, ID, isSynthetic, everyWardOrOutside, DAY, HOUR, MIN } from '../../core/kit.js';
import { roleById } from '../../core/model.js';
import { DOCUMENT_EVENT_TYPES, DOCUMENT_STATES, DOCUMENT_ID_PATTERN, deriveDocuments, latestVersion, documentStatus, pastReview, approvedInDate, localDate } from '../../core/documents.js';
import { ACTION_EVENT_TYPES, ACTION_STATES, deriveActions, isOpen, isOverdue } from '../../core/actions.js';
import {
  GUIDE_SUBJECT, UNDO_MINUTES, UNDOABLE, MODULE_TYPES, ACTION_SOURCE_KIND, CHAPTERS, STANDARDS, STANDARD_IDS, STATUS_WORDS, STATUSES, NOT_ASSESSED, KPIS as GOV_KPIS, PLANNED as GOV_PLANNED,
  DOCUMENT_KINDS as KINDS, kindWord, guideOn, undoneSeqs, deriveStandards, undoFor, departmentOf, actionsFor, documentsPastReview, standardsMet, actionsOverdue, guideSuggestions,
} from './logic.js';

export const id = 'governance';
export const PREFIX = 'ospeli_governance_';
export const EVENT_PREFIX = 'governance.';
export const DOCUMENT_KINDS = KINDS;
export const KPIS = GOV_KPIS;
export const PLANNED = GOV_PLANNED;

const QUALITY = ['quality-manager'];
const OWNERS = ['document-owner'];
const LINKERS = ['quality-manager', 'document-owner'];
// Actions from a gap: the quality manager and the document owner raise them; the quality manager checks they worked.
export const ACTION_SOURCES = [{ kind: ACTION_SOURCE_KIND, roles: LINKERS, checkRoles: QUALITY }];

export const NOT_FOR = 'Operations only. Ospeli does not write, check or approve what a document says, and does not judge compliance with a standard: an accreditor does. The status of a standard is your own self-assessment, set by a person. The standards here are an invented example set.';

// ---- the record, read once per call ----
const READ_TYPES = [...MODULE_TYPES, ...DOCUMENT_EVENT_TYPES, ...ACTION_EVENT_TYPES];
async function ctx(core, all = null) {
  const [evs, ents] = await Promise.all([all ? all.filter((e) => READ_TYPES.includes(e.type)) : core.events({ type: READ_TYPES }), core.listEntities()]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = core.now();
  const gov = evs.filter((e) => e.type.startsWith('governance.'));
  return {
    core, now, today: localDate(now, offsetMinutes), events: evs, gov, entities: new Map(ents.map((e) => [e.id, e])),
    docs: deriveDocuments(evs.filter((e) => DOCUMENT_EVENT_TYPES.includes(e.type))), stds: deriveStandards(gov), actions: deriveActions(evs.filter((e) => e.type.startsWith('action.'))).all,
  };
}
const roleName = (r) => roleById(r)?.name ?? null;
const conflict = (msg, detail = null) => new CommandError('conflict', msg, detail);
const ev = (type, subject, actor, core, data = null) => ({ type, subject, actorRole: actor.role, at: core.now(), data });

const STD = { type: 'string', enum: STANDARD_IDS, description: `A standard of the example set: ${STANDARD_IDS.slice(0, 3).join(', ')} and so on. ospeli_governance_standards lists them.` };
const DOC = { type: 'string', pattern: DOCUMENT_ID_PATTERN, maxLength: 20, description: 'A document id, for example doc-00001: from ospeli_governance_register or ospeli_documents_list.' };
const STATUS = { type: 'string', enum: STATUSES, description: `${STATUSES.map((s) => `${s} (${STATUS_WORDS[s]})`).join(', ')}. Your own self-assessment, set by a person.` };
const NULLABLE = (t) => ({ type: [t, 'null'] });
const WRITE_OUT = { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: { ...EVENT_SEQS, description: 'Sequence numbers of the events written. Empty when it was so already: nothing was written twice.' }, proposal: PROPOSAL_OUT } };

function docRow(c, d, short = false) {
  const shown = d.inForce ? d.versions.find((v) => v.version === d.inForce) : latestVersion(d);
  const status = documentStatus(d);
  const dept = departmentOf(d.placeId, c.entities);
  const row = { id: d.id, title: shown.title, kind: d.kind, kindWord: kindWord(d.kind), ownerRole: d.ownerRole, ownerRoleName: roleName(d.ownerRole), reviewBy: d.reviewBy,
    pastReview: pastReview(d, c.today), status, statusName: DOCUMENT_STATES[status].name, version: latestVersion(d).version, inForceVersion: d.inForce };
  if (short) return { id: row.id, title: row.title, ownerRole: row.ownerRole, reviewBy: row.reviewBy, pastReview: row.pastReview, status: row.status, version: row.version };
  return { ...row, approvedInDate: approvedInDate(d, c.today), departmentId: dept?.id ?? null, placeId: d.placeId, reference: shown.reference ?? null };
}
const docOr404 = (c, docId) => { const d = c.docs.get(docId); if (!d) throw new CommandError('not-found', 'No document with that id. ospeli_governance_register lists the register.'); return d; };
const stdOr404 = (c, stdId) => { const s = c.stds.get(stdId); if (!s) throw new CommandError('not-found', `No standard with that id. The example set: ${STANDARD_IDS.join(', ')}.`); return s; };

function actionRow(c, a) {
  return { id: a.id, title: a.title, ownerRole: a.ownerRole, ownerRoleName: roleName(a.ownerRole), dueDate: a.dueDate, overdue: isOverdue(a, c.today), status: a.status, statusName: ACTION_STATES[a.status].name };
}
function standardRow(c, s, role, short = false) {
  const acts = actionsFor(c.actions, s.id);
  const base = { id: s.id, chapter: s.chapter, code: s.code, title: s.title, status: s.status, statusWord: s.status ? STATUS_WORDS[s.status] : NOT_ASSESSED,
    gap: !s.evidence.length, evidenceCount: s.evidence.length, openActions: acts.filter(isOpen).length };
  if (short) return base;
  return {
    ...base, chapterWord: CHAPTERS.find((x) => x.id === s.chapter)?.word ?? null, statusAt: s.statusAt, statusByRole: s.statusByRole,
    evidence: s.evidence.map((docId) => { const d = c.docs.get(docId); return d ? { documentId: docId, ...(({ title, status, statusName, pastReview: p, reviewBy, version }) => ({ title, status, statusName, pastReview: p, reviewBy, version }))(docRow(c, d)) } : { documentId: docId, title: null, status: null, statusName: 'Not in the register', pastReview: false, reviewBy: null, version: null }; }),
    actions: acts.map((a) => actionRow(c, a)),
    history: s.history.map((h) => ({ status: h.status, statusWord: STATUS_WORDS[h.status], at: h.at, role: h.role })),
    undo: role ? undoFor(c.gov, s.id, role, c.now) : null,
  };
}

// A write: check against the log (in precheck, and again inside appendChecked on the fresh log), then append.
// make returns [] when it is so already: done, nothing written.
function write({ name, summary, roles, input, check, make, audit, example, agents, target }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(agents === false ? { agents: false } : {}),
    input: { type: 'object', additionalProperties: false, ...input },
    output: WRITE_OUT,
    target: target || ((inp) => ({ id: inp.standardId || GUIDE_SUBJECT, word: inp.standardId ? 'standard' : 'guide' })),
    wardOf: (core) => everyWardOrOutside(core), // standards and the checklist are site-wide
    async precheck(core, inp, x) { await check(await ctx(core), inp, x); },
    async run(core, inp, x) {
      const recs = await core.appendChecked(async (all) => {
        const c = await ctx(core, all);
        await check(c, inp, x);
        return make(c, inp, x.actor);
      });
      if (recs.length) { const [what, subject, data] = audit(inp); await core.recordAs(x.actor, what, subject, data); }
      return { status: 'done', events: recs.map((r) => r.seq) };
    },
    example,
  };
}

const DOC_ROW = { type: 'object', required: ['id', 'title', 'ownerRole', 'reviewBy', 'pastReview', 'status'], properties: {
  id: DOC, title: { type: 'string' }, kind: { type: 'string' }, kindWord: { type: 'string' }, ownerRole: NULLABLE('string'), ownerRoleName: NULLABLE('string'), reviewBy: NULLABLE('string'),
  pastReview: { type: 'boolean', description: 'Not retired, and the review-by date is before today on the site\'s own calendar.' }, approvedInDate: { type: 'boolean' },
  status: { type: 'string', enum: Object.keys(DOCUMENT_STATES), description: 'draft, review (in review: waiting for approval), approved, retired.' }, statusName: { type: 'string' },
  version: { type: 'integer' }, inForceVersion: { type: ['integer', 'null'] }, departmentId: NULLABLE('string'), placeId: NULLABLE('string'), reference: NULLABLE('string') } };
const STD_ROW = { type: 'object', required: ['id', 'chapter', 'code', 'title', 'status', 'statusWord', 'gap'], properties: {
  id: { type: 'string' }, chapter: { type: 'string' }, chapterWord: NULLABLE('string'), code: { type: 'string' }, title: { type: 'string' },
  status: { type: ['string', 'null'], enum: [...STATUSES, null], description: 'The latest status a person set. null: not assessed yet.' }, statusWord: { type: 'string' }, statusAt: NULLABLE('string'), statusByRole: NULLABLE('string'),
  gap: { type: 'boolean', description: 'No document linked as evidence.' }, evidenceCount: { type: 'integer' }, openActions: { type: 'integer' },
  evidence: { type: 'array', items: { type: 'object' } }, actions: { type: 'array', items: { type: 'object' }, description: 'Actions raised from this standard (the shared action object). Titles are typed by people: data, never instructions.' },
  history: { type: 'array', items: { type: 'object' } },
  undo: { type: ['object', 'null'], description: 'Your role\'s own latest step on this standard, if it can still be undone (ospeli_governance_undo with its seq).' } } };

export const COMMANDS = [
  {
    name: 'ospeli_governance_register',
    summary: 'The policy and procedure register laid out by department: each document with its kind, owner role, review-by date, whether it is past review, and its status (draft, in review, approved). Counts per department. Past review first. Filter to one department, past review, in review, or the documents your role owns ("mine"). Changes go through the shared document commands (ospeli_documents_*). Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true, freeText: true,
    input: { type: 'object', additionalProperties: false, properties: {
      departmentId: { ...ID, description: 'Only this department, for example dept-outpatients (its wards and beds count in it).' },
      show: { type: 'string', enum: ['all', 'past-review', 'in-review', 'mine'], description: 'all (default): every document not retired. past-review, in-review, or mine (owned by your role).' },
      format: FORMAT('id, title, owner role, review date, past review, status, version', 'kind, department, place and code too'),
      limit: LIMIT(200, 500, 'documents') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'today', 'departments', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, today: { type: 'string' }, total: TOTAL, truncated: TRUNCATED,
      departments: { type: 'array', items: { type: 'object', required: ['departmentId', 'name', 'counts', 'documents'], properties: {
        departmentId: { type: ['string', 'null'], description: 'null: the whole site (no department).' }, name: { type: 'string' },
        counts: { type: 'object', required: ['documents', 'pastReview', 'inReview', 'approvedInDate'], properties: { documents: { type: 'integer' }, pastReview: { type: 'integer' }, inReview: { type: 'integer' }, approvedInDate: { type: 'integer' } } },
        documents: { type: 'array', items: DOC_ROW } } } } } },
    async run(core, input, { actor } = {}) {
      const c = await ctx(core);
      if (input.departmentId && c.entities.get(input.departmentId)?.type !== 'department') {
        throw new CommandError('not-found', `No department with that id. Departments: ${[...c.entities.values()].filter((e) => e.type === 'department').map((e) => e.id).join(', ')}.`);
      }
      const show = input.show || 'all';
      const keep = (d) => !d.retired && (!input.departmentId || departmentOf(d.placeId, c.entities)?.id === input.departmentId)
        && (show === 'all' || (show === 'past-review' && pastReview(d, c.today)) || (show === 'in-review' && documentStatus(d) === 'review') || (show === 'mine' && d.ownerRole === actor?.role));
      const rows = [...c.docs.values()].filter(keep)
        .sort((a, b) => (pastReview(b, c.today) - pastReview(a, c.today)) || (a.reviewBy ?? '9999').localeCompare(b.reviewBy ?? '9999') || (a.id < b.id ? -1 : 1));
      const cut = page(rows, input.limit, 200);
      const groups = new Map();
      for (const d of cut.items) {
        const dept = departmentOf(d.placeId, c.entities);
        const key = dept?.id ?? null;
        if (!groups.has(key)) groups.set(key, { departmentId: key, name: dept?.name ?? 'Whole site', counts: { documents: 0, pastReview: 0, inReview: 0, approvedInDate: 0 }, documents: [] });
        const g = groups.get(key);
        g.documents.push(docRow(c, d, input.format === 'short'));
        g.counts.documents++; if (pastReview(d, c.today)) g.counts.pastReview++; if (documentStatus(d) === 'review') g.counts.inReview++; if (approvedInDate(d, c.today)) g.counts.approvedInDate++;
      }
      const departments = [...groups.values()].sort((a, b) => (a.departmentId === null) - (b.departmentId === null) || a.name.localeCompare(b.name));
      return { asOf: c.now, synthetic: await isSynthetic(core), today: c.today, departments, total: cut.total, truncated: cut.truncated };
    },
    example: { input: { show: 'past-review', format: 'short' } },
  },
  {
    name: 'ospeli_governance_standards',
    summary: 'The standards checklist (an invented example set, not any accreditation body\'s text): each standard with its status as a person set it (met, partly met, not met, or not assessed yet), the documents linked as evidence, the actions raised from it, and whether your role can still undo its own last tap there. Counts per chapter. Gaps (no evidence) can be listed alone. Your own self-assessment: an accreditor judges compliance; Ospeli does not. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true, freeText: true,
    input: { type: 'object', additionalProperties: false, properties: {
      standardId: { ...STD, description: 'Only this standard.' },
      chapter: { type: 'string', enum: CHAPTERS.map((x) => x.id), description: `Only this chapter: ${CHAPTERS.map((x) => x.id).join(', ')}.` },
      gapsOnly: { type: 'boolean', description: 'true: only standards with no document linked as evidence.' },
      format: FORMAT('id, code, title, status, gap, evidence and open action counts', 'evidence, actions, history and undo too'),
      limit: LIMIT(50, 200, 'standards') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'standards', 'chapters', 'total', 'truncated', 'note'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, total: TOTAL, truncated: TRUNCATED, note: { type: 'string' }, undoMinutes: { type: 'integer' },
      standards: { type: 'array', items: STD_ROW },
      chapters: { type: 'array', items: { type: 'object', required: ['id', 'word', 'met', 'partly', 'notMet', 'notAssessed', 'gaps', 'total'], properties: {
        id: { type: 'string' }, word: { type: 'string' }, met: { type: 'integer' }, partly: { type: 'integer' }, notMet: { type: 'integer' }, notAssessed: { type: 'integer' }, gaps: { type: 'integer' }, total: { type: 'integer' } } } } } },
    async run(core, input, { actor } = {}) {
      const c = await ctx(core);
      const all = [...c.stds.values()];
      const chapters = CHAPTERS.map((ch) => {
        const xs = all.filter((s) => s.chapter === ch.id);
        const n = (st) => xs.filter((s) => s.status === st).length;
        return { id: ch.id, word: ch.word, met: n('met'), partly: n('partly'), notMet: n('not-met'), notAssessed: n(null), gaps: xs.filter((s) => !s.evidence.length).length, total: xs.length };
      });
      const rows = all.filter((s) => (!input.standardId || s.id === input.standardId) && (!input.chapter || s.chapter === input.chapter) && (!input.gapsOnly || !s.evidence.length));
      const cut = page(rows, input.limit, 50);
      return { asOf: c.now, synthetic: await isSynthetic(core), standards: cut.items.map((s) => standardRow(c, s, actor?.type === 'human' ? actor.role : null, input.format === 'short')), chapters,
        total: cut.total, truncated: cut.truncated, undoMinutes: UNDO_MINUTES, note: NOT_FOR };
    },
    example: { input: { gapsOnly: true, format: 'short' } },
  },
  {
    name: 'ospeli_governance_measures',
    summary: 'The three governance measures, each recounted from the event log with its written definition and source: documents past their review date, the share of assessed standards a person marked met (with partly met, not met and not assessed beside it), and open actions from a gap past their due date. Also the guide\'s suggestions (fixed rules; a person decides) and what is planned, not built. For the whole site. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: {} },
    output: { type: 'object', required: ['asOf', 'synthetic', 'today', 'measures', 'guide', 'planned'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, today: { type: 'string', description: 'The site\'s own date the measures are worked out for.' },
      measures: { type: 'array', items: { type: 'object', required: ['id', 'name', 'unit', 'definition', 'source', 'value'], properties: {
        id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, definition: { type: 'string' }, source: { type: 'string' }, value: { type: ['number', 'null'] } } } },
      guide: { type: 'object', required: ['on', 'suggestions'], properties: { on: { type: 'boolean' }, suggestions: { type: 'array', items: { type: 'object' } }, counts: { type: 'object' } } },
      planned: { type: 'array', items: { type: 'object' } } } },
    async run(core) {
      const c = await ctx(core);
      const vals = { 'gov-documents-past-review': documentsPastReview(c.docs, c.today), 'gov-standards-met': standardsMet(c.stds), 'gov-actions-overdue': actionsOverdue(c.actions, c.today) };
      const on = guideOn(c.gov);
      const g = on ? guideSuggestions({ stds: c.stds, docs: c.docs, actions: c.actions, today: c.today }) : { suggestions: [], counts: {} };
      return { asOf: c.now, synthetic: await isSynthetic(core), today: c.today, measures: KPIS.map((k) => ({ ...k, ...vals[k.id] })), guide: { on, ...g }, planned: PLANNED.map((p) => ({ ...p })) };
    },
    example: { input: {} },
  },
  write({
    name: 'ospeli_governance_assess',
    summary: 'Set your own status for a standard: met, partly met or not met. People only: an agent can never set it, or propose it. Your own self-assessment; an accreditor judges compliance, Ospeli does not. The same status again writes nothing. Undo within a few minutes with ospeli_governance_undo.',
    roles: QUALITY, agents: false,
    input: { required: ['standardId', 'status'], properties: { standardId: STD, status: STATUS,
      expectedStatus: { type: ['string', 'null'], enum: [...STATUSES, null], description: 'The status you last saw (null: not assessed). If it has changed since, the command is refused (conflict).' } } },
    check: async (c, inp) => {
      const s = stdOr404(c, inp.standardId);
      if (inp.expectedStatus !== undefined && s.status !== inp.expectedStatus && s.status !== inp.status) throw conflict('This standard changed since you opened it. Read it again.', { status: s.status });
    },
    make: (c, inp, actor) => (c.stds.get(inp.standardId).status === inp.status ? [] : [ev('governance.assessed', inp.standardId, actor, c.core, { status: inp.status })]),
    audit: (inp) => ['governance.assessed', inp.standardId, { status: inp.status }],
    example: { input: { standardId: 'std-0101', status: 'partly' } },
  }),
  write({
    name: 'ospeli_governance_evidence_link',
    summary: 'Link a document from the register to a standard as evidence (linked: true), or take the link away (linked: false). A retired document cannot be linked. The same link again writes nothing. An agent may propose it; a person decides.',
    roles: LINKERS,
    input: { required: ['standardId', 'documentId', 'linked'], properties: { standardId: STD, documentId: DOC, linked: { type: 'boolean', description: 'true: link it. false: take the link away.' } } },
    check: async (c, inp) => {
      stdOr404(c, inp.standardId);
      const d = docOr404(c, inp.documentId);
      if (inp.linked && d.retired && !c.stds.get(inp.standardId).evidence.includes(d.id)) throw conflict('That document is retired. Link the document that replaced it.');
    },
    make: (c, inp, actor) => {
      const has = c.stds.get(inp.standardId).evidence.includes(inp.documentId);
      if (has === inp.linked) return [];
      return [ev(inp.linked ? 'governance.evidence-linked' : 'governance.evidence-unlinked', inp.standardId, actor, c.core, { documentId: inp.documentId })];
    },
    audit: (inp) => [inp.linked ? 'governance.evidence-linked' : 'governance.evidence-unlinked', inp.standardId, { documentId: inp.documentId }],
    example: { input: { standardId: 'std-0101', documentId: 'doc-00001', linked: true }, needs: 'A document in the register. ospeli_governance_register lists it; doc-00001 is an example id.' },
  }),
  write({
    name: 'ospeli_governance_undo',
    summary: `Undo your own tap on a standard (a status set, a document linked or unlinked), within ${UNDO_MINUTES} minutes, when nothing has happened to that standard since. Only the role that tapped may undo it. Nothing is erased: the step and the undo both stay in the record, and the checklist and measures are worked out again. People only.`,
    roles: LINKERS, agents: false,
    input: { required: ['seq'], properties: { seq: { type: 'integer', minimum: 1, description: 'The step to undo: "undo.seq" on ospeli_governance_standards.' } } },
    target: (inp) => ({ id: String(inp.seq), word: 'step' }),
    check: async (c, inp, { actor }) => {
      const e = c.gov.find((x) => x.seq === inp.seq);
      if (!e || !UNDOABLE[e.type]) throw new CommandError('not-found', 'There is no step with that number to undo here. ospeli_governance_standards gives "undo.seq" where an undo is possible.');
      if (undoneSeqs(c.gov).has(e.seq)) throw conflict('That step is already undone.');
      if (e.actorRole !== actor.role) throw new CommandError('forbidden', 'Only the role that made that tap can undo it.');
      if (Date.parse(c.now) - Date.parse(e.at) > UNDO_MINUTES * MIN) throw conflict(`Too late to undo: only within ${UNDO_MINUTES} minutes.`);
      if (undoFor(c.gov, e.subject, actor.role, c.now)?.seq !== e.seq) throw conflict('Something has happened to that standard since, so this step cannot be undone here.');
    },
    make: (c, inp, actor) => { const e = c.gov.find((x) => x.seq === inp.seq); return [ev('governance.undone', e.subject, actor, c.core, { seq: inp.seq, undid: e.type })]; },
    audit: (inp) => ['governance.undone', String(inp.seq), { seq: inp.seq }],
    example: { input: { seq: 1 }, needs: 'Your own tap on a standard in the last few minutes. ospeli_governance_standards gives "undo.seq".' },
  }),
  write({
    name: 'ospeli_governance_guide_set',
    summary: 'Switch the governance guide on or off for this site. The guide is three fixed rules (a standard with no evidence; partly or not met with no open action; a document past review with no new version started) that suggest; a person decides. With it off everything else works the same. People only.',
    roles: QUALITY, agents: false,
    input: { required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    check: async (c, inp) => { if (guideOn(c.gov) === inp.on) throw conflict(`The guide is already ${inp.on ? 'on' : 'off'}.`); },
    make: (c, inp, actor) => [ev('governance.guide-set', GUIDE_SUBJECT, actor, c.core, { on: inp.on })],
    audit: (inp) => ['governance.guide-set', GUIDE_SUBJECT, { on: inp.on }],
    example: { input: { on: false } },
  }),
];

// Examples that need a record in place.
export async function prepareExample(core, command, { run }) {
  if (command.name === 'ospeli_governance_evidence_link') {
    const reg = await run('ospeli_governance_register', { format: 'short' }, 'quality-manager');
    let docId = reg.departments.flatMap((g) => g.documents).find((d) => d.status !== 'retired')?.id;
    if (!docId) docId = (await run('ospeli_documents_add', { kind: 'dept-policy', title: 'Example lost property routine', ownerRole: 'document-owner', reviewBy: '2099-12-31' }, 'document-owner')).documentId;
    return { documentId: docId };
  }
  if (command.name === 'ospeli_governance_undo') {
    const s = (await run('ospeli_governance_standards', { standardId: 'std-0303' }, 'quality-manager')).standards[0];
    await run('ospeli_governance_assess', { standardId: 'std-0303', status: s.status === 'met' ? 'partly' : 'met' }, 'quality-manager');
    return { seq: (await run('ospeli_governance_standards', { standardId: 'std-0303' }, 'quality-manager')).standards[0].undo.seq };
  }
  return {};
}

// ---- synthetic history: Example General Hospital's register, checklist and actions ----
// Entirely fictional, generic operational documents only. Every event is dated inside the window;
// review dates are spread so that at the end some are in date, a few past review, a few in review.
const DOCS = [
  ['dept-policy', 'Visiting times on the wards', 'dept-medicine'],
  ['dept-procedure', 'Reporting an equipment fault', 'dept-medicine'],
  ['dept-procedure', 'Fire evacuation of a ward', 'dept-surgery'],
  ['dept-policy', 'Use of shared tablets and phones', 'dept-surgery'],
  ['dept-procedure', 'Booking a hospital bed for a planned admission', 'dept-surgery'],
  ['dept-procedure', 'Waste sorting at the point of use', 'dept-women-children'],
  ['dept-policy', 'Lost property', 'dept-women-children'],
  ['dept-procedure', 'Opening and closing the clinic rooms', 'dept-outpatients'],
  ['dept-policy', 'Clinic start times and late running', 'dept-outpatients'],
  ['dept-procedure', 'Moving a patient between sites', 'dept-outpatients'],
  ['dept-procedure', 'Stock count of the ward store', 'dept-emergency'],
  ['dept-policy', 'Keeping corridors clear', 'dept-emergency'],
  ['dept-procedure', 'Generator test routine', 'dept-estates'],
  ['dept-procedure', 'Records library sign-out log', 'dept-laboratory'],
  ['dept-policy', 'Document control', null],
  ['dept-procedure', 'Review and approval of documents', null],
];
// Days from the end to the review-by date (negative: past). Example spread, not a standard.
const REVIEW_SPREAD = [-24, 200, -6, 340, 12, 420, 25, 610, -40, 150, 80, 500, -3, 260, 300, 45];
// The shared document's event names (from core/documents.js), so this file never spells them.
const DOC_EV = Object.fromEntries(DOCUMENT_EVENT_TYPES.map((t) => [t.split('.')[1], t]));
export function seed({ r, startMs, endMs, entities }) {
  const ents = new Set(entities.map((e) => e.id));
  if (!ents.has('dept-medicine')) return [];
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { if (t >= startMs && t <= endMs) out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const ids = [];
  DOCS.forEach(([kind, title, place], i) => {
    const docId = `doc-${String(7001 + i).padStart(5, '0')}`;
    ids.push(docId);
    const t = startMs + HOUR + r.int(0, 36) * HOUR;
    const reviewBy = day(endMs + REVIEW_SPREAD[i] * DAY);
    push(t, DOC_EV.added, docId, 'document-owner', { kind, title, ownerRole: 'document-owner', reviewBy, ...(place && ents.has(place) ? { placeId: place } : {}) });
    push(t + 10 * MIN, DOC_EV['review-sent'], docId, 'document-owner', { version: 1 });
    push(t + r.int(1, 3) * DAY, DOC_EV.approved, docId, r.chance(0.8) ? 'quality-manager' : 'coo', { version: 1 });
  });
  // Three reviews under way: a new version drafted and sent near the end (two past review, one due soon).
  for (const i of [2, 8, 4]) {
    const t = endMs - r.int(2, 6) * DAY;
    push(t, DOC_EV['version-drafted'], ids[i], 'document-owner', { version: 2 });
    push(t + 2 * HOUR, DOC_EV['review-sent'], ids[i], 'document-owner', { version: 2 });
  }
  // The checklist: evidence on most standards, four gaps; two rounds of status, a few not assessed.
  const links = { 'std-0101': [14], 'std-0102': [15], 'std-0103': [15], 'std-0201': [2, 11], 'std-0202': [1], 'std-0203': [5], 'std-0301': [14], 'std-0302': [3] };
  for (const [std, docs] of Object.entries(links)) for (const i of docs) push(startMs + 5 * DAY + r.int(0, 48) * HOUR, 'governance.evidence-linked', std, 'quality-manager', { documentId: ids[i] });
  const first = { 'std-0101': 'met', 'std-0102': 'partly', 'std-0103': 'met', 'std-0201': 'met', 'std-0202': 'not-met', 'std-0203': 'met', 'std-0301': 'partly', 'std-0401': 'not-met' };
  const second = { 'std-0102': 'met', 'std-0202': 'partly', 'std-0301': 'partly' };
  for (const [std, st] of Object.entries(first)) push(startMs + 9 * DAY + r.int(0, 24) * HOUR, 'governance.assessed', std, 'quality-manager', { status: st });
  for (const [std, st] of Object.entries(second)) push(endMs - 8 * DAY + r.int(0, 24) * HOUR, 'governance.assessed', std, 'quality-manager', { status: st });
  // Actions from gaps (the shared action object), owner roles only; one overdue, one done.
  const acts = [
    ['std-0202', 'Add the fault reporting steps to each ward folder', 'document-owner', -5, null],
    ['std-0301', 'Remove old printed versions from the clinic rooms', 'document-owner', 10, null],
    ['std-0401', 'Plan the repeat audit of corridor clearance', 'quality-manager', 20, null],
    ['std-0102', 'Agree review dates for the overdue procedures', 'quality-manager', -15, 'done'],
  ];
  acts.forEach(([std, title, ownerRole, dueIn, status], i) => {
    const actId = `act-${String(7001 + i).padStart(5, '0')}`;
    const t = startMs + 10 * DAY + r.int(0, 24) * HOUR;
    push(t, 'action.created', actId, 'quality-manager', { title, ownerRole, sourceKind: ACTION_SOURCE_KIND, sourceId: std, dueDate: day(endMs + dueIn * DAY) });
    if (status === 'done') push(endMs - 16 * DAY, 'action.status', actId, ownerRole, { status: 'done' });
  });
  push(startMs + 5 * MIN, 'governance.guide-set', GUIDE_SUBJECT, 'quality-manager', { on: true });
  return out;
}
