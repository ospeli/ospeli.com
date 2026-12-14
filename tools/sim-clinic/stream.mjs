// SIM-1 layer 1 (founder decision 12 Dec 2026, docs/decisions/2026-12-12-pilot-on-hold-simulated-clinic.md
// in ospeli/ospeli): the seeded, made-up patient stream for one clinic morning at one site. Pure: the
// same seed gives the same stream, on any machine. No real data: patients are "P" numbers only.
//
// What happened is decided here, before any phone is tapped: who was booked, who walked in, who never
// came, who left before being called, when each was really called in, and which rows the desk forgot to
// close. The clinic machine (clinic.mjs) then taps the app with this stream (on time, or by a tap model)
// and compares what the app says with both what was tapped and what happened (#488).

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

// A busy clinic (#488): visits longer than the 15-minute slot, so the queue grows through the morning.
// An assumption written down, not a measure of any real clinic.
// #491 item 7: in the busy clinic visit lengths have a long tail (most near the short end, a few far
// past the slot) and a booked patient whose slot has come is called before a walk-in who came earlier.
export const BUSY = Object.freeze({ seeMinutes: [12, 24], longTail: true, bookedFirst: true });

// Tap models (#488): when the desk taps, against when things happened. Fixed, written-down
// assumptions, switched on per week (clinic.mjs planFor). null = every tap on the true minute.
export const TAP_MODELS = Object.freeze({
  'late-in-rush': 'Arrived late in the rush: in the morning rush (before 09:30) the desk taps Arrived 2 to 10 min after the patient came in (never after the call-in or the leaving); after the rush, on time.',
  'at-call-in': 'Arrived only at call-in: for one patient in five who is seen, the desk taps Arrived at the moment the patient is called in (their wait reads 0); the rest on time.',
  'leavers-at-call-in': 'Leavers found at call-in: the desk learns a patient has gone only when it next calls a name after they left, and taps Left before being seen then; one who left after the last call-in is found at the 12:30 close. Arrived on time.',
});

export const CLOSE = 12 * 60 + 30; // the desk's close-out minute (no-shows and leftovers are tapped then)

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;

// The stream for one site's morning. Times are minutes after midnight, site clock (whole minutes).
// Each patient: { n, kind: 'booked' | 'walk-in', slot (booked only, 'HH:MM'), outcome: 'seen' | 'no-show'
// | 'left' | 'open', arrive, called, finished, left } (null where it did not happen).
// 'open' = seen in fact, but the desk never tapped past Arrived (counts as a row open at close).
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
  if (!o.longTail && !o.bookedFirst) {
    for (const p of arrived) {
      const could = Math.max(free, p.arrive);
      if (could - p.arrive > p.patience) { p.outcome = 'left'; p.left = p.arrive + p.patience; continue; }
      p.called = could;
      p.finished = could + Math.round(between(o.seeMinutes[0], o.seeMinutes[1]));
      free = p.finished;
      p.outcome = r() < o.forgetShare ? 'open' : 'seen';
    }
  } else {
    // A long tail: an exponential spread from the shortest visit, its mean at the middle of the range,
    // capped at three times the longest. Booked first: when the clinician is free, a booked patient who
    // is in and whose slot has come is called before any walk-in; otherwise first come, first called.
    const visit = () => {
      const [lo, hi] = o.seeMinutes;
      return o.longTail ? Math.min(3 * hi, lo + ((hi - lo) / 2) * -Math.log(1 - r() * 0.999)) : between(lo, hi);
    };
    const queue = [...arrived];
    while (queue.length) {
      const t = Math.max(free, queue[0].arrive);
      for (let i = 0; i < queue.length; ) {
        const p = queue[i];
        if (p.arrive <= t && t - p.arrive > p.patience) { p.outcome = 'left'; p.left = p.arrive + p.patience; queue.splice(i, 1); } else i += 1;
      }
      if (!queue.length) break;
      const now = Math.max(t, queue[0].arrive);
      const inRoom = queue.filter((p) => p.arrive <= now);
      const pick = (o.bookedFirst && inRoom.find((p) => p.kind === 'booked' && toMin(p.slot) <= now)) || inRoom[0];
      queue.splice(queue.indexOf(pick), 1);
      pick.called = now;
      pick.finished = now + Math.round(visit());
      free = pick.finished;
      pick.outcome = r() < o.forgetShare ? 'open' : 'seen';
    }
  }
  for (const p of patients) if (p.noShow) p.outcome = 'no-show';
  // Number in arrival order (no-shows last, by slot), so P1 is the first through the door.
  const order = [...arrived, ...patients.filter((p) => p.noShow)];
  return order.map((p, i) => ({
    n: i + 1, kind: p.kind, slot: p.slot, outcome: p.outcome,
    arrive: p.arrive ?? null, called: p.called ?? null, finished: p.finished ?? null, left: p.left ?? null,
  }));
}

