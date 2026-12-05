// Commands for the shared controlled document (core/documents.js). One set for every module that
// points to policies, procedures, checklists, forms and guides (governance, infection prevention,
// IT, incidents): a module opts in with DOCUMENT_KINDS in its pack (an empty list uses the core's
// five kinds) and gets the register, the audit entries and the agent rules without writing them
// again. No module opted in, no commands.
//
// People decide, Ospeli suggests. An agent may read, and may propose adding a document, drafting
// a new version or setting a review date: each waits for a person and is checked again when the
// person accepts. Sending for review, returning from review, approving, retiring, linking and
// taking any of these back (undo) are for people only (agents: false).
// They are decisions, not physical facts a person saw, so no command here carries the witness
// flag (ospeli/ospeli#227): nothing in the register is recorded by being there.
// Not a clinical record and not file storage: a title, picks, dates and an optional short summary.
// Typed text is checked for personal details before it is kept. The owner is a role, never a person.
// The same step sent again (a double tap, a resend after a lost answer) answers done and writes nothing.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS,
  isSynthetic, placeOrNull, wardOfPlace, OUTSIDE_WARDS, OMITTED, OMITTED_NOTE, omittedOut, narrowed, checkTypedText, NOT_A_NAME,
} from './kit.js';
import { roleById, currentWords } from './model.js';
import {
  DOCUMENT_ID_PATTERN, DATE_PATTERN, REFERENCE_PATTERN, TITLE_MAX, SUMMARY_MAX, MAX_LINKS, DOCUMENT_STATES, RETIRE_REASONS, RETURN_REASONS, UNDO_STEPS, DOCUMENT_EVENT_TYPES,
  DOCUMENT_PLACE_TYPES, DOCUMENT_KPIS, documentCatalogue, deriveDocuments, nextDocumentId, validDate, localDate, latestVersion, inForceVersion,
  documentStatus, pastReview, approvedInDate, pastReviewCount, approvedInDateShare, daysInReview,
} from './documents.js';

const roleNames = (ids) => ids.map((r) => roleById(r)?.name || r).join(', ');
const TYPED = ['title', 'summary'];
const ADVICE = 'Say what the document covers; never who. Ospeli holds no personal details and no clinical record.';

