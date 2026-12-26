// Cold-start gate (docs/decisions/2026-12-16-panel-pilot1-gate-calls.md item 3): what a new phone asks
// for before the app's first line runs. What is checked:
//   - index.html asks for every file app.js imports (its static imports, all levels) at once, as
//     modulepreload links, and for nothing else, so the files come in together and not one level at a
//     time (each level is a round trip on a slow network);
//   - the walk's own code (core/walk.js, about 30 kB compressed) is not among them: the walk ribbon on
//     every screen reads its clock words from core/durations.js;
//   - a new phone's example is asked for in one go: the file, the budget lines' code and the walks,
//     which need no file and are made while it arrives (core/example-premade.js startPremade), and the
//     walks so made are the ones storeExampleWalks would make.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('../../web/app/', import.meta.url));

function staticGraph(entry) {
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    const src = readFileSync(f, 'utf8');
    const re = /^\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm;
    for (let m; (m = re.exec(src));) { const p = m[1] || m[2]; if (p.startsWith('.')) walk(resolve(dirname(f), p)); }
  };
  walk(resolve(APP, entry));
  return [...seen].map((f) => f.slice(APP.length));
}

test('index.html preloads exactly the files app.js imports, and the walk code is not one of them', () => {
  const html = readFileSync(resolve(APP, 'index.html'), 'utf8');
  const preloaded = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  const graph = staticGraph('app.js').filter((f) => f !== 'app.js');
  assert.deepEqual([...preloaded].sort(), [...graph].sort(), 'modulepreload links = app.js static imports');
  assert.equal(new Set(preloaded).size, preloaded.length, 'each once');
  assert.ok(!graph.includes('core/walk.js'), 'core/walk.js is not read before the app starts');
  const sw = readFileSync(resolve(APP, 'sw.js'), 'utf8');
  for (const f of preloaded) assert.ok(sw.includes(`'${f}'`) || sw.includes(`"${f}"`) || sw.includes(f), `${f} is precached`);
});

test('the walk clock words are the same from core/durations.js and core/walk.js', async () => {
  const d = await import('../../web/app/core/durations.js');
  const w = await import('../../web/app/core/walk.js');
  assert.equal(d.fmtClock, w.fmtClock);
  assert.deepEqual([0, 59, 61, 3599, 3600, 3725, -5, 'x'].map(d.fmtClock), ['0:00', '0:59', '1:01', '59:59', '1:00:00', '1:02:05', '0:00', '0:00']);
});

test('a new phone\'s example is asked for in one go, and the walks made early are the ones stored', async () => {
  const P = await import('../../web/app/core/example-premade.js');
  const M = await import('../../web/app/core/example-month.js');
  const { Core } = await import('../../web/app/core/core.js');
  const { MemoryAdapter } = await import('../../web/app/core/db.js');
  const file = JSON.parse(readFileSync(resolve(APP, P.PREMADE_URL), 'utf8'));
  const end = new Date(Date.parse(P.PREMADE_REF) + 9 * P.WEEK + 2 * 24 * 3600e3 + 13 * 3600e3).toISOString();
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async (url) => { asked += 1; const text = readFileSync(resolve(APP, url), 'utf8'); return { ok: true, json: async () => JSON.parse(text) }; };
  try {
    const started = P.startPremade({ end, example: 'polyclinic' });
    assert.equal(asked, 2, 'the file and the walks are asked for at once');
    const [early, again] = await Promise.all([started.walks, M.exampleWalks({ end: new Date(Date.parse(P.PREMADE_REF) + P.weeksTo(P.PREMADE_REF, end) * P.WEEK).toISOString(), cut: end })]);
    assert.deepEqual(early, again, 'the walks need no file, and the pre-made ones are the commands\' own');
    const a = await Core.open({ adapter: new MemoryAdapter() });
    const b = await Core.open({ adapter: new MemoryAdapter() });
    await P.finishPremadeExample(a, { end, example: 'polyclinic', started });
    await P.finishPremadeExample(b, { end, example: 'polyclinic', file });
    for (const k of ['process-maps', 'process-walks', 'generator', 'setup']) assert.deepEqual(await a.getMeta(k), await b.getMeta(k), k);
    assert.equal(await a.eventCount(), await b.eventCount());
    // Walks made for another hour are made again for the hour given.
    const other = P.startPremade({ end: new Date(Date.parse(end) - 2 * 24 * 3600e3).toISOString(), example: 'polyclinic' });
    const c = await Core.open({ adapter: new MemoryAdapter() });
    await P.finishPremadeExample(c, { end, example: 'polyclinic', started: other });
    assert.deepEqual(await c.getMeta('process-walks'), await b.getMeta('process-walks'), 'walks for the hour given');
  } finally { globalThis.fetch = realFetch; }
});

