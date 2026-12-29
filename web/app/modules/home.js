// Now (navigation v2, ospeli/ospeli docs/design/navigation-v2.md "Now"): the department's flow
// strip, what needs the person in flow order, the latest finding from a walk, then the pages.
// Every number here is read from what the modules already store on this device, through their
// read commands; a stage with no honest count shows "–" and says "not counted yet".
import { h, setKids } from './ui.js';
import { shortcutsFor, moduleById, ROLE_MODULES, notHereAt } from './registry.js';
import { readRoleHome } from './role-home.js';
import { departmentById, departmentShort, DEPARTMENTS, CHIP_NAMES, pageSummary, deviceCounts } from './departments.js';
import { roleById } from '../core/model.js';
import { siteHHMM, siteDate } from '../core/site-clock.js';
import { SITE_DEVICES } from '../core/site.js';
import { currentHour, siteShape } from '../core/example-site.js';
import { kpiContext, kpiTiles, kpiTilesCounting, POINT_IN_TIME } from './kpi-tiles.js';
import { KPIS } from '../core/kpi.js';
import { stepsInSeconds } from '../core/walk.js';
import { waitMinutesOf, SINCE_ARRIVING } from '../core/clinic-measures.js';
import { longestWalks, longestOneWalk, oneWalkTop, NO_LONG_WAIT } from './result-words.js';
import { readBackupAge, readReminder } from '../core/backup-age.js';
import { screensFor, NOT_RECEIVED_ON_NOW } from './stores/screens.js';
import { stillOpen as stillOpenOf, stillOpenLine, neverWords, STILL_OPEN_ROLES } from './clinics/still-open.js';
import { aiChangeWords, readAiChange } from './ai-change.js';

// "Last backup of this phone" (ospeli/ospeli#399): on the shift handover, and on Now for the
// managers who run the site. Read from the last export in the audit trail, as the Data page does.
// Flagged in mango (a reminder, not an alarm) once a clinic day has gone by with no export. A device
// that works through the site's own computer keeps nothing of its own to back up, and says so.
export const BACKUP_ON_NOW = ['outpatient-manager', 'ops-manager'];
// #451, #454: the "still open after a clinic day" count and its line live with the clinics module
// (modules/clinics/still-open.js), so the Clinic queue can show it without importing this file
// (module-packs). Now and the handover read them through here, only when the clinics module is built.
export { STILL_OPEN_ROLES, stillOpenLine, neverWords };
export async function stillOpen(ctx, opts) {
  if (!moduleById('clinics')?.load) return null;
  return stillOpenOf(ctx, opts);
}
// #372 (r4): a linked phone says what the site's computer told it about its automatic backup, never
// that backups are made there when none are. Flagged when there is no copy, none in the last 26 hours
// (a day and a little), the last one failed, or the phone has not been told.
export const SITE_BACKUP_STALE_HOURS = 26;
export function siteBackupWords(backup, nowIso) {
  const lead = 'This device keeps its data on your site\'s computer.';
  if (!backup) return { flagged: true, text: `${lead} It has not been told when that computer last made a backup: ask the site lead.` };
  if (backup.auto !== 'on') return { flagged: true, text: `${lead} Automatic backup is off there: a copy is made only when someone types backup at that computer.` };
  if (!backup.lastAt) return { flagged: true, text: `${lead} Automatic backup is on there, but no copy has been made yet.` };
  const hours = (Date.parse(nowIso) - Date.parse(backup.lastAt)) / 3600e3;
  const when = `${siteDate(backup.lastAt, { weekday: 'short', day: 'numeric', month: 'short' })} ${siteHHMM(backup.lastAt)}`;
  if (backup.failing) return { flagged: true, text: `${lead} Its last automatic backup was ${when}, and the next one could not be made: tell the site lead.` };
  if (hours > SITE_BACKUP_STALE_HOURS) return { flagged: true, text: `${lead} Its last automatic backup was ${when}, more than a day ago: tell the site lead.` };
  return { flagged: false, text: `${lead} Its last automatic backup was ${when}.` };
}
export async function backupLine(ctx) {
  if (ctx.site) {
    const said = siteBackupWords((await ctx.core.getMeta(SITE_DEVICES, null).catch(() => null))?.backup, ctx.core.now());
    return h('p', { class: 'backup-age', 'data-test': 'backup-age', 'data-flag': String(said.flagged), 'data-backup': 'site', role: said.flagged ? 'status' : null }, said.text);
  }
  // The backup reminder (panel call 16 Dec 2026): switched off on the Data page, the line is not shown.
  const [a, reminder] = await Promise.all([readBackupAge(ctx.core), readReminder(ctx.core).catch(() => null)]);
  if (reminder?.own && !reminder.on) return null;
  return h('p', { class: 'backup-age', 'data-test': 'backup-age', 'data-flag': String(a.flagged), role: a.flagged ? 'status' : null },
    a.text, a.flagged ? [' ', h('a', { class: 'btn btn-ghost backup-go', href: '#/data', 'data-test': 'backup-go' }, 'Open Data')] : null);
}

// The card's line is in the department's own words where it has them (#166).
const card = (m, dept) => h('a', { class: `card${m.load ? '' : ' is-soon'}`, href: `#/${m.id}` },
  h('h3', {}, m.name, m.load ? null : h('span', { class: 'pill pill-soon' }, 'Planned')),
  h('p', { class: 'meta' }, pageSummary(dept, m)));
const pageName = (id) => CHIP_NAMES[id] || moduleById(id)?.name || id;
// Key numbers are the bed board's and the work orders' numbers, counted over the whole hospital:
// shown only for the departments they describe (#166 item 1), from `keyNumbers` in departments.js.
// 'own': they are the department's own, under "Key numbers". A department id: they belong to that
// department, and are shown under its name with words that say they are not this department's own
// (crew night 7 item 1: the emergency department sees them under "Whole hospital").
// The line over Key numbers (night list 2 item 2): it names each tile counted at one moment, as the
// bed board's line does (70f1527a), not "Last 7 days" over all of them.
export function keyNumbersPeriod(ids) {
  const now = KPIS.filter((k) => !k.diagnostic && ids.includes(k.id) && POINT_IN_TIME.includes(k.id)).map((k, i) => (i ? k.name.toLowerCase() : k.name));
  const tail = 'Tap a number to see how it is defined.';
  if (!now.length) return `Last 7 days, calculated from the event log. ${tail}`;
  const names = now.length === 1 ? now[0] : `${now.slice(0, -1).join(', ')} and ${now[now.length - 1]}`;
  return `${names} ${now.length === 1 ? 'is a count' : 'are counts'} now; the others cover the last 7 days. All are calculated from the event log. ${tail}`;
}
export function keyNumbersFor(dept) {
  if (!dept?.keyNumbers) return null;
  if (dept.keyNumbers === 'own') return { own: true, heading: 'Key numbers', words: null };
  const of = departmentById(dept.keyNumbers);
  return { own: false, heading: departmentShort(of),
    words: `Numbers for the ${departmentShort(of).toLowerCase()} (beds and work orders), not the ${dept.name.toLowerCase()}'s own.` };
}
// Until a department's own module is built (Emergency: planned), Now has nothing of its own to
// count but the walks, so "From your walks" comes first (crew night 7 item 1, #200 item 4).
export const walksFirst = (dept) => !!dept?.module && !moduleById(dept.module)?.load;
// The words over a card on "Needs you": the stage's tile words where it has them ("In the lab"),
// else "At" and the stage ("At Scan"). Never a stage id or a state word (#198 point 6, "AT ASKED").
export const stageWhere = (s) => (!s ? 'Elsewhere' : s.tile || `At ${s.name}`);
const inPlace = (place, id) => place === '*' || (place === 'ward-*' ? /^ward-/.test(id || '') : !!place && id === place);
const sum = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0);
const maxOf = (list, f) => list.reduce((m, x) => (f(x) > (m ? f(m) : -1) ? x : m), null);
const minutesSince = (iso, nowIso) => Math.max(0, Math.round((Date.parse(nowIso) - Date.parse(iso)) / 60000));

