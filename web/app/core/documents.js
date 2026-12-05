// The shared controlled document: one entry in the site's register of policies, procedures,
// checklists, forms and guides that governance, infection prevention, IT and incident modules
// point to. What it is, which version is in force, which role owns it, when it must be reviewed
// and whether it was approved.
//
// Not a clinical record and not file storage: a title, a few picks, dates and an optional short
// summary. Ospeli keeps no file, no upload and no text of the document itself.
// Measure flows, never people: an owner is a ROLE, and every event records the role that acted.
//
// Derived only from the event log, like the bed board, tasks, stock, slots and codes: nothing
// about a document is stored except events, so the register, the measures and an auditor read
// one record. This file has no clock: "today" and the period are passed in.
//
// Events (subject: the document id, doc-00001):
//   document.added           { kind, title, ownerRole, reviewBy, placeId?, summary?, reference? }  version 1, draft
//   document.version-drafted { version, title?, summary?, reference? }   a new draft after the version in force
//   document.review-sent     { version }                                  draft -> in review
//   document.approved        { version }                                  in review -> approved (in force)
//   document.superseded      { version, by }                              the old approved version, retired by a newer one
//   document.retired         { reason }                                   the whole document is withdrawn
//   document.review-date-set { reviewBy }                                 a person sets the next review date
//   document.linked          { placeId } or { moduleId }                  where it applies, or which module uses it
//   document.review-returned { version, reason }                          in review -> draft: a reviewer sends it back
//   document.undone          { step, version?, placeId?, moduleId? }      a person takes back a step done by mistake
//                            (step: review-sent, approved, retired or linked). The wrong step stays in the log.

const DAY = 864e5;

export const DOCUMENT_ID_PATTERN = '^doc-[0-9]{5,}$';
export const DATE_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
// A document code as a site writes it on the paper: capitals and digits in up to four parts,
// for example "IPC-012" or "IT-SEC-3". No spaces, so no sentence and no name fits.
export const REFERENCE_PATTERN = '^[A-Z][A-Z0-9]{0,9}(-[A-Z0-9]{1,10}){0,3}$';
export const TITLE_MAX = 120;
export const SUMMARY_MAX = 280;
export const MAX_LINKS = 12;

// What each version is. A version replaced by a newer approved one is retired, and says by which.
export const DOCUMENT_STATES = {
  draft: { name: 'Draft' },
  review: { name: 'In review' },
  approved: { name: 'Approved' },
  retired: { name: 'Retired' },
};
// Why a whole document was withdrawn. A pick, never text.
export const RETIRE_REASONS = ['No longer needed', 'Replaced by another document', 'Merged into another document', 'Added in error', 'Other'];
// Why a version in review goes back to draft. A pick, never text.
export const RETURN_REASONS = ['Changes needed', 'Sent for review by mistake', 'Other'];
// The people-only steps a person can take back (ospeli_documents_undo), as with slots and walks.
export const UNDO_STEPS = ['review-sent', 'approved', 'retired', 'linked'];
export const DOCUMENT_EVENT_TYPES = [
  'document.added', 'document.version-drafted', 'document.review-sent', 'document.approved',
  'document.superseded', 'document.retired', 'document.review-date-set', 'document.linked',
  'document.review-returned', 'document.undone',
];
export const DOCUMENT_PLACE_TYPES = ['site', 'building', 'department', 'ward', 'bed'];

// The kinds every site has. Example roles: a site changes them by configuration, not code.
const EDIT = ['ops-manager', 'coo'];
const APPROVE = ['coo', 'ops-manager'];
export const CORE_DOCUMENT_KINDS = [
  { id: 'policy', word: 'Policy', editRoles: EDIT, approveRoles: APPROVE },
  { id: 'procedure', word: 'Procedure', editRoles: EDIT, approveRoles: APPROVE },
  { id: 'checklist', word: 'Checklist', editRoles: EDIT, approveRoles: APPROVE },
  { id: 'form', word: 'Form', editRoles: EDIT, approveRoles: APPROVE },
  { id: 'guide', word: 'Guide', editRoles: EDIT, approveRoles: APPROVE },
];

const KIND_ID = /^[a-z][a-z0-9-]{1,30}$/;
const DATE = new RegExp(DATE_PATTERN);
const DOC_ID = new RegExp(DOCUMENT_ID_PATTERN);
const REFERENCE = new RegExp(REFERENCE_PATTERN);
const PLAIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const plainId = (v) => (typeof v === 'string' && PLAIN_ID.test(v) ? v : null);
const shortWord = (w) => typeof w === 'string' && w.trim() && w.length <= 40;
const textOrNull = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v : null);
const refOrNull = (v) => (typeof v === 'string' && v.length <= 32 && REFERENCE.test(v) ? v : null);

