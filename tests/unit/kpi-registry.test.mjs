// KPI registry (ospeli/ospeli#262): every measure, the core's and each module pack's, can be counted
// for a chosen period from the event log through one pure contract, and a KPI with no counting
// function reads "Not counted yet", never 0. The pack functions give the same number as the pack's
// own page for the same window (so nothing is counted twice, two ways). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { KPIS, computeKpi } from '../../web/app/core/kpi.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { runCommand, CommandError, KPI_REGISTRY, kpiReads } from '../../web/app/core/commands.js';
import { buildRegistry, computeAt, describe, NOT_COUNTED_TEXT } from '../../web/app/core/kpi-registry.js';

const NOW = '2026-11-06T15:20:00.000Z'; // not a local midnight, so dated measures cover whole days
const DAY = 864e5;
const human = (role) => ({ type: 'human', role });
const ago = (days, from = NOW) => new Date(Date.parse(from) - days * DAY).toISOString();

// ---- the contract, on a fake pack ----
const fakePack = (over = {}) => ({
  id: 'demo',
  KPIS: [
    { id: 'jobs-done', name: 'Jobs done', unit: 'count', definition: 'Jobs done in the period.', counts: 'Jobs done.', outOf: 'None (a count).', leavesOut: 'Jobs not done.', source: 'local definition', target: null, targetText: 'Track the trend' },
    { id: 'jobs-open', name: 'Jobs open', unit: 'count', definition: 'Jobs open at the end.', counts: 'Open jobs.', outOf: 'None (a count).', leavesOut: 'Done jobs.', source: 'local definition', target: null, targetText: 'Track the trend' },
    { id: 'not-yet', name: 'Not yet', unit: '%', definition: 'A share nobody counts yet.', source: 'local definition', target: null, targetText: '' },
  ],
  KPI_COMPUTE: {
    'jobs-done': (events, { since, until }) => { const n = events.filter((e) => e.type === 'demo.done' && e.at >= since && e.at < until).length; return { value: n, numerator: n, denominator: null }; },
    'jobs-open': { when: 'point', compute: (events, { until }) => { const open = new Set(); for (const e of events) { if (e.at >= until) continue; if (e.type === 'demo.opened') open.add(e.subject); if (e.type === 'demo.done') open.delete(e.subject); } return { value: open.size }; } },
  },
  ...over,
});
const LOG = [
  { type: 'demo.opened', subject: 'j1', at: '2026-11-01T08:00:00.000Z' },
  { type: 'demo.opened', subject: 'j2', at: '2026-11-01T09:00:00.000Z' },
  { type: 'demo.done', subject: 'j1', at: '2026-11-02T10:00:00.000Z' },
  { type: 'demo.opened', subject: 'j3', at: '2026-11-03T08:00:00.000Z' },
  { type: 'demo.done', subject: 'j3', at: '2026-11-04T08:00:00.000Z' },
];

test('registry: core KPIs keep their ids and definitions; pack KPIs are listed as <module>.<id> with their own words', () => {
  const reg = buildRegistry(KPIS, computeKpi, [fakePack()]);
  for (const k of KPIS) {
    const e = reg.find((x) => x.id === k.id);
    assert.ok(e, `core ${k.id} is listed under its own id`);
    assert.equal(e.module, 'core');
    assert.equal(e.counts, k.numerator); assert.equal(e.outOf, k.denominator); assert.equal(e.leavesOut, k.exclusions); assert.equal(e.source, k.source);
    assert.equal(e.counted, true);
  }
  assert.equal(reg.find((e) => e.id === 'occupancy').when, 'point');
  assert.equal(reg.find((e) => e.id === 'alos').when, 'period');
  const done = reg.find((e) => e.id === 'demo.jobs-done');
  assert.deepEqual([done.module, done.kpiId, done.name, done.definition, done.source, done.when, done.counted], ['demo', 'jobs-done', 'Jobs done', 'Jobs done in the period.', 'local definition', 'period', true]);
  assert.equal(reg.find((e) => e.id === 'demo.jobs-open').when, 'point');
  assert.equal(reg.find((e) => e.id === 'demo.not-yet').counted, false);
  assert.ok(Object.isFrozen(reg) && Object.isFrozen(done));
  assert.equal(typeof describe(done).compute, 'undefined', 'a read gets plain data');
});