export const median = (xs) => { const w = [...xs].sort((a, b) => a - b); return w.length ? (w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2) : null; };

// When the desk taps Arrived for each patient who came (Map n -> minute), by a tap model (TAP_MODELS)
// or on time (null). Seeded apart from the stream, so a model never changes what happened.
export function tapTimes(stream, model, seed = 1, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const r = rng(seed); const rush = toMin(o.rushUntil);
  const out = new Map();
  for (const p of stream) {
    if (p.arrive == null) continue;
    let t = p.arrive;
    if (model === 'late-in-rush' && p.arrive < rush) t = p.arrive + Math.round(2 + r() * 8);
    else if (model === 'at-call-in') { if (p.called != null && r() < 0.2) t = p.called; }
    else if (model && !TAP_MODELS[model]) throw new Error(`unknown tap model: ${model}`);
    const cap = p.called ?? p.left;
    out.set(p.n, cap == null ? t : Math.min(t, cap));
  }
  return out;
}

// When the desk taps Left before being seen for each patient who left (Map n -> minute). On time, or by
// 'leavers-at-call-in': the first call-in of anyone at or after the leaving, else the close (#488 item 6).
export function leftTimes(stream, model) {
  const calls = stream.filter((p) => p.called != null).map((p) => p.called).sort((a, b) => a - b);
  const out = new Map();
  for (const p of stream) {
    if (p.outcome !== 'left') continue;
    out.set(p.n, model === 'leavers-at-call-in' ? calls.find((c) => c >= p.left) ?? CLOSE : p.left);
  }
  return out;
}

// Leavers as the desk saw them: how many, how many were found only at the close, and the middle minutes
// a leaver stayed on the list as waiting after they had gone.
export function leaversOf(stream, leftAt) {
  const l = stream.filter((p) => p.outcome === 'left');
  return {
    left: l.length,
    foundAtClose: l.filter((p) => (leftAt.get(p.n) ?? p.left) >= CLOSE).length,
    onListMin: l.map((p) => (leftAt.get(p.n) ?? p.left) - p.left),
  };
}

// What happened (#488): every patient called in counts as seen, forgotten row or not, and each wait runs
// from walking in to being called. Rows left open at close are a tapping slip, so none here.
export function happenedOf(stream) {
  const seen = stream.filter((p) => p.outcome === 'seen' || p.outcome === 'open');
  return {
    patients: stream.length,
    walkIns: stream.filter((p) => p.kind === 'walk-in').length,
    seen: seen.length,
    missed: stream.filter((p) => p.outcome === 'no-show').length,
    left: stream.filter((p) => p.outcome === 'left').length,
    openAtClose: 0,
    medianWaitMin: median(seen.map((p) => p.called - p.arrive)),
  };
}

// What was tapped: the rows the desk tapped through, and each wait from its Arrived tap (`taps`, from
// tapTimes) to the call-in. Forgotten rows stay open at close.
export function tappedOf(stream, taps) {
  const seen = stream.filter((p) => p.outcome === 'seen');
  return {
    patients: stream.length,
    walkIns: stream.filter((p) => p.kind === 'walk-in').length,
    seen: seen.length,
    missed: stream.filter((p) => p.outcome === 'no-show').length,
    left: stream.filter((p) => p.outcome === 'left').length,
    openAtClose: stream.filter((p) => p.outcome === 'open').length,
    medianWaitMin: median(seen.map((p) => p.called - (taps.get(p.n) ?? p.arrive))),
  };
}

// A phone that dies at minute `stopAt` (#488 item 8): what its desk managed to tap. A row arrived before
// the stop but not called in stays open; anything first tapped at or after it is not on the phone
// ('untapped', counted in no measure); the no-show taps at 12:30 are lost if the phone died before.
export function cutAt(stream, taps, stopAt, leftAt = new Map()) {
  if (!Number.isFinite(stopAt)) return stream;
  return stream.map((p) => {
    const a = p.arrive == null ? null : taps.get(p.n) ?? p.arrive;
    if (p.outcome === 'no-show') return CLOSE >= stopAt ? { ...p, outcome: 'untapped' } : p;
    if (a == null || a >= stopAt) return { ...p, outcome: 'untapped' };
    if (p.outcome === 'seen' && p.called >= stopAt) return { ...p, outcome: 'open' }; // called in before the stop: seen, as the app counts it
    if (p.outcome === 'left' && (leftAt.get(p.n) ?? p.left) >= stopAt) return { ...p, outcome: 'open' };
    return p;
  });
}