// What the flow strip counts. The tile dictionary (unit, time window, source states) is at the top
// of departments.js. Each counted stage: { n, words } (and `longest` on a tile that carries its own
// wait). `waits`: every wait the reads give a start time for, as whole minutes; `untimed`: waits the
// reads list with no start time; `wait`: the longest of `waits` (people's before vehicles' and
// requests' when equal), only from 1 minute; `asOf`: the earliest time the reads were true, or null.
const PEOPLE = new Set(['patient']);
export const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
// "6 h 10 min", "6 h", "47 min", "under 1 min" (whole minutes, as the decision record words it).
export const fmtWait = (min) => (min < 1 ? 'under 1 min' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`);
// Wards: occupied beds split by whether a discharge date is set, so Stay + Expected to leave = every occupied bed.
// Minutes past the booked time while waiting: the later of arrival and the booked time to now (#183).
// Not the clinic wait any more: since #365 Now times a clinic wait from the Arrived tap (waitSec, the
// P18 definition in core/clinic-measures.js), as every other screen does. From one patient of ospeli_clinics_queue:
// arrivedAt, and pastBookedMinutes (minutes past the booked time now, 0 before it). null: no arrival time.
export function waitPastBooked(p, asOf) {
  if (!p || !p.arrivedAt || p.pastBookedMinutes == null || !Number.isFinite(Date.parse(p.arrivedAt))) return null;
  return Math.min(minutesSince(p.arrivedAt, asOf), Math.max(0, p.pastBookedMinutes));
}
export function wardBedCounts(wards) {
  const stay = sum(wards, (w) => w.counts?.occupied); const expected = sum(wards, (w) => w.counts?.['expected-discharge']);
  return { stay, expected, occupied: stay + expected };
}
// Outpatient dispensing (pilot pack P20, #409): a site with no wards has the pharmacy counter, as the
// Pharmacy page decides (pharmacy/view.js). Its Leave tile and long waits come from ospeli_pharmacy_counter.
export const counterHere = async (core) => { try { return !(await core.listEntities('ward')).length; } catch { return false; } };
export const COUNTER_WORDS = 'waiting at the pharmacy counter';
// Today's clinics, each with its counts (#427): the clinic queue's own list, the same clinics and counts
// as the day summary's, without the measures and the guide that Now does not show. Shared with Both sites now.
// It also holds the queue of the clinic running now, read with the same limit as each clinic's own queue below.
export const CLINICS_TODAY = { limit: 300 };
// opts.counter: the place has the outpatient counter (counterHere), so Outpatients Leave counts it.
export async function flowCounts(run, dept, opts = {}) {
  const times = [];
  const read = async (name, input) => { try { const r = await run(name, input); if (r?.asOf) times.push(r.asOf); return r; } catch { return null; } };
  const c = {}; const waits = []; const untimed = [];
  // words: what the number counts, in full (read out); show: the same on screen, short (night 5
  // item 1: the tile's meaning is on screen, not only for screen readers; shown where the tile has no words of its own).
  const put = (stage, n, words, show = words) => { c[stage] = { n, words, show }; };
  // Waits from a list: each item's minutes (null: no start time). `weight`: how many items one entry
  // stands for. `at`: for a request, the tile that shows its age (requests never head the strip).
  // `who`: the patient's code (#365); `where`: the clinic and site (#380), for the handover's lines.
  const timed = (between, list, minutes, forWords, unit, untimedWords, weight = () => 1, at = null, who = null, where = null) => {
    let none = 0;
    for (const x of list) {
      const m = minutes(x);
      if (m == null || !Number.isFinite(m)) none += weight(x); else waits.push({ between, minutes: Math.round(m), forWords, unit, ...(at ? { at } : {}), ...(who && who(x) ? { who: who(x) } : {}), ...(where ? { where } : {}) });
    }
    if (none) untimed.push({ n: none, unit, words: untimedWords });
  };
  const notStarted = (t) => !t.startedAt;
  // A clinic and its site in words, short (#380): "General medicine clinic (Riverside)"; the clinic's full name at a one-site record.
  const clinicWhere = (x) => { const site = x.siteName ? x.siteName.replace(/ site$/i, '') : null; const word = x.serviceWord || ''; return site && word ? `${word} (${site})` : x.name || null; };
  // Each patient waiting in today's clinics, from the Arrived tap (#365: waitSec, from the shared
  // waitingNowIn in core/clinic-measures.js), in whole minutes as minWords says them.
  const clinicWaits = async (between, today, known = null) => {
    // The clinics' queues are read together, then taken in the clinics' order; the one already read
    // with today's clinics is not read again (#427).
    const list = today.filter((k) => k.counts?.waiting > 0);
    const queues = await Promise.all(list.map((x) => (known?.sessionId === x.sessionId ? known : read('ospeli_clinics_queue', { sessionId: x.sessionId, limit: CLINICS_TODAY.limit }))));
    for (const [i, x] of list.entries()) {
      const q = queues[i];
      const here = q ? q.patients.filter((p) => p.state === 'arrived') : null;
      if (!here) { untimed.push({ n: x.counts.waiting, unit: 'patient', words: 'waiting with no arrival time' }); continue; }
      timed(between, here, (p) => waitMinutesOf(p.waitSec), `to be seen ${SINCE_ARRIVING}`, 'patient', 'waiting with no arrival time', undefined, null, (p) => p.label || null, clinicWhere(x) || q.clinic?.name || null);
    }
    mergeUntimed(untimed);
  };
  if (dept.id === 'imaging') {
    const [tasks, board] = await Promise.all([read('ospeli_tasks_list', { kind: 'patient-move', limit: 500 }), read('ospeli_transfers_board', { limit: 500 })]);
    if (tasks) {
      const into = tasks.tasks.filter((t) => t.toLocationId === dept.place);
      put('arrive', into.length, 'being moved to Imaging', 'being moved in');
      timed(['arrive', 'prep'], into.filter(notStarted), (t) => t.waitMinutes, 'to be moved in', 'patient', 'waiting to be moved in');
      const out = tasks.tasks.filter((t) => t.locationId === dept.place);
      const vans = board ? board.waiting.filter((j) => j.pickup?.id === dept.place) : [];
      put('leave', out.length + vans.length, out.length + vans.length ? `waiting to leave (${plural(out.length, 'move')}, ${plural(vans.length, 'journey')})` : 'waiting to leave', 'waiting to leave');
      timed(['scan', 'leave'], out.filter(notStarted), (t) => t.waitMinutes, 'to be moved out', 'patient', 'waiting to be moved out');
      timed(['scan', 'leave'], vans, (j) => j.waitMinutes, 'for a vehicle', 'journey', 'waiting for a vehicle');
    }
  } else if (dept.id === 'outpatients') {
    // Leave (#409): prescriptions handed in and not handed over at each site's counter, the same read
    // as the counter page. Read alongside the clinics (#427); counted after them, as before.
    const counter = opts.counter ? read('ospeli_pharmacy_counter', {}).then(async (first) => (!first ? null
      : [first, ...await Promise.all(first.sites.filter((x) => x.id !== first.siteId).map((x) => read('ospeli_pharmacy_counter', { siteId: x.id })))].filter(Boolean))) : null;
    const day = await read('ospeli_clinics_queue', CLINICS_TODAY);
    if (day) {
      const today = day.clinics.filter((x) => x.date === day.date);
      put('arrive', sum(today, (x) => x.counts?.toCome), 'booked today, not arrived yet', 'booked, not here yet');
      put('wait', sum(today, (x) => x.counts?.waiting), 'arrived, waiting to be seen', 'arrived, waiting');
      put('seen', sum(today, (x) => x.counts?.withClinician), 'with the clinician');
      await clinicWaits(['wait', 'seen'], today, day);
    }
    // Counted by site, never a person; each wait from its Handed in.
    if (opts.counter) {
      const reads = await counter;
      // #496: a site with no wards is taken to have the counter, so a clinic's own set-up with no
      // pharmacy read "0 prescriptions waiting". Count it only once a counter is in use: something
      // waiting now, or handed in today or in the last 7 days at any site.
      const inUse = reads && reads.some((r) => r.waiting.length || (r.times || []).some((t) => t.n > 0));
      if (inUse) {
        const all = reads.flatMap((r) => r.waiting.map((w) => ({ ...w, siteName: r.siteName })));
        put('leave', all.length, `prescriptions ${COUNTER_WORDS}`, 'waiting at the counter');
        c.leave.unit = 'prescription';
        const bySite = reads.filter((r) => r.waiting.length);
        if (reads.length > 1 && bySite.length) c.leave.also = bySite.map((r) => `${r.siteName}: ${r.waiting.length}`).join(', ');
        for (const w of all) waits.push({ between: ['seen', 'leave'], minutes: w.waitMinutes, forWords: `${COUNTER_WORDS}, ${w.siteName}`, unit: 'prescription', counter: true });
        const top = maxOf(all, (w) => w.waitMinutes);
        if (top) c.leave.longest = top.waitMinutes;
      }
    }
  } else if (dept.id === 'emergency' || dept.id === 'wards') {
    const [beds, board] = await Promise.all([read('ospeli_beds_board', { format: 'short' }), dept.id === 'wards' ? read('ospeli_transfers_board', { limit: 500 }) : null]);
    if (beds) {
      // From the decision to admit, the start the bed board shows as "waiting".
      const bedMin = (x) => (x.decisionAt ? minutesSince(x.decisionAt, beds.asOf) : null);
      if (dept.id === 'emergency') {
        put('leave', beds.waiting.length, 'waiting for a ward bed', '');
        timed(['treat', 'leave'], beds.waiting, bedMin, 'for a ward bed', 'patient', 'waiting for a ward bed');
        const top = maxOf(waits, (w) => w.minutes);
        if (top) c.leave.longest = top.minutes;
      } else {
        const b = wardBedCounts(beds.wards);
        put('arrive', beds.waiting.length, 'waiting for a bed');
        put('stay', b.stay, 'occupied, no discharge date');
        put('ready', b.expected, 'occupied, with a discharge date');
        timed(['arrive', 'stay'], beds.waiting, bedMin, 'for a bed', 'patient', 'waiting for a bed');
      }
    }
    if (board) {
      const out = board.waiting.filter((j) => inPlace(dept.place, j.pickup?.id));
      put('leave', out.length, 'waiting for a vehicle');
      timed(['ready', 'leave'], out, (j) => j.waitMinutes, 'for a vehicle', 'journey', 'waiting for a vehicle');
    }
  } else if (dept.id === 'pharmacy') {
    // Issue #197: every open request is on the strip, a request on hold on the tile of the step it
    // reached ("1 on hold"), and each tile shows its oldest request (time since its last step, or
    // since it was put on hold), as the laboratory's tiles do. Requests never head the strip.
    const TILES = [['raised', 'received', 'received, not started yet', 'not started'], ['started', 'prepared', 'being prepared'],
      ['checked', 'checked', 'checked, not ready yet', 'checked, not ready'], ['ready', 'collected', 'ready, waiting to be collected', 'ready to collect']];
    const q = await read('ospeli_pharmacy_queue_list', { format: 'short', limit: 500 });
    if (q) {
      // Issue #240: the count is the read's own (counts, before its limit of 500 rows), not the rows
      // it sent. A held request counts at the stage it is held at, from the read's heldByStage (also
      // before the limit). A reader without heldByStage takes the held ones' stages from the rows when
      // every held one is among them; when they are cut, each tile shows its stage's count and the
      // first tile says how many more are on hold, as the overview's counts do below.
      const heldRows = q.requests.filter((r) => r.held);
      const heldAll = q.counts ? q.counts['on-hold'] || 0 : heldRows.length;
      const byStage = q.counts && q.heldByStage ? q.heldByStage : null;
      const heldKnown = !!byStage || heldRows.length === heldAll;
      TILES.forEach(([stage, tile, words, show], i) => {
        const here = q.requests.filter((r) => r.stage === stage);
        const held = byStage ? byStage[stage] || 0 : heldKnown ? here.filter((r) => r.held).length : 0;
        put(tile, q.counts ? (q.counts[stage] || 0) + held : here.length, words, show);
        if (held) c[tile].also = `${held} on hold`;
        timed([tile, TILES[i + 1]?.[1] || tile], here, (r) => r.sinceStepMinutes, 'since the last step', 'request', 'with no step time', undefined, tile);
      });
      if (!heldKnown && heldAll) c.received.also = `${heldAll} more on hold`;
      mergeUntimed(untimed);
    } else {
      // The overview's counts only: a held request has no step there, so it is said on the first tile.
      const o = await read('ospeli_pharmacy_overview', {});
      if (o) {
        TILES.forEach(([stage, tile, words, show]) => put(tile, o.counts[stage] || 0, words, show));
        if (o.counts['on-hold']) c.received.also = `${o.counts['on-hold']} more on hold`;
      }
    }
  } else if (dept.id === 'laboratory') {
    const r = await read('ospeli_diagnostics_requests_list', { stage: 'current', limit: 500 });
    if (r) {
      const at = (s) => r.requests.filter((x) => x.state === s);
      // Issue #240: the list's own counts by state (before its limit of 500 rows), not the rows it sent.
      const n = (s) => (r.counts ? r.counts[s] || 0 : at(s).length);
      put('asked', n('requested'), 'not collected'); put('collected', n('collected'), 'on the way');
      put('received', n('received'), 'in the lab');
      put('done', n('released'), 'released in the last 24 h', 'released');
      const after = { requested: [['asked', 'collected'], 'to be collected', 'asked'], collected: [['collected', 'received'], 'to reach the lab', 'collected'], received: [['received', 'done'], 'for a result', 'received'] };
      for (const [state, [between, words, tile]] of Object.entries(after)) timed(between, at(state), (x) => x.minutesInStep, words, 'request', 'with no step time', undefined, tile);
      mergeUntimed(untimed);
    }
  } else if (dept.id === 'whole-hospital') {
    const [day, lab, beds, board] = await Promise.all([read('ospeli_clinics_queue', CLINICS_TODAY), read('ospeli_diagnostics_requests_list', { stage: 'current', limit: 500 }),
      read('ospeli_beds_board', { format: 'short' }), read('ospeli_transfers_board', { limit: 500 })]);
    if (day) {
      const today = day.clinics.filter((x) => x.date === day.date);
      put('arrive', sum(today, (x) => x.counts?.waiting), 'waiting in clinics');
      await clinicWaits(['arrive', 'test'], today, day);
    }
    if (lab) {
      const open = lab.requests.filter((x) => ['requested', 'collected', 'received'].includes(x.state));
      // Issue #240: the list's own counts (before its limit of 500 rows), not the rows it sent.
      const openN = lab.counts ? ['requested', 'collected', 'received'].reduce((m, s) => m + (lab.counts[s] || 0), 0) : open.length;
      put('test', openN, 'open in the laboratory', 'open in the lab');
      const words = { requested: 'to be collected', collected: 'to reach the lab', received: 'for a result' };
      for (const st of Object.keys(words)) timed(['test', 'stay'], open.filter((x) => x.state === st), (x) => x.minutesInStep, words[st], 'request', 'with no step time', undefined, 'test');
      mergeUntimed(untimed);
    }
    if (beds) {
      put('stay', wardBedCounts(beds.wards).occupied, 'every occupied bed, with or without a discharge date', 'occupied');
      // Now review fix 2: the headline's bed wait points at this tile, so the tile counts who waits for a bed.
      c.stay.also = `${plural(beds.waiting.length, 'patient')} waiting for a bed`;
      timed(['test', 'stay'], beds.waiting, (x) => (x.decisionAt ? minutesSince(x.decisionAt, beds.asOf) : null), 'for a bed', 'patient', 'waiting for a bed');
    }
    if (board) { put('leave', board.waiting.length, 'waiting for a vehicle'); timed(['stay', 'leave'], board.waiting, (j) => j.waitMinutes, 'for a vehicle', 'journey', 'waiting for a vehicle'); }
  }
  // Night 5 item 2: a patient's wait heads the strip whenever one exists. A vehicle's wait heads
  // only when no patient's wait is timed; a request never does (no module here gives a request an
  // expected time with a source, so its age is on its own tile instead).
  const longestOf = (f) => waits.filter((w) => w.minutes >= 1 && f(w)).reduce((m, w) => (!m || w.minutes > m.minutes ? w : m), null);
  const person = longestOf((w) => PEOPLE.has(w.unit));
  const vehicle = longestOf((w) => w.unit === 'journey');
  for (const w of waits) if (w.at && c[w.at] && (c[w.at].longest == null || w.minutes > c[w.at].longest)) { c[w.at].longest = w.minutes; c[w.at].oldest = true; }
  const asOf = times.length ? times.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)) : null;
  return { counts: c, waits, untimed, wait: person || vehicle || null, vehicle, asOf };
}
// Untimed entries of the same unit and words, added up.
function mergeUntimed(list) {
  const out = [];
  for (const u of list) { const same = out.find((x) => x.unit === u.unit && x.words === u.words); if (same) same.n += u.n; else out.push({ ...u }); }
  list.splice(0, list.length, ...out);
}
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const nounOf = (s) => s.noun || s.name.toLowerCase();
// What the whole hospital cannot time (Now review fix 1): every other department's stages where
// people wait with no start time, from the stage data in departments.js. A department whose
// untimed stages are all planned is named as a whole ("emergency department steps"), first; then
// the stages of the others ("imaging prep and scan"). Empty for a department that is not `every`.
export function untimedStages(dept) {
  if (!dept?.every) return [];
  const each = DEPARTMENTS.filter((d) => d !== dept && !d.every).map((d) => ({ d, us: d.stages.filter((s) => s.wait === 'untimed') })).filter((x) => x.us.length);
  const whole = each.filter((x) => x.us.every((s) => s.planned));
  return [...whole.map((x) => `${x.d.name.toLowerCase()} steps`),
    ...each.filter((x) => !whole.includes(x)).map((x) => `${departmentShort(x.d).toLowerCase()} ${andList(x.us.map(nounOf))}`)];
}
// The headline over the strip, and what it leaves out, in words (Now review fixes 1, 3, 4, 5).
// "Longest wait now" only when every stage is counted, no stage where people wait is untimed and
// every wait has a start time; otherwise "Longest timed wait", or "Only timed wait" when there is
// just one, and what is not timed is named.
export function flowHeadline(dept, flow) {
  const notCounted = dept.stages.filter((s) => !s.planned && !flow.counts[s.id]).map((s) => s.name);
  const planned = dept.stages.filter((s) => s.planned);
  const left = [];
  if (notCounted.length) left.push(`${andList(notCounted)} ${notCounted.length === 1 ? 'is' : 'are'} not counted yet.`);
  const notTimed = [
    planned.length ? `${andList(planned.map(nounOf))} (planned, not built)` : '',
    andList(dept.stages.filter((s) => s.wait === 'untimed' && !s.planned && flow.counts[s.id]).map(nounOf)),
    ...untimedStages(dept),
    ...flow.untimed.map((u) => `${plural(u.n, u.unit)} ${u.words}`),
  ].filter(Boolean);
  if (notTimed.length) left.push(`Not timed: ${notTimed.join(', ')}.`);
  const w = flow.wait;
  const requests = flow.waits.some((x) => x.unit === 'request');
  // Requests are never ranked with people's waits (night 5 item 2): their age stays on their tile ("oldest …").
  const notRanked = w && requests ? 'Requests are not ranked.' : '';
  // Under a patient's wait, a longer vehicle wait is said, so it is not hidden either.
  // And a longer wait at the pharmacy counter (#409): a prescription, never ranked with patients.
  const counterTop = (flow.waits || []).filter((x) => x.counter).reduce((m, x) => (!m || x.minutes > m.minutes ? x : m), null);
  const also = [w && PEOPLE.has(w.unit) && flow.vehicle && flow.vehicle.minutes > w.minutes ? `A vehicle wait is longer: ${fmtWait(flow.vehicle.minutes)} (1 journey).` : '',
    w && counterTop && counterTop.minutes > w.minutes ? `A wait at the pharmacy counter is longer: ${fmtWait(counterTop.minutes)} (1 prescription).` : ''].filter(Boolean).join(' ');
  // No timed patient or vehicle wait, only requests: say so; no request heads the strip.
  const none = !w && requests ? 'No timed patient wait. Requests are not ranked; each tile shows its oldest.' : '';
  const subset = left.length || (w && !PEOPLE.has(w.unit) && requests);
  const timedN = flow.waits.filter((x) => x.unit !== 'request').length;
  const lead = !subset ? 'Longest wait now' : timedN === 1 ? 'Only timed wait' : 'Longest timed wait';
  return { text: w ? `${lead}: ${fmtWait(w.minutes)} ${w.forWords} (1 ${w.unit})` : null,
    also, none, leftOut: [...left, notRanked].filter(Boolean).join(' ') };
}

// "Needs you" in one order: the work cards (from needsYou, already in flow order) and the agents'
// card where its earliest page sits on the flow (ospeli/ospeli#183 item 5). Pages on no stage go
// after the stages; on a tie (same stage and page) the work card comes first. The agents' card is
// never pinned first, and with nothing waiting (agents off) the other cards keep their order.
export function orderNeeds(dept, items, waiting) {
  const at = (page) => { const i = dept.stages.findIndex((s) => s.pages.includes(page)); return i < 0 ? [dept.stages.length, 0] : [i, dept.stages[i].pages.indexOf(page)]; };
  const keyed = items.map((it, k) => ({ it, key: [...at(it.page), 0, k] }));
  const pages = waiting?.pages || [];
  if (pages.length) {
    const first = pages.map((x) => at(x.id)).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0];
    keyed.push({ it: { decisions: true, order: first[0] }, key: [...first, 1, 0] });
  }
  const cmp = (a, b) => { for (let i = 0; i < 4; i += 1) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i]; return 0; };
  return keyed.sort(cmp).map((x) => x.it);
}

// "Needs you, in flow order": what the person may need to act on, as cards labelled by stage and
// page, in the order of the department's flow. Agents' proposals waiting for this role are the
// first card (render below, in the same flow order); then open work orders in the department's place (ospeli_workorders_list), its
// equipment that is down (ospeli_diagnostics_equipment_list) and journeys from it waiting for a
// vehicle (ospeli_transfers_board). Each in words; nothing invented.
export async function needsYou(run, dept, role = null) {
  const read = async (name, input) => { try { return await run(name, input); } catch { return null; } };
  let asOf = null; // the source read's own time, shown on its card (As of hh:mm)
  const stageOf = (page) => dept.stages.findIndex((s) => s.pages.includes(page));
  const items = new Map();
  const add = (page, chip, href = `#/${page}`) => {
    const i = stageOf(page);
    const key = `${i}:${page}`;
    const it = items.get(key) || { stage: i >= 0 ? dept.stages[i] : null, order: i >= 0 ? i : dept.stages.length, page, href, chips: [], asOf };
    if (asOf && (!it.asOf || Date.parse(asOf) < Date.parse(it.asOf))) it.asOf = asOf;
    it.chips.push(chip);
    items.set(key, it);
  };
  const uses = (page) => dept.stages.some((s) => s.pages.includes(page));
  const local = dept.place && dept.place !== '*';
  const [wo, eq, board, fb] = await Promise.all([
    uses('engineering') && local ? read('ospeli_workorders_list', { state: 'open', limit: 500 }) : null,
    uses('diagnostics') && local ? read('ospeli_diagnostics_equipment_list', { limit: 200 }) : null,
    uses('transfers') && local ? read('ospeli_transfers_board', { limit: 500 }) : null,
    // #350: complaint follow-ups due today or overdue, for the follow-up role and the leads (the read filters by role).
    uses('feedback') ? read('ospeli_experience_queue_list', { format: 'short', limit: 1 }) : null]);
  // Supplies issued, not received after the set time (#369): for the store and the managers (the
  // roles with Stores' requests or overview screen), site-wide, one tap to that screen.
  const storeScreen = NOT_RECEIVED_ON_NOW.includes(role) ? ['manage', 'requests'].find((s) => screensFor(role).includes(s)) : null;
  const away = storeScreen ? await read('ospeli_stock_requests', { state: 'on-its-way', limit: 200 }) : null;
  if (wo) {
    asOf = wo.asOf || null;
    const mine = wo.workOrders.filter((w) => inPlace(dept.place, w.locationId));
    if (mine.length) { const late = mine.filter((w) => w.overdue).length; add('engineering', `${mine.length} open work ${mine.length === 1 ? 'order' : 'orders'}${late ? `, ${late} overdue` : ''}`); }
  }
  if (eq) {
    asOf = eq.asOf || null;
    const down = eq.equipment.filter((e) => inPlace(dept.place, e.placeId) && e.state !== 'up');
    for (const e of down) add('diagnostics', `${e.name}: ${String(e.stateName || 'not working').toLowerCase()}`);
  }
  if (board) {
    asOf = board.asOf || null;
    const out = board.waiting.filter((j) => inPlace(dept.place, j.pickup?.id));
    if (out.length) { const late = out.filter((j) => j.late).length; add('transfers', `${out.length} waiting for a vehicle${late ? `, ${late} late` : ''}`); }
  }
  if (away) {
    asOf = away.asOf || null;
    const late = away.requests.filter((q) => q.notReceived);
    const within = late.length ? Math.min(...late.map((q) => q.receiveWithinMinutes)) : 0;
    if (late.length) add('stores', `${late.length} issued, not received after ${within % 60 ? `${within} min` : `${within / 60} h`}`, `#/stores/${storeScreen}`);
  }
  if (fb) {
    asOf = fb.asOf || null;
    const due = (fb.followUpsDue || []).filter((f) => f.state === 'overdue' || f.state === 'today');
    if (due.length) { const late = due.filter((f) => f.state === 'overdue').length; add('feedback', `${due.length} complaint follow-${due.length === 1 ? 'up' : 'ups'} due${late ? `, ${late} overdue` : ''}`, '#/feedback/queue'); }
  }
  return [...items.values()].sort((a, b) => a.order - b.order || (a.stage ? a.stage.pages.indexOf(a.page) - a.stage.pages.indexOf(b.page) : 0));
}

