// ospeli/ospeli#469 (blocker, lean and hospitality re-reviews r11, 11 Dec 2026): a new phone opens on
// the made-up example, which holds the example's walks on two maps. "Replace the example with this
// backup" (a site's own locked export, #406) said "The example's made-up data is removed from this
// phone", but the walks, maps and change marks stayed, so the next weekly file carried 22 made-up
// walks to the combining phone's Monthly report as the site's own before and after.
// done_when 1 and 2 (core part): after the replace, the weekly file holds 0 walks and no example map.
// A same-set-up restore (no example on the phone) keeps the phone's own walks, as before.
// Made-up site names, patient codes only, clocks moved by hand. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom } from '../../web/app/core/week-pool.js';
import { loadHospital } from './hospital-clock.mjs';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const lead = { type: 'human', role: 'outpatient-manager' };

async function phone({ own = true } = {}) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  if (own) await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  return { core, as };
}
async function backup(core) {
  await core.recordExport('outpatient-manager');
  return JSON.parse(JSON.stringify(await core.exportData()));
}
const walkedMaps = async (core) => ((await core.getMeta('process-maps', null))?.maps || []).filter((m) => m.walk || m.steps);
const walkCount = async (core) => (await weekFileFrom(core, lead)).walks;

test('#469 done_when 1-2: an own backup over the example leaves no example walk, map or change mark; the next weekly file holds 0 walks', async () => {
  const desk = await phone();
  const file = await backup(desk.core);
  assert.equal(await walkCount(desk.core), 0, 'the desk never walked');

  const fresh = await phone({ own: false });
  await loadHospital(fresh.core, { end: T('07:00'), example: 'polyclinic', days: 2 });
  assert.ok((await walkCount(fresh.core)) > 0, 'the example phone holds the example walks (the setting this test guards)');
  assert.ok((await walkedMaps(fresh.core)).length > 0, 'and the example maps');

  await fresh.core.importData(file, 'outpatient-manager', { replaceExample: true });
  assert.equal((await fresh.core.auditLog()).at(-1).detail.checks.replacedExample, true);
  assert.equal(await fresh.core.getMeta('process-walks', null), null, 'the example walks are removed');
  assert.equal(await fresh.core.getMeta('process-maps', null), null, 'the example maps and their change marks are removed');
  const week = await weekFileFrom(fresh.core, lead);
  assert.equal(week.walks, 0, 'Save weekly file saves 0 walks');
  assert.equal(week.maps, 0, 'and no map');
  assert.deepEqual(week.file.walks?.maps ?? [], [], 'the weekly file\'s walks part names no map');
});

test('#469: a same-set-up restore (no example on the phone) keeps the phone\'s own walks and maps, as before', async () => {
  const desk = await phone();
  const file = await backup(desk.core);
  const twin = await phone();
  const maps = { maps: [{ id: 'map-own-1', name: 'Clinic visit (own)', steps: [] }] };
  const walks = { walks: [] };
  await twin.core.setMeta('process-maps', maps);
  await twin.core.setMeta('process-walks', walks);
  await twin.core.importData(file, 'outpatient-manager');
  assert.deepEqual(await twin.core.getMeta('process-maps', null), maps);
  assert.deepEqual(await twin.core.getMeta('process-walks', null), walks);
});
