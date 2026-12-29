// Demand beside the map (ospeli/ospeli#330, pilot pack P7). Under the bars of a walked map: how many
// patients arrived an hour (the Clinics "Arrived" taps in the clinic sessions that ran during the
// walks; a session with no "Arrived" taps is left out and the card says how many, #388), the busiest
// hour's arrivals beside the average, the staff time available per patient (people in a role, as a person enters them, times
// the open minutes, over the arrivals), and the walked steps slower than that pace or than the
// busiest hour's, in plain words.
// A suggestion to look at, never a finding: people decide. Measured by step and role; no person is
// named, timed or ranked. With too few arrivals no pace is given, never a made-up number.
// The pure functions come first (tests/unit/result-pace-330.test.mjs); the card is at the foot.
import { h } from './ui.js';
import { waitWords, minWords } from './result-words.js';
import { resultTable } from './result-data.js';

// Example setting, not a standard: fewer "Arrived" taps than this set no pace.
export const PACE_MIN_ARRIVALS = 3;
export const NOT_ENOUGH = 'Not enough arrivals to set a pace';
// The patient's own steps (changing, travelling) are not staff time.
const notStaff = (role) => !role || role === 'Not set' || /^patient$/i.test(String(role).trim());
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2)) : null; };

// The list steps a pace can be set against, with each one's hands-on time: the middle of its timed
// walks (every time it was done on a walk, added up, as the step table's cell). Moments, steps after
// the visit and the patient's own steps are left out.
export function paceSteps(list, records) {
  const out = [];
  for (const r of resultTable(list, records)) {
    if (r.kind !== 'step' || r.moment || r.afterVisit || notStaff(r.role)) continue;
    const works = r.cells.filter((c) => c.status === 'timed' && !c.moment).map((c) => c.workSec || 0).filter((w) => w > 0);
    if (works.length) out.push({ stepId: r.stepId, order: r.order, name: r.name, role: r.role, workSec: median(works), walks: works.length });
  }
  return out;
}