// Put the core's kinds and the modules' kinds together. A module opts in to the register with
// DOCUMENT_KINDS in its pack (an empty list uses the core's five kinds). A kind is refused
// (throws at load, so a test catches it) when it is malformed, reuses an id, or names a role
// that does not exist (roleIds null: roles are not checked, for a caller that only replays).
//   { id, word, editRoles: [...], approveRoles: [...] }
// Returns { kinds: Map, optedIn: [module ids] }.
export function documentCatalogue(packs = [], roleIds = []) {
  const kinds = new Map();
  const optedIn = [];
  const add = (k, from) => {
    const bad = (why) => { throw new Error(`${from}: document kind ${k?.id}: ${why}`); };
    if (!k || typeof k.id !== 'string' || !KIND_ID.test(k.id)) bad('id must be lower-case letters, digits and hyphens');
    if (kinds.has(k.id)) bad('this id is already used');
    if (!shortWord(k.word)) bad('word is required (what people call it, for example "Policy")');
    for (const list of ['editRoles', 'approveRoles']) {
      if (!Array.isArray(k[list]) || !k[list].length) bad(`${list} is required`);
      for (const r of k[list]) if (roleIds && !roleIds.includes(r)) bad(`unknown role ${r} in ${list}`);
    }
    kinds.set(k.id, { id: k.id, word: k.word, editRoles: [...k.editRoles], approveRoles: [...k.approveRoles], module: from === 'core' ? null : from.replace(/^module /, '') });
  };
  for (const k of CORE_DOCUMENT_KINDS) add(k, 'core');
  for (const p of packs) {
    if (p.DOCUMENT_KINDS == null) continue;
    if (!Array.isArray(p.DOCUMENT_KINDS)) throw new Error(`module ${p.id}: DOCUMENT_KINDS must be a list`);
    optedIn.push(p.id);
    for (const k of p.DOCUMENT_KINDS) add(k, `module ${p.id}`);
  }
  return { kinds, optedIn };
}

