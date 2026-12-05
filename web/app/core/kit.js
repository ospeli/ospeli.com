// The module kit: what a module's command file may use from the core.
//
// A module lives in web/app/modules/<id>/ and is configuration and content on the shared core.
// Its commands.js imports from this file (and from pure core files such as tasks.js or
// processmap.js), never from core/commands.js: the command layer imports the modules, so the
// other direction would be a loop.
//
// The contract a module's commands.js follows is checked by tests/unit/module-packs.test.mjs.

import { ROLES } from './model.js';
import { personalDetailIn, personNameIn, possibleNameIn, nameQuestion } from './processmap.js';

export class CommandError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.name = 'CommandError';
    this.code = code; // invalid-input | unknown-command | forbidden | not-found | conflict | agents-off
    this.detail = detail;
  }
}

export const ALL_ROLES = ROLES.map((r) => r.id);
// What a wardOf answers for a target outside any ward, or for an id that is not there: the agent
// gate in runCommand refuses it unless the agent is allowed on every ward of the site (#26, #126).
export const OUTSIDE_WARDS = Symbol('outside-wards');
// The wards of the site, for records that are site-wide (codes, sessions, appointments). A site
// with no ward answers OUTSIDE_WARDS, never an empty list that would pass the gate for any agent (#126).
export const everyWardOrOutside = async (core) => { const ids = (await core.listEntities('ward')).map((w) => w.id); return ids.length ? ids : [OUTSIDE_WARDS]; };
export const ID = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$', maxLength: 64 };
// True when x has an id's shape (the ID schema above). Readers of module events use it so a
// sentence in an id field (an edited import, #138) is never kept as a place, asset or vehicle.
const ID_RE = new RegExp(ID.pattern);
export const isId = (x) => typeof x === 'string' && x.length <= ID.maxLength && ID_RE.test(x);
export const TIME = { type: 'string', format: 'date-time', maxLength: 40 };
export const SYNTHETIC = { type: 'boolean', description: 'True while the data on this device is synthetic.' };

// List reads never dump a whole table (tool-design rule, issue #39): each takes a limit, and says
// how many there are in all and whether the answer was cut short. Counts are worked out before the cut.
export const LIMIT = (def, max, what) => ({ type: 'integer', minimum: 1, maximum: max, description: `At most this many ${what}. Default ${def}, ${max} at most. "total" and "truncated" in the answer say if there are more.` });
export const TOTAL = { type: 'integer', minimum: 0, description: 'How many there are in all, before the limit.' };
export const TRUNCATED = { type: 'boolean', description: 'True when the limit cut the list short. Narrow the filters or raise the limit.' };
export const FORMAT = (short, detailed) => ({ type: 'string', enum: ['short', 'detailed'], description: `short: ${short}. detailed (default): ${detailed}.` });
export const page = (list, limit, def) => ({ items: list.slice(0, limit ?? def), total: list.length, truncated: list.length > (limit ?? def) });
// Issue #117: an agent's read that was cut to its wards says what was left out (never which),
// as the short bed board does. Present on agents' answers only; a person's answer is unchanged.
// The number is given only for a read with no narrowing filter: with a place, asset, team, kind,
// overdue or since, an agent could name one place outside its wards at a time and be told exactly
// what is there, so it gets words only ("Some ... left out"), never the number (security read, 30 Nov).
export const OMITTED = { type: 'integer', minimum: 0, description: 'Agents only, and only when the read has no narrowing filter (locationId, assetId, team, kind, overdue, since): how many matching items were left out because they are outside the wards this agent may see (departments, plant and other places outside a ward, or wards not on for this agent). 0 when nothing was left out. Absent when a narrowing filter was given; the note then says it in words. A person sees them on screen.' };
export const OMITTED_NOTE = { type: 'string', description: 'Agents only, when something was left out: the same in plain words. With a narrowing filter it gives no number.' };
// nouns: [one, many], for example ['asset', 'assets']. narrowed: the read had a narrowing filter.
export const omittedOut = (allowed, n, [one, many], narrowed = false) => {
  if (!allowed) return {};
  const why = 'outside the wards this agent may see (departments, plant and other places outside a ward, or wards not on for this agent). A person sees them on screen.';
  if (narrowed) return n > 0 ? { note: `Some ${many} left out: ${why}` } : {};
  return n > 0 ? { omitted: n, note: `${n} ${n === 1 ? one : many} left out: ${why}` } : { omitted: 0 };
};
// Narrowing filters for omittedOut: any of these sent means words only, never the number.
export const narrowed = (input) => ['locationId', 'assetId', 'team', 'kind', 'overdue', 'since'].some((k) => input[k] !== undefined && input[k] !== null && input[k] !== false && input[k] !== '');
export const idsHint = (list, n = 8) => list.slice(0, n).map((x) => x.id).join(', ') + (list.length > n ? ', …' : '');

