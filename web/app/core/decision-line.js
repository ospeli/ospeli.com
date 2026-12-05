// The decision line, checked from the data (ospeli/ospeli#58 point 5; agent spec section 4.5).
//
// A command says which class it is in (decision: "rule" | "model" | "person" | "never"; no class
// means "person"). Saying it is not enough: before anything runs by itself, Ospeli looks at what
// the command would touch, and a person decides when
// - the target is linked to a patient (a bed with a patient in it, equipment on that bed, a
//   patient named in the input),
// - the target is critical, or sits in a critical space (the site tags assets and spaces with
//   critical: true; a work order counts as its equipment),
// - the command itself says yes to one of the seven questions (it reaches outside the site, its
//   real-world effect cannot be undone, only a person who was there can record it),
// - it is a model helper (version 1: only rules run by themselves, founder 11 Nov), or
// - Ospeli cannot tell (a target it cannot find, a lookup that fails). It fails closed.
//
// Nothing in the registry runs by itself in version 1: the dial is Off or Advise and every agent
// write is a proposal. The job runner for Assist (A9, after A8) must ask decisionLine before each
// action and never act when `alone` is false. People decide, Ospeli suggests. Operations only.

import { deriveBoard } from './beds.js';
import { deriveWorkOrders } from './workorders.js';

export const DECISION_CLASSES = ['rule', 'model', 'person', 'never'];

// The seven questions (spec section 4.1). Any yes: a person decides.
export const LINE_QUESTIONS = [
  { id: 'patient', text: 'Does it place, move, prioritise, delay or cancel anything for an identifiable patient?' },
  { id: 'undo', text: 'Can its real-world effect not be fully reversed?' },
  { id: 'people', text: 'Does it change a named person\'s shift, pay, record or standing?' },
  { id: 'money', text: 'Does it commit spending above the site\'s limit, counted per day and per supplier?' },
  { id: 'outside', text: 'Does it send anything to a recipient or system not on the site\'s list?' },
  { id: 'safety', text: 'Does it take critical equipment or a space out of or back into service, close an incident or risk, or change a rule?' },
  { id: 'waiting', text: 'Does it remove, hide, merge, close, reorder or re-time anything a patient or a member of staff is waiting on, or act on a status nobody has confirmed?' },
];

// The class a command declares. A people-only command is never a helper's; anything unknown is a person's.
export function declaredClass(cmd) {
  if (cmd?.agents === false) return 'never';
  return DECISION_CLASSES.includes(cmd?.decision) ? cmd.decision : 'person';
}

const PATIENT_KEY = /encounter|patient/i;
const WORK_ORDER = /^wo-[0-9]{5}$/;

// What the command would touch, as ids: the usual id fields and what the command itself names.
function targetIds(cmd, input) {
  const ids = new Set();
  for (const [k, v] of Object.entries(input || {})) {
    if (!/Ids?$/.test(k)) continue;
    for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' && x) ids.add(x);
  }
  try { const t = cmd?.target?.(input || {}); if (typeof t?.id === 'string' && t.id) ids.add(t.id); } catch { ids.add('(unknown)'); }
  return [...ids];
}

// The answer: { decision: 'rule' | 'person' | 'never', alone, why: [reasons] }. alone is true only
// for a rule whose target was found and is free of every reason above.
export async function decisionLine(core, cmd, input = {}) {
  const declared = declaredClass(cmd);
  if (declared === 'never') return { decision: 'never', alone: false, why: ['people-only'] };
  const why = new Set();
  if (declared !== 'rule') why.add(declared); // 'model' or 'person'
  // What the command says about itself.
  for (const q of LINE_QUESTIONS) if (cmd?.line?.[q.id] === true) why.add(q.id);
  if (cmd?.outside === true) why.add('outside');
  if (cmd?.undo === false) why.add('undo');
  if (cmd?.witness) why.add('witness');
  // What the data says about the target.
  if (Object.keys(input || {}).some((k) => PATIENT_KEY.test(k))) why.add('patient');
  try {
    let board = null; let orders = null;
    const bedPatient = async (id) => {
      board ??= deriveBoard(await core.listEntities('bed'), await core.events());
      return !!board.beds.get(id)?.encounter;
    };
    for (const id of targetIds(cmd, input)) {
      let entity = null;
      if (WORK_ORDER.test(id)) {
        orders ??= deriveWorkOrders(await core.events(), core.now());
        const wo = orders.get(id);
        if (!wo) { why.add('unknown'); continue; }
        entity = await core.getEntity(wo.assetId);
      } else {
        entity = await core.getEntity(id);
      }
      if (!entity) { why.add('unknown'); continue; }
      // The target and every place it sits in.
      for (let e = entity, hops = 0; e; e = e.parentId ? await core.getEntity(e.parentId) : null, hops++) {
        if (hops > 20) { why.add('unknown'); break; }
        if (e.critical === true) why.add('critical');
        if (e.type === 'bed' && await bedPatient(e.id)) why.add('patient');
      }
    }
  } catch {
    why.add('unknown');
  }
  const alone = why.size === 0;
  return { decision: alone ? 'rule' : 'person', alone, why: [...why] };
}

// The release check over the registry: a command declared "rule" carries its seven answers, every
// one "no", and is not people-only; an unknown class is a mistake. Returns plain-words problems.
export function registryProblems(commands) {
  const out = [];
  for (const c of commands) {
    if (c.decision != null && !DECISION_CLASSES.includes(c.decision)) out.push(`${c.name}: unknown decision class ${c.decision}`);
    if (c.decision !== 'rule') continue;
    if (c.agents === false) { out.push(`${c.name}: a people-only command cannot be a rule`); continue; }
    const missing = LINE_QUESTIONS.filter((q) => typeof c.line?.[q.id] !== 'boolean').map((q) => q.id);
    if (missing.length) { out.push(`${c.name}: a rule must answer all seven questions (missing ${missing.join(', ')})`); continue; }
    const yes = LINE_QUESTIONS.filter((q) => c.line[q.id] === true).map((q) => q.id);
    if (yes.length) out.push(`${c.name}: a rule answers yes to ${yes.join(', ')}, so a person decides`);
  }
  return out;
}
