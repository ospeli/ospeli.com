// Governance and accreditation (area C4): pure functions. Derive the standards checklist from the
// event log, recount each measure and run each guide rule. No screen code, no storage, no clock:
// "now" and "today" are passed in.
//
// Built on two shared objects: the controlled document (core/documents.js: the policy and
// procedure register, owner role, review date, in review) and the action (core/actions.js: who
// does what by when). This module adds only the standards checklist: which documents are linked
// to each standard as evidence, and the site's own status for it (met, partly met, not met), set
// by a person. An accreditor judges compliance; Ospeli does not.
//
// The standards are an INVENTED example set ("Standard 1.1 Example"), not any accreditation
// body's text or numbering. A site enters the standards it chooses (planned). Operations only:
// no clinical content anywhere. Roles, never people.

import { deriveDocuments, pastReview, latestVersion, CORE_DOCUMENT_KINDS, DOCUMENT_EVENT_TYPES } from '../../core/documents.js';
import { deriveActions, isOpen, isOverdue } from '../../core/actions.js';

export const GUIDE_SUBJECT = 'governance-guide';
export const UNDO_MINUTES = 10;
// Actions raised from a gap are the shared action object's, with the standard as their source
// record. A self-assessment against a standard is an internal audit, so the source kind is "audit".
export const ACTION_SOURCE_KIND = 'audit';
export const STANDARD_ID_PATTERN = '^std-[0-9]{4}$';
const STD_ID = new RegExp(STANDARD_ID_PATTERN);

// The module's own kinds of document (the core's five keep their own roles). Example roles.
export const DOCUMENT_KINDS = [
  { id: 'dept-policy', word: 'Department policy', editRoles: ['document-owner'], approveRoles: ['quality-manager', 'coo'] },
  { id: 'dept-procedure', word: 'Department procedure', editRoles: ['document-owner'], approveRoles: ['quality-manager', 'coo'] },
];
const KIND_WORDS = Object.fromEntries([...CORE_DOCUMENT_KINDS, ...DOCUMENT_KINDS].map((k) => [k.id, k.word]));
export const kindWord = (id) => KIND_WORDS[id] || 'Document';

// An INVENTED example set for the demo: four chapters, twelve standards. Not any accreditation
// body's wording or numbering; every title says "Example". Operational only.
export const CHAPTERS = [
  { id: '1', word: 'Chapter 1 Example: Leadership and documents' },
  { id: '2', word: 'Chapter 2 Example: A safe place to work' },
  { id: '3', word: 'Chapter 3 Example: Information and records' },
  { id: '4', word: 'Chapter 4 Example: Learning and improving' },
];
export const STANDARDS = [
  { id: 'std-0101', chapter: '1', code: '1.1', title: 'Standard 1.1 Example: each department keeps a list of its policies and procedures, each with an owner role' },
  { id: 'std-0102', chapter: '1', code: '1.2', title: 'Standard 1.2 Example: documents are reviewed by their review date' },
  { id: 'std-0103', chapter: '1', code: '1.3', title: 'Standard 1.3 Example: a document is approved by a role other than the one that wrote it' },
  { id: 'std-0201', chapter: '2', code: '2.1', title: 'Standard 2.1 Example: fire evacuation routes are written down and practised' },
  { id: 'std-0202', chapter: '2', code: '2.2', title: 'Standard 2.2 Example: equipment faults are reported and followed up' },
  { id: 'std-0203', chapter: '2', code: '2.3', title: 'Standard 2.3 Example: waste is sorted and collected to a written routine' },
  { id: 'std-0301', chapter: '3', code: '3.1', title: 'Standard 3.1 Example: only the current version of a document is in use' },
  { id: 'std-0302', chapter: '3', code: '3.2', title: 'Standard 3.2 Example: shared devices are used and cleaned to a written routine' },
  { id: 'std-0303', chapter: '3', code: '3.3', title: 'Standard 3.3 Example: records leave and return to the library with a log' },
  { id: 'std-0401', chapter: '4', code: '4.1', title: 'Standard 4.1 Example: audits are repeated to see whether a change worked' },
  { id: 'std-0402', chapter: '4', code: '4.2', title: 'Standard 4.2 Example: every gap found has an action with an owner role and a due date' },
  { id: 'std-0403', chapter: '4', code: '4.3', title: 'Standard 4.3 Example: results are shared with the teams that did the work' },
];
export const STANDARD_IDS = STANDARDS.map((s) => s.id);
export const standardById = (id) => STANDARDS.find((s) => s.id === id) || null;

// The site's own status for a standard: a common three-point scale, set locally, not a standard.
// "Not assessed" is no status at all: it is never counted as met or not met.
export const STATUS_WORDS = { met: 'Met', partly: 'Partly met', 'not-met': 'Not met' };
export const STATUSES = Object.keys(STATUS_WORDS);
export const NOT_ASSESSED = 'Not assessed yet';

