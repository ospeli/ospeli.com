// Export for the owner (pilot pack P24, ospeli/ospeli#361): one month of walks, clinic measures and
// actions as one CSV file, made on the device and kept on it. Nothing is sent.
//
// One table, so any spreadsheet opens it as it is: Part, Site, What, Date, Measure, Value, Unit, In
// words. Value is the figure a spreadsheet adds up (times in whole seconds); In words says it as the
// screens do (times across visits in whole minutes, core/durations.js minWords).
//   Clinic measures  the P18 figures (core/clinic-measures.js, the one calculation the Clinic day
//                    screen and the monthly report read), one row per measure for each site and for
//                    both sites together, for clinic sessions planned in the month.
//   Walk             each walk started in the month: start to finish, waiting, hands-on (steps after
//                    the visit are in no figure, as on the Result tab), and whether its times can be used.
//   Action           each action live in the month: raised before its end and not closed before its
//                    start. Its status, owner role, due date, and whether it worked.
// Patients only as counts, never a code. Owners and actors only as roles, never a person: a typed
// action title that may hold a person's name is held back. No AI: plain arithmetic on the record.
// The month runs midnight to midnight in the site's own time. Pure functions; no clock.
import { clinicMeasures, NOT_ENOUGH_DATA, NO_SITE } from './clinic-measures.js';
import { minWords } from './durations.js';
import { deriveActions, ACTION_STATES, CHECK_RESULTS, localDate } from './actions.js';
import { walkRecords } from './walk.js';
import { personNameIn } from './processmap.js';
import { currentWords, roleById } from './model.js';

export const OWNER_CSV_HEAD = ['Part', 'Site', 'What', 'Date', 'Measure', 'Value', 'Unit', 'In words'];
export const MEASURE_ROWS = [
  { field: 'waitToBeSeenMedianSec', measure: 'Wait to be seen, median', unit: 'seconds' },
  { field: 'seen', measure: 'Patients in the median', unit: 'patients' },
  { field: 'noTimes', measure: 'Seen, no times', unit: 'patients' },
  { field: 'missed', measure: 'Missed appointments', unit: 'appointments' },
  { field: 'leftUnseen', measure: 'Left before being seen', unit: 'patients' },
  { field: 'lateStarts', measure: 'Late clinic starts', unit: 'sessions' },
  { field: 'lateStartsMaybe', measure: 'Late starts not sure', unit: 'sessions' },
  { field: 'sessions', measure: 'Clinic sessions with a first call', unit: 'sessions' },
];
export const HELD_BACK = 'title held back: it may name a person. Read it in Ospeli.';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MIN = 60e3;

// Every cell quoted; a cell a spreadsheet would run as a formula gets a ' in front (as the walk CSV).
const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[\s 　﻿]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

