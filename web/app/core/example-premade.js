// The pre-made Example Polyclinic (pilot-1 gate, cold start under 3 s; panel 16 Dec item 3).
// A new phone used to make the example's month with core/generator.js, which reads every module's
// pack. It now reads one file instead: data/example-polyclinic.json, the generator's own output at
// a fixed reference hour over 37 days (a month and a week), written by scripts/build-example.mjs and
// checked against the generator by tests/unit/example-premade.test.mjs and scripts/check.py.
// On first open the file is moved forward by whole weeks to the week of now, so every weekday and
// clinic clock time stays as made, and every event after the current hour is left out: the example's
// own "today" may sit up to a week ahead and is then cut at now. Moved by exactly whole weeks and cut
// at that end, it is the generator's output at that hour, event for event (the unit test checks it).
// Not in the file: the budget lines (core/budgets.js), which follow calendar months, so they are made
// here for the window, on their own random stream, as the generator does; and the walks, made here
// with the walk commands (core/example-month.js), so no walk lies after now.
// Synthetic data only: the generator's fictional example, nothing else.

import { rng, hashOf } from './rng.js';
import { DEFAULT_SEED, EXAMPLES, buildPolyclinicModel } from './example-site.js';
import { storeExampleWalks, exampleWalks, walkPlans } from './example-month.js';

const DAY = 24 * 3600e3;
export const WEEK = 7 * DAY;
export const PREMADE_URL = 'data/example-polyclinic.json';
// The reference hour and the file's length. A change here, or to the generator, needs the file made
// again: node scripts/build-example.mjs (check.py says so).
export const PREMADE_REF = '2026-11-02T04:00:00.000Z'; // a Monday, midnight at the example's offset
export const PREMADE_DAYS = 37;
export const PREMADE_EXAMPLES = ['polyclinic'];

// What the file holds: the generator's events at the reference hour over 37 days, budget lines left out.
export const isBudget = (e) => e.type.startsWith('budget.');
export function premadeFile({ events, meta }) {
  return { ref: meta.end, days: meta.days, seed: meta.seed, example: meta.example, hospital: meta.hospital, events: events.filter((e) => !isBudget(e)) };
}

// The file is kept packed (cold-start gate: under half the bytes): each event's type, role and data
// keys in their order once, as a shape (null keys: no data); then, in event order, each event's shape
// (seq) and its seconds after the one before (dt); and for each shape its events' subjects and data
// values, a column each (cols). unpackPremade gives back the events exactly, key order kept.
export function packPremade(f) {
  const shapes = []; const index = new Map(); const seq = []; const dt = []; const cols = [];
  let last = Date.parse(f.ref);
  for (const e of f.events) {
    const keys = e.data == null ? null : Object.keys(e.data);
    const key = JSON.stringify([e.type, e.actorRole, keys]);
    if (!index.has(key)) { index.set(key, shapes.length); shapes.push([e.type, e.actorRole, keys]); cols.push([[], ...(keys || []).map(() => [])]); }
    const t = Date.parse(e.at);
    if (t % 1000 || e.data === undefined) throw new Error('an event the packed file cannot keep');
    const i = index.get(key);
    seq.push(i); dt.push((t - last) / 1000); last = t;
    cols[i][0].push(e.subject);
    (keys || []).forEach((k, j) => cols[i][j + 1].push(e.data[k]));
  }
  const { events, ...head } = f;
  return { ...head, shapes, seq, dt, cols };
}
export function unpackPremade(p) {
  if (Array.isArray(p.events)) return p;
  const { shapes, seq, dt, cols, ...head } = p;
  let t = Date.parse(p.ref);
  const next = shapes.map(() => 0);
  const events = seq.map((i, n) => {
    const [type, actorRole, keys] = shapes[i];
    const c = cols[i]; const k = next[i]++;
    t += dt[n] * 1000;
    let data = null;
    if (keys) { data = {}; for (let j = 0; j < keys.length; j++) data[keys[j]] = c[j + 1][k]; }
    return { type, subject: c[0][k], actorRole, at: new Date(t).toISOString(), data };
  });
  return { ...head, events };
}

// Whole weeks to move the file by so its end is at or after `end`, less than a week later.
export const weeksTo = (ref, end) => Math.ceil((Date.parse(end) - Date.parse(ref)) / WEEK);

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const iso = (t) => new Date(Math.round(t / 1000) * 1000).toISOString();
// Every time and every date in an event's data moves with it (a session's date, a due date).
export function moved(x, by) {
  if (typeof x === 'string') {
    if (ISO_TIME.test(x)) return iso(Date.parse(x) + by);
    if (ISO_DAY.test(x)) return new Date(Date.parse(`${x}T00:00:00Z`) + by).toISOString().slice(0, 10);
    return x;
  }
  if (Array.isArray(x)) return x.map((v) => moved(v, by));
  if (x && typeof x === 'object') { const o = {}; for (const k of Object.keys(x)) o[k] = moved(x[k], by); return o; }
  return x;
}

