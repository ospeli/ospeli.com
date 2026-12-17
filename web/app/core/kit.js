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

// No blame (ospeli/ospeli#304). Ospeli measures flows, never people, and on a small site a role is
// one person, so a typed title that blames or punishes a role is refused. A word list, not a model:
// it catches the plain cases, and each pattern is narrow so operational words still pass ("fire
// doors", "linen sacks", "lift fault", "no-blame review", "each discipline", "the booking system is
// useless"). Tests: tests/unit/action-title-no-blame-304.test.mjs.
export const NO_BLAME = 'Say what went wrong with the place, the equipment or the process, never who is at fault. Ospeli measures flows, not people; staff matters go to your site\'s own route.';
// Words for a role or a person in a role. Blame counts only when aimed at one. Old role words people
// still type are spelt in pieces, so this file holds no retired word (issues #82, #91).
const WHO = String.raw`(?:(?:night|day|new|agency|bank|duty|ward|head|senior|junior|lead)\s+)?(?:port(?:er)s?|nurses?|doctors?|cleaners?|housekeepers?|staff|sisters?|matrons?|consultants?|registrars?|receptionists?|clerks?|drivers?|technicians?|engineers?|managers?|supervisors?|team|shift|colleagues?|guards?|midwi(?:fe|ves)|pharmacists?|cooks?|chefs?|attendants?|aides?|assistants?|scientists?|radiographers?|physios?|workers?|locums?|students?|carers?|store(?:keeper)s?|coordinators?|schedulers?|operators?|officers?|he|she|they|him|them|someone|somebody|whoever)`;
const NEAR = (a, b) => new RegExp(String.raw`\b${a}\b(?:\W+\w+){0,3}?\W+${b}\b|\b${b}\b(?:\W+\w+){0,3}?\W+${a}\b`, 'i');
// "fire" is left out as a verb: "fire warden team" and "fire safety staff" are ordinary titles.
const AT = (verb) => new RegExp(String.raw`\b${verb}\s+(?:(?:the|that|this|our|a|an|his|her|their)\s+)?(?:\w+\s+)?${WHO}\b`, 'i');
const BLAME = [
  NEAR(String.raw`(?:useless|lazy|incompetent|careless|negligent|hopeless|idiots?|stupid)`, WHO),
  NEAR(String.raw`(?:disciplinary|disciplined|reprimand(?:ed)?|punish(?:ed|ment)?|sacked|dismissed|(?:written|final|formal)\s+warning)`, WHO),
  AT('(?:(?<!-)discipline|sack|dismiss|punish|reprimand|blame)'), // not "multi-discipline team"
  AT('fault\\s+of'), // "fault on the nurse call bell" and "fault with the porter radios" are equipment
  AT('blame\\s+(?:of|on|with)'),
  new RegExp(String.raw`\b${WHO}'s\s+fault\b`, 'i'),
  new RegExp(String.raw`\b${WHO}\s+(?:is|was|are|were)\s+(?:to\s+blame|at\s+fault)\b`, 'i'),
  /\b(?:his|her|their)\s+fault\b/i,
];
export const blameIn = (text) => typeof text === 'string' && BLAME.some((re) => re.test(text));
// Refuses a field that blames a role. Run it after checkTypedText, for the same fields.
export function checkNoBlame(input, fields) {
  for (const k of fields) {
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