// "From your walks": the latest map made from a walk, in one sentence. One walk: ospeli_maps_summary
// (the map screen's longest-wait rule). Two or more walks (#191 point 1): the map's own walks, read
// with longestWalks as the Result tab reads them, so a longest wait that moved is said to have moved.
// A walk whose phone clock changed (#191 point 2) names no longest wait and never says "no wait".
// A change marked with walks on both sides (ospeli/ospeli#212): the Result tab's own headline
// (changeHeadline), so the two screens never differ and before and after walks are never mixed.
// core: to read the walks' records; without them, the line says only where the change is.
const CLOCK_MOVED = 'the phone\'s clock changed during this walk, so its times may be wrong and no longest wait is named';
export async function latestWalk(run, core = null) {
  try {
    const list = await run('ospeli_maps_list', { limit: 200 });
    const m = list.maps.filter((x) => x.walk).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
    if (!m) return null;
    const map = await run('ospeli_maps_get', { mapId: m.id });
    const rg = map.range;
    const title = map.title || m.title;
    if (rg && rg.count > 1) {
      const mark = Number.isInteger(map.changeAfterWalk) && map.changeAfterWalk > 0 ? Math.min(map.changeAfterWalk, rg.count) : 0;
      if (mark && mark < rg.count) {
        // Loaded only here: Now's first load does not carry the Result page for a line most maps never need.
        const [{ changeHeadline }, { recordsOf }] = await Promise.all([import('./result-data.js'), import('./result-view.js')]);
        const records = core ? await recordsOf(core, map) : null;
        const split = records && records.length === rg.walks.length ? changeHeadline({ list: map.today.steps, records, rg, afterWalk: mark }) : null;
        const text = split ? (split.none ? split.text : `${split.lead}${split.text}.`)
          : `A change was marked after walk ${mark}. ${records ? 'No walk on one side of it can be compared yet.' : 'The map shows before and after.'}`;
        return { id: m.id, title, text, sentence: `${title}, ${rg.count} walks. ${text}` };
      }
      const lw = longestWalks(rg);
      const left = rg.walks.filter((w) => w.clockMoved).map((w) => w.n);
      const leftWords = left.length ? ` The phone's clock changed on walk ${left.join(' and ')}: left out.` : '';
      const text = lw ? `${lw.lead}${lw.text}.${leftWords}` : rg.usable ? `${NO_LONG_WAIT(true)}${leftWords}` : `The phone's clock changed on every walk, so no longest wait is named.`;
      return { id: m.id, title, text, sentence: `${title}, ${rg.count} walks. ${text}` };
    }
    if (map.walk?.clockMoved) return { id: m.id, title, text: CLOCK_MOVED, clockMoved: true, sentence: `${title}: ${CLOCK_MOVED}.` };
    // The Result's own headline words: the same pick, the same tie rule and the same rounding (#329).
    const lw = longestOneWalk(oneWalkTop(stepsInSeconds(map.today.steps)));
    const text = lw ? `${lw.lead === 'Longest wait: ' ? 'longest wait ' : 'longest waits, tied: '}${lw.text}` : 'no wait of 30 seconds or more';
    return { id: m.id, title, text, sentence: `${title}: ${text}` };
  } catch { return null; }
}