test('a new phone at Example Polyclinic asks for its first screen\'s files together, all of them', async () => {
  const { FIRST_FILES } = await import('../../web/app/modules/first-open.js');
  const app = new Set(staticGraph('app.js'));
  const want = new Set(['modules/clinics/view.js', 'core/command-registry.js', 'core/example-premade.js'].flatMap((e) => staticGraph(e)).filter((f) => !app.has(f)));
  want.add('core/budgets.js'); // the budget lines, made on the phone
  const { PREMADE_URL } = await import('../../web/app/core/example-premade.js');
  want.add(PREMADE_URL); // the pre-made example itself, first
  want.add('modules/clinics/style.css'); // the clinic queue's own style
  const files = FIRST_FILES.polyclinic;
  assert.deepEqual([...files].sort(), [...want].sort(), 'the clinic queue, the walk commands and the pre-made example, beyond app.js');
  assert.equal(new Set(files).size, files.length, 'each once');
  assert.equal(files[0], PREMADE_URL, 'the example file is asked for first');
  const app2 = readFileSync(resolve(APP, 'app.js'), 'utf8');
  assert.match(app2, /const firstFiles = opens && !byLink && FIRST_FILES\[example\][\s\S]*firstWalksFile\(example, currentHour\(\)\)[\s\S]*rel: 'preload', as: 'fetch', crossOrigin: 'anonymous'/, 'app.js asks for them once the first screen is known, the walks file with the example file');
});

test('the packed example file unpacks to the very events packed, key order kept', async () => {
  const P = await import('../../web/app/core/example-premade.js');
  const packed = JSON.parse(readFileSync(resolve(APP, P.PREMADE_URL), 'utf8'));
  assert.ok(!('events' in packed) && packed.seq.length > 5000, 'packed: no event objects in the file');
  const file = P.unpackPremade(packed);
  assert.equal(JSON.stringify(P.unpackPremade(JSON.parse(JSON.stringify(P.packPremade(file))))), JSON.stringify(file), 'pack then unpack is the same text');
  assert.equal(P.unpackPremade(file), file, 'an unpacked file is taken as it is');
});