// What every write answers with: done for a person, proposed for an agent.
export const WRITE_STATUS = { type: 'string', enum: ['done', 'proposed'] };
export const PROPOSAL_OUT = { type: 'object', description: 'When an agent asked: the proposal waiting for a person.' };
export const EVENT_SEQS = { type: 'array', items: { type: 'integer' }, description: 'Sequence numbers of the events written.' };

// Text a person typed (a short note). Ospeli holds no personal details: a name with a title, a
// phone, record or ID number, an email address or a date of birth is refused, and so is text
// that reads as a person's name. A name with no title cannot be told from ordinary words, so the
// command asks once: the caller sends the same input again with notAName: true.
// `fields` are the input keys to read. Use it as the command's `check` and call it again in run.
export const NOT_A_NAME = { type: 'boolean', description: 'Send true only after the command asked whether the text holds a person\'s name and it does not. Never use it to keep a real name.' };
export function checkTypedText(input, fields, { advice = 'Describe what happened and where; never who. Ospeli holds no personal details.' } = {}) {
  for (const k of fields) {
    if (input[k] == null) continue;
    if (typeof input[k] !== 'string' || !input[k].trim()) throw new CommandError('invalid-input', `${k} cannot be empty.`);
    const what = personalDetailIn(input[k]);
    if (what) throw new CommandError('invalid-input', `${k} looks like it holds ${what}. ${advice}`);
    if (personNameIn(input[k])) throw new CommandError('invalid-input', `${k} looks like it names a person. ${advice}`);
    const maybe = input.notAName === true ? null : possibleNameIn(input[k]);
    if (maybe) throw new CommandError('invalid-input', nameQuestion(k, maybe), { confirm: 'notAName', field: k, looksLike: maybe });
  }
}