// Numbers older than this read as old, in words (ospeli/ospeli#183 item 2). An example setting,
// not a standard: the screen says so wherever it shows it.
export const STALE_MINUTES = 15;
// Reads Now's cards make with the same input while Now is first drawn: read once, shared (#427).
const SHARED_READS = ['ospeli_clinics_queue'];
const hhmm = (iso) => siteHHMM(iso); // the site's clock, not the phone's zone (#370)
const asOfWords = (iso) => (iso ? `As of ${hhmm(iso)}` : 'Time not known');
// A count may carry its own unit where the stage has none (Outpatients Leave at the counter, #409).
const unitWord = (s, n, c) => { const u = c?.unit || s.unit; return u ? (n === 1 ? u : `${u}s`) : ''; };

// notHere: the pages the loaded example does not use (registry.js NOT_AT_EXAMPLE); a stage's page list leaves them out.
function flowStrip(dept, flow, notHere = {}) {
  const pick = h('div', { class: 'flow-pick', 'data-test': 'flow-pick', hidden: true });
  const shown = dept.stages.filter((s) => !s.planned);
  const line = flowHeadline(dept, flow);
  const one = shown.length === 1; // a single tile carries its own longest wait
  // Now review fix 3: a single tile whose stages before it are planned (Emergency) still has its
  // wait in the headline, and the bar leads into the tile, as it does between two tiles on Wards.
  const led = one && !!flow.wait && flow.wait.between[1] === shown[0].id;
  const tiles = [];
  shown.forEach((s0, i) => {
    const kept = s0.pages.filter((p) => !notHere[p]);
    const s = kept.length < s0.pages.length ? { ...s0, pages: kept } : s0;
    const c = flow.counts[s.id];
    if (i > 0 || led) {
      const w = flow.wait && flow.wait.between[1] === s.id ? flow.wait : null;
      tiles.push(h('span', { class: `flow-conn${w ? ' is-wait' : ''}`, 'aria-hidden': 'true', 'data-test': w ? 'flow-wait-bar' : null }, w ? '›' : ''));
    }
    const opens = !s.pages.length ? 'This example does not use a page for it' : s.pages.length === 1 ? `Opens ${pageName(s.pages[0])}` : `Pages: ${s.pages.map(pageName).join(', ')}`;
    // The tile's name is its own text (no aria-label, so what is read is what is seen): the stage,
    // the number with its unit, then in hidden words what the number counts and where the tile goes.
    // Night 5 item 1: what the number counts is on the tile in words ("requests ready to collect").
    // A tile with its own words (s.tile) already says it; a tile named by its stage gets a short line.
    const show = c && c.show && !s.tile ? ` ${c.show}` : '';
    const body = [
      h('span', { class: 'flow-name' }, s.tile || s.name), ' ',
      h('b', { class: 'flow-n' }, c ? String(c.n) : '–'), ' ',
      h('span', { class: 'flow-what', 'data-test': 'flow-what' },
        h('span', { class: 'flow-unit', 'data-test': 'flow-unit' }, c ? (s.apart ? `${unitWord(s, c.n, c)}, last 24 h` : unitWord(s, c.n, c)) : 'not counted yet'), show),
      c && c.longest != null ? [' ', h('span', { class: 'flow-longest', 'data-test': 'flow-longest' }, `${c.oldest ? 'oldest' : 'longest'} ${fmtWait(c.longest)}`)] : null,
      c && c.also ? [' ', h('span', { class: 'flow-also', 'data-test': 'flow-also' }, c.also)] : null,
      h('span', { class: 'sr-only' }, `${c && c.words && c.words !== (s.tile ? s.tile.toLowerCase() : c.show) ? ` (${c.words})` : ''}. ${opens}.`),
    ];
    const cls = `flow-tile${c ? '' : ' is-none'}${s.apart ? ' is-apart' : ''}`;
    tiles.push(!s.pages.length ? h('div', { class: cls, 'data-stage': s.id }, body) : s.pages.length === 1
      ? h('a', { class: cls, href: `#/${s.pages[0]}`, 'data-stage': s.id }, body)
      : h('button', { type: 'button', class: cls, 'data-stage': s.id, 'aria-expanded': 'false', 'aria-controls': 'flow-pick',
        onclick: (e) => {
          const was = pick.dataset.stage === s.id && !pick.hidden;
          for (const b of e.currentTarget.parentNode.querySelectorAll('button.flow-tile')) b.setAttribute('aria-expanded', 'false');
          pick.hidden = was; pick.dataset.stage = s.id;
          if (!was) { e.currentTarget.setAttribute('aria-expanded', 'true'); pick.replaceChildren(h('p', { class: 'flow-pick-h' }, `${s.tile || s.name}: pages that serve it`), h('ul', {}, s.pages.map((p) => h('li', {}, h('a', { href: `#/${p}` }, pageName(p)))))); }
        } }, body));
  });
  pick.id = 'flow-pick';
  const note = keyNote(dept, flow);
  return h('section', { class: 'flow', 'aria-labelledby': 'flow-h', 'data-test': 'now-flow' },
    h('h2', { id: 'flow-h', class: 'sr-only' }, `${dept.name} flow now`),
    h('div', { class: `flow-strip${led ? ' is-led' : ''}`, 'data-test': 'flow-strip', 'data-n': shown.length }, tiles),
    line.text && (!one || led) ? h('p', { class: 'flow-wait', 'data-test': 'flow-wait' }, h('span', { class: 'flow-swatch', 'aria-hidden': 'true' }), h('span', { class: 'flow-arrow', 'aria-hidden': 'true' }, '→'),
      h('span', { class: 'flow-wait-text' }, line.text)) : null,
    line.none ? h('p', { class: 'flow-none', 'data-test': 'flow-none' }, line.none) : null,
    h('p', { class: 'flow-key', 'data-test': 'flow-key' },
      // When the numbers were true, what a tile name alone does not say, and what the strip leaves out.
      // Each tile carries its unit; its full words are in its accessible name.
      h('span', { class: 'flow-asof', 'data-test': 'flow-asof', 'data-asof': flow.asOf || '' }, asOfWords(flow.asOf)),
      [line.also, note, line.leftOut].filter(Boolean).map((t) => ` · ${t}`).join('')),
    h('p', { class: 'flow-stale', 'data-test': 'flow-stale', role: 'status', hidden: true }),
    pick,
  );
}