// Steps a person can undo (within UNDO_MINUTES, their own role's tap, nothing later on the same
// standard), and the command that wrote each.
export const UNDOABLE = {
  'governance.assessed': 'ospeli_governance_assess',
  'governance.evidence-linked': 'ospeli_governance_evidence_link',
  'governance.evidence-unlinked': 'ospeli_governance_evidence_link',
};
export const MODULE_TYPES = [...Object.keys(UNDOABLE), 'governance.undone', 'governance.guide-set'];

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'governance.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}
// The steps undone: by sequence number. An undo of an undo is not a thing; Undo only takes back a step.
export function undoneSeqs(events) {
  const out = new Set();
  for (const e of events) if (e.type === 'governance.undone' && Number.isInteger(e.data?.seq)) out.add(e.data.seq);
  return out;
}

// Replay the log. Returns Map(standardId -> { id, chapter, code, title, status, statusAt, statusByRole,
// evidence: [documentId], history: [{ status, at, role }] }). An event for a standard not in the set,
// a status not on the scale, or a step that was undone is left out.
export function deriveStandards(events, { standards = STANDARDS } = {}) {
  const undone = undoneSeqs(events);
  const out = new Map(standards.map((s) => [s.id, { ...s, status: null, statusAt: null, statusByRole: null, evidence: [], history: [] }]));
  for (const e of events) {
    if (e.seq != null && undone.has(e.seq)) continue;
    const s = out.get(e.subject);
    if (!s) continue;
    const d = e.data || {};
    if (e.type === 'governance.assessed' && STATUSES.includes(d.status)) {
      Object.assign(s, { status: d.status, statusAt: e.at, statusByRole: e.actorRole });
      s.history.push({ status: d.status, at: e.at, role: e.actorRole });
    } else if (e.type === 'governance.evidence-linked' && typeof d.documentId === 'string' && !s.evidence.includes(d.documentId)) {
      s.evidence.push(d.documentId);
    } else if (e.type === 'governance.evidence-unlinked') {
      s.evidence = s.evidence.filter((x) => x !== d.documentId);
    }
  }
  return out;
}

// The step a role may still undo on a standard: its own latest step there, within UNDO_MINUTES,
// with nothing later on the same standard. Returns { seq, type, command, status?, documentId? } or null.
export function undoFor(events, standardId, role, now) {
  const undone = undoneSeqs(events);
  let last = null;
  for (const e of events) {
    if (e.subject !== standardId || !UNDOABLE[e.type] || (e.seq != null && undone.has(e.seq))) continue;
    last = e;
  }
  if (!last || last.seq == null || last.actorRole !== role) return null;
  if (Date.parse(now) - Date.parse(last.at) > UNDO_MINUTES * 60e3) return null;
  return { seq: last.seq, type: last.type, command: UNDOABLE[last.type], ...(last.data?.status ? { status: last.data.status } : {}), ...(last.data?.documentId ? { documentId: last.data.documentId } : {}) };
}

// The department a place belongs to: a department itself, a ward's department, a bed's ward's
// department. A site, a building or no place at all: null (the whole site).
export function departmentOf(placeId, entities) {
  let p = placeId ? entities.get(placeId) : null;
  for (let i = 0; p && i < 4; i++) {
    if (p.type === 'department') return p;
    p = p.parentId ? entities.get(p.parentId) : null;
  }
  return null;
}

// Actions raised from a standard (the shared action object, source kind audit, a standard id).
export const fromStandard = (a, ids = STANDARD_IDS) => a.sources.some((s) => s.kind === ACTION_SOURCE_KIND && ids.includes(s.id) && STD_ID.test(s.id));
export const actionsFor = (all, standardId) => all.filter((a) => a.sources.some((s) => s.kind === ACTION_SOURCE_KIND && s.id === standardId));