// The example's events for the `days` before `end` (an hour), from the file: moved by whole weeks,
// cut at `end`, with the budget lines made for the window. Sorted as the generator sorts them.
// budgets: core/budgets.js's seedBudgets (passed in, so this file reads no more than it needs).
export function premadeEvents(file, { end, days = 30, seedBudgets }) {
  const endMs = Date.parse(end);
  const startMs = endMs - days * DAY;
  const by = weeksTo(file.ref, end) * WEEK;
  if (Date.parse(file.ref) + by - file.days * DAY > startMs) throw new Error('the pre-made example is shorter than the window asked for');
  // The file is in the generator's order (by the exact time, which its seconds do not keep); moving
  // it keeps that order. The budget lines are merged in by time, kind and subject, as the generator sorts.
  const kept = [];
  for (const e of file.events) {
    const t = Date.parse(e.at) + by;
    if (t > endMs || t < startMs) continue;
    kept.push({ type: e.type, subject: e.subject, actorRole: e.actorRole, at: iso(t), data: e.data == null ? null : moved(e.data, by) });
  }
  const offsetMinutes = buildPolyclinicModel().find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const budget = seedBudgets({ r: rng((file.seed ^ hashOf('budgets')) >>> 0), startMs, endMs, offsetMinutes })
    .filter((e) => e.t <= endMs && e.t >= startMs)
    .sort((a, b) => a.t - b.t || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) || (a.subject < b.subject ? -1 : 1))
    .map((e) => ({ type: e.type, subject: e.subject, actorRole: e.actorRole, at: iso(e.t), data: e.data ?? null }));
  const before = (a, b) => a.at < b.at || (a.at === b.at && (a.type < b.type || (a.type === b.type && a.subject < b.subject)));
  const out = [];
  let i = 0;
  for (const e of kept) { while (i < budget.length && before(budget[i], e)) out.push(budget[i++]); out.push(e); }
  while (i < budget.length) out.push(budget[i++]);
  return out;
}

// Read the file (the service worker keeps it with the release).
export async function fetchPremade(url = PREMADE_URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`the pre-made example did not load (${res.status})`);
  return unpackPremade(await res.json());
}

// The walks belong to the story that ends with the moved file; none is kept after now.
const storyEnd = (ref, end) => new Date(Date.parse(ref) + weeksTo(ref, end) * WEEK).toISOString();

// The example's walks come pre-made too (cold-start gate: making them with the walk commands is the
// most work a new phone does). They depend on the story's end only through whole weeks, and on now
// only through how many walks each site has had by then, so a file for each pair of counts, made at
// the reference hour, moved by whole weeks, is what the walk commands make (unit-tested at every
// hour of a week). scripts/build-example.mjs writes the files; if one cannot be read, the walk
// commands make the walks as before.
export const walksUrl = (counts) => `data/example-walks-${counts.join('-')}.json`;
const walkStream = (seed) => rng((seed ^ hashOf('example-walks')) >>> 0);
const exampleOffset = () => buildPolyclinicModel().find((e) => e.type === 'site')?.utcOffsetMinutes ?? 0; // as exampleWalks reads it
// How many walks each site has had by `cut`, in a story that ends at `end` (walkPlans, no commands).
export function walkCounts({ seed = DEFAULT_SEED, end, cut = end }) {
  return walkPlans({ r: walkStream(seed), endMs: Date.parse(end), offsetMinutes: exampleOffset(), cutMs: Date.parse(cut) }).map((site) => site.walks.length);
}
// The walks for a story that ends at `end` (whole weeks after the reference hour), cut at `cut`.
export async function premadeWalks({ seed = DEFAULT_SEED, end, cut = end }) {
  const by = Date.parse(end) - Date.parse(PREMADE_REF);
  if (seed !== DEFAULT_SEED || by < 0 || by % WEEK) throw new Error('no pre-made walks for this story');
  const res = await fetch(walksUrl(walkCounts({ seed, end, cut })));
  if (!res.ok) throw new Error(`the pre-made walks did not load (${res.status})`);
  return moved(await res.json(), by);
}

// Everything a new phone needs for the example, asked for at once (cold-start gate): the file, the
// budget lines' code and the walks. The walks need only the seed, the reference hour and now, not the
// file, so they are read (or made) while the file is still arriving. finishPremadeExample takes this as
// `started`; walks made for another hour or seed than it is given are made again there.
export function startPremade({ end, example = 'polyclinic', seed = DEFAULT_SEED, url = PREMADE_URL } = {}) {
  const file = fetchPremade(url);
  const budgets = import('./budgets.js');
  const story = { seed, end: storyEnd(PREMADE_REF, end), cut: end };
  const walks = premadeWalks(story).catch(() => exampleWalks(story));
  for (const p of [file, budgets, walks]) p.catch(() => { /* finishPremadeExample reports it */ });
  return { end, example, seed, file, budgets, walks };
}

// The pre-made path's finishSyntheticHospital (core/generator.js): the walks, then the events, then
// "done". Same settings and meta as the generator's, with `premade` naming the file's reference hour.
export async function finishPremadeExample(core, { end, days = 30, chunk, onBuilt, example = 'polyclinic', file, started = null } = {}) {
  if (!PREMADE_EXAMPLES.includes(example)) throw new Error(`no pre-made example ${example}`);
  const [read, { seedBudgets }] = await Promise.all([file || started?.file || fetchPremade(), started?.budgets || import('./budgets.js')]);
  const data = unpackPremade(read);
  const events = premadeEvents(data, { end, days, seedBudgets });
  try { performance.mark('ospeli:site-made'); } catch { /* no marks here */ }
  const seed = data.seed ?? DEFAULT_SEED;
  const same = started && started.end === end && started.seed === seed && started.example === example && data.ref === PREMADE_REF;
  await storeExampleWalks(core, { seed, end: storyEnd(data.ref, end), cut: end, example, made: same ? started.walks : null });
  await core.appendEventsInParts(events, 'system', `${days} days of synthetic events, seed ${seed}`, { chunk, onBuilt });
  await core.setMeta('generator', { seed, end: iso(Date.parse(end)), days, hospital: EXAMPLES[example].name, example, premade: data.ref });
  await core.setMeta('setup', 'done');
  try { performance.mark('ospeli:site-stored'); } catch { /* no marks here */ }
  return { events: events.length };
}