// The strip before the event log is in (first open on a cheap phone, swarm 4 Dec): every stage
// the strip shows, each saying it is still counting. Filled in when the log is in.
const COUNTING = 'Still counting';
function countingStrip(dept) {
  const shown = dept.stages.filter((s) => !s.planned);
  return h('section', { class: 'flow', 'aria-labelledby': 'flow-h', 'data-test': 'now-flow', 'data-counting': 'flow' },
    h('h2', { id: 'flow-h', class: 'sr-only' }, `${dept.name} flow now`),
    h('div', { class: 'flow-strip', 'data-test': 'flow-strip', 'data-n': shown.length }, shown.map((s, i) => [
      i > 0 ? h('span', { class: 'flow-conn', 'aria-hidden': 'true' }, '') : null,
      h('span', { class: 'flow-tile is-none', 'data-stage': s.id },
        h('span', { class: 'flow-name' }, s.tile || s.name), ' ',
        h('b', { class: 'flow-n', 'aria-hidden': 'true' }, '…'), ' ',
        h('span', { class: 'flow-what' }, h('span', { class: 'flow-unit', 'data-test': 'flow-unit' }, 'still counting')))])),
    h('p', { class: 'flow-key', 'data-test': 'flow-key', role: 'status' }, `${COUNTING}: the numbers fill in when the event log is read.`));
}