test('the pre-made walks are the walk commands\' own, at every hour of the week, and precached', { timeout: 300e3 }, async () => {
  const P = await import('../../web/app/core/example-premade.js');
  const M = await import('../../web/app/core/example-month.js');
  const sw = readFileSync(resolve(APP, 'sw.js'), 'utf8');
  const realFetch = globalThis.fetch;
  const asked = new Set();
  globalThis.fetch = async (url) => {
    asked.add(url);
    try { const text = readFileSync(resolve(APP, url), 'utf8'); return { ok: true, json: async () => JSON.parse(text) }; } catch { return { ok: false, status: 404 }; }
  };
  try {
    const k = 9;
    const end = new Date(Date.parse(P.PREMADE_REF) + k * P.WEEK).toISOString();
    for (let h = 0; h < 7 * 24; h += 1) {
      const cut = new Date(Date.parse(end) - h * 3600e3).toISOString();
      assert.deepEqual(await P.premadeWalks({ end, cut }), await M.exampleWalks({ end, cut }), `${h} hours before the story's end`);
    }
    // Further on and further back too, a few hours.
    for (const [w, h] of [[0, 5], [1, 100], [53, 30], [120, 167]]) {
      const e = new Date(Date.parse(P.PREMADE_REF) + w * P.WEEK).toISOString();
      const cut = new Date(Date.parse(e) - h * 3600e3).toISOString();
      assert.deepEqual(await P.premadeWalks({ end: e, cut }), await M.exampleWalks({ end: e, cut }), `${w} weeks on, ${h} hours before`);
    }
    for (const url of asked) assert.ok(sw.includes(`'${url}'`), `${url} is precached`);
    assert.equal(asked.size, 6, 'six walk files');
    // No file the app never asks for is left behind, in the folder or in the service worker's list.
    const named = [...sw.matchAll(/'(data\/example-walks-[\d-]+\.json)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(named, [...asked].sort(), 'the service worker names these files and no other');
    assert.deepEqual(readdirSync(resolve(APP, 'data')).filter((f) => f.startsWith('example-walks-')).map((f) => `data/${f}`).sort(), named, 'the folder holds these files and no other');
    await assert.rejects(P.premadeWalks({ end: new Date(Date.parse(end) - 3600e3).toISOString() }), /no pre-made walks/, 'only for a story that ends whole weeks on');
  } finally { globalThis.fetch = realFetch; }
});

test('a new phone moves and stores the pre-made example while its first screen arrives, after the first open\'s trail entry', () => {
  const app = readFileSync(resolve(APP, 'app.js'), 'utf8');
  const record = app.indexOf("'department.changed', null, { from: null, to: opens.department, why: 'first-open' }");
  const early = app.indexOf('if (premadeNow) core.startHistory();');
  const route = app.indexOf('await route(ctx);', early);
  assert.ok(record > 0 && early > record && route > early, 'started after the first open\'s trail entry, before the first screen');
  assert.match(app, /premadeNow = !!premade;/, 'only for the pre-made example');
});

test('the brand font waits on a phone with no saved release, and is asked for on every path', () => {
  const html = readFileSync(resolve(APP, 'index.html'), 'utf8');
  const boot = readFileSync(resolve(APP, 'boot.js'), 'utf8');
  const css = readFileSync(resolve(APP, 'app.css'), 'utf8');
  const app = readFileSync(resolve(APP, 'app.js'), 'utf8');
  assert.doesNotMatch(html, /as="font"/, 'no font asked for by the page itself');
  assert.match(html, /<html lang="en" data-fonts="later">/, 'the page starts in the system font, before any script has run');
  assert.match(boot, /navigator\.serviceWorker\.controller\)[\s\S]*rel = 'preload'; l\.as = 'font'[\s\S]*root\.removeAttribute\('data-fonts'\)/, 'a saved release asks for it at once and draws in it');
  assert.match(css, /html\[data-fonts="later"\] \{ --font: 'Segoe UI', system-ui, sans-serif; \}/, 'the system font meanwhile');
  assert.match(css, /--font: 'Nunito', 'Segoe UI', system-ui, sans-serif;/, 'Nunito stays the brand font');
  for (const at of ["if (ON_SITE_SERVER) { fontsNow();", 'if (!premadeNow) fontsNow();', "mark('now-drawn'); // the first useful screen is on the phone (scripts/first-open.mjs)\n  fontsNow();", 'console.error(err);\n  fontsNow();']) assert.ok(app.includes(at), `fontsNow: ${at.split('\n')[0]}`);
});

test('the walk file a new phone asks for first is the one premadeWalks reads, at every hour of the week', async () => {
  const P = await import('../../web/app/core/example-premade.js');
  const { firstWalksFile, FIRST_WALKS } = await import('../../web/app/modules/first-open.js');
  assert.equal(FIRST_WALKS.polyclinic.ref, P.PREMADE_REF);
  for (const weeks of [0, 3, 60]) {
    const storyEnd = Date.parse(P.PREMADE_REF) + weeks * P.WEEK;
    for (let h = 0; h < 7 * 24; h += 1) {
      const end = new Date(storyEnd - h * 3600e3).toISOString();
      if (Date.parse(end) < Date.parse(P.PREMADE_REF)) continue;
      const story = new Date(Date.parse(P.PREMADE_REF) + P.weeksTo(P.PREMADE_REF, end) * P.WEEK).toISOString();
      assert.equal(firstWalksFile('polyclinic', end), P.walksUrl(P.walkCounts({ end: story, cut: end })), `${weeks} weeks on, ${h} hours before the story's end`);
    }
  }
  assert.equal(firstWalksFile('hospital', P.PREMADE_REF), null);
});
