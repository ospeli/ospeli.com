// Commands come in by group (pilot-1 cold-start gate, docs/decisions/2026-12-16-panel-pilot1-gate-calls.md
// item 3): the clinic queue's first screen reads the core's start (agents, proposals, the Welcome setup)
// and the clinics pack only; the core's other groups (beds and KPIs, engineering, maps and walks), every
// other module's commands and the shared ones come in when first needed. What is checked:
//   - the files the clinic queue's screen and the app's command layer read in up front (their static
//     imports) hold no other module's pack, none of the shared command files, none of the core's other
//     groups and not the walk's, KPI or work-order code;
//   - core/module-loaders.js lists the same packs, in the same order, as core/modules.js;
//   - in a fresh process the app's command layer starts with the core's commands; a screen can name any
//     command (kind and roles from the index, the same as the real one) before it is in; running one
//     brings in only its own group; once everything is in, the list is the same, in the same order, as
//     commands.json;
//   - an agent's call and a person's call give the same answer or refusal whether the command's group
//     was in beforehand or not.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { MODULE_PACKS } from '../../web/app/core/modules.js';

const APP = fileURLToPath(new URL('../../web/app/', import.meta.url));

// Every file a module's static imports read in (dynamic import() calls are not followed).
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
const CORE_LATER = ['core/core-beds.js', 'core/core-work.js', 'core/core-process.js', 'core/walk.js', 'core/walk-hands-on.js', 'core/kpi.js', 'core/workorders.js'];
const SHARED = /^core\/(task|stock|slot|code|action|document|roster|budget|handover)-commands\.js$/;

test('the clinic queue and the app\'s command layer read in only the core and the clinics pack up front', () => {
  for (const entry of ['core/command-registry.js', 'modules/clinics/view.js', 'modules/proposals.js', 'core/site.js']) {
    const files = staticGraph(entry);
    const packs = files.filter((f) => /^modules\/[a-z-]+\/commands\.js$/.test(f) && f !== 'modules/clinics/commands.js');
    assert.deepEqual(packs, [], `${entry}: no other module's pack up front`);
    assert.deepEqual(files.filter((f) => SHARED.test(f) || f === 'core/modules.js' || f === 'core/commands.js' || f === 'core/shared-commands.js'), [], `${entry}: no shared command file and not every pack up front`);
    assert.deepEqual(files.filter((f) => CORE_LATER.includes(f)), [], `${entry}: none of the core's later groups or their code up front`);
  }
});

// Cut 2 of the gate: the clinic queue's screen reads where other modules' proposals are decided
// (modules/screens.js: the support, stores and transfers screens and the pharmacy logic) only when a
// proposal is waiting, not before its first screen.
test('the clinic queue reads other modules\' screens and the pharmacy logic only when a proposal waits', async () => {
  for (const entry of ['modules/clinics/view.js', 'modules/proposals.js']) {
    const files = staticGraph(entry);
    const later = files.filter((f) => f === 'modules/screens.js' || f === 'modules/pharmacy/logic.js' || /^modules\/(support|stores|transfers)\/screens\.js$/.test(f));
    assert.deepEqual(later, [], `${entry}: none of them up front`);
  }
});

test('core/module-loaders.js lists the packs of core/modules.js, in the same order', async () => {
  const { PACK_IDS, loadPack } = await import('../../web/app/core/module-loaders.js');
  assert.deepEqual(PACK_IDS, MODULE_PACKS.map((p) => p.id));
  for (const p of MODULE_PACKS) assert.equal(await loadPack(p.id), p, `${p.id}: the same pack`);
});

// Run in a child process, so nothing else has brought the groups in.
const fresh = (code) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: APP, encoding: 'utf8', maxBuffer: 64 << 20 }));