// One plain sentence where a tile's name could be misread (decision record, angles 4 and 10).
function keyNote(dept, flow) {
  const c = flow.counts;
  if (dept.id === 'wards' && c.stay && c.ready) return `${plural(c.stay.n + c.ready.n, 'occupied bed')}; ${c.ready.n} ${c.ready.n === 1 ? 'has' : 'have'} a discharge date.`;
  if (dept.id === 'whole-hospital' && c.stay) return 'Occupied: every occupied bed, with or without a discharge date.';
  if (dept.id === 'laboratory' && c.done) return 'Released: in the last 24 h, not open work.';
  return '';
}

// The agents' card: proposals waiting for this role (issue #52), in the department's flow order.
function decisionsCard(dept, waiting, asOf, proposalWords) {
  const stageAt = (id) => { const i = dept ? dept.stages.findIndex((s) => s.pages.includes(id)) : -1; return i < 0 ? Infinity : i; };
  const pages = [...waiting.pages].sort((a, b) => stageAt(a.id) - stageAt(b.id));
  return h('section', { class: 'card decisions', 'data-test': 'decisions-waiting', 'aria-labelledby': 'dec-h' },
    h('h2', { id: 'dec-h' }, `Waiting for your decision (${waiting.total})`),
    h('p', { class: 'meta' }, 'An agent suggested these. Nothing changes until a person accepts or declines.'),
    h('ul', { class: 'decision-list' }, pages.map((x) => h('li', {},
      stageAt(x.id) < Infinity ? h('span', { class: 'needs-where', 'data-test': 'needs-where' }, stageWhere(dept.stages[stageAt(x.id)])) : null,
      h('a', { href: x.href }, `${moduleById(x.id).name}${x.screenName ? `, ${x.screenName}` : ''}: ${proposalWords(x.count)}`)))),
    h('p', { class: 'needs-asof', 'data-test': 'needs-asof', 'data-asof': asOf }, asOfWords(asOf)));
}