test('counting a period: hand-checked on a hand-built log; a point KPI is counted at the end of the window', () => {
  const reg = buildRegistry(KPIS, computeKpi, [fakePack()]);
  const at = (id, since, until) => computeAt(reg.find((e) => e.id === id), LOG, { since, until });
  // 2 Nov to 5 Nov: j1 done 2 Nov, j3 done 4 Nov -> 2.
  const done = at('demo.jobs-done', '2026-11-02T00:00:00.000Z', '2026-11-05T00:00:00.000Z');
  assert.deepEqual([done.counted, done.status, done.value, done.numerator, done.text], [true, 'counted', 2, 2, null]);
  // 3 Nov only: none done that day -> a counted 0, not "not counted".
  const none = at('demo.jobs-done', '2026-11-03T00:00:00.000Z', '2026-11-04T00:00:00.000Z');
  assert.deepEqual([none.counted, none.status, none.value], [true, 'counted', 0]);
  // Open at 3 Nov 12:00: j2 and j3 -> 2; since is not used.
  const open = at('demo.jobs-open', '2026-11-03T00:00:00.000Z', '2026-11-03T12:00:00.000Z');
  assert.deepEqual([open.value, open.since, open.when], [2, null, 'point']);
  // A core KPI counts as computeKpi does.
  const occ = computeAt(reg.find((e) => e.id === 'occupancy'), [], { until: NOW, bedCount: 10 });
  assert.equal(occ.value, computeKpi('occupancy', [], { until: NOW, bedCount: 10 }).value);
  assert.throws(() => at('demo.jobs-done', '2026-11-02T00:00:00.000Z', undefined), /until is required/);
});

test('a KPI with no counting function reads "Not counted yet" with value null, never 0', () => {
  const reg = buildRegistry(KPIS, computeKpi, [fakePack()]);
  const r = computeAt(reg.find((e) => e.id === 'demo.not-yet'), LOG, { since: '2026-11-01T00:00:00.000Z', until: '2026-11-05T00:00:00.000Z' });
  assert.equal(r.counted, false);
  assert.equal(r.status, 'not-counted-yet');
  assert.equal(r.text, NOT_COUNTED_TEXT);
  assert.equal(NOT_COUNTED_TEXT, 'Not counted yet');
  assert.strictEqual(r.value, null);
  assert.notStrictEqual(r.value, 0);
  assert.strictEqual(r.numerator, null); assert.strictEqual(r.denominator, null);
});

test('the registry refuses a broken pack at load, and a compute that returns a made-up value', () => {
  const p = fakePack();
  assert.throws(() => buildRegistry(KPIS, computeKpi, [fakePack({ KPI_COMPUTE: { ...p.KPI_COMPUTE, 'jobs-dun': () => ({ value: 1 }) } })]), /jobs-dun, which is not one of its KPIS/);
  assert.throws(() => buildRegistry(KPIS, computeKpi, [fakePack({ KPI_COMPUTE: { 'jobs-done': { when: 'point', compute: 3 } } })]), /not a function/);
  assert.throws(() => buildRegistry(KPIS, computeKpi, [fakePack({ KPI_COMPUTE: { 'jobs-done': { when: 'monthly', compute: () => ({ value: 1 }) } } })]), /use period or point/);
  assert.throws(() => buildRegistry(KPIS, computeKpi, [fakePack(), fakePack()]), /used twice/);
  assert.throws(() => buildRegistry(KPIS, computeKpi, [fakePack({ KPIS: [{ id: 'a.b', name: 'x', unit: 'count', definition: 'x', source: 'local definition' }], KPI_COMPUTE: {} })]), /lower-case/);
  for (const bad of [undefined, NaN, '3', Infinity]) {
    const reg = buildRegistry(KPIS, computeKpi, [fakePack({ KPI_COMPUTE: { 'jobs-done': () => ({ value: bad }) } })]);
    assert.throws(() => computeAt(reg.find((e) => e.id === 'demo.jobs-done'), LOG, { since: ago(9), until: NOW }), /must be a number or null/, `value ${String(bad)} is refused`);
  }
});

