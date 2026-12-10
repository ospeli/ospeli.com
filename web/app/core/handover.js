// Shift handover (pilot pack P12, ospeli/ospeli#342): one screen, on Now, for the person handing
// over and the person taking over. What is still open on the site, the long waits, the actions due
// and what changed since the last handover.
//
// People decide, Ospeli suggests: a handover is recorded only when a person taps "Hand over now".
// That tap stores one event, so "since the last handover" has a moment to count from:
//   handover.given  subject ho-00001  { department, open: ['workorder:wo-00012', …], counts: { workorder: 3, … } }
// Ids and counts only: no names, no typed text. The open list is what the handover screen showed,
// so the next one can say what was opened and what was closed in between. Old logs have no such
// event and read as "no handover recorded yet"; nothing earlier changes.
//
// Open items are read through each module's own list read, so a work order is open here exactly when
// it is open on Engineering, a complaint exactly when it is open on Feedback, and so on. Patients and
// requests moving through the department are on Now's flow strip and are not repeated here.
// Pure apart from `run` (a read-command runner) and `core.events`.

export const HANDOVER_EVENT = 'handover.given';
export const HANDOVER_ID_PATTERN = '^ho-[0-9]{5,}$';
const HANDOVER_ID = new RegExp(HANDOVER_ID_PATTERN);
const KEY = /^[a-z-]{2,20}:[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_KEYS = 2000;
// A wait at least this long is listed under "Long waits". An example setting, not a standard.
export const LONG_WAIT_MINUTES = 30;

const ago = (h) => (h == null ? null : h);
const placeOf = (...xs) => xs.find((x) => typeof x === 'string' && x) || null;
// A set time in words, as the Stores screens say it: "2 h", "90 min".
export const minutesWords = (m) => (m % 60 ? `${m} min` : `${m / 60} h`);

// A cleaning job that can hurt someone until it is done is named by what it is (#380): "Spill",
// "Safety hazard", never only "Room or area clean". The details are support/logic.js's urgentDetails
// (the module's own pick list); a detail not here reads as the job type and its pick.
export const SAFETY_WORDS = { Spill: 'Spill', 'Safety hazard, such as broken glass': 'Safety hazard' };
const taskWords = (t) => SAFETY_WORDS[t.detail] || `${t.kindName || t.kind}${t.detail ? `, ${String(t.detail).toLowerCase()}` : ''}`;

// The kinds of open item, in the order the screen shows them (#380: who is unhappy and what is unsafe
// first, then actions, then the back of house). read: the module's list read and its input; list: the
// array in the answer; item: one row in words (no names: role and place only).
export const OPEN_KINDS = [
  { kind: 'feedback', name: 'Complaints and concerns', read: 'ospeli_experience_queue_list', input: { view: 'open', limit: 500 }, list: 'records', page: 'feedback',
    item: (r) => ({ id: r.id, words: `${r.kindName}${r.themeName ? `, ${r.themeName.toLowerCase()}` : ''}: ${String(r.stageName || '').toLowerCase()}`, where: r.serviceName || null, flag: r.overdue ? 'Overdue' : null }) },
  { kind: 'task', name: 'Cleaning and transport jobs', read: 'ospeli_tasks_list', input: { state: 'open', limit: 500 }, list: 'tasks', page: 'support',
    item: (t) => ({ id: t.id, words: taskWords(t), where: placeOf(t.toLocationName ? `${t.locationName} to ${t.toLocationName}` : null, t.locationName),
      flag: t.priority === 'urgent' ? 'Urgent' : t.state === 'started' ? 'Under way' : null,
      safety: !!SAFETY_WORDS[t.detail] && t.priority === 'urgent' }) },
  { kind: 'action', name: 'Actions', read: 'ospeli_actions_list', input: { status: 'open', limit: 500 }, list: 'actions', page: 'process',
    item: (a) => ({ id: a.id, words: a.title, where: placeOf(a.placeName, a.ownerRoleName && `Owner: ${a.ownerRoleName}`),
      flag: a.overdue ? 'Overdue' : a.status === 'in-progress' ? 'In progress' : null, due: a.dueDate || null }) },
  { kind: 'workorder', name: 'Work orders', read: 'ospeli_workorders_list', input: { state: 'open', limit: 500 }, list: 'workOrders', page: 'engineering',
    item: (w) => ({ id: w.id, words: w.title, where: placeOf(w.locationName, w.assetName), flag: w.overdue ? 'Overdue' : w.priority === 'urgent' ? 'Urgent' : null }) },
  { kind: 'stock-out', name: 'Stock-outs', read: 'ospeli_stock_outs', input: { state: 'open', limit: 200 }, list: 'stockOuts', page: 'stores',
    item: (s) => ({ id: s.id, words: `Out of ${s.itemName}`, where: s.placeName || null, flag: null }) },
  { kind: 'stock-request', name: 'Supply requests not issued', read: 'ospeli_stock_requests', input: { state: 'waiting', limit: 200 }, list: 'requests', page: 'stores',
    item: (q) => ({ id: q.id, words: `Supplies asked for${q.fromPlaceName ? ` from ${q.fromPlaceName}` : ''}`, where: q.placeName || null, flag: q.state === 'part' ? 'Part issued' : null, hours: ago(q.waitHours) }) },
  // Issued by the store, not marked Received yet (#369): on its way, flagged once past the set time.
  { kind: 'stock-arrival', name: 'Supplies issued, not received yet', read: 'ospeli_stock_requests', input: { state: 'on-its-way', limit: 200 }, list: 'requests', page: 'stores',
    item: (q) => ({ id: q.id, words: `Supplies issued${q.fromPlaceName ? ` from ${q.fromPlaceName}` : ''}, not received yet`, where: q.placeName || null,
      flag: q.notReceived ? `Not received after ${minutesWords(q.receiveWithinMinutes)}` : 'On its way' }) },
  { kind: 'order', name: 'Purchase orders', read: 'ospeli_stores_orders', input: { state: 'open', format: 'short', limit: 200 }, list: 'orders', page: 'stores',
    item: (o) => ({ id: o.id, words: o.waitingFor || o.stateName, where: o.placeName || null, flag: o.overUsual ? 'Longer than usual' : null }) },
];
export const kindByName = (k) => OPEN_KINDS.find((x) => x.kind === k) || null;
export const keyOf = (kind, id) => `${kind}:${id}`;

// Every open item the reads give this role. A read the role may not run (complaints are for a few
// roles) is said, never left out silently: { hidden: true, why }. A read that is not on this build
// (no such module) is left out. Items are as each read orders them.
export async function gatherOpen(run) {
  const times = [];
  const groups = await Promise.all(OPEN_KINDS.map(async (k) => {
    try {
      const r = await run(k.read, k.input);
      if (r?.asOf) times.push(r.asOf);
      const rows = Array.isArray(r?.[k.list]) ? r[k.list] : [];
      const items = rows.map((x) => { const it = k.item(x); return { key: keyOf(k.kind, it.id), kind: k.kind, ...it }; });
      return { kind: k.kind, name: k.name, page: k.page, items, total: Number.isInteger(r?.total) ? r.total : items.length, truncated: !!r?.truncated, hidden: false };
    } catch (err) {
      if (err?.code === 'forbidden') return { kind: k.kind, name: k.name, page: k.page, items: [], total: 0, truncated: false, hidden: true, why: 'Not shown for your role.' };
      if (err?.code === 'unknown-command') return null;
      return { kind: k.kind, name: k.name, page: k.page, items: [], total: 0, truncated: false, hidden: true, why: 'Could not be read just now.' };
    }
  }));
  const asOf = times.length ? times.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)) : null;
  return { groups: groups.filter(Boolean), asOf };
}
export const openKeys = (groups) => groups.flatMap((g) => g.items.map((i) => i.key));