// ---- measures: recounted from the log, documents, standards and actions, never a person ----
export const KPIS = [
  { id: 'gov-documents-past-review', name: 'Documents past review date', unit: 'documents',
    definition: 'Documents in the register that are not retired and whose review-by date is before today on the site\'s own calendar. Due today is not past. Beside it: every document not retired.',
    counts: 'Documents past their review-by date.', outOf: 'Documents in the register, not retired.', leavesOut: 'Retired documents; documents with no review-by date.',
    source: 'local definition (the shared document register\'s own measure)', target: null, targetText: 'No target set: track the trend.' },
  { id: 'gov-standards-met', name: 'Standards met', unit: '%',
    definition: 'Standards whose latest status, set by a person, is "met", divided by standards with any status (met, partly met or not met). "Partly met" counts in the whole, never as met. Standards not assessed yet are not in the whole; their number is shown beside it, so assessing fewer cannot raise the figure unseen.',
    counts: 'Standards with the status "met".', outOf: 'Standards with any status.', leavesOut: 'Standards not assessed yet (shown beside it).',
    source: 'local definition (your own self-assessment; an accreditor judges compliance, Ospeli does not)', target: null, targetText: 'No target set: track the trend.' },
  { id: 'gov-actions-overdue', name: 'Actions from gaps overdue', unit: 'actions',
    definition: 'Open or in-progress actions raised from a standard whose due date is before today on the site\'s own calendar. An action with no due date is never overdue; due today is not overdue. Beside it: every open action raised from a standard.',
    counts: 'Open actions from a standard past their due date.', outOf: 'Open actions raised from a standard.', leavesOut: 'Done and dropped actions; actions raised from anything else.',
    source: 'local definition (the shared action object\'s overdue rule)', target: null, targetText: 'No target set: track the trend.' },
];
export const PLANNED = [
  { id: 'audit-calendar', name: 'Audit calendar', note: 'Coming later: audits planned, done and due again.' },
  { id: 'committee-pack', name: 'Committee pack', note: 'Coming later: agenda, papers, decisions and actions for the next meeting.' },
  { id: 'acknowledge', name: 'Read and acknowledge', note: 'Coming later: staff acknowledge a changed policy on a phone, counted, never listed by person.' },
  { id: 'own-standards', name: 'Your own standards', note: 'Coming later: a site enters the standards it chooses. The set here is an invented example.' },
];

// { value (past review), n (documents not retired) }
export function documentsPastReview(docs, today) {
  const live = [...docs.values()].filter((d) => !d.retired);
  return { value: live.filter((d) => pastReview(d, today)).length, n: live.length };
}
// { value (0..1 or null), met, partly, notMet, assessed, notAssessed, total }
export function standardsMet(stds) {
  const list = [...stds.values()];
  const n = (st) => list.filter((s) => s.status === st).length;
  const met = n('met'); const partly = n('partly'); const notMet = n('not-met');
  const assessed = met + partly + notMet;
  return { value: assessed ? met / assessed : null, met, partly, notMet, assessed, notAssessed: list.length - assessed, total: list.length };
}
// { value (overdue), open }
export function actionsOverdue(actions, today, ids = STANDARD_IDS) {
  const open = actions.filter((a) => isOpen(a) && fromStandard(a, ids));
  return { value: open.filter((a) => isOverdue(a, today)).length, open: open.length };
}
// All three from the raw log, as an auditor would recount them. until: only events before it.
export function measuresFromLog(events, { today, until = null, standards = STANDARDS }) {
  if (!today) throw new Error('today is required');
  const evs = until ? events.filter((e) => e.at < until) : events;
  const docs = deriveDocuments(evs.filter((e) => DOCUMENT_EVENT_TYPES.includes(e.type)));
  const stds = deriveStandards(evs.filter((e) => e.type.startsWith('governance.')), { standards });
  const { all } = deriveActions(evs);
  return {
    'gov-documents-past-review': documentsPastReview(docs, today),
    'gov-standards-met': standardsMet(stds),
    'gov-actions-overdue': actionsOverdue(all, today, standards.map((s) => s.id)),
  };
}

// ---- guide: fixed, checkable rules, one switch for all. A rule suggests; a person decides. ----
export const GUIDE_RULES = [
  { id: 'gap-no-evidence', words: 'No document linked as evidence yet: link one, or note the gap before the next self-assessment.', basis: 'example setting, not a standard' },
  { id: 'gap-no-action', words: 'Partly met or not met, with no open action: raise an action with an owner role and a due date.', basis: 'example setting, not a standard' },
  { id: 'past-review-no-draft', words: 'Past its review date with no new version started: the owner role can start a review.', basis: 'example setting, not a standard' },
];
const ruleWords = (id) => GUIDE_RULES.find((r) => r.id === id);
// [{ rule, words, basis, standardId? | documentId? }] — at most `max` of each rule, the count beside.
export function guideSuggestions({ stds, docs, actions, today, max = 5 }) {
  const out = [];
  const add = (rule, list, key) => {
    for (const x of list.slice(0, max)) out.push({ rule, ...ruleWords(rule), [key]: x.id });
    return list.length;
  };
  const counts = {};
  const all = [...stds.values()];
  counts['gap-no-evidence'] = add('gap-no-evidence', all.filter((s) => !s.evidence.length), 'standardId');
  counts['gap-no-action'] = add('gap-no-action', all.filter((s) => (s.status === 'partly' || s.status === 'not-met') && !actionsFor(actions, s.id).some(isOpen)), 'standardId');
  counts['past-review-no-draft'] = add('past-review-no-draft', [...docs.values()].filter((d) => pastReview(d, today) && latestVersion(d).status === 'approved'), 'documentId');
  return { suggestions: out.map(({ id, ...x }) => x), counts };
}
