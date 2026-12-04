// KPI library (foundation section 5.6). Every KPI has a written definition and is
// calculated only from the event log, so every number can be recomputed and checked.
// Calculations are pure functions: (events, options) -> result.

const HOUR = 3600e3;
const MIN = 60e3;

// Fix targets used to decide when a work order is late: the clock runs from the fault report to the
// job being closed (rectification), not to someone attending (response). Example values, set locally
// (issue #33).
export const WORK_ORDER_SLA_HOURS = { urgent: 4, high: 24, routine: 72 };
// Response targets (issue #33, second pass): the clock runs from the fault report until someone starts
// the job (workorder.started). Assigning a job to a team is not attending it. Ospeli's own example
// setting, not a standard; set locally.
export const WORK_ORDER_RESPONSE_HOURS = { urgent: 1, high: 4, routine: 24 };

export const KPIS = [
  {
    id: 'occupancy', name: 'Bed occupancy', unit: '%', decimals: 0, direction: 'lower',
    numerator: 'Beds with a patient in them at the time shown (admitted and not yet discharged).',
    denominator: 'All inpatient beds in the hospital model.',
    exclusions: 'Day-case and emergency department stretchers are not inpatient beds. Beds not yet cleaned count as empty.',
    source: 'Ospeli definition: a point-in-time count of occupied beds, not an average over the period. The 85% example target comes from modelling of average occupancy over time (Bagust et al. 1999, BMJ, PMID 10406748, doi:10.1136/bmj.319.7203.155), so it is a guide for this count, not a limit for one moment.',
    owner: 'bed-manager', target: 85, targetText: '85% or lower (example target; set locally)',
  },
  {
    id: 'alos', name: 'Average length of stay', unit: 'days', decimals: 1, direction: 'lower',
    numerator: 'Total time in hospital, admission to discharge, for patients discharged in the period.',
    denominator: 'Number of patients discharged in the period.',
    exclusions: 'Patients still in hospital at the end of the period.',
    source: 'Ospeli definition: the mean stay of patients discharged in the period. No published standard is named; a few very long stays pull the mean up.',
    owner: 'ops-manager', target: null, targetText: 'Set by specialty',
  },
  {
    // Issue #32: the headline for beds arriving late. Decision record 2026-11-09 (discharges before noon).
    id: 'patient-hours-waiting-bed', name: 'Patient-hours waiting for a bed', unit: 'hours', decimals: 0, direction: 'lower',
    numerator: 'Total hours patients spent waiting for a ward bed, counting only the hours inside the period: each wait runs from the decision to admit in the emergency department (ED) to the patient arriving in a ward bed, or to the moment the patient leaves the emergency department without a ward bed, and a wait still going at the end of the period counts up to then. So days add up to weeks. Beside it: the number still waiting at the end of the period, the number who left the emergency department without a ward bed, the 90th percentile of whole waits that ended in the period (it leaves out patients still waiting, whose wait has no length yet), and the number waiting longer than a local threshold once a site sets one.',
    denominator: 'None (a total). The number of patients counted is shown beside it.',
    exclusions: 'Elective admissions (no decision to admit in the ED). A decision to admit recorded late makes the wait look shorter; a second decision to admit for the same patient is ignored (the first decision to admit starts the wait).',
    source: 'Ospeli definition, after the decision-to-admit to departure (boarding) interval in agreed definitions of emergency department time intervals: Welch et al. 2011, Ann Emerg Med, PMID 21067846, doi:10.1016/j.annemergmed.2010.08.040. Waiting for a bed is associated with harm, though the evidence is mixed in strength: Boudi et al. 2020, PLoS One, PMID 32294111, doi:10.1371/journal.pone.0231253 (systematic review).',
    owner: 'bed-manager', target: null, targetText: 'No default target; set locally',
  },
  {
    id: 'decision-to-bed', name: 'Decision to admit to ward bed (ED)', unit: 'hours', decimals: 1, direction: 'lower',
    numerator: 'Median time from the decision to admit in the emergency department (ED) to the patient arriving in a ward bed. The 90th percentile is shown beside it, so long waits are not hidden.',
    denominator: 'Patients admitted from the ED in the period.',
    exclusions: 'Elective admissions, and ED patients still waiting for a bed.',
    source: 'Ospeli definition (decision to admit to arrival in a ward bed). Agreed definitions of emergency department time intervals: Welch et al. 2011, Ann Emerg Med, PMID 21067846, doi:10.1016/j.annemergmed.2010.08.040.',
    owner: 'bed-manager', target: 4, targetText: '4 hours or less (local example; not a four-hour emergency department standard, which runs from arrival to departure)',
  },
  {
    id: 'bed-turnaround', name: 'Bed turnaround', unit: 'minutes', decimals: 0, direction: 'lower',
    numerator: 'Median time from a bed being vacated to it being cleaned and ready. The 90th percentile is shown beside it.',
    denominator: 'Beds cleaned in the period.',
    exclusions: 'Beds vacated but not yet cleaned.',
    source: 'No published standard; Ospeli definition.',
    owner: 'bed-manager', target: 60, targetText: '60 minutes or less (example target; set locally)',
  },
  {
    id: 'open-work-orders', name: 'Open work orders', unit: 'count', decimals: 0, direction: 'lower',
    numerator: 'Faults reported and not yet completed at the time shown.',
    denominator: 'None (a count).',
    exclusions: 'Planned maintenance is not included yet.',
    source: 'No published standard; Ospeli definition.',
    owner: 'estates-tech', target: null, targetText: 'Track the trend',
  },
  {
    id: 'overdue-work-orders', name: 'Late work orders', unit: 'count', decimals: 0, direction: 'lower',
    numerator: 'Open work orders past their fix target: urgent 4 h, high 24 h, routine 72 h, counted from the fault report until the job is closed. This is a fix (rectification) clock, not a response clock: someone attending does not stop it.',
    denominator: 'None (a count).',
    exclusions: 'Completed work orders.',
    source: 'No published standard; Ospeli definition. The fix targets are Ospeli\'s own example setting, not a standard; set them locally. The response target (time until someone starts the job) is measured apart, in Late responses (work orders).',
    owner: 'estates-tech', target: 0, targetText: 'None late',
  },
  {
    // Issue #33: the response clock, kept apart from the fix clock above.
    id: 'late-responses', name: 'Late responses (work orders)', unit: 'count', decimals: 0, direction: 'lower',
    numerator: 'Open work orders that nobody has started yet and that are past their response target: urgent 1 h, high 4 h, routine 24 h, counted from the fault report until someone starts the job. Assigning a job to a team does not stop it; a job handed on after someone started it still counts as answered. This is a response clock, not a fix clock: the job closing is measured in Late work orders.',
    denominator: 'None (a count).',
    exclusions: 'Completed work orders, and work orders someone has started.',
    source: 'No published standard; Ospeli definition. The response targets are Ospeli\'s own example setting, not a standard; set them locally.',
    owner: 'estates-tech', target: 0, targetText: 'None late',
  },
  {
    // Issue #32: was "Discharges before noon", a headline with an example target. Now a diagnostic: no
    // target, not a tile, and flagged so an agent is told not to aim at it (agents.md rule 8).
    id: 'discharge-timing', name: 'Discharge timing (diagnostic)', unit: '%', decimals: 0, direction: 'higher',
    diagnostic: true, evidence: 'contested',
    numerator: 'Discharges in each hour of the day, in site time; the share before 12:00 site time is the figure given as the value. Site time is the fixed offset from UTC stored on the site, so it does not follow daylight saving, and a device in another time zone may show different clock times.',
    denominator: 'All discharges in the period.',
    exclusions: 'Deaths, transfers out and self-discharges should be left out, but discharges do not record how the patient left yet, so for now they are counted. Off for a site without overnight beds.',
    source: 'Local convention; one national patient-flow bundle (NHS England) includes early discharge; evidence for outcomes is mixed. See decision record (9 Nov 2026): Kausar et al. 2023, PMID 37845151, doi:10.1016/j.jcjq.2023.09.004; Rachoin et al. 2020, PMID 32835466, doi:10.37765/ajmc.2020.44074.',
    owner: 'bed-manager', target: null, targetText: 'No target: a diagnostic, to understand the pattern of the day',
  },
];