// Operations only, and no blame (ospeli/ospeli#304). A typed note or action title that reads as a
// clinical record (a medicine or dose, an injury, a diagnosis, treatment or scan, a bed number) or
// that blames a role (on a small site a role is one person) is refused. A word list, not a model: it
// catches the plain cases. Each pattern is narrow on purpose, so the words operations need still pass:
// "CT scanner", "diagnostics", "treatment room", "water treatment", "medicines fridge", "drug
// trolley", "resuscitation trolley", "fire doors", "linen sacks", "lift fault", "no-blame review",
// "each discipline". Tests: tests/unit/operational-text-304.test.mjs (what is refused and what passes).
export const NOT_CLINICAL = 'Operations only: no medicines or doses, injuries, diagnoses, treatment, scans or bed numbers. Clinical incidents go to your site\'s own clinical incident system, not here.';
export const NO_BLAME = 'Say what went wrong with the place, the equipment or the process, never who is at fault. Ospeli measures flows, not people; staff matters go to your site\'s own route.';
const CLINICAL = [
  // a medicine or dose given
  /\b(?:over)?dos(?:e|es|age|ing)\b/i, /\b\d+(?:\.\d+)?\s?(?:mg|mcg|micrograms?|milligrams?)\b/i,
  /\b(?:wrong|missed|extra|double|late)\s+(?:medicat\w*|medicines?|drugs?|tablets?|injections?|infusions?)\b/i,
  /\bmedication errors?\b/i, /\b(?:administered|prescribed)\b/i, /\bblood (?:sugar|pressure|glucose)\b/i,
  // an injury (a plain "no one was injured" is not one)
  /\b(?<!\b(?:no|not|nobody|without|never)\s(?:\w+\s){0,2})injur(?:y|ies|ed|ing)\b/i, /\bfractur(?:e|ed|es)\b(?!\s+(?:in|on|of)\s+(?:the\s+)?(?:pipe|main|wall|floor|glass|window|casing))/i,
  /\bwounds?\b(?!\s+(?:up|down|back|round|around|in))/i, /\b(?:pressure\s+)?ulcers?\b/i, /\bbruis(?:e|es|ed|ing)\b/i,
  /\bhit\s+(?:his|her|their|the|its)\s+head\b/i, /\bunconscious\b/i,
  // a diagnosis, treatment or scan
  /\bdiagnos(?:is|es|ed|e|ing)\b/i, /\bsymptoms?\b/i, /\bsepsis\b/i, /\ballergic reaction\b/i, /\banaphyla\w*/i, /\bcardiac arrest\b/i,
  /(?<!\bwater\s)\btreatment\b(?!\s+(?:rooms?|areas?|bays?|cent(?:re|er)s?|units?|plant|chairs?|couch(?:es)?|trolleys?))/i,
  /\b(?:CT|MRI|PET|x-?ray|ultrasound)\s+scan\b(?!ner)/i, /\bsent for (?:a |an )?(?:CT|MRI|x-?ray|scan|bloods|tests?)\b/i,
  // a bed number: pick the bed as the place instead
  /\bbed\s*(?:no\.?\s*|number\s*)?\d+\b/i,
];
// Words for a role or a person in a role. Blame is refused only when it is aimed at one. Old role
// words people still type are spelt in pieces, so this file holds no retired word (issues #82, #91).
const WHO = String.raw`(?:(?:night|day|new|agency|bank|duty|ward|head|senior|junior|lead)\s+)?(?:port(?:er)s?|nurses?|doctors?|cleaners?|housekeepers?|staff|sisters?|matrons?|consultants?|registrars?|receptionists?|clerks?|drivers?|technicians?|engineers?|managers?|supervisors?|team|shift|colleagues?|guards?|midwi(?:fe|ves)|pharmacists?|cooks?|chefs?|attendants?|aides?|assistants?|scientists?|radiographers?|physios?|workers?|locums?|students?|carers?|store(?:keeper)s?|coordinators?|schedulers?|operators?|officers?|he|she|they|him|them|someone|somebody|whoever)`;
const NEAR = (a, b) => new RegExp(String.raw`\b${a}\b(?:\W+\w+){0,3}?\W+${b}\b|\b${b}\b(?:\W+\w+){0,3}?\W+${a}\b`, 'i');
const AT = (verb) => new RegExp(String.raw`\b${verb}\s+(?:(?:the|that|this|our|a|an|his|her|their)\s+)?(?:\w+\s+)?${WHO}\b`, 'i');
const BLAME = [
  NEAR(String.raw`(?:useless|lazy|incompetent|careless|negligent|hopeless|idiots?|stupid)`, WHO),
  NEAR(String.raw`(?:disciplinary|disciplined|reprimand(?:ed)?|punish(?:ed|ment)?|sacked|dismissed|(?:written|final|formal)\s+warning)`, WHO),
  AT('(?:discipline|sack|fire|dismiss|punish|reprimand|blame)'),
  AT('(?:fault|blame)\\s+(?:of|on|with)'),
  new RegExp(String.raw`\b${WHO}'s\s+fault\b`, 'i'),
  new RegExp(String.raw`\b${WHO}\s+(?:is|was|are|were)\s+(?:to\s+blame|at\s+fault)\b`, 'i'),
  /\b(?:his|her|their)\s+fault\b/i,
];
export const clinicalDetailIn = (text) => typeof text === 'string' && CLINICAL.some((re) => re.test(text));
export const blameIn = (text) => typeof text === 'string' && BLAME.some((re) => re.test(text));
// checkTypedText (no personal details) and then operations only and no blame, for the same fields.
// Use it for incident notes and action titles: the command's `check`, called again in run.
export function checkOperationalText(input, fields, { advice } = {}) {
  checkTypedText(input, fields, advice ? { advice } : {});
  for (const k of fields) {
    if (input[k] == null) continue;
    if (clinicalDetailIn(input[k])) throw new CommandError('invalid-input', `${k} reads as a clinical record. ${NOT_CLINICAL}`, { field: k, clinical: true });
    if (blameIn(input[k])) throw new CommandError('invalid-input', `${k} reads as blaming a role, and on a small site a role is one person. ${NO_BLAME}`, { field: k, blame: true });
  }
}

// Places a module may point at: a site, building, department, ward or bed in the hospital model.
export const PLACE_TYPES = ['site', 'building', 'department', 'ward', 'bed'];
export async function placeOrNull(core, id) {
  const e = id ? await core.getEntity(id) : null;
  return e && PLACE_TYPES.includes(e.type) ? e : null;
}
// The ward a place is, or sits in (a bed's ward). null for a department, building or site.
export async function wardOfPlace(core, id) {
  const e = await placeOrNull(core, id);
  return e?.type === 'ward' ? e.id : e?.type === 'bed' ? e.parentId : null;
}

export const isSynthetic = async (core) => (await core.getMeta('synthetic', false)) === true;

export const MIN = 60e3;
export const HOUR = 3600e3;
export const DAY = 864e5;
// A stock count over this many times an item's fill-to level is asked about once, wherever a count
// is entered or proposed (ward count, linen, an agent's proposal; #150). Example setting, not a standard.
export const CHECK_TIMES = 10;
export const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// A moment a caller typed, in the one form stored times use (UTC, milliseconds), so that
// "13:00-04:00" and "17:00Z" compare as the same moment. Stored times are compared as text.
export const sameMoment = (x) => { const t = typeof x === 'string' ? Date.parse(x) : NaN; return Number.isNaN(t) ? (x || null) : new Date(t).toISOString(); };
