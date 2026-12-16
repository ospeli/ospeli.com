// The pre-made Example Polyclinic (pilot-1 gate, cold start under 3 s; docs/decisions/
// 2026-12-16-panel-pilot1-gate-calls.md item 3). A new phone reads data/example-polyclinic.json
// instead of making the example with the generator and every module's pack. What is checked:
//   - the shipped file is the generator's output at the reference hour (so it cannot drift; check.py
//     runs scripts/build-example.mjs --check too);
//   - moved by whole weeks and cut at that end, it is the generator's output at that hour, event for
//     event, budget lines included, across a month end and a year end;
//   - at any other hour it keeps only the 30 days up to the hour, and every event keeps its weekday
//     and clock time at the site, with every date in its data moved by the same weeks;
//   - the walks made for it end before now; cut at the story's end they are the generator's walks;
//   - the pre-made path reads neither the generator nor any module's pack;
//   - a phone set up from it is set up as the generator sets it up (meta, walks, nothing after now).
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateHospital } from '../../web/app/core/generator.js';
import { seedBudgets } from '../../web/app/core/budgets.js';
import { premadeEvents, finishPremadeExample, weeksTo, WEEK, PREMADE_REF, PREMADE_DAYS, PREMADE_URL, unpackPremade } from '../../web/app/core/example-premade.js';
import { storeExampleWalks } from '../../web/app/core/example-month.js';
import { UTC_OFFSET_MINUTES, EXAMPLES } from '../../web/app/core/example-site.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { buildExample } from '../../scripts/build-example.mjs';

const APP = fileURLToPath(new URL('../../web/app/', import.meta.url));
const TEXT = readFileSync(resolve(APP, PREMADE_URL), 'utf8');
const FILE = unpackPremade(JSON.parse(TEXT)); // the file is packed (packPremade); unpacked, the generator's events
const REF = Date.parse(PREMADE_REF);
const DAY = 24 * 3600e3;
const at = (ms) => new Date(ms).toISOString();

test('the shipped example file is the generator\'s output at the reference hour', () => {
  assert.equal(TEXT, buildExample(), 'run node scripts/build-example.mjs');
  assert.equal(FILE.ref, PREMADE_REF);
  assert.equal(FILE.days, PREMADE_DAYS);
  assert.equal(FILE.example, 'polyclinic');
  assert.ok(FILE.events.length > 5000);
  assert.ok(!FILE.events.some((e) => e.type.startsWith('budget.')), 'budget lines are made on the phone');
});

test('moved by whole weeks, the file is the generator\'s output at that hour, event for event', () => {
  for (const k of [0, 1, 5, 9, 30, 60]) {
    const end = at(REF + k * WEEK);
    const want = generateHospital({ end, days: PREMADE_DAYS, example: 'polyclinic' }).events;
    const have = premadeEvents(FILE, { end, days: PREMADE_DAYS, seedBudgets });
    assert.equal(have.length, want.length, `${k} weeks on: as many events`);
    assert.deepEqual(have, want, `${k} weeks on (${end}): the same events`);
  }
});

test('at any hour the file gives the 30 days up to that hour, each event on its own weekday and clock time', () => {
  const local = (iso) => { const d = new Date(Date.parse(iso) + UTC_OFFSET_MINUTES * 60e3); return `${d.getUTCDay()} ${d.toISOString().slice(11, 19)}`; };
  for (const end of [at(REF + 9 * WEEK + 2 * DAY + 13 * 3600e3), at(REF + 30 * WEEK + 6 * DAY + 23 * 3600e3), at(REF + 3600e3)]) {
    const k = weeksTo(PREMADE_REF, end);
    assert.ok(REF + k * WEEK >= Date.parse(end) && REF + k * WEEK - Date.parse(end) < WEEK, 'moved to the week of the hour');
    const events = premadeEvents(FILE, { end, seedBudgets });
    assert.ok(events.length > 5000, `${end}: a month of events`);
    assert.ok(events.every((e) => e.at <= end && Date.parse(e.at) >= Date.parse(end) - 30 * DAY), `${end}: nothing after the hour, nothing older than 30 days`);
    assert.ok(events.some((e) => Date.parse(end) - Date.parse(e.at) < DAY), `${end}: the last day has events`);
    const source = new Map(FILE.events.map((e) => [`${e.type} ${e.subject} ${e.actorRole}`, e]));
    let checked = 0;
    for (const e of events) {
      const s = source.get(`${e.type} ${e.subject} ${e.actorRole}`);
      if (!s || s.at !== at(Date.parse(e.at) - k * WEEK)) continue;
      checked += 1;
      assert.equal(local(e.at), local(s.at), 'same weekday and clock time at the site');
      if (e.type === 'session.planned') assert.equal(Date.parse(`${e.data.date}T00:00:00Z`) - Date.parse(`${s.data.date}T00:00:00Z`), k * WEEK, 'a clinic\'s date moves with it');
      if (e.type === 'feedback.logged') assert.equal(Date.parse(e.data.receivedAt) - Date.parse(s.data.receivedAt), k * WEEK, 'a time in the data moves with it');
    }
    assert.ok(checked > 4000, `${end}: most events found in the file (${checked})`);
  }
});