// The commands for one catalogue of kinds. commands.js calls this once with the modules' packs;
// tests call it with their own.
export function documentCommands(packs = []) {
  const { kinds, optedIn } = documentCatalogue(packs, ALL_ROLES);
  if (!optedIn.length) return [];
  const all = [...kinds.values()];
  const kindIds = all.map((k) => k.id);
  const moduleIds = packs.map((p) => p.id).filter((id) => typeof id === 'string' && /^[a-z][a-z0-9-]{1,30}$/.test(id));
  const union = (list) => ALL_ROLES.filter((r) => all.some((k) => k[list].includes(r)));

  const DOC_ID = { type: 'string', pattern: DOCUMENT_ID_PATTERN, maxLength: 20, description: 'A document id Ospeli made, for example doc-00001: from ospeli_documents_list, or the answer of ospeli_documents_add.' };
  const KIND = { type: 'string', enum: kindIds, description: `What sort of document: ${all.map((k) => `${k.id} (${k.word})`).join(', ')}.` };
  const STATUS = { type: 'string', enum: Object.keys(DOCUMENT_STATES) };
  const TITLE = { type: 'string', maxLength: TITLE_MAX, description: 'The document\'s title, for example "Hand hygiene audit". Never a person\'s name.' };
  const SUMMARY = { type: 'string', maxLength: SUMMARY_MAX, description: `Optional: what it covers, in at most ${SUMMARY_MAX} characters. Not the document itself, and never a person or a patient.` };
  const REFERENCE = { type: 'string', pattern: REFERENCE_PATTERN, maxLength: 32, description: 'Optional: the site\'s document code, capitals and digits in up to four parts, for example "IPC-012".' };
  const REVIEW_BY = { type: 'string', pattern: DATE_PATTERN, maxLength: 10, description: 'The date it must be reviewed by, YYYY-MM-DD on the site\'s own calendar, today or later.' };
  const VERSION = { type: 'integer', minimum: 1, maximum: 9999, description: 'The version number, from ospeli_documents_get.' };
  const NULLABLE = (t) => ({ type: [t, 'null'] });

  // ---- reading the record ----
  async function ctx(core, events) {
    const [evs, ents] = await Promise.all([events ?? core.events({ type: DOCUMENT_EVENT_TYPES }), core.listEntities()]);
    const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const now = core.now();
    // appendChecked hands over the whole log: only document events are replayed either way.
    const mine = events ? evs.filter((e) => DOCUMENT_EVENT_TYPES.includes(e.type)) : evs;
    return { core, events: mine, now, today: localDate(now, offsetMinutes), entities: new Map(ents.map((e) => [e.id, e])), docs: deriveDocuments(mine) };
  }
  const placeName = (c, id) => { const p = id ? c.entities.get(id) : null; return p && DOCUMENT_PLACE_TYPES.includes(p.type) ? currentWords(p.name) : null; };
  const wardIn = (c, id) => { const p = id ? c.entities.get(id) : null; return p?.type === 'ward' ? p.id : p?.type === 'bed' ? p.parentId : null; };
  const ev = (type, subject, role, at, data = null) => ({ type, subject, actorRole: role, at, data });
  const invalid = (why, detail = null) => new CommandError('invalid-input', why, detail);
  const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
  const kindOf = (id) => { const k = kinds.get(id); if (!k) throw conflict('This kind of document is not set up on this site.'); return k; };
  function may(roles, role, doing) {
    if (role && !roles.includes(role)) throw new CommandError('forbidden', `${roleById(role)?.name || 'This role'} cannot ${doing}. That is for: ${roleNames(roles)}.`, { roles });
  }
  function docOr404(c, id) {
    const d = c.docs.get(id);
    if (!d) throw new CommandError('not-found', 'No document with that id. ospeli_documents_list lists the register.');
    return d;
  }
  function liveDoc(c, id) {
    const d = docOr404(c, id);
    if (d.retired) throw conflict('This document is retired. A replacement is a new document (ospeli_documents_add).', { status: 'retired' });
    return d;
  }
  async function placeFor(core, id) {
    if (id == null) return null;
    const p = await placeOrNull(core, id);
    if (!p) throw new CommandError('not-found', 'No place with that id. Use a site, building, department, ward or bed id, for example dept-outpatients.');
    return p.id;
  }
  // The newest event of this document that `pred` picks: how an undo or return already done is
  // told apart from a step never taken, so the same tap sent again answers done.
  const lastOf = (c, id, pred) => { for (let i = c.events.length - 1; i >= 0; i--) { const e = c.events[i]; if (e.subject === id && pred(e)) return e; } return null; };
  const isUndo = (step, more = () => true) => (e) => e.type === 'document.undone' && e.data?.step === step && more(e.data);
  function versionOf(d, n) {
    if (!Number.isInteger(n)) throw invalid('Send the version (from ospeli_documents_get).');
    const v = d.versions.find((x) => x.version === n);
    if (!v) throw new CommandError('not-found', `This document has no version ${n}.`, { latest: latestVersion(d).version });
    return v;
  }
  function reviewDateOk(c, reviewBy) {
    if (!validDate(reviewBy)) throw invalid('reviewBy is not a real date. Use YYYY-MM-DD, for example "2027-06-30".');
    if (reviewBy < c.today) throw invalid('reviewBy is before today. A review-by date is today or later.', { today: c.today });
  }

  // ---- what each write decides: refuse (throw), or { out, events, audit } ----
  // `events: []` means the same thing was already done: the answer is done and nothing is written.
  const DECIDE = {
    async add(c, input, role) {
      const k = kindOf(input.kind);
      may(k.editRoles, role, `add ${k.word.toLowerCase()}`);
      checkTypedText(input, TYPED, { advice: ADVICE });
      reviewDateOk(c, input.reviewBy);
      const placeId = await placeFor(c.core, input.placeId);
      // One register: the same title of the same kind is one document, with versions.
      const same = [...c.docs.values()].find((d) => !d.retired && d.kind === k.id && latestVersion(d).title.trim().toLowerCase() === input.title.trim().toLowerCase());
      if (same) throw conflict(`${same.id} is already in the register with this title. Draft a new version of it instead (ospeli_documents_version_draft).`, { existing: same.id });
      const id = nextDocumentId(c.events);
      const data = { kind: k.id, title: input.title, ownerRole: input.ownerRole, reviewBy: input.reviewBy,
        ...(placeId ? { placeId } : {}), ...(input.summary != null ? { summary: input.summary } : {}), ...(input.reference != null ? { reference: input.reference } : {}) };
      return { out: { documentId: id, version: 1, status: 'draft' }, events: [ev('document.added', id, role, c.now, data)],
        audit: ['document.added', id, { kind: k.id, ownerRole: input.ownerRole, version: 1, ...(placeId ? { placeId } : {}) }] };
    },

    async version_draft(c, input, role) {
      const d = liveDoc(c, input.documentId);
      const k = kindOf(d.kind);
      may(k.editRoles, role, `draft a new version of ${k.word.toLowerCase()}`);
      checkTypedText(input, TYPED, { advice: ADVICE });
      const last = latestVersion(d);
      if (input.expectedVersion != null && last.version !== input.expectedVersion) throw conflict('This document changed since you opened it. Read it again.', { version: last.version, status: last.status });
      if (last.status !== 'approved') throw conflict(`Version ${last.version} is still ${DOCUMENT_STATES[last.status].name.toLowerCase()}. Finish it before starting another.`, { version: last.version, status: last.status });
      const n = last.version + 1;
      const data = { version: n, ...(input.title != null ? { title: input.title } : {}), ...(input.summary != null ? { summary: input.summary } : {}), ...(input.reference != null ? { reference: input.reference } : {}) };
      return { out: { documentId: d.id, version: n, status: 'draft' }, events: [ev('document.version-drafted', d.id, role, c.now, data)],
        audit: ['document.version-drafted', d.id, { kind: d.kind, version: n }] };
    },

    async review_send(c, input, role) {
      const d = docOr404(c, input.documentId);
      const k = kindOf(d.kind);
      may(k.editRoles, role, `send ${k.word.toLowerCase()} for review`);
      const v = d.versions.find((x) => x.version === input.version);
      if (!v) throw new CommandError('not-found', `This document has no version ${input.version}.`, { latest: latestVersion(d).version });
      if (v.status === 'review') return { out: { documentId: d.id, version: v.version, status: 'review' }, events: [] };
      liveDoc(c, d.id);
      if (v.status !== 'draft') throw conflict(`Version ${v.version} is ${DOCUMENT_STATES[v.status].name.toLowerCase()}, not a draft.`, { status: v.status });
      return { out: { documentId: d.id, version: v.version, status: 'review' }, events: [ev('document.review-sent', d.id, role, c.now, { version: v.version })],
        audit: ['document.review-sent', d.id, { kind: d.kind, version: v.version }] };
    },

    async approve(c, input, role) {
      const d = docOr404(c, input.documentId);
      const k = kindOf(d.kind);
      may(k.approveRoles, role, `approve ${k.word.toLowerCase()}`);
      const v = d.versions.find((x) => x.version === input.version);
      if (!v) throw new CommandError('not-found', `This document has no version ${input.version}.`, { latest: latestVersion(d).version });
      // Approved already (a double tap, or two people at once): done, nothing written twice.
      if (v.status === 'approved' && !d.retired) return { out: { documentId: d.id, version: v.version, status: 'approved', superseded: null }, events: [] };
      liveDoc(c, d.id);
      if (v.status === 'draft') throw conflict(`Version ${v.version} is a draft. Send it for review first (ospeli_documents_review_send).`, { status: v.status });
      if (v.status !== 'review') throw conflict(`Version ${v.version} is ${DOCUMENT_STATES[v.status].name.toLowerCase()} and cannot be approved.`, { status: v.status });
      if (!d.reviewBy || d.reviewBy < c.today) throw conflict('This document\'s review-by date has passed. Set a new one first (ospeli_documents_review_date_set).', { reviewBy: d.reviewBy, today: c.today });
      const old = inForceVersion(d);
      const events = [];
      if (old) events.push(ev('document.superseded', d.id, role, c.now, { version: old.version, by: v.version }));
      events.push(ev('document.approved', d.id, role, c.now, { version: v.version }));
      return { out: { documentId: d.id, version: v.version, status: 'approved', superseded: old?.version ?? null }, events,
        audit: ['document.approved', d.id, { kind: d.kind, version: v.version, ...(old ? { superseded: old.version } : {}) }] };
    },

    async review_return(c, input, role) {
      const d = docOr404(c, input.documentId);
      const k = kindOf(d.kind);
      may(k.approveRoles, role, `return ${k.word.toLowerCase()} from review`);
      const v = versionOf(d, input.version);
      const out = { documentId: d.id, version: v.version, status: 'draft' };
      if (v.status === 'draft' && !d.retired) {
        // Returned already (a double tap): done, nothing written twice.
        const last = lastOf(c, d.id, (e) => e.data?.version === v.version && (e.type === 'document.review-sent' || e.type === 'document.review-returned' || isUndo('review-sent')(e)));
        if (last?.type === 'document.review-returned') return { out, events: [] };
      }
      liveDoc(c, d.id);
      if (v.status !== 'review') throw conflict(`Version ${v.version} is ${DOCUMENT_STATES[v.status].name.toLowerCase()}, not in review.`, { status: v.status });
      return { out, events: [ev('document.review-returned', d.id, role, c.now, { version: v.version, reason: input.reason })],
        audit: ['document.review-returned', d.id, { kind: d.kind, version: v.version, reason: input.reason }] };
    },

    // Take back a people-only step done by mistake. A new event: the wrong step stays in the log.
    async undo(c, input, role) {
      const d = docOr404(c, input.documentId);
      const k = kindOf(d.kind);
      const step = input.undo;
      const done = (extra = {}) => ({ out: { documentId: d.id, version: latestVersion(d).version, status: documentStatus(d), ...extra }, events: [] });
      const write = (data, status) => ({ out: { documentId: d.id, version: latestVersion(d).version, status },
        events: [ev('document.undone', d.id, role, c.now, { step, ...data })], audit: ['document.undone', d.id, { kind: d.kind, step, ...data }] });
      if (step === 'retired') {
        may(k.approveRoles, role, `bring back ${k.word.toLowerCase()}`);
        if (!d.retired) {
          if (lastOf(c, d.id, (e) => e.type === 'document.retired' || isUndo('retired')(e))?.type === 'document.undone') return done();
          throw conflict('This document is not retired.', { status: documentStatus(d) });
        }
        const back = deriveDocuments([...c.events, ev('document.undone', d.id, role, c.now, { step })]).get(d.id);
        return write({}, documentStatus(back));
      }
      if (step === 'linked') {
        may(k.editRoles, role, `unlink ${k.word.toLowerCase()}`);
        if ((input.placeId == null) === (input.moduleId == null)) throw invalid('Send one of placeId or moduleId: the link to take back.');
        const link = input.placeId != null ? { placeId: input.placeId } : { moduleId: input.moduleId };
        const same = (l) => (link.placeId != null ? l?.placeId === link.placeId : l?.moduleId === link.moduleId);
        liveDoc(c, d.id);
        if (!d.links.some(same)) {
          if (lastOf(c, d.id, (e) => (e.type === 'document.linked' && same(e.data)) || isUndo('linked', same)(e))?.type === 'document.undone') return done();
          throw conflict('This document is not linked there.', { links: d.links });
        }
        return write(link, documentStatus(d));
      }
      const v = versionOf(d, input.version);
      if (step === 'review-sent') {
        may(k.editRoles, role, `take back sending ${k.word.toLowerCase()} for review`);
        liveDoc(c, d.id);
        if (v.status !== 'review') {
          const last = lastOf(c, d.id, (e) => e.data?.version === v.version && (e.type === 'document.review-sent' || e.type === 'document.review-returned' || isUndo('review-sent')(e)));
          if (v.status === 'draft' && last?.type === 'document.undone') return done({ version: v.version });
          throw conflict(`Version ${v.version} is ${DOCUMENT_STATES[v.status].name.toLowerCase()}, not in review.`, { status: v.status });
        }
        return { ...write({ version: v.version }, 'draft'), out: { documentId: d.id, version: v.version, status: 'draft' } };
      }
      // step === 'approved'
      may(k.approveRoles, role, `take back approving ${k.word.toLowerCase()}`);
      liveDoc(c, d.id);
      if (v.status !== 'approved' || d.inForce !== v.version) {
        const last = lastOf(c, d.id, (e) => e.data?.version === v.version && (e.type === 'document.approved' || isUndo('approved')(e)));
        if (v.status === 'review' && last?.type === 'document.undone') return done({ version: v.version });
        throw conflict(`Version ${v.version} is ${DOCUMENT_STATES[v.status].name.toLowerCase()}, not the version in force.`, { status: v.status, inForce: d.inForce });
      }
      if (v !== latestVersion(d)) throw conflict(`Version ${latestVersion(d).version} was drafted after this approval. Finish or take back that one first.`, { version: latestVersion(d).version });
      const prev = d.versions.find((o) => o.supersededBy === v.version && o.status === 'retired');
      return { ...write({ version: v.version }, 'review'), out: { documentId: d.id, version: v.version, status: 'review', inForce: prev?.version ?? null } };
    },

    async retire(c, input, role) {
      const d = docOr404(c, input.documentId);
      const k = kindOf(d.kind);
      may(k.approveRoles, role, `retire ${k.word.toLowerCase()}`);
      if (d.retired) return { out: { documentId: d.id, version: latestVersion(d).version, status: 'retired' }, events: [] };
      return { out: { documentId: d.id, version: latestVersion(d).version, status: 'retired' }, events: [ev('document.retired', d.id, role, c.now, { reason: input.reason })],
        audit: ['document.retired', d.id, { kind: d.kind, reason: input.reason, inForce: d.inForce }] };
    },

    async review_date_set(c, input, role) {
      const d = docOr404(c, input.documentId);
      const k = kindOf(d.kind);
      may([...new Set([...k.editRoles, ...k.approveRoles])], role, `set the review date of ${k.word.toLowerCase()}`);
      reviewDateOk(c, input.reviewBy);
      if (!d.retired && d.reviewBy === input.reviewBy) return { out: { documentId: d.id, version: latestVersion(d).version, status: documentStatus(d), reviewBy: d.reviewBy }, events: [] };
      liveDoc(c, d.id);
      return { out: { documentId: d.id, version: latestVersion(d).version, status: documentStatus(d), reviewBy: input.reviewBy }, events: [ev('document.review-date-set', d.id, role, c.now, { reviewBy: input.reviewBy })],
        audit: ['document.review-date-set', d.id, { kind: d.kind, reviewBy: input.reviewBy }] };
    },

    async link(c, input, role) {
      if ((input.placeId == null) === (input.moduleId == null)) throw invalid('Send one of placeId or moduleId.');
      const d = docOr404(c, input.documentId);
      const k = kindOf(d.kind);
      may(k.editRoles, role, `link ${k.word.toLowerCase()}`);
      const placeId = await placeFor(c.core, input.placeId);
      const link = placeId ? { placeId } : { moduleId: input.moduleId };
      const out = { documentId: d.id, version: latestVersion(d).version, status: documentStatus(d) };
      if (!d.retired && d.links.some((l) => l.placeId === link.placeId && l.moduleId === link.moduleId)) return { out, events: [] };
      liveDoc(c, d.id);
      if (d.links.length >= MAX_LINKS) throw conflict(`A document is linked to at most ${MAX_LINKS} places and modules.`);
      return { out, events: [ev('document.linked', d.id, role, c.now, link)], audit: ['document.linked', d.id, { kind: d.kind, ...link }] };
    },
  };

  const WRITE_OUT = { type: 'object', required: ['status'], properties: {
    status: WRITE_STATUS, documentId: DOC_ID, version: { type: 'integer' },
    documentStatus: STATUS, inForce: { type: ['integer', 'null'], description: 'Undo of an approval: the version in force again.' }, reviewBy: NULLABLE('string'), superseded: { type: ['integer', 'null'], description: 'The version that was in force and is now retired by this approval.' },
    events: { ...EVENT_SEQS, description: 'Sequence numbers of the events written. Empty when the same thing was already done: nothing was written twice.' }, proposal: PROPOSAL_OUT } };

  // Where a document sits decides which agents may touch it: a ward's document is that ward's
  // business; one for the whole site (or a department) only an agent allowed on every ward (#126).
  const docWard = async (core, id) => {
    const d = (await ctx(core)).docs.get(id);
    if (!d) return null;
    return (await wardOfPlace(core, d.placeId)) ?? OUTSIDE_WARDS;
  };

  function write({ verb, summary, roles, required, properties, people = false, typed = false, wardOf = null, target = null, example }) {
    return {
      name: `ospeli_documents_${verb}`, summary, kind: 'write', roles, approval: true, ...(people ? { agents: false } : {}),
      input: { type: 'object', additionalProperties: false, required, properties },
      output: WRITE_OUT,
      ...(typed ? { check: (input) => checkTypedText(input, TYPED, { advice: ADVICE }) } : {}),
      ...(wardOf ? { wardOf } : {}),
      ...(target ? { target } : {}),
      async precheck(core, input, { actor } = {}) { await DECIDE[verb](await ctx(core), input, actor?.role); },
      async run(core, input, { actor }) {
        let res = null;
        const recs = await core.appendChecked(async (evs) => { res = await DECIDE[verb](await ctx(core, evs), input, actor.role); return res.events; });
        if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
        const { status: documentStatusOut, ...rest } = res.out;
        return { status: 'done', ...rest, documentStatus: documentStatusOut, events: recs.map((r) => r.seq) };
      },
      example,
    };
  }

  // ---- what the reads answer with ----
  const VERSION_OUT = { type: 'object', required: ['version', 'title', 'status'], properties: {
    version: { type: 'integer' }, title: { type: 'string' }, summary: NULLABLE('string'), reference: NULLABLE('string'), status: STATUS, statusName: { type: 'string' },
    draftedAt: TIME, draftedByRole: { type: 'string', description: 'The role that drafted it. No person is recorded.' }, reviewSentAt: NULLABLE('string'),
    approvedAt: NULLABLE('string'), approvedByRole: NULLABLE('string'), retiredAt: NULLABLE('string'),
    supersededBy: { type: ['integer', 'null'], description: 'The version that replaced this one when it was approved.' } } };
  const DOC_OUT = { type: 'object', required: ['id', 'kind', 'title', 'ownerRole', 'status', 'version'], properties: {
    id: DOC_ID, kind: { type: 'string' }, kindWord: NULLABLE('string'), title: { type: 'string', description: 'The title of the version in force, or of the newest version while none is.' },
    reference: NULLABLE('string'), summary: NULLABLE('string'),
    ownerRole: NULLABLE('string'), ownerRoleName: NULLABLE('string'),
    status: { ...STATUS, description: 'retired once withdrawn; otherwise the newest version\'s status.' }, statusName: { type: 'string' },
    version: { type: 'integer', description: 'The newest version number.' }, inForceVersion: { type: ['integer', 'null'], description: 'The approved version in force. null: none yet, or retired.' },
    reviewBy: NULLABLE('string'), pastReview: { type: 'boolean', description: 'true: not retired, and the review-by date is before today on the site\'s own calendar. Worked out from now; never a stored state.' },
    approvedInDate: { type: 'boolean', description: 'true: a version is in force and the review-by date is today or later.' },
    placeId: NULLABLE('string'), placeName: NULLABLE('string'), wardId: NULLABLE('string'),
    links: { type: 'array', items: { type: 'object' }, description: 'Places ({ placeId }) and modules ({ moduleId }) the document is linked to.' },
    addedAt: TIME, retiredAt: NULLABLE('string'), retireReason: NULLABLE('string'),
    versions: { type: 'array', items: VERSION_OUT, description: 'ospeli_documents_get only: every version, oldest first.' } } };
  function docOut(c, d, { short = false, versions = false } = {}) {
    const k = kinds.get(d.kind);
    const shown = inForceVersion(d) || latestVersion(d);
    const status = documentStatus(d);
    const full = {
      id: d.id, kind: d.kind, kindWord: k?.word ?? null, title: shown.title, reference: shown.reference, summary: shown.summary,
      ownerRole: d.ownerRole, ownerRoleName: roleById(d.ownerRole)?.name ?? null, status, statusName: DOCUMENT_STATES[status].name,
      version: latestVersion(d).version, inForceVersion: d.inForce, reviewBy: d.reviewBy, pastReview: pastReview(d, c.today), approvedInDate: approvedInDate(d, c.today),
      placeId: d.placeId, placeName: placeName(c, d.placeId), wardId: wardIn(c, d.placeId), links: d.links.map((l) => ({ ...l })),
      addedAt: d.addedAt, retiredAt: d.retiredAt, retireReason: d.retireReason,
    };
    if (versions) full.versions = d.versions.map((v) => ({ ...v, statusName: DOCUMENT_STATES[v.status].name }));
    if (!short) return full;
    const { id, kind, title, reference, ownerRole, status: s, version, inForceVersion: f, reviewBy, pastReview: p } = full;
    return { id, kind, title, reference, ownerRole, status: s, version, inForceVersion: f, reviewBy, pastReview: p };
  }
  // An agent sees the documents of the wards it is allowed on; a document for the whole site or a
  // place outside a ward only when it is allowed on every ward of the site.
  async function seer(c, allowed) {
    if (!allowed) return () => true;
    const wards = [...c.entities.values()].filter((e) => e.type === 'ward').map((e) => e.id);
    const everyWard = wards.length > 0 && wards.every((w) => allowed.has(w));
    return (d) => { const w = wardIn(c, d.placeId); return w ? allowed.has(w) : everyWard; };
  }

  const NEED_DOC = 'A document in the register. doc-00001 is an example id: ospeli_documents_list lists the register, and ospeli_documents_add adds one.';
  const first = all[0];
  const kindsRead = {
    name: 'ospeli_documents_kinds',
    summary: 'The kinds of controlled document this site keeps in its register (policy, procedure, checklist, form, guide, and any a module adds), with the roles that may edit and approve each, the statuses, and the reasons to pick from when retiring one or returning one from review. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {} },
    output: { type: 'object', required: ['kinds', 'statuses', 'retireReasons', 'returnReasons'], properties: {
      kinds: { type: 'array', items: { type: 'object', required: ['id', 'word', 'editRoles', 'approveRoles'], properties: {
        id: { type: 'string' }, word: { type: 'string' }, module: NULLABLE('string'), editRoles: { type: 'array', items: { type: 'string' } }, approveRoles: { type: 'array', items: { type: 'string' } } } } },
      statuses: { type: 'array', items: { type: 'string' } }, retireReasons: { type: 'array', items: { type: 'string' } }, returnReasons: { type: 'array', items: { type: 'string' } }, note: { type: 'string' } } },
    async run() {
      return {
        kinds: all.map((k) => ({ id: k.id, word: k.word, module: k.module, editRoles: [...k.editRoles], approveRoles: [...k.approveRoles] })),
        statuses: Object.keys(DOCUMENT_STATES), retireReasons: [...RETIRE_REASONS], returnReasons: [...RETURN_REASONS],
        note: 'The register holds what a document is and its state, never the document itself, and never a clinical record. Approving, retiring, returning from review and undo are for people only.',
      };
    },
    example: { input: {} },
  };

  const list = [
    kindsRead,
    {
      name: 'ospeli_documents_list',
      summary: 'The document register: each controlled document with its kind, title, owning role, newest version and status, the version in force, and its review-by date. By default every document that is not retired, those past their review date first. Filter by status, kind, owning role, place or past review. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false, freeText: true,
      input: { type: 'object', additionalProperties: false, properties: {
        status: { type: 'string', enum: ['current', ...Object.keys(DOCUMENT_STATES), 'all'], description: 'current (default): every document not retired. draft, review, approved or retired: documents whose status is that. all: everything.' },
        kind: { ...KIND, description: `Only this kind: ${kindIds.join(', ')}.` },
        ownerRole: { type: 'string', enum: ALL_ROLES, description: 'Only documents this role owns.' },
        locationId: { ...ID, description: 'Only documents placed at this place (a ward matches its beds too), or linked to it.' },
        pastReview: { type: 'boolean', description: 'true: only documents past their review-by date. false: only those that are not.' },
        format: FORMAT('id, kind, title, code, owning role, status, versions and review date', 'names, place, links and dates too'),
        limit: LIMIT(50, 500, 'documents') } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'documents', 'counts', 'total', 'truncated'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, total: TOTAL, truncated: TRUNCATED, documents: { type: 'array', items: DOC_OUT }, omitted: OMITTED, note: OMITTED_NOTE,
        counts: { type: 'object', description: 'For the same kind, owning role and place, before status, past review and the limit: documents not retired, past review, approved and in date, in review, draft and retired.' } } },
      wardOf: (core, input) => (input.locationId ? wardOfPlace(core, input.locationId) : null),
      async run(core, input, { wards: allowed } = {}) {
        const c = await ctx(core);
        const seen = await seer(c, allowed);
        const here = (d) => !input.locationId || d.placeId === input.locationId || wardIn(c, d.placeId) === input.locationId || d.links.some((l) => l.placeId === input.locationId);
        const matching = [...c.docs.values()].filter((d) => (!input.kind || d.kind === input.kind) && (!input.ownerRole || d.ownerRole === input.ownerRole) && here(d));
        const mine = matching.filter(seen);
        const counts = { current: 0, pastReview: 0, approvedInDate: 0, review: 0, draft: 0, retired: 0 };
        for (const d of mine) {
          const s = documentStatus(d);
          if (s === 'retired') { counts.retired++; continue; }
          counts.current++;
          if (s === 'review' || s === 'draft') counts[s]++;
          if (pastReview(d, c.today)) counts.pastReview++;
          if (approvedInDate(d, c.today)) counts.approvedInDate++;
        }
        const state = input.status || 'current';
        const inState = (d) => (state === 'all' ? true : state === 'current' ? !d.retired : documentStatus(d) === state);
        const pick = (d) => inState(d) && (input.pastReview == null || pastReview(d, c.today) === input.pastReview);
        const omitted = matching.filter((d) => !seen(d) && pick(d)).length;
        // Past review first, then the soonest review date, then the register's order.
        const rank = (d) => (pastReview(d, c.today) ? 0 : 1);
        const rows = mine.filter(pick).sort((a, b) => rank(a) - rank(b) || (a.reviewBy ?? '9999').localeCompare(b.reviewBy ?? '9999') || (a.id < b.id ? -1 : 1));
        const cut = page(rows, input.limit, 50);
        return {
          asOf: c.now, synthetic: await isSynthetic(core), documents: cut.items.map((d) => docOut(c, d, { short: input.format === 'short' })), counts, total: cut.total, truncated: cut.truncated,
          ...omittedOut(allowed, omitted, ['document', 'documents'], narrowed(input) || input.ownerRole != null || input.pastReview != null || input.status != null),
        };
      },
      example: { input: {} },
    },
    {
      name: 'ospeli_documents_get',
      summary: 'One document from the register with every version, oldest first: its title, summary and code, its status, when it was drafted, sent for review and approved and by which role, and which later version replaced it. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false, freeText: true,
      input: { type: 'object', additionalProperties: false, required: ['documentId'], properties: { documentId: DOC_ID } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'document'], properties: { asOf: TIME, synthetic: SYNTHETIC, document: DOC_OUT } },
      wardOf: (core, input) => docWard(core, input.documentId),
      async run(core, input) {
        const c = await ctx(core);
        return { asOf: c.now, synthetic: await isSynthetic(core), document: docOut(c, docOr404(c, input.documentId), { versions: true }) };
      },
      example: { input: { documentId: 'doc-00001' }, needs: NEED_DOC },
    },
    {
      name: 'ospeli_documents_measures',
      summary: 'The register\'s measures, each with its written definition and source: documents past their review date, the share approved and in date, and the median days a version spends in review (with how many are in review now). For the whole site. Read-only.',
      kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
      input: { type: 'object', additionalProperties: false, properties: {
        since: { ...TIME, description: 'For days in review: versions approved at or after this time. Default: all.' } } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'today', 'measures'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, today: { type: 'string', description: 'The site\'s own date the measures are worked out for.' },
        measures: { type: 'array', items: { type: 'object', required: ['id', 'name', 'unit', 'definition', 'source', 'value'], properties: {
          id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, definition: { type: 'string' }, source: { type: 'string' },
          value: { type: ['number', 'null'], description: 'null when there is nothing to count.' }, n: { type: 'integer', description: 'How many documents or versions the figure is worked out from.' },
          stillInReview: { type: 'integer' } } } } } },
      async run(core, input) {
        const c = await ctx(core);
        const past = pastReviewCount(c.docs, { today: c.today });
        const share = approvedInDateShare(c.docs, { today: c.today });
        const days = daysInReview(c.docs, { since: input.since ?? null, until: c.now });
        const def = (id) => DOCUMENT_KPIS.find((k) => k.id === id);
        return { asOf: c.now, synthetic: await isSynthetic(core), today: c.today, measures: [
          { ...def('documents-past-review'), value: past.pastReview, n: past.n },
          { ...def('documents-approved-in-date'), value: share.share, n: share.n },
          { ...def('documents-days-in-review'), value: days.medianDays, n: days.n, stillInReview: days.stillInReview },
        ] };
      },
      example: { input: {} },
    },
    write({
      verb: 'add', roles: union('editRoles'), typed: true,
      wardOf: async (core, input) => (input.placeId ? (await wardOfPlace(core, input.placeId)) ?? OUTSIDE_WARDS : OUTSIDE_WARDS),
      summary: 'Add a controlled document to the register as version 1, a draft: its kind, title, owning role and review-by date, and optionally where it applies, a short summary and the site\'s document code. Ospeli keeps no file and no text of the document itself. The same title of the same kind already in the register is refused and named: draft a new version of it instead.',
      required: ['kind', 'title', 'ownerRole', 'reviewBy'],
      properties: { kind: KIND, title: TITLE, ownerRole: { type: 'string', enum: ALL_ROLES, description: 'The role that owns the document. Never a person.' }, reviewBy: REVIEW_BY,
        placeId: { ...ID, description: 'Optional: where it applies, a site, building, department, ward or bed id. Leave out for the whole site.' }, summary: SUMMARY, reference: REFERENCE, notAName: NOT_A_NAME },
      example: { input: { kind: first.id, title: 'Example hand hygiene audit', ownerRole: first.editRoles[0], reviewBy: '2099-12-31', reference: 'EX-001' } },
    }),
    write({
      verb: 'version_draft', roles: union('editRoles'), typed: true, wardOf: (core, input) => docWard(core, input.documentId), target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: 'Start a new version of a document, as a draft, after the version in force. Title, summary and code carry over unless new ones are sent. The version in force stays in force until a person approves the new one. Refused while a newer draft or review is still open.',
      required: ['documentId'],
      properties: { documentId: DOC_ID, title: TITLE, summary: SUMMARY, reference: REFERENCE, notAName: NOT_A_NAME,
        expectedVersion: { ...VERSION, description: 'The newest version the caller last saw. If the document has moved on since, the command is refused (conflict).' } },
      example: { input: { documentId: 'doc-00001' }, needs: `${NEED_DOC} Its newest version must be approved.` },
    }),
    write({
      verb: 'review_send', roles: union('editRoles'), people: true, target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: 'Send a draft version for review. People only. The same version sent again answers done and writes nothing.',
      required: ['documentId', 'version'], properties: { documentId: DOC_ID, version: VERSION },
      example: { input: { documentId: 'doc-00001', version: 1 }, needs: `${NEED_DOC} The version must be a draft.` },
    }),
    write({
      verb: 'review_return', roles: union('approveRoles'), people: true, target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: `Send a version in review back to draft, with a reason from the list (${RETURN_REASONS.join(', ')}), so it can be changed and sent again. People only. Nothing is erased: the send and the return both stay in the log. The same return sent twice answers done and writes nothing.`,
      required: ['documentId', 'version', 'reason'],
      properties: { documentId: DOC_ID, version: VERSION, reason: { type: 'string', enum: RETURN_REASONS, description: `Pick one: ${RETURN_REASONS.join(', ')}.` } },
      example: { input: { documentId: 'doc-00001', version: 1, reason: RETURN_REASONS[0] }, needs: `${NEED_DOC} The version must be in review.` },
    }),
    write({
      verb: 'undo', roles: ALL_ROLES.filter((r) => all.some((k) => k.editRoles.includes(r) || k.approveRoles.includes(r))), people: true,
      target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: 'Take back a step done by mistake: review-sent (the version goes back to draft), approved (the newest version goes back to review and the one it replaced is in force again; refused once a newer version is drafted), retired (the document comes back as it was) or linked (the link is removed). People only; an agent can never undo. Nothing is erased: the wrong step and the undo both stay in the log, and the measures are counted from it. The same undo sent twice answers done.',
      required: ['documentId', 'undo'],
      properties: { documentId: DOC_ID, undo: { type: 'string', enum: UNDO_STEPS, description: `The step to take back: ${UNDO_STEPS.join(', ')}.` },
        version: { ...VERSION, description: 'For review-sent and approved: the version.' },
        placeId: { ...ID, description: 'For linked: the place link to take back.' },
        moduleId: { type: 'string', enum: moduleIds.length ? moduleIds : ['none'], description: 'For linked: the module link to take back.' } },
      example: { input: { documentId: 'doc-00001', undo: 'linked', placeId: 'ward-a1' }, needs: `${NEED_DOC} It must be linked to that place.` },
    }),
    // Approve and retire are people-only DECISIONS (agents: false), not physical facts someone saw,
    // so they do not carry the witness flag of #227 (decided 4 Dec; document-witness-227.test.mjs).
    write({
      verb: 'approve', roles: union('approveRoles'), people: true, target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: 'Approve a version that is in review, so it is in force. People only; an agent can never approve. Only one version is in force: the one before is retired, and the answer says which. Refused when the review-by date has passed. The same approval sent twice answers done and writes nothing.',
      required: ['documentId', 'version'], properties: { documentId: DOC_ID, version: VERSION },
      example: { input: { documentId: 'doc-00001', version: 1 }, needs: `${NEED_DOC} The version must be in review.` },
    }),
    write({
      verb: 'retire', roles: union('approveRoles'), people: true, target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: 'Retire a whole document from the register, with a reason from the list. People only. Every version is retired and none is in force; the history stays. A replacement is a new document.',
      required: ['documentId', 'reason'], properties: { documentId: DOC_ID, reason: { type: 'string', enum: RETIRE_REASONS, description: `Pick one: ${RETIRE_REASONS.join(', ')}.` } },
      example: { input: { documentId: 'doc-00001', reason: RETIRE_REASONS[0] }, needs: NEED_DOC },
    }),
    write({
      verb: 'review_date_set', roles: ALL_ROLES.filter((r) => all.some((k) => k.editRoles.includes(r) || k.approveRoles.includes(r))),
      wardOf: (core, input) => docWard(core, input.documentId), target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: 'Set the date a document must be reviewed by, today or later on the site\'s own calendar. An agent may propose it; a person decides. Ospeli only lists what is past its date.',
      required: ['documentId', 'reviewBy'], properties: { documentId: DOC_ID, reviewBy: REVIEW_BY },
      example: { input: { documentId: 'doc-00001', reviewBy: '2099-12-31' }, needs: NEED_DOC },
    }),
    write({
      verb: 'link', roles: union('editRoles'), people: true, target: (input) => ({ id: input.documentId, word: 'document' }),
      summary: `Link a document to a place where it applies or to a module that uses it, so that module can point to it. Send one of placeId or moduleId. At most ${MAX_LINKS} links. People only. The same link sent twice answers done.`,
      required: ['documentId'],
      properties: { documentId: DOC_ID, placeId: { ...ID, description: 'A site, building, department, ward or bed id.' },
        moduleId: { type: 'string', enum: moduleIds.length ? moduleIds : ['none'], description: `A module on this site: ${moduleIds.join(', ') || 'none'}.` } },
      example: { input: { documentId: 'doc-00001', placeId: 'ward-a1' }, needs: NEED_DOC },
    }),
  ];
  return list;
}