export const kpiById = (id) => KPIS.find((k) => k.id === id) || null;

const ms = (iso) => Date.parse(iso);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
// Nearest-rank percentile (issue #33: the 90th beside a median, so long waits show).
export const percentile = (xs, p) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};
const inWindow = (e, since, until) => (since == null || e.at >= since) && e.at < until;

// opts: { until (ISO, required), since (ISO), bedCount, utcOffsetMinutes }
const CALC = {
  occupancy(events, { until, bedCount }) {
    const inBed = new Set();
    for (const e of events) {
      if (e.at >= until) break;
      if (e.type === 'patient.admitted') inBed.add(e.data?.bedId);
      else if (e.type === 'patient.discharged') inBed.delete(e.data?.bedId);
    }
    return { numerator: inBed.size, denominator: bedCount, value: bedCount ? (100 * inBed.size) / bedCount : null };
  },
  alos(events, { since, until }) {
    const admitted = new Map();
    let total = 0; let n = 0;
    for (const e of events) {
      if (e.at >= until) break;
      if (e.type === 'patient.admitted') admitted.set(e.subject, ms(e.at));
      else if (e.type === 'patient.discharged' && inWindow(e, since, until) && admitted.has(e.subject)) {
        total += (ms(e.at) - admitted.get(e.subject)) / (24 * HOUR); n++;
      }
    }
    return { numerator: total, denominator: n, value: n ? total / n : null };
  },
  // Issue #222: a wait ends at a ward bed or when the patient leaves the ED without one; only the
  // hours inside the period count (a total over time, so days add up to weeks); the first decision
  // to admit starts the wait. The 90th percentile is of whole waits that ended in the period.
  'patient-hours-waiting-bed'(events, { since, until, waitThresholdHours = null }) {
    const u = ms(until); const s = since == null ? -Infinity : ms(since);
    const waits = new Map(); // subject -> { from, to, how }
    for (const e of events) {
      if (e.at >= until) continue;
      if (e.type === 'ae.decision-to-admit') { if (!waits.has(e.subject)) waits.set(e.subject, { from: ms(e.at), to: null, how: null }); continue; }
      const w = waits.get(e.subject);
      if (!w || w.to != null || ms(e.at) < w.from) continue;
      if (e.type === 'patient.admitted') { w.to = ms(e.at); w.how = 'bed'; } else if (e.type === 'ae.departed') { w.to = ms(e.at); w.how = 'left'; }
    }
    let total = 0; let patients = 0; let waiting = 0; let left = 0; let over = 0;
    const ended = [];
    for (const w of waits.values()) {
      const end = w.to ?? u;
      const inside = Math.max(0, Math.min(end, u) - Math.max(w.from, s)) / HOUR;
      if (w.to == null) {
        waiting += 1;
        if (waitThresholdHours != null && (u - w.from) / HOUR > waitThresholdHours) over += 1;
      } else if (w.to >= s && w.to < u) {
        ended.push((w.to - w.from) / HOUR);
        if (w.how === 'left') left += 1;
        if (waitThresholdHours != null && (w.to - w.from) / HOUR > waitThresholdHours) over += 1;
      }
      if (inside > 0 || (w.to == null && w.from < u)) { total += inside; patients += 1; }
    }
    return { numerator: null, denominator: patients, value: waits.size ? total : null, p90: percentile(ended, 0.9), waiting, leftWithoutBed: left,
      overThreshold: waitThresholdHours == null ? null : over };
  },
  'discharge-timing'(events, { since, until, bedCount, utcOffsetMinutes = 0 }) {
    const byHour = Array(24).fill(0);
    if (bedCount === 0) return { numerator: null, denominator: null, value: null, byHour };
    let am = 0; let n = 0;
    for (const e of events) {
      if (e.type !== 'patient.discharged' || !inWindow(e, since, until)) continue;
      const hour = new Date(ms(e.at) + utcOffsetMinutes * MIN).getUTCHours();
      n++; byHour[hour]++;
      if (hour < 12) am++;
    }
    return { numerator: am, denominator: n, value: n ? (100 * am) / n : null, byHour };
  },
  'decision-to-bed'(events, { since, until }) {
    const decided = new Map();
    const waits = [];
    for (const e of events) {
      if (e.at >= until) break;
      if (e.type === 'ae.decision-to-admit') decided.set(e.subject, ms(e.at));
      else if (e.type === 'patient.admitted' && inWindow(e, since, until) && decided.has(e.subject)) {
        waits.push((ms(e.at) - decided.get(e.subject)) / HOUR);
      }
    }
    return { numerator: null, denominator: waits.length, value: median(waits), p90: percentile(waits, 0.9) };
  },
  'bed-turnaround'(events, { since, until }) {
    const vacated = new Map();
    const times = [];
    for (const e of events) {
      if (e.at >= until) break;
      if (e.type === 'bed.vacated') vacated.set(e.subject, ms(e.at));
      else if (e.type === 'bed.cleaned' && vacated.has(e.subject)) {
        if (inWindow(e, since, until)) times.push((ms(e.at) - vacated.get(e.subject)) / MIN);
        vacated.delete(e.subject);
      }
    }
    return { numerator: null, denominator: times.length, value: median(times), p90: percentile(times, 0.9) };
  },
  'open-work-orders'(events, opts) {
    const open = openWorkOrders(events, opts.until);
    return { numerator: open.length, denominator: null, value: open.length };
  },
  'overdue-work-orders'(events, opts) {
    const now = ms(opts.until);
    const overdue = openWorkOrders(events, opts.until)
      .filter((w) => now - w.reportedAt > (WORK_ORDER_SLA_HOURS[w.priority] ?? WORK_ORDER_SLA_HOURS.routine) * HOUR);
    return { numerator: overdue.length, denominator: null, value: overdue.length };
  },
  'late-responses'(events, opts) {
    const now = ms(opts.until);
    const late = openWorkOrders(events, opts.until)
      .filter((w) => w.startedAt == null && now - w.reportedAt > (WORK_ORDER_RESPONSE_HOURS[w.priority] ?? WORK_ORDER_RESPONSE_HOURS.routine) * HOUR);
    return { numerator: late.length, denominator: null, value: late.length };
  },
};