// The clinic sessions that ran while a walk was under way, grouped by clinic (a service at a place,
// never a person), the clinic with the most time in common with the walks first. A cancelled session
// is left out. sessions: ospeli_slots_sessions (full format); records: the walks (startedAt, finishedAt).
export function clinicsDuring(sessions, records) {
  const spans = records.map((r) => [Date.parse(r.startedAt), Date.parse(r.finishedAt || r.startedAt)]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const groups = new Map();
  for (const s of sessions || []) {
    if (s.state === 'cancelled') continue;
    const a = Date.parse(s.startsAt); const b = Date.parse(s.endsAt);
    const common = spans.reduce((n, [x, y]) => n + Math.max(0, Math.min(b, Math.max(y, x + 1)) - Math.max(a, x)), 0);
    if (!(common > 0)) continue;
    const key = `${s.service ?? ''}|${s.placeId ?? ''}`;
    const g = groups.get(key) || groups.set(key, { key, placeId: s.placeId ?? null, name: [s.serviceWord || 'Clinic', s.placeName].filter(Boolean).join(', '), sessionIds: [], sessions: [], openMinutes: 0, common: 0 }).get(key);
    g.sessionIds.push(s.id); g.sessions.push({ id: s.id, minutes: s.minutes || 0, startsAt: s.startsAt }); g.openMinutes += s.minutes || 0; g.common += common;
  }
  return [...groups.values()].sort((x, y) => y.common - x.common).map(({ common, ...g }) => g);
}

// The most "Arrived" taps in any one hour (from each arrival, the hour after it), and that hour's pace.
export function busiestHour(arrivals = []) {
  const ts = arrivals.map((t) => Date.parse(t)).filter(Number.isFinite).sort((a, b) => a - b);
  let most = 0;
  for (let i = 0, j = 0; i < ts.length; i++) { while (j < ts.length && ts[j] < ts[i] + 3600000) j++; most = Math.max(most, j - i); }
  return { arrivals: most, everySec: most ? Math.round(3600 / most) : null };
}

// The pace. Either sessions: [{ minutes, arrivals }] (the clinic sessions that ran during the walks,
// each with its "Arrived" times), or arrivals (ISO) with openMinutes over the same sessions.
// A session with no "Arrived" taps is left out (ospeli/ospeli#388): its open minutes would make the
// demand look lighter than it was, and the page says how many were left out.
// staff: { role: people } as a person entered them; steps: paceSteps().
// now (ms, optional): a session still running counts only its minutes so far (ospeli/ospeli#481
// item 4): at 11:32 in an 08:30 to 12:30 clinic, 6 arrivals are over 3 h 2 min, not over 4 h.
// Left out (the pure tests), every session counts its planned minutes, as before.
export const PACE_MIN_SO_FAR = 30; // example setting: a running clinic sets no pace before this many minutes
export function minutesSoFar(s, now = null) {
  const planned = s.minutes || 0; const a = Date.parse(s.startsAt);
  if (now == null || !Number.isFinite(a)) return planned;
  // Never less than the time to its latest "Arrived" tap, never more than planned.
  const last = Math.max(a, ...(s.arrivals || []).map((t) => Date.parse(t)).filter(Number.isFinite));
  return Math.max(0, Math.min(planned, Math.floor((Math.max(now, last) - a) / 60000)));
}
export function paceOf({ sessions = null, arrivals = [], openMinutes = 0, staff = {}, steps = [], now = null }) {
  let openAll = openMinutes; let leftOut = 0; let running = false;
  if (Array.isArray(sessions)) {
    const tapped = sessions.filter((s) => (s.arrivals || []).some((t) => Number.isFinite(Date.parse(t))));
    leftOut = sessions.length - tapped.length;
    openAll = sessions.reduce((t, s) => t + (s.minutes || 0), 0);
    openMinutes = tapped.reduce((t, s) => t + minutesSoFar(s, now), 0);
    running = tapped.some((s) => minutesSoFar(s, now) < (s.minutes || 0));
    arrivals = tapped.flatMap((s) => s.arrivals);
  }
  const leftOutLine = leftOut ? `${leftOut} ${leftOut === 1 ? 'session' : 'sessions'} had no “Arrived” taps, left out.` : null;
  const n = arrivals.filter((t) => Number.isFinite(Date.parse(t))).length;
  const judged = steps.filter((s) => !notStaff(s.role) && s.workSec > 0);
  const roleNames = [...new Set(judged.map((s) => s.role))];
  const people = (role) => (Number.isInteger(staff[role]) && staff[role] > 0 ? staff[role] : null);
  const notSet = roleNames.filter((r) => people(r) == null);
  const prompt = !notSet.length ? null : notSet.length === roleNames.length && roleNames.length > 1
    ? 'Say how many people work in each role while the clinic is open, to compare each step with the pace.'
    : `Say how many people work as ${notSet.join(', ')} while the clinic is open, to compare ${notSet.length === 1 ? 'its' : 'their'} steps with the pace.`;
  if (n < PACE_MIN_ARRIVALS || !(openMinutes > 0)) {
    const why = !(openAll > 0) ? 'no clinic in Clinics was open during these walks.' : `${n === 0 ? 'no' : n} “Arrived” ${n === 1 ? 'tap' : 'taps'} in Clinics during these walks' clinic sessions (at least ${PACE_MIN_ARRIVALS} are needed).`;
    return { enough: false, arrivals: n, openMinutes, perHour: null, everySec: null, line: `${NOT_ENOUGH}: ${why}`, leftOut, leftOutLine, busyArrivals: null, busyEverySec: null, busyLine: null, steps: [], slower: [], roles: [], rolesSlower: [], notSet, prompt };
  }
  if (running && openMinutes < PACE_MIN_SO_FAR) {
    // A clinic just started: a few early arrivals over a few minutes would read as a rush that is not there.
    const line = `${NOT_ENOUGH} yet: the clinic has run ${minWords(openMinutes * 60)} so far (at least ${PACE_MIN_SO_FAR} min are needed).`;
    return { enough: false, arrivals: n, openMinutes, running, perHour: null, everySec: null, line, leftOut, leftOutLine, busyArrivals: null, busyEverySec: null, busyLine: null, steps: [], slower: [], roles: [], rolesSlower: [], notSet, prompt };
  }
  const perHour = Math.round((n * 600) / openMinutes) / 10;
  const everySec = Math.round((openMinutes * 60) / n);
  const every = waitWords(everySec);
  const line = `${n} patients arrived over ${minWords(openMinutes * 60)} of clinic${running ? ' so far' : ''}: about ${perHour} an hour, one every ${every}.`;
  // The busiest hour beside the average: lean plans for the peak, not the day's mean.
  const busy = busiestHour(arrivals);
  const busyLine = `Busiest hour: ${busy.arrivals} ${busy.arrivals === 1 ? 'patient' : 'patients'} arrived, one every ${waitWords(busy.everySec)}.`;
  const peak = busy.everySec < everySec; // the busiest hour is faster than the average
  const out = judged.filter((s) => people(s.role) != null).map((s) => {
    const k = people(s.role);
    const perPatientSec = Math.round(s.workSec / k);
    const slower = perPatientSec > everySec;
    const busySlower = !slower && peak && perPatientSec > busy.everySec;
    const takes = `this step takes ${waitWords(s.workSec)}${k > 1 ? `, and with ${k} people one is free every ${waitWords(perPatientSec)}` : ''}`;
    const words = slower ? `Slower than the pace: patients arrive every ${every}; ${takes}.`
      : busySlower ? `Slower than the busiest hour: in the busiest hour patients arrived every ${waitWords(busy.everySec)}; ${takes}.`
        : `Keeps up: patients arrive every ${every}${peak ? ` (every ${waitWords(busy.everySec)} in the busiest hour)` : ''}; ${takes}.`;
    return { ...s, people: k, perPatientSec, slower: slower || busySlower, busySlower, over: perPatientSec / (busySlower ? busy.everySec : everySec), words };
  });
  // Time available per patient, by role: people × open minutes ÷ arrivals. Several steps of one role
  // share those people, so their times are added up too.
  const roles = roleNames.filter((r) => people(r) != null).map((role) => {
    const k = people(role); const mine = out.filter((s) => s.role === role);
    const totalSec = mine.reduce((t, s) => t + s.workSec, 0);
    const slower = mine.length > 1 && !mine.some((s) => s.slower) && Math.round(totalSec / k) > everySec;
    return { role, people: k, availableSec: k * everySec, totalSec, slower,
      words: `Together the ${role} steps take ${waitWords(totalSec)} a patient${k > 1 ? ` (${k} people)` : ''}: slower than the pace of one every ${every}.` };
  });
  return { enough: true, arrivals: n, openMinutes, running, perHour, everySec, line, leftOut, leftOutLine,
    busyArrivals: busy.arrivals, busyEverySec: busy.everySec, busyLine, steps: out,
    slower: out.filter((s) => s.slower).sort((a, b) => a.busySlower - b.busySlower || b.over - a.over || a.order - b.order),
    roles, rolesSlower: roles.filter((r) => r.slower), notSet, prompt };
}

// ---- the card under the bars ----
// The people a person entered for each role, per map, on this device only (a planning note, not a
// record of any person). Read and written through core.getMeta/setMeta.
const STAFF_KEY = 'pace-staff';
const META = 'font-size:.9375rem';
const FIELD = 'font:inherit;min-height:44px;padding:6px 10px;border:1.5px solid var(--line-strong);border-radius:10px;background:var(--surface);color:var(--ink);max-width:100%;box-sizing:border-box';
async function staffOf(core, mapId) { try { const v = await core.getMeta(STAFF_KEY, null); return { mine: (v && typeof v === 'object' && v[mapId]) || {} }; } catch { return { mine: {} }; } }

// The arrivals and open minutes of the clinic sessions that ran during the walks, through the
// command layer's own reads (ospeli_slots_sessions, ospeli_slots_appointments).
async function demandOf(ctx, records) {
  const times = records.flatMap((r) => [r.startedAt, r.finishedAt]).filter(Boolean).sort();
  if (!times.length) return [];
  const day = (iso) => iso.slice(0, 10);
  const back = (iso) => new Date(Date.parse(iso) - 86400000).toISOString();
  const forth = (iso) => new Date(Date.parse(iso) + 86400000).toISOString();
  let sessions = [];
  try {
    const out = await ctx.run('ospeli_slots_sessions', { from: day(back(times[0])), to: day(forth(times.at(-1))), sessionType: 'clinic', limit: 500 });
    sessions = out?.sessions || [];
  } catch { return []; }
  const groups = clinicsDuring(sessions, records);
  for (const g of groups) {
    g.arrivals = [];
    for (const se of g.sessions) {
      se.arrivals = [];
      try { const a = await ctx.run('ospeli_slots_appointments', { sessionId: se.id, limit: 500 }); se.arrivals = (a?.appointments || []).map((x) => x.arrivedAt).filter(Boolean); } catch { /* left out */ }
      g.arrivals.push(...se.arrivals);
    }
  }
  return groups;
}

// The clinic shown first: the most time in common with the walks, at the map's own site when the map says one
// (the example's Riverside map opened on the Central site's clinic).
async function firstClinic(core, m, groups) {
  try {
    const siteId = groups.length > 1 ? (await core.getMeta('process-maps', null))?.maps?.find((x) => x.id === m.id)?.siteId : null;
    if (siteId) {
      const siteOf = (await import('./sites-now.js')).siteFinder(await core.listEntities());
      return groups.find((g) => siteOf(g.placeId) === siteId) || groups[0];
    }
  } catch { /* the first one, as before */ }
  return groups[0];
}

// The card: the demand line, the people per role (a person enters them), and the steps slower than
// the pace. Drawn at once and filled when the Clinics reads answer, so the Result never waits on them.
// Kept when a clinic ran during the walks, or on a walk in Outpatients (where it says why there is
// no pace); otherwise it takes itself away. Nothing on it changes the map or the clinic.
// The walks where clinic arrivals are the demand: a clinic visit (Outpatients), a manager's whole-hospital
// walk, or a walk with no department. A scan, a sample or a ward is not paced by clinic arrivals, and
// its Result does not read the clinic record at all.
export const PACE_DEPARTMENTS = ['outpatients', 'whole-hospital', null];
export function paceCard({ ctx, core, m, records, list }) {
  if (!records?.length || !list?.length || !PACE_DEPARTMENTS.includes(m.walk?.department ?? null)) return null;
  const card = h('section', { class: 'card result-pace', 'aria-labelledby': 'pace-h', 'data-test': 'pace-card', 'data-state': 'reading', hidden: true });
  fill({ ctx, core, m, records, list, card }).catch(() => card.remove());
  return card;
}
async function fill({ ctx, core, m, records, list, card }) {
  const groups = await demandOf(ctx, records);
  if (!card.isConnected) return; // the page was left or drawn again meanwhile
  if (!groups.length && m.walk?.department !== 'outpatients') { card.remove(); return; }
  const steps = paceSteps(list, records);
  const [st, first] = await Promise.all([staffOf(core, m.id), firstClinic(core, m, groups)]);
  const ui = { pick: groups.some((g) => g.key === st.mine['@clinic']) ? st.mine['@clinic'] : first?.key || null };
  const save = async (patch) => {
    const mine = { ...st.mine, ...patch };
    for (const k of Object.keys(mine)) if (mine[k] == null) delete mine[k];
    st.mine = mine;
    // Inside the write queue, so two quick changes never lose one; other maps' entries are kept.
    try { await core.updateMeta(STAFF_KEY, (v) => ({ ...(v && typeof v === 'object' ? v : {}), [m.id]: mine }), {}); } catch { /* still shown */ }
    draw();
  };
  // One box per role for the life of the card: a draw puts the same boxes back, so a number being typed in
  // one is never wiped by the save of another, and draw() gives the focus back to the box it was in.
  const boxes = new Map();
  const saved = (role) => (Number.isInteger(st.mine[role]) ? String(st.mine[role]) : '');
  const boxOf = (role, id) => {
    if (!boxes.has(role)) boxes.set(role, h('input', { id, type: 'number', inputmode: 'numeric', min: '1', max: '50', step: '1', placeholder: 'Not set', 'data-test': 'pace-people', style: FIELD, 'data-role': role, value: saved(role),
      onchange: (e) => {
        ui.open = true; // a box was used, so the part is open: never drawn again closed over its own answer
        // An empty box clears the number; anything else must be a whole number from 1 to 50, or it is
        // refused in words and the saved number stays (#481 item 5: 0, -2 or 999999 were cleared silently).
        const raw = String(e.target.value ?? '').trim(); const v = Number(raw);
        if (raw && !(Number.isInteger(v) && v > 0 && v <= 50)) { ui.refused = { role, text: `“${raw}” is not taken: enter how many people, a whole number from 1 to 50.` }; e.target.value = saved(role); draw(); return; }
        ui.refused = null; save({ [role]: raw ? v : null });
      } }));
    return boxes.get(role);
  };
  function draw() {
    const typing = [...boxes.values()].find((b) => b === document.activeElement);
    const g = groups.find((x) => x.key === ui.pick) || null;
    const staff = {};
    for (const [k, v] of Object.entries(st.mine)) if (!k.startsWith('@') && Number.isInteger(v)) staff[k] = v;
    const p = paceOf({ sessions: g?.sessions || [], staff, steps, now: Date.now() });
    const roles = [...new Set(steps.map((s) => s.role))];
    const pick = groups.length > 1 ? h('div', { class: 'pace-pick', style: 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0;font-weight:700' },
      h('label', { for: 'pace-clinic' }, 'Clinic walked'),
      h('select', { id: 'pace-clinic', 'data-test': 'pace-clinic', style: FIELD, onchange: (e) => { ui.pick = e.target.value; save({ '@clinic': e.target.value }); } },
        groups.map((x) => h('option', { value: x.key, ...(x.key === ui.pick ? { selected: true } : {}) }, x.name)))) : null;
    const field = (role) => {
      const id = `pace-n-${roles.indexOf(role)}`;
      return h('div', { class: 'pace-field', style: 'display:grid;gap:4px;font-weight:700' },
        h('label', { for: id }, `People working as ${role}`),
        boxOf(role, id),
        ui.refused?.role === role ? h('p', { class: 'meta', role: 'alert', 'data-test': 'pace-people-refused', style: `${META};color:var(--ink);font-weight:700;margin:0` }, ui.refused.text) : null);
    };
    const flagged = p.slower.map((s) => h('li', { 'data-test': 'pace-slower', 'data-step': s.stepId }, h('b', {}, `${s.order}. ${s.name} (${s.role})`), ` ${s.words}`));
    const together = p.rolesSlower.map((r) => h('li', { 'data-test': 'pace-role-slower', 'data-role': r.role }, r.words));
    const keeps = p.steps.filter((s) => !s.slower);
    card.replaceChildren(...[
      h('h3', { id: 'pace-h' }, 'Demand beside the map'),
      g ? h('p', { class: 'meta', 'data-test': 'pace-clinic-name', style: META }, `From the “Arrived” taps in Clinics: ${g.name}.`) : null,
      pick,
      h('p', { class: 'pace-line', 'data-test': 'pace-line', style: 'font-size:1.0625rem;font-weight:700;margin:8px 0' }, p.line),
      p.enough ? h('p', { class: 'pace-busy', 'data-test': 'pace-busy', style: 'font-size:1.0625rem;font-weight:700;margin:8px 0' }, p.busyLine) : null,
      p.leftOutLine ? h('p', { class: 'meta', 'data-test': 'pace-left-out', style: META }, p.leftOutLine) : null,
      p.enough && (flagged.length || together.length) ? h('ul', { class: 'pace-flags', 'data-test': 'pace-flags', style: 'margin:8px 0;padding-left:20px;display:grid;gap:6px;border-left:4px solid var(--mango);padding:4px 0 4px 24px' }, flagged, together) : null,
      p.enough && keeps.length ? h('p', { class: 'meta', 'data-test': 'pace-keeps', style: META }, `Keeps up with the pace: ${keeps.map((s) => `${s.order}. ${s.name}`).join(', ')}.`) : null,
      p.enough && roles.length ? h('details', { class: 'pace-staff', 'data-test': 'pace-staff', ...(ui.open ? { open: true } : {}), ontoggle: (e) => { ui.open = e.target.open; } },
        h('summary', { style: 'min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:800;color:var(--sea-ink)' }, 'Compare each step with the pace (optional)'),
        h('p', { class: 'meta', 'data-test': 'pace-about', style: META }, 'This is about whether a step keeps up with arrivals, never about a person or how many staff to have.'),
        p.prompt ? h('p', { class: 'pace-prompt', 'data-test': 'pace-prompt', style: 'font-weight:700' }, p.prompt) : null,
        h('div', { class: 'pace-fields', style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));align-items:end;gap:10px;margin:4px 0 8px' }, roles.map(field)),
        h('p', { class: 'meta', style: META }, `${core.practice ? 'Practice: not saved.' : 'Saved on this device only.'} A role, never a name.`)) : null, // site faults, 28 Dec
      h('p', { class: 'meta', 'data-test': 'pace-note', style: META }, 'A suggestion to look at, not a finding: people decide. Step times are the hands-on times on these walks (the middle one when a step was walked more than once).')].filter(Boolean));
    if (typing?.isConnected) typing.focus({ preventScroll: true });
  }
  draw();
  card.hidden = false; card.dataset.state = 'ready';
}
