// Pilot pack P21 (ospeli/ospeli#358): what a month of Example Polyclinic example data holds, read
// from the stored events alone, per site and per week (four weeks back from the data's end time).
// Shared by tests/unit/polyclinic-month-358.test.mjs (several end dates, in Node) and
// tests/e2e/polyclinic-month-358.test.mjs (a fresh install in a browser). Synthetic data only.
import { deriveSlots, LEFT_REASON } from '../web/app/core/slots.js';
import { MODULE_PACKS } from '../web/app/core/modules.js';
import { ON_TIME_MINUTES } from '../web/app/modules/clinics/logic.js';

const MIN = 60e3;
const WEEK = 7 * 864e5;
export const SITES = { 'dept-central-consulting': 'Central', 'dept-riverside-consulting': 'Riverside' };

// events: the stored log; endIso: the generator's end time; offsetMinutes: the site's fixed offset.
// Returns { weeks: { Central: [w1..w4], Riverside: [...] } with { arrived, seen, left, missed, lateStarts },
//   early: { before, after } share of arrivals more than 30 min before the booked time, actions, complaints }.
export function monthFacts(events, endIso, offsetMinutes) {
  const end = Date.parse(endIso);
  const d = deriveSlots(events, { packs: MODULE_PACKS, offsetMinutes });
  const weekOf = (t) => 4 - Math.floor((end - t) / WEEK); // 1..4 inside the month
  const blank = () => [1, 2, 3, 4].map(() => ({ arrived: 0, seen: 0, left: 0, missed: 0, lateStarts: 0 }));
  const weeks = Object.fromEntries(Object.values(SITES).map((s) => [s, blank()]));
  const early = { before: [0, 0], after: [0, 0] };
  const firstCall = new Map();
  for (const a of d.appointments.values()) {
    const s = d.sessions.get(a.sessionId);
    const site = SITES[s?.placeId];
    if (!site) continue;
    if (a.calledAt) firstCall.set(s.id, Math.min(firstCall.get(s.id) ?? Infinity, Date.parse(a.calledAt)));
    const w = weekOf(s.startMs); // the week the clinic was in
    if (w < 1 || w > 4) continue;
    const row = weeks[site][w - 1];
    if (a.arrivedAt) {
      row.arrived += 1;
      const booked = Date.parse(`${s.date}T${a.slotTime}:00Z`) - offsetMinutes * MIN;
      const k = w >= 3 ? 'after' : 'before';
      early[k][1] += 1;
      if (booked - Date.parse(a.arrivedAt) > 30 * MIN) early[k][0] += 1;
    }
    if (a.finishedAt || a.noTimes) row.seen += 1;
    if (a.state === 'cancelled' && a.cancelReason === LEFT_REASON) row.left += 1;
    if (a.state === 'no-show') row.missed += 1;
  }
  for (const s of d.sessions.values()) {
    const site = SITES[s.placeId];
    const first = firstCall.get(s.id);
    if (!site || first == null || s.startMs > end) continue;
    const w = weekOf(s.startMs);
    if (w >= 1 && w <= 4 && first - s.startMs > ON_TIME_MINUTES * MIN) weeks[site][w - 1].lateStarts += 1;
  }
  const share = ([n, of]) => (of ? n / of : null);
  return {
    weeks,
    early: { before: share(early.before), after: share(early.after), afterCount: early.after[1] },
    actions: events.filter((e) => e.type === 'action.created').length,
    complaints: events.filter((e) => e.type === 'feedback.logged' && e.data?.kind === 'complaint').length,
  };
}