// Concerns sorted out on the spot since a moment (#380): closed as they were logged, so never open,
// but the next shift should know. Read through Feedback's own closed list, so a role that may not read
// complaints is told so: { hidden: true, why }. Theme and service only; what was done is not repeated.
export async function gatherSpot(run, since) {
  try {
    const r = await run('ospeli_experience_queue_list', { view: 'closed', limit: 500 });
    const t = Date.parse(since);
    const items = (r?.records || []).filter((x) => x.onTheSpot && x.closedAt && Date.parse(x.closedAt) >= t)
      .sort((a, b) => (a.closedAt < b.closedAt ? 1 : -1))
      .map((x) => ({ key: keyOf('feedback', x.id), id: x.id, words: `Sorted on the spot: ${x.themeName ? x.themeName.toLowerCase() : 'concern'}`, where: x.serviceName || null, flag: null, at: x.closedAt }));
    return { since, items, hidden: false };
  } catch (err) {
    if (err?.code === 'unknown-command') return null;
    return { since, items: [], hidden: true, why: err?.code === 'forbidden' ? 'Not shown for your role.' : 'Could not be read just now.' };
  }
}

// Long waits as lines (#380, round 3): waits of the same length, for the same thing, at the same
// place are one line with a count, so two patients waiting 35 min at one clinic are "2 patients",
// never two lines that read the same. Longest first. Each wait: { minutes, forWords, unit, where?, who? }; who (a queue code) is kept in the line's list.
export function groupWaits(waits) {
  const out = new Map();
  for (const w of waits) {
    const k = [w.minutes, w.forWords, w.unit, w.where || ''].join('|');
    if (!out.has(k)) out.set(k, { minutes: w.minutes, forWords: w.forWords, unit: w.unit, where: w.where || null, n: 0, who: [] });
    const g = out.get(k);
    g.n += 1;
    if (w.who) g.who.push(w.who); // the patient's queue code (#365), never a name
  }
  return [...out.values()].sort((a, b) => b.minutes - a.minutes || b.n - a.n);
}