export function validDate(date) {
  if (typeof date !== 'string' || !DATE.test(date)) return false;
  const t = Date.parse(`${date}T00:00:00.000Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === date;
}
// The site's own date at a moment.
export const localDate = (iso, offsetMinutes = 0) => new Date(Date.parse(iso) + offsetMinutes * 60e3).toISOString().slice(0, 10);

// Replay the event log. Returns Map(id -> document) in the order first added.
// An event that does not fit the record it names (a second adding, a version out of turn, any
// change to a retired document) is ignored, and every value kept is a pick, an id, a date or text
// within its length, so a bad import cannot bend the register.
//   document { id, kind, ownerRole, reviewBy, placeId, reference, addedAt, addedByRole,
//              versions: [{ version, title, summary, reference, status, draftedAt, draftedByRole,
//                           reviewSentAt, approvedAt, approvedByRole, retiredAt, supersededBy }],
//              inForce (version number or null), retired, retiredAt, retireReason,
//              reviewDateSetAt, links: [{ placeId } | { moduleId }] }
export function deriveDocuments(events) {
  const docs = new Map();
  // What each retirement changed, so an undo puts back exactly that: { inForce, versions: [[version, status]] }.
  const beforeRetire = new Map();
  const live = (id) => { const d = docs.get(id); return d && !d.retired ? d : null; };
  const latest = (d) => d.versions[d.versions.length - 1];
  const version = (d, n) => d.versions.find((v) => v.version === n) || null;
  const blank = (n, at, role, { title, summary, reference }) => ({
    version: n, title, summary, reference, status: 'draft', draftedAt: at, draftedByRole: role,
    reviewSentAt: null, approvedAt: null, approvedByRole: null, retiredAt: null, supersededBy: null,
  });
  for (const e of events) {
    const x = e.data || {};
    switch (e.type) {
      case 'document.added': {
        if (docs.has(e.subject) || !DOC_ID.test(e.subject || '')) break;
        if (typeof x.kind !== 'string' || !KIND_ID.test(x.kind)) break;
        const title = textOrNull(x.title, TITLE_MAX);
        if (!title) break;
        const reference = refOrNull(x.reference);
        docs.set(e.subject, {
          id: e.subject, kind: x.kind, ownerRole: plainId(x.ownerRole), reviewBy: validDate(x.reviewBy) ? x.reviewBy : null,
          placeId: plainId(x.placeId), addedAt: e.at, addedByRole: e.actorRole,
          versions: [blank(1, e.at, e.actorRole, { title, summary: textOrNull(x.summary, SUMMARY_MAX), reference })],
          inForce: null, retired: false, retiredAt: null, retireReason: null, reviewDateSetAt: null, links: [],
        });
        break;
      }
      case 'document.version-drafted': {
        const d = live(e.subject);
        if (!d) break;
        const last = latest(d);
        // A new draft follows the version in force, never an open draft or review.
        if (last.status !== 'approved' || x.version !== last.version + 1) break;
        const reference = x.reference === undefined ? last.reference : refOrNull(x.reference);
        d.versions.push(blank(x.version, e.at, e.actorRole, {
          title: textOrNull(x.title, TITLE_MAX) ?? last.title,
          summary: x.summary === undefined ? last.summary : textOrNull(x.summary, SUMMARY_MAX),
          reference,
        }));
        break;
      }
      case 'document.review-sent': {
        const d = live(e.subject); const v = d && version(d, x.version);
        if (v && v.status === 'draft') Object.assign(v, { status: 'review', reviewSentAt: e.at });
        break;
      }
      case 'document.approved': {
        const d = live(e.subject); const v = d && version(d, x.version);
        if (!v || v.status !== 'review') break;
        // Only one version is in force: an older approved one is retired by this one. The command
        // writes document.superseded first; a log without it is put right here all the same.
        for (const o of d.versions) if (o !== v && o.status === 'approved') Object.assign(o, { status: 'retired', retiredAt: e.at, supersededBy: v.version });
        Object.assign(v, { status: 'approved', approvedAt: e.at, approvedByRole: e.actorRole });
        d.inForce = v.version;
        break;
      }
      case 'document.superseded': {
        // Only an approval puts a newer version in force, and the approval retires the old one
        // itself. A superseded event naming a version that is missing or not yet approved (one no
        // approval follows: a cut or bent import) retires nothing, so a document is never left
        // with nothing in force and no way to draft again.
        const d = live(e.subject); const v = d && version(d, x.version);
        const by = d && Number.isInteger(x.by) ? version(d, x.by) : null;
        if (v && v.status === 'approved' && by && by.status === 'approved' && x.by > v.version) {
          Object.assign(v, { status: 'retired', retiredAt: e.at, supersededBy: x.by });
          if (d.inForce === v.version) d.inForce = null;
        }
        break;
      }
      case 'document.retired': {
        const d = live(e.subject);
        if (!d) break;
        beforeRetire.set(d.id, { inForce: d.inForce, versions: d.versions.filter((v) => v.status !== 'retired').map((v) => [v, v.status]) });
        for (const v of d.versions) if (v.status !== 'retired') Object.assign(v, { status: 'retired', retiredAt: e.at });
        Object.assign(d, { retired: true, retiredAt: e.at, retireReason: RETIRE_REASONS.includes(x.reason) ? x.reason : null, inForce: null });
        break;
      }
      case 'document.review-date-set': {
        const d = live(e.subject);
        if (d && validDate(x.reviewBy)) Object.assign(d, { reviewBy: x.reviewBy, reviewDateSetAt: e.at });
        break;
      }
      case 'document.linked': {
        const d = live(e.subject);
        if (!d || d.links.length >= MAX_LINKS) break;
        const link = plainId(x.placeId) ? { placeId: x.placeId } : (typeof x.moduleId === 'string' && KIND_ID.test(x.moduleId) ? { moduleId: x.moduleId } : null);
        if (link && !d.links.some((l) => l.placeId === link.placeId && l.moduleId === link.moduleId)) d.links.push(link);
        break;
      }
      case 'document.review-returned': {
        const d = live(e.subject); const v = d && version(d, x.version);
        if (v && v.status === 'review' && RETURN_REASONS.includes(x.reason)) Object.assign(v, { status: 'draft', reviewSentAt: null });
        break;
      }
      case 'document.undone': {
        if (x.step === 'retired') {
          const d = docs.get(e.subject); const was = d && d.retired ? beforeRetire.get(d.id) : null;
          if (!was) break;
          for (const [v, status] of was.versions) Object.assign(v, { status, retiredAt: null });
          Object.assign(d, { retired: false, retiredAt: null, retireReason: null, inForce: was.inForce });
          beforeRetire.delete(d.id);
          break;
        }
        const d = live(e.subject);
        if (!d) break;
        if (x.step === 'review-sent') {
          const v = version(d, x.version);
          if (v && v.status === 'review') Object.assign(v, { status: 'draft', reviewSentAt: null });
        } else if (x.step === 'approved') {
          // Only the newest version, while it is the one in force: the one it replaced is in force again.
          const v = version(d, x.version);
          if (!v || v.status !== 'approved' || v !== latest(d) || d.inForce !== v.version) break;
          const prev = d.versions.find((o) => o.status === 'retired' && o.supersededBy === v.version) || null;
          if (prev) Object.assign(prev, { status: 'approved', retiredAt: null, supersededBy: null });
          Object.assign(v, { status: 'review', approvedAt: null, approvedByRole: null });
          d.inForce = prev ? prev.version : null;
        } else if (x.step === 'linked') {
          const i = d.links.findIndex((l) => (x.placeId != null ? l.placeId === x.placeId : x.moduleId != null && l.moduleId === x.moduleId));
          if (i >= 0) d.links.splice(i, 1);
        }
        break;
      }
      default: break;
    }
  }
  return docs;
}

export function nextDocumentId(events) {
  let max = 0;
  for (const e of events) { const m = e.type === 'document.added' ? /^doc-(\d{5,})$/.exec(e.subject) : null; if (m) max = Math.max(max, Number(m[1])); }
  return `doc-${String(max + 1).padStart(5, '0')}`;
}

export const latestVersion = (d) => d.versions[d.versions.length - 1];
export const inForceVersion = (d) => (d.inForce == null ? null : d.versions.find((v) => v.version === d.inForce) || null);
// What the register shows: retired once withdrawn, otherwise the newest version's status.
export const documentStatus = (d) => (d.retired ? 'retired' : latestVersion(d).status);
// Past its review date on the site's own calendar. Due today is not past. A retired document is never past.
export const pastReview = (d, today) => !d.retired && d.reviewBy != null && d.reviewBy < today;
// Approved and in date: a version is in force and the review date is today or later.
export const approvedInDate = (d, today) => !d.retired && d.inForce != null && d.reviewBy != null && d.reviewBy >= today;

// ---- measures (pure; documents and roles, never a person) ----
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Each measure: a written definition and its source. Shown wherever the figure is shown.
export const DOCUMENT_KPIS = [
  { id: 'documents-past-review', name: 'Documents past review date', unit: 'documents',
    definition: 'Documents in the register that are not retired and whose review-by date is before today on the site\'s own calendar. Due today is not past. A document with no review-by date is not counted here.',
    source: 'Local definition (Ospeli document register), from document.added and document.review-date-set events.' },
  { id: 'documents-approved-in-date', name: 'Documents approved and in date', unit: 'share',
    definition: 'Of the documents in the register that are not retired, the share that has an approved version in force and a review-by date of today or later. A document still in its first draft or review counts in the whole but not in the share. No document: no figure.',
    source: 'Local definition (Ospeli document register), from document.added, document.approved, document.superseded, document.retired and document.review-date-set events.' },
  { id: 'documents-days-in-review', name: 'Median days in review', unit: 'days',
    definition: 'For versions approved in the period, the median days from being sent for review (document.review-sent) to approval (document.approved). Versions still in review are counted beside it, not in the median, so a long queue cannot hide behind a good figure.',
    source: 'Local definition (Ospeli document register), from document.review-sent and document.approved events.' },
];

// { n, pastReview } for the documents `pick` keeps. today: YYYY-MM-DD.
export function pastReviewCount(docs, { today, pick = () => true }) {
  if (!today) throw new Error('today is required');
  const live = [...docs.values()].filter((d) => !d.retired && pick(d));
  return { n: live.length, pastReview: live.filter((d) => pastReview(d, today)).length };
}
// { n, approvedInDate, share } (share 0..1, null when there is no document).
export function approvedInDateShare(docs, { today, pick = () => true }) {
  if (!today) throw new Error('today is required');
  const live = [...docs.values()].filter((d) => !d.retired && pick(d));
  const ok = live.filter((d) => approvedInDate(d, today)).length;
  return { n: live.length, approvedInDate: ok, share: live.length ? ok / live.length : null };
}
// { n, medianDays, stillInReview } for versions approved since <= approvedAt < until.
export function daysInReview(docs, { since = null, until, pick = () => true }) {
  if (!until) throw new Error('until is required');
  const days = []; let stillInReview = 0;
  for (const d of docs.values()) {
    if (!pick(d)) continue;
    for (const v of d.versions) {
      if (v.status === 'review') { stillInReview++; continue; }
      if (!v.reviewSentAt || !v.approvedAt || v.approvedAt >= until || (since != null && v.approvedAt < since)) continue;
      // A device clock set back can put the end before the start: a time is never below zero.
      days.push(Math.max(0, Date.parse(v.approvedAt) - Date.parse(v.reviewSentAt)) / DAY);
    }
  }
  return { n: days.length, medianDays: median(days), stillInReview };
}