// ---- the real packs ----
test('every module pack KPI is in the registry, with its definition unchanged; the ones counted are listed', () => {
  assert.equal(KPI_REGISTRY.length, KPIS.length + MODULE_PACKS.reduce((n, p) => n + (p.KPIS || []).length, 0));
  for (const p of MODULE_PACKS) {
    for (const k of p.KPIS || []) {
      const e = KPI_REGISTRY.find((x) => x.id === `${p.id}.${k.id}`);
      assert.ok(e, `${p.id}.${k.id} listed`);
      for (const [a, b] of [['name', 'name'], ['unit', 'unit'], ['definition', 'definition'], ['source', 'source'], ['targetText', 'targetText']]) {
        if (typeof k[b] === 'string' && k[b].trim()) assert.equal(e[a], k[b], `${e.id} ${a}`);
      }
      assert.equal(typeof k.compute, 'undefined', `${p.id}.${k.id}: the KPI definition object itself is unchanged (no function in it)`);
    }
  }
  const notCounted = KPI_REGISTRY.filter((e) => !e.counted).map((e) => e.id).sort();
  assert.deepEqual(notCounted, ['diagnostics.lab-turnaround', 'facilities.generator-load-test-compliance', 'facilities.generator-test-compliance']);
});

test('no module pack (commands.js, logic.js) imports the registry, the command layer or the module list (no import loop)', () => {
  const root = new URL('../../web/app/modules/', import.meta.url);
  const files = [];
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of ['commands.js', 'logic.js']) { const u = new URL(`${d.name}/${f}`, root); if (existsSync(u)) files.push(u); }
  }
  assert.ok(files.length >= MODULE_PACKS.length);
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /from\s+['"][./]*core\/(kpi-registry|commands|modules)\.js['"]/, `${f.pathname} imports a core file that imports the modules`);
  }
  assert.ok(existsSync(new URL('../../web/app/core/kpi-registry.js', import.meta.url)));
  assert.doesNotMatch(readFileSync(new URL('../../web/app/core/kpi-registry.js', import.meta.url), 'utf8'), /^\s*import\s/m, 'the registry imports nothing');
});

async function site() {
  let t = Date.parse(NOW); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 0) : t) });
  await loadSyntheticHospital(core, { end: NOW, modules: true });
  ticking = true;
  return { core, run: (name, input, role) => runCommand(core, name, input, human(role)) };
}
let shared;
const hospital = async () => (shared ??= site());

// Each pack's own page read, and the window it counts: the registry must give the same headline number.
const PAGES = [
  { module: 'feedback', cmd: 'ospeli_experience_themes_get', role: 'ops-manager', input: {}, days: 30 },
  { module: 'support', cmd: 'ospeli_support_overview', role: 'ops-manager', input: { days: 7 }, days: 7 },
  { module: 'stores', cmd: 'ospeli_stores_overview', role: 'ops-manager', input: { days: 30 }, days: 30 },
  { module: 'facilities', cmd: 'ospeli_facilities_overview', role: 'ops-manager', input: {}, month: true },
  { module: 'transfers', cmd: 'ospeli_transfers_board', role: 'ops-manager', input: { days: 7 }, days: 7 },
  { module: 'clinics', cmd: 'ospeli_clinics_day_summary', role: 'ops-manager', input: { days: 28 }, days: 28 },
  { module: 'diagnostics', cmd: 'ospeli_diagnostics_overview', role: 'ops-manager', input: { days: 7 }, days: 7 },
  { module: 'pharmacy', cmd: 'ospeli_pharmacy_overview', role: 'ops-manager', input: { days: 7 }, days: 7 },
  { module: 'maternity', cmd: 'ospeli_maternity_board', role: 'ops-manager', input: { days: 7 }, days: 7 },
  { module: 'critical-care', cmd: 'ospeli_critcare_measures', role: 'ops-manager', input: { days: 30 }, days: 30, untilPlus: 1 },
];

const SHARE_PAGES = new Set(['clinics', 'critical-care']);

