// SIM-1 layer 1 (founder decision 12 Dec 2026, docs/decisions/2026-12-12-pilot-on-hold-simulated-clinic.md
// in ospeli/ospeli): the seeded, made-up patient stream for one clinic morning at one site. Pure: the
// same seed gives the same stream, on any machine. No real data: patients are "P" numbers only.
//
// The truth is decided here, before any phone is tapped: who was booked, who walked in, who never came,
// who left before being called, when each was really called in, and which rows the desk forgot to close.
// The clinic machine (clinic.mjs) then taps the app with this stream and compares what the app says
// with this truth.

// mulberry32: a small seeded generator (public domain). Returns numbers in [0, 1).
export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// A seed for one site on one day of one week, from the run's seed.
export const seedFor = (seed, week, day, site) => (Math.imul(seed + 1, 2654435761) ^ (week * 7919 + day * 104729 + site * 1299709)) >>> 0;

export const DEFAULTS = Object.freeze({
  open: '08:00', lastSlot: '11:45', slotMinutes: 15,
  bookedShare: 0.85, // of the morning's slots
  walkInShare: 0.20, // of all patients
  noShowShare: 0.10, // of booked patients
  // leaveShare: of patients who arrive, the share who leave if not called within their patience
  forgetShare: 0.04, // of patients seen: the desk never taps them on (row still open at close)
  rushUntil: '09:30', // the morning rush: most walk-ins arrive before this
  seeMinutes: [8, 16], // how long one visit takes, one clinician per site
  patience: [3, 20], // minutes a patient who may leave will wait before leaving
  leaveShare: 0.08,
});

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;

// The stream for one site's morning. Times are minutes after midnight, site clock (whole minutes).
// Each patient: { n, kind: 'booked' | 'walk-in', slot (booked only, 'HH:MM'), outcome: 'seen' | 'no-show'
// | 'left' | 'open', arrive, called, finished, left } (null where it did not happen).
// 'open' = seen in truth, but the desk never tapped past Arrived (counts as a row open at close).
export function dayStream(seed, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const r = rng(seed);
  const between = (a, b) => a + r() * (b - a);
  const open = toMin(o.open); const last = toMin(o.lastSlot); const rush = toMin(o.rushUntil);
  const patients = [];
  for (let m = open; m <= last; m += o.slotMinutes) {
    if (r() >= o.bookedShare) continue;
    const noShow = r() < o.noShowShare;
    // Booked patients come early, a few a little late.
    const arrive = noShow ? null : Math.round(m + between(-20, 8));
    patients.push({ kind: 'booked', slot: hhmm(m), arrive: arrive == null ? null : Math.max(open - 15, arrive), noShow });
  }
  const booked = patients.length;
  const walkIns = Math.round((booked * o.walkInShare) / (1 - o.walkInShare));
  for (let i = 0; i < walkIns; i += 1) {
    const inRush = r() < 0.7;
    patients.push({ kind: 'walk-in', slot: null, arrive: Math.round(inRush ? between(open, rush) : between(rush, last)), noShow: false });
  }
  // Patience: a few will leave if not called in time.
  for (const p of patients) p.patience = p.noShow ? null : r() < o.leaveShare ? Math.round(between(o.patience[0], o.patience[1])) : Infinity;
  // One clinician per site, first come first called (by Arrived), from the opening time.
  const arrived = patients.filter((p) => !p.noShow).sort((a, b) => a.arrive - b.arrive || (a.slot || '').localeCompare(b.slot || ''));
  let free = open;
  for (const p of arrived) {
    const could = Math.max(free, p.arrive);
    if (could - p.arrive > p.patience) { p.outcome = 'left'; p.left = p.arrive + p.patience; continue; }
    p.called = could;
    p.finished = could + Math.round(between(o.seeMinutes[0], o.seeMinutes[1]));
    free = p.finished;
    p.outcome = r() < o.forgetShare ? 'open' : 'seen';
  }
  for (const p of patients) if (p.noShow) p.outcome = 'no-show';
  // Number in arrival order (no-shows last, by slot), so P1 is the first through the door.
  const order = [...arrived, ...patients.filter((p) => p.noShow)];
  return order.map((p, i) => ({
    n: i + 1, kind: p.kind, slot: p.slot, outcome: p.outcome,
    arrive: p.arrive ?? null, called: p.called ?? null, finished: p.finished ?? null, left: p.left ?? null,
  }));
}

// The truth for a stream, as the measures the pilot would read.
export function truthOf(stream) {
  const waits = stream.filter((p) => p.outcome === 'seen').map((p) => p.called - p.arrive).sort((a, b) => a - b);
  const mid = waits.length ? (waits.length % 2 ? waits[(waits.length - 1) / 2] : (waits[waits.length / 2 - 1] + waits[waits.length / 2]) / 2) : null;
  return {
    patients: stream.length,
    walkIns: stream.filter((p) => p.kind === 'walk-in').length,
    seen: stream.filter((p) => p.outcome === 'seen').length,
    missed: stream.filter((p) => p.outcome === 'no-show').length,
    left: stream.filter((p) => p.outcome === 'left').length,
    openAtClose: stream.filter((p) => p.outcome === 'open').length,
    medianWaitMin: mid,
  };
}