const nextMonth = (month) => { const [y, m] = month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const prevMonth = (month) => { const [y, m] = month.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
export const monthWords = (month) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

// The month 'YYYY-MM' as [from, to) in ms, midnight to midnight in site time.
export function monthPeriod(month, offsetMinutes = 0) {
  return { from: Date.parse(`${month}-01T00:00:00.000Z`) - offsetMinutes * MIN, to: Date.parse(`${nextMonth(month)}-01T00:00:00.000Z`) - offsetMinutes * MIN };
}
// This month at the site (so far) and the n - 1 before it, newest first.
export function monthsToOffer(nowIso, offsetMinutes = 0, n = 3) {
  const out = []; let month = localDate(nowIso, offsetMinutes).slice(0, 7);
  for (let i = 0; i < n; i++, month = prevMonth(month)) out.push({ month, words: `${monthWords(month)}${i ? '' : ' (so far)'}` });
  return out;
}
export const ownerExportFileName = (month) => `ospeli-month-${month}.csv`;

// The rows, header first. events: the event log; entities: places and sites; maps: the process maps
// on this device; month: 'YYYY-MM'; catalogue: the clinics' slot catalogue (as the Clinic day uses).
export function ownerExportRows({ events = [], entities = [], maps = [], month, offsetMinutes = null, catalogue = null, madeAt = null }) {
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const { from, to } = monthPeriod(month, offset);
  const inMonth = (iso) => { const t = Date.parse(iso); return t >= from && t < to; };
  const day = (iso) => localDate(iso, offset);
  const rows = [OWNER_CSV_HEAD];
  const add = (part, site, what, date, measure, value, unit, words) => rows.push([part, site, what, date, measure, value, unit, words]);

  const lastDay = localDate(new Date(to - 1).toISOString(), offset);
  add('About', '', 'Ospeli export for the owner', month, 'Month', month, '', `${monthWords(month)}: 1 to ${Number(lastDay.slice(8))} ${MONTHS[Number(month.slice(5)) - 1]}, site time`);
  if (madeAt) add('About', '', 'Ospeli export for the owner', day(madeAt), 'Made', madeAt, '', 'Made on this device. Nothing was sent.');
  add('About', '', 'Wait to be seen', month, 'How it is counted', '', '', 'From arriving to first being called in, the same as on a walk; not from the booked time.');

  // Clinic measures: the P18 figures for the month.
  const sites = entities.filter((e) => e.type === 'site');
  const m = clinicMeasures(events, { from, to, entities, offsetMinutes: offset, ...(catalogue ? { catalogue } : {}) });
  const cols = [...sites.map((s) => [currentWords(s.name), m.bySite[s.id] || clinicMeasures([], {}).both]),
    ...(m.bySite[NO_SITE] ? [['No site', m.bySite[NO_SITE]]] : []),
    ...(sites.length > 1 || m.bySite[NO_SITE] ? [[sites.length === 2 && !m.bySite[NO_SITE] ? 'Both sites' : 'All sites', m.both]] : [])];
  for (const [site, x] of cols) {
    for (const { field, measure, unit } of MEASURE_ROWS) {
      const v = x[field];
      const words = field === 'waitToBeSeenMedianSec' ? (v == null ? NOT_ENOUGH_DATA : minWords(v)) : String(v);
      add('Clinic measures', site, 'Month', month, measure, v ?? '', unit, words);
    }
  }

  // Walks started in the month, numbered as on their map.
  for (const map of maps || []) {
    walkRecords(map).forEach((r, i) => {
      if (!r?.startedAt || !inMonth(r.startedAt)) return;
      const steps = (r.steps || []).filter((s) => !s.afterVisit);
      const what = `${currentWords(map.title) || 'Walk'}, walk ${i + 1}`;
      const sec = (n) => Math.max(0, Math.round(n || 0));
      const span = r.finishedAt ? sec((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000) : '';
      const wait = sec(steps.reduce((n, s) => n + (s.waitSec || 0), 0));
      const work = sec(steps.reduce((n, s) => n + (s.workSec || 0), 0));
      const date = day(r.startedAt);
      add('Walk', '', what, date, 'Start to finish', span, 'seconds', span === '' ? 'not finished' : minWords(span));
      add('Walk', '', what, date, 'Waiting', wait, 'seconds', minWords(wait));
      add('Walk', '', what, date, 'Hands-on', work, 'seconds', minWords(work));
      add('Walk', '', what, date, 'Walk usable', r.clockMoved ? 'clock moved back' : r.stoppedEarly ? 'stopped early' : 'yes', '', '');
    });
  }

  // Actions live in the month.
  const byId = new Map(entities.map((e) => [e.id, e]));
  const siteOf = (id) => { let e = id ? byId.get(id) : null; let n = 0; while (e && e.type !== 'site' && n++ < 20) e = byId.get(e.parentId); return e?.type === 'site' ? currentWords(e.name) : ''; };
  const role = (id) => roleById(id)?.name || id || 'not set';
  for (const a of deriveActions(events).all) {
    const closed = a.doneAt || a.droppedAt;
    if (!(Date.parse(a.createdAt) < to) || (closed && Date.parse(closed) < from)) continue;
    const title = personNameIn(a.title) ? HELD_BACK : a.title;
    const words = [`Owner: ${role(a.ownerRole)}.`, a.dueDate ? `Due ${a.dueDate}.` : null, a.doneAt ? `Done ${day(a.doneAt)}.` : null,
      a.droppedAt ? `Dropped ${day(a.droppedAt)}: ${a.dropReason}.` : null, a.checkResult ? `Did it work: ${CHECK_RESULTS[a.checkResult]}.` : null].filter(Boolean).join(' ');
    add('Action', siteOf(a.placeId), `${a.id}: ${title}`, day(a.createdAt), 'Status', ACTION_STATES[a.status]?.name || a.status, '', words);
  }
  return rows;
}

// The file: UTF-8 with a byte order mark (so a spreadsheet reads it as UTF-8), every cell quoted, CRLF.
export function ownerExportCsv(opts) {
  return `﻿${ownerExportRows(opts).map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