test('the walks end before now; at the story\'s own end they are the generator\'s walks', async () => {
  const end = at(REF + 4 * WEEK);
  const read = async (opts) => {
    const core = await Core.open({ adapter: new MemoryAdapter() });
    await storeExampleWalks(core, { example: 'polyclinic', ...opts });
    return { maps: await core.getMeta('process-maps'), walks: await core.getMeta('process-walks') };
  };
  const whole = await read({ end });
  assert.deepEqual(await read({ end, cut: end }), whole, 'cut at the end: unchanged');
  const now = at(REF + 4 * WEEK - 4 * DAY - 5 * 3600e3);
  const cut = await read({ end, cut: now });
  const times = (w) => JSON.stringify(w).match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g);
  assert.ok(times(cut).every((t) => t <= now), 'no time in the walks or maps after now');
  assert.ok(cut.walks.walks.length < whole.walks.walks.length && cut.walks.walks.length >= 12, 'the last week\'s later walks are left out, the rest kept');
  const kept = new Set(cut.walks.walks.map((w) => w.startedAt));
  assert.ok([...kept].every((t) => whole.walks.walks.some((w) => w.startedAt === t)), 'the walks kept are walks as made');
  assert.ok(whole.walks.walks.filter((w) => !kept.has(w.startedAt)).every((w) => Date.parse(w.startedAt) > Date.parse(now) - 5 * 3600e3), 'only walks near or after now are left out');
});

// Every file a module's static imports read in; with dynamic: its own import() calls too, and what
// those read in statically (what the pre-made path asks for when it runs).
function graph(entry, { dynamic = false } = {}) {
  const seen = new Set();
  const STATIC = /^\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm;
  const walk = (f, follow) => {
    if (seen.has(f)) return;
    seen.add(f);
    const src = readFileSync(f, 'utf8');
    for (let m; (m = STATIC.exec(src));) { const p = m[1] || m[2]; if (p.startsWith('.')) walk(resolve(dirname(f), p), follow); }
    if (follow) for (const m of src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) if (m[1].startsWith('.')) walk(resolve(dirname(f), m[1]), false);
  };
  walk(resolve(APP, entry), dynamic);
  return [...seen].map((f) => f.slice(APP.length));
}

test('the pre-made path reads neither the generator nor any module\'s pack', () => {
  // The walk commands are the core's own (core/command-registry.js, which the first screen reads anyway).
  const files = graph('core/example-premade.js', { dynamic: true });
  assert.ok(files.includes('core/command-registry.js') && files.includes('core/budgets.js'), 'the walk commands and the budget lines');
  for (const f of ['core/generator.js', 'core/modules.js', 'core/commands.js', 'core/shared-commands.js']) assert.ok(!files.includes(f), `not ${f}`);
  assert.deepEqual(files.filter((f) => /^modules\/[a-z-]+\/commands\.js$/.test(f) && f !== 'modules/clinics/commands.js'), [], 'no other module\'s pack');
});

test('a phone set up from the file is set up as the generator sets it up', async () => {
  const end = at(REF + 11 * WEEK - 2 * DAY - 7 * 3600e3);
  const core = await Core.open({ adapter: new MemoryAdapter() });
  await core.setMeta('setup', 'started');
  const res = await finishPremadeExample(core, { end, example: 'polyclinic', file: FILE });
  assert.equal(await core.getMeta('setup'), 'done');
  const meta = await core.getMeta('generator');
  assert.deepEqual(meta, { seed: FILE.seed, end, days: 30, hospital: EXAMPLES.polyclinic.name, example: 'polyclinic', premade: PREMADE_REF });
  assert.equal(await core.eventCount(), res.events);
  const maps = await core.getMeta('process-maps');
  assert.equal(maps.maps.length, 2, 'both sites\' walked maps');
  assert.ok(JSON.stringify([maps, await core.getMeta('process-walks')]).match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g).every((t) => t <= end), 'no walk after now');
});