export async function render(el, ctx) {
  // The shift handover (pilot pack P12, #342) is Now's own second screen, #/home/handover; its code
  // loads only when it is opened, so Now's first open carries none of it.
  if (ctx.rest?.[0] === 'handover') return (await import('./handover-view.js')).renderHandover(el, ctx);
  const role = roleById(ctx.role);
  const dept = departmentById(ctx.department);
  // The department's pages first, then the role's own; each page once, built pages only.
  const builtPages = (ids) => ids.map(moduleById).filter((m) => m && m.load);
  // An example of another kind (Example Polyclinic): pages it does not use, and device counts of what
  // it does not have, are left out (Critic review of #271, problem 3).
  const shape = await siteShape(ctx.core); // an example, or a clinic's own setup shaped like one (P23)
  const notHere = notHereAt(shape, ctx.pilot === true); // and the pages outside the pilot release (registry.js PILOT_MODULES)
  // Pilot pack P15: a job with a short menu at this example site sees that menu here (role-home.js).
  const roleHome = (await readRoleHome(ctx)).home;
  const mine = roleHome ? builtPages(roleHome.menu) : (dept ? [...new Set([...builtPages(dept.pinned), ...builtPages(ROLE_MODULES[ctx.role] || [])])] : shortcutsFor(ctx.role)).filter((m) => !notHere[m.id]);
  // KPIs this role owns first, then the rest.
  const kpiIds = [...KPIS.filter((k) => k.owner === ctx.role), ...KPIS.filter((k) => k.owner !== ctx.role)].map((k) => k.id);
  const synthetic = (await ctx.core.getMeta('synthetic', null)) === true;
  // "On this device" counts what the department has (#166: Imaging counts its scanners, not wards).
  const counted = deviceCounts(dept).filter((c) => !(notHere.beds && (c.type === 'ward' || c.type === 'bed')));
  // Before the event log is in, nothing here reads it: what needs it says it is still counting and
  // is drawn again, from the whole log, as soon as it is in (Core.beginHistory).
  const counting = !ctx.core.historyComplete;
  // With no map made from a walk on this device (the stored maps ospeli_maps_list reads), there is no
  // line to work out: "No walk yet" is drawn without loading the commands (first open, swarm 4 Dec).
  const [beds, sites, eventCount, auditCount, maps, ...ownCounts] = await Promise.all([
    ctx.core.listEntities('bed'), ctx.core.listEntities('site'), counting ? null : ctx.core.eventCount(), ctx.core.db.count('audit'),
    ctx.core.getMeta('process-maps', null),
    ...counted.map(async (c) => (await ctx.core.listEntities(c.type)).filter((e) => !c.place || e.parentId === c.place).length),
  ]);
  const anyWalk = (maps?.maps || []).some((m) => m.walk);
  const keys = dept ? keyNumbersFor(dept) : { own: true, heading: 'Key numbers', words: null };
  // The key numbers are worked out only where they are shown (#427).
  const keysBox = h('div', {}, counting ? kpiTilesCounting(kpiIds) : beds.length && keys ? kpiTiles(kpiIds, await kpiContext(ctx.core)) : null);
  const auditBox = h('b', { 'data-test': 'audit-entries' }, auditCount);
  const eventsBox = h('b', { 'data-test': 'events-logged', ...(counting ? { 'data-counting': 'events' } : {}) }, counting ? '…' : eventCount);
  const nowIso = () => (typeof ctx.core.now === 'function' ? ctx.core.now() : new Date().toISOString());

  // On a phone the role's shortcuts come first, so the day's first tap is on the first screen
  // (issue #10); wider screens keep Key numbers first.
  const phone = window.matchMedia('(max-width: 640px)').matches;
  // Numbers that are not the department's own never lead the page: they come after its pages.
  const keysFirst = !phone && !!beds.length && !!keys?.own;
  const keyNumbers = beds.length && keys ? h('section', { class: 'section', style: keysFirst ? 'margin-top:0' : null, 'aria-labelledby': 'kpi-h', 'data-test': 'now-keys' },
    h('h2', { id: 'kpi-h' }, keys.heading),
    keys.words ? h('p', { class: 'kpi-whose', 'data-test': 'kpi-whose' }, keys.words) : null,
    h('p', { class: 'meta', 'data-test': 'kpi-period' }, keyNumbersPeriod(kpiIds)),
    keysBox) : null;
  const shortcuts = [
    h('h2', { class: 'section', style: !keysFirst ? 'margin-top:0' : null }, 'Your pages'),
    h('div', { class: 'grid', 'data-test': 'role-shortcuts' }, mine.map((m) => card(m, dept))),
  ];

  // "Needs you, in flow order" (#183 item 5): the agents' card (issue #52: one tap to where it is
  // decided) takes its place along the flow with the work cards; it is never pinned first. With
  // nothing waiting, or agents off, there is no card and the other cards keep their order.
  const needsBox = h('div', {});
  const stripBox = h('div', {});
  // "Your actions" (#385): the actions this role owns, on its own Now, read once the log is in.
  // Loaded here, not with the page (first open).
  const myBox = h('div', {});
  const drawMine = async () => {
    const { myActionsSection } = await import('./my-actions.js');
    setKids(myBox, await myActionsSection(ctx, drawMine).catch(() => null));
  };
  let drawing = 0;
  const drawNeeds = async () => {
    const mineNow = ++drawing;
    if (!ctx.core.historyComplete) { setKids(needsBox, h('p', { class: 'meta', 'data-test': 'needs-counting', 'data-counting': 'needs', role: 'status' }, `${COUNTING}: what needs you shows when the event log is read.`)); return; }
    await drawMine();
    // Loaded here, not with the page: it loads the commands (first open on a cheap phone, swarm 4 Dec).
    const { waitingDecisions, proposalWords } = await import('./proposals.js');
    const [waiting, list] = await Promise.all([waitingDecisions(ctx), dept ? needsYou(ctx.run, dept, ctx.role) : []]);
    if (mineNow !== drawing) return; // a newer draw has started
    const asOf = nowIso();
    const decisions = waiting.total ? decisionsCard(dept, waiting, asOf, proposalWords) : null;
    if (!dept) { setKids(needsBox, decisions); return; }
    const order = orderNeeds(dept, list, waiting.total ? waiting : { pages: [] });
    setKids(needsBox, order.length
      ? h('ol', { class: 'needs-list', 'data-test': 'needs-list' }, order.map((it) => (it.decisions ? h('li', { class: 'needs-decisions' }, decisions)
        : h('li', {}, h('a', { class: 'card needs-card', href: it.href, 'data-stage': it.stage?.id || 'other', 'data-page': it.page },
          h('span', { class: 'needs-where', 'data-test': 'needs-where' }, `${stageWhere(it.stage)} · ${pageName(it.page)}`),
          h('span', { class: 'needs-chips' }, it.chips.map((t) => h('span', { class: 'chip-word' }, t))),
          h('span', { class: 'needs-asof', 'data-test': 'needs-asof', 'data-asof': it.asOf || '' }, asOfWords(it.asOf)))))))
      : h('p', { class: 'meta', 'data-test': 'needs-none' }, `Nothing ${myBox.childElementCount ? 'else ' : ''}needs you right now. Proposals, work orders, equipment and journeys for your department show here.`));
    showAge();
  };
  // Read once, share (ospeli/ospeli#427): the strip and Both sites now read the same clinic day; while
  // Now is first drawn they share one read of it. Any change to the data, and the end of the first
  // draw, end the sharing, so a card drawn again later reads afresh.
  let sharing = true;
  const shared = new Map();
  const offShare = ctx.core.onChange(() => shared.clear());
  const stopSharing = () => { if (!sharing) return; sharing = false; shared.clear(); if (typeof offShare === 'function') offShare(); };
  const run = (name, input) => {
    if (!sharing || !SHARED_READS.includes(name)) return ctx.run(name, input);
    const key = `${name} ${JSON.stringify(input ?? {})}`;
    if (!shared.has(key)) shared.set(key, Promise.resolve().then(() => ctx.run(name, input)));
    return shared.get(key);
  };
  const drawStrip = async () => { if (dept) setKids(stripBox, ctx.core.historyComplete ? flowStrip(dept, await flowCounts(run, dept, { counter: !notHere.pharmacy && await counterHere(ctx.core) }), notHere) : countingStrip(dept)); };

  // Age, in words (#183 item 2): each "As of" says how old it is once it is past STALE_MINUTES,
  // and the strip says so plainly, with one tap to read the numbers again. A device that works
  // through a site server and has lost the connection says that instead.
  const readAgain = h('button', { type: 'button', class: 'btn flow-again', 'data-test': 'flow-again',
    onclick: async (e) => { e.currentTarget.disabled = true; await Promise.all([drawStrip(), drawNeeds()]); showAge(); } }, 'Read again');
  const showAge = () => {
    const now = Date.parse(nowIso());
    // The shell moves the page's children out of `el` into <main>, so look in this page's own boxes.
    for (const n of [stripBox, needsBox].flatMap((b) => [...b.querySelectorAll('[data-asof]')])) {
      const at = n.dataset.asof;
      if (!at) continue;
      const age = Math.max(0, Math.floor((now - Date.parse(at)) / 60000));
      n.textContent = age > STALE_MINUTES ? `${asOfWords(at)}, ${fmtWait(age)} old` : asOfWords(at);
      n.classList.toggle('is-old', age > STALE_MINUTES);
    }
    const stale = stripBox.querySelector('[data-test="flow-stale"]');
    if (!stale) return;
    const at = stripBox.querySelector('[data-test="flow-asof"]')?.dataset.asof;
    const age = at ? Math.max(0, Math.floor((now - Date.parse(at)) / 60000)) : 0;
    const cut = document.documentElement.dataset.site === 'offline';
    const words = cut ? `Not connected${ctx.site?.lastAt ? ` since ${hhmm(ctx.site.lastAt)}` : ''}. These numbers may be out of date.`
      : age > STALE_MINUTES ? `These numbers are ${fmtWait(age)} old. Old after ${STALE_MINUTES} min (example setting, not a standard).` : '';
    stale.hidden = !words;
    readAgain.disabled = false;
    stale.replaceChildren(...(words ? [h('span', {}, words), cut ? null : readAgain].filter(Boolean) : []));
  };
  // Both sites now (#344): its own card and file. It is drawn from the event log, so it says it is
  // still counting until it is first drawn from the whole log, and a Now drawn before the log came in
  // waits for it before "ready" (first open, same numbers).
  const sitesBox = h('div', { 'data-test': 'sites-now-box', 'data-counting': 'sites' });
  let stopSites = null;
  let gone = false;
  // Heading and strip first (ospeli/ospeli#427): the cards below the strip (Your actions, Needs you,
  // Both sites now, the last backup and the walk line) fill in once Now is on screen, as on a first
  // open, so a later visit to Now is not held up by them. Every card still appears, with the same words.
  let startLater;
  const later = new Promise((resolve) => { startLater = resolve; });
  // Before the log is in, the card is mounted at once, as before: it draws nothing until the log is
  // in, and it must hear every change to the log from then on.
  const sitesDrawn = (counting ? Promise.resolve() : later).then(() => (gone ? null : import('./sites-now.js')))
    .then((m) => { if (!m || gone) return null; stopSites = m.mountSitesNow(sitesBox, { ...ctx, run }); return stopSites.drawn; })
    .catch(() => {})
    .finally(() => { delete sitesBox.dataset.counting; });
  const backupWanted = !ctx.site && BACKUP_ON_NOW.includes(ctx.role);
  // #399 r5: any role's phone with its own set-up shows it too. Since the panel call of 16 Dec 2026 it is
  // the backup reminder: on from the end of own set-up (not only once the phone holds walks or taps),
  // until it is switched off on the Data page.
  const ownBackup = () => (ctx.site ? null : readReminder(ctx.core).then((r) => (r.on ? backupLine(ctx) : null)).catch(() => null));
  await Promise.all([drawStrip(), counting ? drawNeeds() : null])
    .catch((err) => { gone = true; stopSharing(); throw err; });
  // #415: AI helpers turned on or off, by which role and when, whichever phone of the site did it.
  const aiBox = h('div', { 'data-test': 'now-ai-change-box' });
  readAiChange(ctx.core).then((x) => { if (x && !gone) aiBox.replaceChildren(h('p', { class: 'now-ai-change', 'data-test': 'now-ai-change' }, aiChangeWords(x))); }).catch(() => {});
  const off = ctx.core.onChange(({ kind }) => { if (kind === 'proposals' || kind === 'reset') drawNeeds(); });
  const tick = setInterval(showAge, 60000);

  const needs = dept ? h('section', { class: 'section needs', 'aria-labelledby': 'needs-h', 'data-test': 'now-needs' },
    h('h2', { id: 'needs-h' }, 'Needs you, in flow order'), needsBox) : needsBox;
  // One tap to the shift handover (pilot pack P12, #342): open items, long waits, actions due and
  // what changed since the last handover. Nothing is recorded until a person taps there.
  const handover = h('section', { class: 'section now-handover', 'data-test': 'now-handover' },
    h('a', { class: 'btn btn-ghost', href: '#/home/handover', 'data-test': 'now-handover-open' }, 'Shift handover'),
    h('span', { class: 'meta' }, 'Open items, long waits, actions due, and what changed since the last handover.'),
    aiBox);
  // A department with no module of its own yet (walksFirst) sees "From your walks" first, and with
  // no walk yet, the one thing it can do now: walk a visit.
  const first = walksFirst(dept);
  const walksOf = (walkLine) => (walkLine || first ? h('section', { class: `section${first ? ' now-walks-first' : ''}`, 'aria-labelledby': 'walks-h', 'data-test': 'now-walks' },
    h('h2', { id: 'walks-h' }, 'From your walks'),
    walkLine
      ? h('div', { class: 'card now-walk' }, h('p', { 'data-test': 'now-walk-line' }, walkLine.sentence),
        h('a', { href: `#/process/${walkLine.id}`, class: 'now-walk-link', 'data-test': 'now-walk-map' }, 'See map'))
      : h('div', { class: 'card now-walk' }, h('p', { 'data-test': 'now-walk-none' }, 'No walk yet. Follow one patient\'s visit and tap as each step starts; the longest wait shows here.'),
        h('a', { href: '#/process/walk', class: 'btn now-walk-start', 'data-test': 'now-walk-start' }, 'Walk a visit now'))) : null);
  // With no walk on this device the section is drawn now; with one, its line fills in where it goes.
  // Until a card is filled in, its place says so (data-counting), as on a first open.
  const walksSpot = h('div', { 'data-counting': 'walks' });
  const walks = anyWalk ? walksSpot : walksOf(null);
  // #457: the "still open from an earlier clinic day" line has its own place under the heading, so the
  // lead sees it on the first screen after the Friday combine (it sat under the flow tiles and Both sites
  // now, about 1,150 px down at 390x844). Empty, and takes no room, until there is a line to show.
  const stillSpot = h('div', { class: 'now-still-open-spot', 'data-test': 'now-still-open-spot' });
  if (!counting) needsBox.dataset.counting = 'needs';
  if (backupWanted) handover.dataset.counting = 'backup';
  const cardsDrawn = later.then(async () => {
    if (gone) return;
    const [walkLine, , , backup, still] = await Promise.all([anyWalk ? latestWalk(run, ctx.core) : null, counting ? null : drawNeeds(),
      counting ? null : sitesDrawn, backupWanted ? backupLine(ctx).catch(() => null) : ownBackup(),
      notHere.clinics ? null : stillOpen(ctx, { past: true }).catch(() => null)]);
    if (gone) return;
    if (anyWalk) { const w = walksOf(walkLine); if (w) walksSpot.replaceWith(w); }
    if (still) stillSpot.append(stillOpenLine(still));
    if (backup) handover.append(backup);
    showAge();
  }).catch(() => {}).finally(() => {
    walksSpot.remove(); delete needsBox.dataset.counting; delete handover.dataset.counting;
    if (counting) sitesDrawn.finally(stopSharing); else stopSharing();
  });
  // Once the screen has been painted (the shell swaps this page in when render returns).
  requestAnimationFrame(() => setTimeout(startLater, 0));
  ctx.setCounted?.(cardsDrawn);

  // Element.append would print a null child as the word "null" (issue #7), so drop them.
  el.append(...[
    h('div', { class: 'page-head' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Now'),
        h('h1', {}, dept ? dept.name : 'Choose your department'),
        h('p', { 'data-test': 'now-role' }, `${role.name}. Your role is under Me; every page is under Journey.`))),
    stillSpot,
    myBox,
    first ? walks : null,
    dept ? stripBox : null,
    // Both sites now (#374): straight after the role's first job (the strip and "Needs you"), so a
    // manager of two sites sees both on the first screen or near it. Nothing at a one-site device.
    // A hospital with beds keeps it after the pages, as before: there the role's pages are its first
    // job, and three quiet sites would push the bed board off the first screen (#112 adoption check).
    needs,
    beds.length ? null : sitesBox,
    handover,
    first ? null : walks,
    ...(keysFirst ? [keyNumbers, ...shortcuts] : [...shortcuts, keyNumbers]),
    beds.length ? sitesBox : null,
    h('section', { class: 'section', 'aria-labelledby': 'dev-h' },
      h('h2', { id: 'dev-h' }, 'On this device'),
      h('div', { class: 'stats' },
        ...counted.map((c, i) => h('div', { class: 'stat' }, h('b', {}, ownCounts[i]), h('span', {}, c.label))),
        h('div', { class: 'stat' }, eventsBox, h('span', {}, counting ? 'Events logged (still counting)' : 'Events logged')),
        h('div', { class: 'stat' }, auditBox, h('span', {}, 'Audit entries'))),
      beds.length || sites.length ? null : h('div', { class: 'card notice section' },
        h('p', {}, 'No hospital is loaded on this device.'),
        h('button', { class: 'btn', type: 'button', onclick: async (ev) => {
          ev.target.disabled = true;
          ev.target.textContent = 'Loading…';
          const { loadSyntheticHospital } = await import('../core/generator.js');
          await loadSyntheticHospital(ctx.core, { end: currentHour() });
          ctx.toast('Example General Hospital loaded');
          location.reload();
        } }, 'Load Example General Hospital'))),
    synthetic ? h('p', { class: 'meta now-foot', 'data-test': 'now-foot' }, 'Made-up data · no real patients or sites') : null,
  ].filter(Boolean));
  showAge();
  // The event log came in after this page was drawn: draw what needed it, from the whole log.
  let offHistory = null;
  let fill = () => {};
  let left = false;
  if (counting) {
    const filled = new Promise((resolve) => { fill = resolve; });
    ctx.setCounted?.(Promise.all([filled, cardsDrawn]));
    // The trail entries that come with the example hospital's events are written after them:
    // count the trail again once the whole first-visit setup is done (#303).
    if (ctx.historyDone) {
      ctx.setTrailCounted?.(ctx.historyDone.then(async () => {
        const n = await ctx.core.db.count('audit');
        if (!left) auditBox.textContent = String(n);
        // Both sites now says whose taps it holds from the example setup's own note, stored once the
        // setup is done: drawn again then, so a ready Now reads as Now drawn again (#427).
        if (!left) await sitesDrawn.then(() => stopSites?.redraw?.());
      }));
    }
    let done = false;
    const fillIn = async () => {
      if (done) return;
      done = true;
      offHistory?.(); offHistory = null;
      try {
        const [n, kctx] = await Promise.all([ctx.core.eventCount(), beds.length && keys ? kpiContext(ctx.core) : null]);
        if (kctx) setKids(keysBox, kpiTiles(kpiIds, kctx));
        eventsBox.textContent = String(n); delete eventsBox.dataset.counting;
        eventsBox.nextSibling.textContent = 'Events logged';
        await Promise.all([drawStrip(), drawNeeds(), sitesDrawn]);
        showAge();
      } finally { fill(); }
    };
    offHistory = ctx.core.onChange(({ kind }) => { if (kind === 'history') fillIn(); });
    // The log may have come in while this page was being drawn.
    if (ctx.core.historyComplete) fillIn();
  }
  // A page left before the log came in is done with: nobody waits for it.
  return () => { left = true; gone = true; stopSharing(); stopSites?.(); clearInterval(tick); if (typeof off === 'function') off(); offHistory?.(); fill(); };
}
