// IT, digital and cyber (area D3): thirty days of synthetic history for the fictional Example General
// Hospital. Generic patterns only, entirely fictional: no real place, person, employer or figure.
//
// - IT problem reports (tasks of the shared task object, team it-desk), mostly in the day and on
//   weekdays: what is wrong, where, how urgent for work. The desk picks each up, now and then hands one
//   back ("Called to an urgent job") and picks it up again, and marks it fixed; a few are taken back by
//   the person who sent them. Everything asked for more than three hours before the end is closed by then.
// - At the end time, a short real queue: a printer that stops work, waiting; an app being worked on;
//   a login that can wait.
// - Security checks about weekly, all "no gaps found": a seed writes no action events, so a check with
//   gaps would have no follow-up; the lead records the next check and any follow-up on the phone.
//
// Uses only the module's own random stream `r` (never Math.random or the clock). Task ids continue after
// the highest task number already in the example hospital, so they never meet another module's.
import { MIN, HOUR, DAY } from '../../core/kit.js';
import { PROBLEMS, URGENCY } from './logic.js';

const ASKER = { 'dept-emergency': 'ae-nic', 'dept-imaging': 'radiographer', 'dept-laboratory': 'lab-reception', 'dept-outpatients': 'clinic-receptionist', 'dept-pharmacy': 'pharmacy-technician' };
// Reports an hour, by local hour (a working day: busy at the start of the day shift and after lunch).
const PER_HOUR = [0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.15, 0.35, 0.7, 0.6, 0.5, 0.45, 0.35, 0.45, 0.45, 0.35, 0.3, 0.2, 0.15, 0.1, 0.1, 0.08, 0.05, 0.05];

export function seedIt({ r, startMs, endMs, entities, events = [] }) {
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  const offset = (site?.utcOffsetMinutes ?? 0) * MIN;
  const localHour = (t) => Math.floor(((((t + offset) % DAY) + DAY) % DAY) / HOUR);
  const weekend = (t) => [0, 6].includes(new Date(t + offset).getUTCDay());
  const wards = entities.filter((e) => e.type === 'ward').map((e) => e.id);
  const depts = entities.filter((e) => e.type === 'department').map((e) => e.id);
  if (!wards.length) return [];
  const places = [...wards, ...depts];
  const asker = (place) => (wards.includes(place) ? 'ward-nurse' : ASKER[place] || 'receptionist');
  const minutes = (median, sigma, cap) => Math.min(cap, Math.max(1, Math.round(r.lognormal(median, sigma)))) * MIN;
  const kinds = PROBLEMS.map((p) => p.id);
  const weights = { 'it-login': 30, 'it-printer': 20, 'it-network': 8, 'it-device': 15, 'it-app': 22, 'it-suspicious': 5 };

  const jobs = [];
  for (let h = startMs; h < endMs - 3 * HOUR; h += HOUR) {
    const rate = PER_HOUR[localHour(h)] * (weekend(h) ? 0.4 : 1);
    const n = Math.floor(rate) + (r.chance(rate % 1) ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const kind = r.weighted(kinds.map((id) => [id, weights[id] ?? 10]));
      const place = r.chance(0.7) ? r.pick(wards) : r.pick(places);
      const detail = r.weighted([[URGENCY[0], 25], [URGENCY[1], 45], [URGENCY[2], 30]]);
      const front = detail === URGENCY[0] || PROBLEMS.find((p) => p.id === kind).urgent === true;
      const at = h + r.int(0, 59) * MIN;
      const cancelled = r.chance(0.04);
      const handBack = !cancelled && r.chance(0.06);
      const wait = front ? minutes(14, 0.6, 90) : minutes(40, 0.7, 240);
      const second = handBack ? r.int(15, 40) * MIN : 0;
      const work = minutes(kind === 'it-login' ? 15 : 55, 0.8, 360);
      jobs.push({ kind, place, detail, front, at, role: asker(place),
        cancelledAt: cancelled ? at + r.int(3, 30) * MIN : null, cancelReason: r.pick(['Asked for by mistake', 'No longer needed']),
        started: cancelled ? null : at + wait, released: handBack ? at + wait + r.int(5, 15) * MIN : null,
        restarted: handBack ? at + wait + second + 20 * MIN : null, done: cancelled ? null : at + wait + second + (handBack ? 20 * MIN : 0) + work });
    }
  }
  // Open at the end time: a short real queue.
  // Away from the first wards, so a person trying the report there starts with nothing open.
  const ward = (i) => wards[i % wards.length];
  const later = (i) => wards[Math.min(wards.length - 1, i)];
  const open = (kind, place, detail, minsAgo, startedMinsAgo = null) => jobs.push({ kind, place, detail, front: detail === URGENCY[0], at: endMs - minsAgo * MIN, role: asker(place),
    cancelledAt: null, started: startedMinsAgo == null ? null : endMs - startedMinsAgo * MIN, released: null, restarted: null, done: null });
  open('it-app', later(4), URGENCY[1], 75, 50);
  open('it-login', depts.includes('dept-outpatients') ? 'dept-outpatients' : later(5), URGENCY[2], 70);
  open('it-printer', later(3), URGENCY[0], 18);

  jobs.sort((a, b) => a.at - b.at || (a.kind < b.kind ? -1 : 1));
  let n = 0;
  for (const e of events) { const m = e.type === 'task.requested' ? /^task-(\d{5,})$/.exec(e.subject) : null; if (m) n = Math.max(n, Number(m[1])); }
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { if (t <= endMs) out.push({ t: Math.round(t / 1000) * 1000, type, subject, actorRole, data }); };
  for (const j of jobs) {
    const id = `task-${String(++n).padStart(5, '0')}`;
    push(j.at, 'task.requested', id, j.role, { kind: j.kind, locationId: j.place, toLocationId: null, priority: j.front ? 'urgent' : 'routine', detail: j.detail });
    if (j.cancelledAt) { push(j.cancelledAt, 'task.cancelled', id, j.role, { reason: j.cancelReason }); continue; }
    if (j.started) push(j.started, 'task.started', id, 'it-desk');
    if (j.released) push(j.released, 'task.released', id, 'it-desk', { reason: 'Called to an urgent job' });
    if (j.restarted) push(j.restarted, 'task.started', id, 'it-desk');
    if (j.done) push(j.done, 'task.completed', id, 'it-desk');
  }
  // Each job's steps are in time order, so one whose fix falls after the end time is still open then
  // (push leaves out anything after the end).
  // Security checks: about weekly, by the IT and digital lead.
  const checks = [[26, 'leavers', 'ok', null], [21, 'malware', 'ok', null], [15, 'backups', 'ok', null], [10, 'screen-lock', 'ok', ward(2)], [6, 'downtime', 'ok', null], [2, 'patching', 'ok', later(3)]];
  checks.forEach(([daysAgo, area, result, placeId], i) => {
    const t = endMs - daysAgo * DAY + r.int(0, 120) * MIN;
    if (t >= startMs) push(Math.min(t, endMs - HOUR), 'it.check-recorded', `itc-${String(i + 1).padStart(5, '0')}`, 'it-lead', { area, result, ...(placeId ? { placeId } : {}) });
  });
  return out.sort((a, b) => a.t - b.t);
}