export function openWorkOrders(events, until) {
  const open = new Map();
  for (const e of events) {
    if (e.at >= until) break;
    if (e.type === 'asset.fault-reported' && e.data?.workOrder) {
      open.set(e.data.workOrder, { id: e.data.workOrder, asset: e.subject, priority: e.data.priority, title: e.data.title, reportedAt: ms(e.at), startedAt: null });
    } else if (e.type === 'workorder.started') {
      // The first start answers the report (issue #33); a later re-assignment does not undo that.
      const w = open.get(e.subject);
      if (w && w.startedAt == null) w.startedAt = ms(e.at);
    } else if (e.type === 'workorder.completed') open.delete(e.subject);
  }
  return [...open.values()];
}

// Events must be in time order (the event log returns them in recorded order;
// sort by `at` first if events were back-dated).
export function computeKpi(id, events, opts) {
  const calc = CALC[id];
  if (!calc) throw new Error(`unknown KPI ${id}`);
  if (!opts?.until) throw new Error('until is required');
  const sorted = isSorted(events) ? events : [...events].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.seq - b.seq));
  return { id, ...calc(sorted, opts) };
}

function isSorted(events) {
  for (let i = 1; i < events.length; i++) if (events[i].at < events[i - 1].at) return false;
  return true;
}

export function formatKpi(kpi, value) {
  if (value == null) return 'No data';
  const n = value.toFixed(kpi.decimals);
  return kpi.unit === '%' ? `${n}%` : kpi.unit === 'count' ? n : `${n} ${kpi.unit === 'minutes' ? 'min' : kpi.unit === 'hours' ? 'h' : kpi.unit}`;
}

// Is the value on the right side of its target? null when there is no target or no value.
export function meetsTarget(kpi, value) {
  if (kpi.target == null || value == null) return null;
  return kpi.direction === 'lower' ? value <= kpi.target : value >= kpi.target;
}
