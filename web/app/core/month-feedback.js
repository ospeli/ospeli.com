// How patients felt in a month (ospeli/ospeli#408): counts of complaints, concerns, compliments and
// feedback cards (good or very good of all), per site and for all sites, for the one-page monthly
// report (P19, modules/monthly-report.js) and the owner's CSV (P24, core/owner-export.js).
// The same reads as the Feedback page: the module's own records (deriveRecords) counted by the date
// each was received, in site time, by its themes board (themesBoard), so the figures equal
// ospeli_experience_themes_get and ospeli_experience_queue_list for the same month. A record's site is
// found from its service by walking up parentId. Counts for the service only: no person, role, record
// id or typed note leaves this function. Pure: no clock, no storage, no screen.
import { deriveRecords, themesBoard } from '../modules/feedback/logic.js';
import { monthBounds } from './month-report-actions.js';

export const FEEDBACK_NO_SITE = 'no-site';
const KEYS = ['complaints', 'concerns', 'compliments', 'cards', 'cardsGood'];
const pick = (t) => Object.fromEntries(KEYS.map((k) => [k, t[k] || 0]));

// events: the event log; month: 'YYYY-MM'; entities: places and sites; offsetMinutes: the site clock.
// Returns { month, records, sites: [{ id, name, records, complaints, concerns, compliments, cards,
// cardsGood }] (every site, in the record's order, then one for no site if any), all: { ...same } }.
export function monthFeedback(events, { month, entities = [], offsetMinutes = 0 } = {}) {
  const b = monthBounds(month, offsetMinutes);
  if (!b) throw new Error('month is YYYY-MM, for example 2026-11');
  const byId = new Map(entities.map((e) => [e.id, e]));
  const siteOf = (id) => { let e = id ? byId.get(id) : null; let n = 0; while (e && e.type !== 'site' && n++ < 20) e = byId.get(e.parentId); return e?.type === 'site' ? e.id : FEEDBACK_NO_SITE; };
  const records = [...deriveRecords(events || [], { offsetMinutes }).values()];
  const period = { since: b.from, until: b.to, offsetMinutes };
  const count = (list) => { const t = themesBoard(list, period); return { records: t.records, ...pick(t.totals) }; };
  const groups = new Map();
  for (const r of records) { const k = siteOf(r.serviceId); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const sites = entities.filter((e) => e.type === 'site').map((s) => ({ id: s.id, name: s.name, ...count(groups.get(s.id) || []) }));
  const loose = count(groups.get(FEEDBACK_NO_SITE) || []);
  if (loose.records) sites.push({ id: FEEDBACK_NO_SITE, name: 'No site', ...loose });
  return { month: b.month, sites, all: count(records) };
}