for (const pg of PAGES) {
  test(`${pg.module}: each counted KPI equals the page's own number for the same window (example hospital)`, async () => {
    const { core, run } = await hospital();
    const page = await run(pg.cmd, pg.input, pg.role);
    const kpis = kpiReads(core);
    const entities = await core.listEntities();
    const OFF = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    let checked = 0;
    for (const row of page.kpis) {
      const entry = KPI_REGISTRY.find((e) => e.id === `${pg.module}.${row.id}`);
      assert.ok(entry, `${pg.module}.${row.id} in the registry`);
      if (!entry.counted) continue;
      const period = pg.month ? row.period : { since: page.since ?? page.period?.since ?? ago(pg.days), until: new Date(Date.parse(NOW) + (pg.untilPlus || 0)).toISOString() };
      // Critical care's page counts up to now plus 1 ms; kpis cuts a window at now, so that page is
      // compared through the same pure function with the page's own window.
      const got = pg.untilPlus
        ? computeAt(entry, await core.events(), { ...period, now: NOW, offsetMinutes: OFF, utcOffsetMinutes: OFF, entities })
        : await kpis.get(entry.id, { since: period.since, until: period.until });
      assert.equal(got.counted, true);
      // Every "%" KPI in the registry reads 0 to 100 (#302); the clinics and critical care pages show
      // a share from 0 to 1, so their page value is put on the same scale before the exact compare.
      const pageValue = row.value == null ? null : SHARE_PAGES.has(pg.module) && entry.unit === '%' ? row.value * 100 : row.value;
      assert.deepEqual(got.value, pageValue, `${entry.id}: registry ${got.value} = page ${row.value}`);
      if (row.numerator !== undefined) assert.deepEqual(got.numerator, row.numerator ?? null, `${entry.id} numerator`);
      if (row.denominator !== undefined) assert.deepEqual(got.denominator, row.denominator ?? null, `${entry.id} denominator`);
      checked += 1;
    }
    assert.ok(checked > 0, `${pg.module}: at least one KPI compared`);
  });
}

test('core KPIs through ctx.kpis equal ospeli_kpi_get for the same window', async () => {
  const { core, run } = await hospital();
  const kpis = kpiReads(core);
  for (const k of KPIS) {
    const page = await run('ospeli_kpi_get', { id: k.id, days: 7 }, 'ops-manager');
    const got = await kpis.get(k.id, { since: ago(7), until: NOW });
    assert.deepEqual(got.value, page.value, k.id);
  }
});

test('kpis.all counts every registry KPI for a past period; the three not counted say so and are never 0', async () => {
  const { core } = await hospital();
  const rows = await kpiReads(core).all({ since: ago(14), until: ago(7) });
  assert.equal(rows.length, KPI_REGISTRY.length);
  for (const r of rows) {
    if (r.counted) assert.ok(r.value === null || Number.isFinite(r.value), r.id);
    else { assert.equal(r.text, 'Not counted yet', r.id); assert.strictEqual(r.value, null, r.id); }
  }
  assert.ok(rows.filter((r) => r.counted && r.module !== 'core' && r.value != null).length >= 20, 'most module KPIs have a value on the example hospital');
  assert.equal(kpiReads(core).list().length, KPI_REGISTRY.length);
  assert.equal(typeof kpiReads(core).list()[0].compute, 'undefined');
});

test('kpis refuses an unknown id, a window with no since, a reversed window; until after now is cut to now', async () => {
  const { core } = await hospital();
  const kpis = kpiReads(core);
  await assert.rejects(kpis.get('made-up', { since: ago(7), until: NOW }), (e) => e instanceof CommandError && e.code === 'not-found' && !/made-up/.test(e.message));
  await assert.rejects(kpis.get('alos', { until: NOW }), (e) => e instanceof CommandError && e.code === 'invalid-input');
  await assert.rejects(kpis.get('alos', { since: NOW, until: ago(1) }), (e) => e instanceof CommandError && e.code === 'invalid-input');
  const later = await kpis.get('alos', { since: ago(7), until: '2030-01-01T00:00:00.000Z' });
  assert.equal(later.until, NOW);
});

test('an agent allowed on only some wards is not given hospital-wide numbers through kpis', async () => {
  const { core } = await hospital();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await assert.rejects(kpiReads(core, { wards: new Set(wards.slice(0, 1)) }).get('alos', { since: ago(7), until: NOW }), (e) => e instanceof CommandError && e.code === 'forbidden');
  const all = await kpiReads(core, { wards: new Set(wards) }).get('alos', { since: ago(7), until: NOW });
  assert.equal(all.counted, true);
});
