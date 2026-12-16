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
import { readFileSync } from 'node:fs';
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
  globalThis.fetch = async () => { asked += 1; return { ok: true, json: async () => file }; };
  try {
    const started = P.startPremade({ end, example: 'polyclinic' });
    assert.equal(asked, 1, 'the file is asked for at once');
    const [early, again] = await Promise.all([started.walks, M.exampleWalks({ end: new Date(Date.parse(P.PREMADE_REF) + P.weeksTo(P.PREMADE_REF, end) * P.WEEK).toISOString(), cut: end })]);
    assert.deepEqual(early, again, 'the walks need no file');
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