// Actions due: open actions due today or before (the site's calendar), and done actions whose
// "did it work" check date has come. From ospeli_actions_list answers.
export function actionsDue(open, checks, today) {
  const due = open.filter((a) => a.dueDate && a.dueDate <= today).map((a) => ({ id: a.id, title: a.title, dueDate: a.dueDate, overdue: !!a.overdue, what: a.overdue ? 'Overdue' : 'Due today', ownerRoleName: a.ownerRoleName || null }));
  const check = checks.map((a) => ({ id: a.id, title: a.title, dueDate: a.checkBy || null, overdue: false, what: 'Check whether it worked', ownerRoleName: a.ownerRoleName || null }));
  return [...due.sort((a, b) => a.dueDate.localeCompare(b.dueDate)), ...check];
}

// The handovers recorded, oldest first. Readers are strict: an event of the wrong shape is left out.
export function deriveHandovers(events) {
  const out = [];
  const seen = new Set();
  for (const e of events) {
    if (e?.type !== HANDOVER_EVENT || !HANDOVER_ID.test(String(e.subject)) || seen.has(e.subject)) continue;
    const d = e.data || {};
    seen.add(e.subject);
    out.push({ id: e.subject, at: e.at, byRole: e.actorRole, department: typeof d.department === 'string' ? d.department : null,
      open: Array.isArray(d.open) ? d.open.filter((k) => typeof k === 'string' && KEY.test(k)).slice(0, MAX_KEYS) : [] });
  }
  return out;
}
// The last handover for this department (null: any department's, for a device with none chosen).
export const lastHandover = (list, department = null) => [...list].reverse().find((x) => !department || x.department === department) || null;
export function nextHandoverId(list) {
  const max = list.reduce((m, x) => Math.max(m, Number(x.id.slice(3)) || 0), 0);
  return `ho-${String(max + 1).padStart(5, '0')}`;
}

// What changed since the last handover: items open now that were not on its list (opened), items on
// its list that are no longer open (closed or moved on), and how many events were logged since.
export function changesSince(last, groups, eventsSince = null) {
  if (!last) return null;
  const now = openKeys(groups);
  const was = new Set(last.open);
  const nowSet = new Set(now);
  // A kind whose list was cut short is treated like one not seen: an item past the cut is still open,
  // so it is not said to be closed (and then "opened" again at the next handover) (audit, 10 Dec).
  const hidden = new Set(groups.filter((g) => g.hidden || g.truncated).map((g) => g.kind));
  return { since: last.at, byRole: last.byRole, events: eventsSince,
    opened: now.filter((k) => !was.has(k)),
    // A kind this role cannot see now is not said to be closed.
    closed: last.open.filter((k) => !nowSet.has(k) && !hidden.has(k.split(':')[0])) };
}