test('in a fresh process: core first, any command named from the index, one group per run, the same list once all are in', () => {
  const out = fresh(`
    const r = await import('./core/command-registry.js');
    const { COMMAND_INDEX } = await import('./core/command-index.js');
    const { Core } = await import('./core/core.js');
    const { MemoryAdapter } = await import('./core/db.js');
    const at = (n) => r.listCommands().map((c) => c.name);
    const first = at();
    const named = Object.keys(COMMAND_INDEX).map((n) => { const c = r.commandByName(n); return c && [n, c.kind, c.roles, c.stub === true]; });
    const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-11-06T10:00:00Z') });
    await r.runCommand(core, 'ospeli_clinics_queue', { limit: 1 }, { type: 'human', role: 'clinic-receptionist' });
    const afterClinics = at();
    await r.runCommand(core, 'ospeli_walks_get', {}, { type: 'human', role: 'clinic-receptionist' });
    const afterWalks = at();
    const kpiOld = (await r.runCommand(core, 'kpi.list', {}, { type: 'human', role: 'coo' })).kpis.length;
    const allBefore = r.allCommandsIn();
    await r.loadAllCommands();
    console.log(JSON.stringify({ first, named, afterClinics, afterWalks, kpiOld, allBefore, all: at(), allIn: r.allCommandsIn(), index: Object.keys(COMMAND_INDEX), groups: COMMAND_INDEX }));
  `);
  const spec = JSON.parse(readFileSync(resolve(APP, 'api/commands.json'), 'utf8'));
  const specNames = spec.commands.map((c) => c.name);
  const byName = new Map(spec.commands.map((c) => [c.name, c]));
  assert.ok(out.first.length > 5 && out.first.length < 20, `the core's start first: agents, proposals and setup (${out.first.length})`);
  assert.ok(!out.first.some((n) => /^ospeli_(beds|kpi|workorders|assets|maps|walks)_/.test(n)), 'no bed, KPI, work-order, map or walk command at the start');
  for (const n of out.first) assert.ok(!Object.hasOwn(out.groups, n), `${n} is the core's`);
  assert.deepEqual([...out.first, ...out.index].sort(), [...specNames].sort(), 'the core and the index together name every command once');
  for (const [n, kind, roles, stub] of out.named) {
    assert.equal(stub, true, `${n}: named before it is in`);
    assert.equal(kind, byName.get(n).kind, `${n}: kind`);
    assert.deepEqual(roles, byName.get(n).roles, `${n}: roles`);
  }
  const clinics = specNames.filter((n) => out.groups[n]?.[0] === 'clinics');
  assert.ok(clinics.length > 0);
  assert.deepEqual(out.afterClinics, [...out.first, ...clinics], 'running a clinics command brings in the clinics pack and nothing else');
  const process = specNames.filter((n) => out.groups[n]?.[0] === 'core-process');
  assert.ok(process.includes('ospeli_walks_get') && process.includes('ospeli_maps_list'));
  assert.deepEqual([...out.afterWalks].sort(), [...out.first, ...clinics, ...process].sort(), 'running a walk command brings in the maps and walks group and nothing else');
  assert.ok(out.kpiOld > 0, 'an old dotted name runs before its group is in');
  assert.equal(out.allBefore, false);
  assert.equal(out.allIn, true);
  assert.deepEqual(out.all, specNames, 'once everything is in: the same list, in the same order, as commands.json');
});

test('an agent\'s and a person\'s calls answer the same whether the command\'s group was in or not', () => {
  const calls = `[
    ['ospeli_pharmacy_queue_list', {}, { type: 'agent', agent: 'e2e-agent', role: 'pharmacist' }],
    ['ospeli_slots_step', { appointmentId: 'apt-00001', step: 'arrived' }, { type: 'agent', agent: 'e2e-agent', role: 'clinic-receptionist' }],
    ['ospeli_slots_step', { appointmentId: 'apt-00001', step: 'arrived' }, { type: 'human', role: 'coo' }],
    ['ospeli_tasks_list', { nope: 1 }, { type: 'human', role: 'coo' }],
    ['ospeli_clinics_queue', { limit: 1 }, { type: 'human', role: 'clinic-receptionist' }],
    ['ospeli_not_a_command', {}, { type: 'human', role: 'coo' }],
  ]`;
  const run = (file, preload) => fresh(`
    const r = await import('${file}');
    ${preload ? 'await r.loadAllCommands();' : ''}
    const { Core } = await import('./core/core.js');
    const { MemoryAdapter } = await import('./core/db.js');
    const out = [];
    for (const [name, input, actor] of ${calls}) {
      const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-11-06T10:00:00Z') });
      try { const res = await r.runCommand(core, name, input, actor); out.push({ ok: Object.keys(res).sort() }); } catch (e) { out.push({ code: e.code, message: e.message }); }
      out.push((await core.auditLog()).map((a) => [a.action, a.actorType, a.detail?.code ?? null, a.detail?.reason ?? null]));
    }
    console.log(JSON.stringify(out));
  `);
  const lazy = run('./core/command-registry.js', false);
  assert.deepEqual(lazy, run('./core/command-registry.js', true), 'lazy and loaded first: the same answers and the same trail');
  assert.deepEqual(lazy, run('./core/commands.js', false), 'and the same as core/commands.js, everything in at once');
  assert.equal(lazy[0].code, 'agents-off', 'an agent on an empty site is refused as before');
  assert.equal(lazy[10].code, 'unknown-command');
});
