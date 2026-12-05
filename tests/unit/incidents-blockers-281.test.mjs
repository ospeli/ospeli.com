// Incidents, risk and actions (C2): the blockers from the Critic (lane C run 3) and the Expert panel
// (lane B run 5) on ospeli/ospeli#281, each as a check that fails without its fix. Written before the
// fixes (swarm lane B run 6, 4 Dec 2026). Fictional data only; operations only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName, listCommands } from '../../web/app/core/commands.js';
import { ROLES } from '../../web/app/core/model.js';
import { deriveActions } from '../../web/app/core/actions.js';
import { IMPACT, TYPES, FACTORS, CLOSE_REASONS, deriveIncidents, isCounted } from '../../web/app/modules/incidents/logic.js';
import { MODULES } from '../../web/app/modules/registry.js';
import { JOURNEY, KEEPS_RUNNING, SEE_AND_IMPROVE, ME_PAGES, CHIP_NAMES } from '../../web/app/modules/departments.js';

const END = '2026-11-20T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'incident-helper') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const REPORT = { type: 'equipment', nearMiss: false, placeId: 'ward-a1', when: 'now', immediate: ['out-of-use'] };

async function site({ synthetic = true } = {}) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END, ...(synthetic ? {} : { modules: false }) });
  const run = (name, input, who = 'ops-manager') => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
const incEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('incidents.'));

// ---- Critic 4 / panel 1: a ward nurse reads every report and note on the site ----
test('#281 critic 4, panel 1: a ward nurse gets no report and no note from outside her own ward (the list is refused to the role)', async () => {
  const { core, run } = await site();
  const all = deriveIncidents(await core.events());
  assert.ok([...all.values()].some((x) => x.placeId !== 'ward-a1'), 'the example history has reports at other places');
  let got = null;
  try { got = await run('ospeli_incidents_list', { status: 'all', limit: 500 }, 'ward-nurse'); } catch (err) { assert.ok(code('forbidden')(err), `refused as forbidden, got ${err.code}`); }
  if (got) {
    // If a later build ties the nurse to one ward, nothing from another place may come back.
    assert.deepEqual(got.incidents.filter((x) => x.placeId !== 'ward-a1'), [], 'no report from outside the nurse\'s own ward');
  }
  // The same holds for every other front-line role.
  for (const role of ['porter', 'cleaner', 'receptionist', 'staff', 'ae-nic', 'estates-tech']) {
    await assert.rejects(run('ospeli_incidents_list', { status: 'all' }, role), code('forbidden'), role);
  }
});

// ---- Critic 2 / panel 2: the note lets a clinical record in ----
const CLINICAL = [
  'Wrong dose of insulin given to patient, blood sugar dropped',
  'Patient in bed 12 fell and hit head, sent for CT scan',
  'Pressure ulcer found on admission',
  'Medication given late on the round',
  'Patient injured on the stairs',
  'New diagnosis not passed on',
  'Treatment delayed by two hours',
  'Bay 3 bed 4 call bell not answered',
];
test('#281 critic 2, panel 2: a note about medicines, doses, injuries, diagnosis, treatment or a bed number is refused with where clinical incidents go', async () => {
  const { core, run } = await site({ synthetic: false });
  for (const note of CLINICAL) {
    await assert.rejects(run('ospeli_incidents_report', { ...REPORT, note }, 'porter'), (err) => {
      assert.ok(err instanceof CommandError && err.code === 'invalid-input', `${note}: refused as invalid input`);
      assert.match(err.message, /operations only/i, `${note}: says this page is for operations only`);
      assert.match(err.message, /clinical incident/i, `${note}: says where clinical incidents go`);
      assert.ok(!err.message.includes(note), 'never echoes the note');
      return true;
    }, note);
  }
  assert.equal((await incEvents(core)).length, 0, 'nothing kept');
  // A risk title is held to the same line.
  await assert.rejects(run('ospeli_incidents_risk_add', { title: 'Insulin doses missed at night', category: 'process', ownerRole: 'ops-manager', likelihood: 2, impact: 3, reviewBy: '2099-01-01' }, 'ops-manager'), code('invalid-input'));
  // Operational notes still go through, including equipment words close to clinical ones.
  for (const note of ['Drip stand wheel broken by the lifts', 'CT scanner room door will not lock', 'Bed lift out of service on the ground floor', 'No stretcher free for the move to imaging']) {
    const r = await run('ospeli_incidents_report', { ...REPORT, note }, 'porter');
    assert.equal(r.status, 'done', note);
  }
  // The form says so: the options carry the one line the form shows.
  const opts = await run('ospeli_incidents_options', {}, 'porter');
  assert.match(opts.notClinical, /operations only/i);
  assert.match(opts.notClinical, /clinical incident/i);
});

// ---- Panel 3: leads see the reporter's role ----
test('#281 panel 3: no list row and no answer field holds the role that reported', async () => {
  const { run } = await site();
  const { incidentId } = await run('ospeli_incidents_report', { ...REPORT, placeId: 'dept-emergency' }, 'cleaner');
  for (const format of ['short', 'detailed']) {
    const list = await run('ospeli_incidents_list', { status: 'all', format, limit: 500 }, 'ops-manager');
    for (const x of list.incidents) {
      assert.ok(!('reportedByRole' in x), `${x.id}: no reportedByRole`);
      const text = JSON.stringify(x);
      assert.ok(!/reportedBy|actorRole/.test(text), `${x.id}: no reporter key`);
    }
    const mine = list.incidents.find((x) => x.id === incidentId);
    assert.ok(mine, 'the new report is listed');
    assert.ok(!JSON.stringify(mine).includes('cleaner') && !JSON.stringify(mine).includes('Cleaner'), 'the reporting role is nowhere in the row');
  }
  const ov = await run('ospeli_incidents_overview', {}, 'ops-manager');
  assert.ok(!/reportedBy/.test(JSON.stringify(ov)));
});

// ---- Panel 6: harm grades pull the log toward a clinical record ----
test('#281 panel 6: the review picks are the service-impact list, with no harm words anywhere in the picks', () => {
  const words = JSON.stringify({ IMPACT, TYPES, FACTORS, CLOSE_REASONS });
  assert.ok(!/harm|injur|clinical team|family told/i.test(words), 'no harm grade and no clinical step in the picks');
  assert.deepEqual(Object.keys(IMPACT), ['none', 'minor', 'moderate', 'major']);
  for (const v of Object.values(IMPACT)) assert.match(v, /service|delay|worked around/i, `${v}: about the service`);
});

// ---- witness rule (#227), from run 4: a report is a person's account ----
test('#281 (from run 4): an agent cannot file a report; it is refused and nothing is queued', async () => {
  const { core, run } = await site({ synthetic: false });
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'incident-helper', role: 'ops-manager', wards: ['ward-a1'], days: 30 }, 'coo');
  await assert.rejects(run('ospeli_incidents_report', REPORT, agent('ops-manager')), code('forbidden'));
  assert.equal((await incEvents(core)).length, 0);
  const pending = await run('ospeli_proposals_list', {}, 'ops-manager');
  assert.equal((pending.proposals || []).filter((p) => p.command === 'ospeli_incidents_report').length, 0, 'nothing queued');
  assert.equal(listCommands().find((c) => c.name === 'ospeli_incidents_report').agentsMayCall, false);
});

// ---- Critic minor / panel 4: no Undo after Send report ----
test('#281 panel 4: the role that sent a report takes it back within ten minutes; both entries are kept and it is counted nowhere', async () => {
  const { core, run, advance } = await site({ synthetic: false });
  const { incidentId } = await run('ospeli_incidents_report', REPORT, 'porter');
  advance(1);
  // Another role, an agent, or a made-up id cannot.
  await assert.rejects(run('ospeli_incidents_withdraw', { incidentId }, 'cleaner'), code('forbidden'));
  await assert.rejects(run('ospeli_incidents_withdraw', { incidentId: 'inc-09999' }, 'porter'), code('not-found'));
  const w = await run('ospeli_incidents_withdraw', { incidentId }, 'porter');
  assert.equal(w.status, 'done');
  assert.equal(w.state, 'closed');
  const evs = (await incEvents(core)).filter((e) => e.subject === incidentId);
  assert.deepEqual(evs.map((e) => [e.type, e.actorRole]), [['incidents.reported', 'porter'], ['incidents.closed', 'porter']], 'both entries kept, role recorded');
  assert.equal(evs[1].data.reason, 'mistake');
  const x = deriveIncidents(await core.events()).get(incidentId);
  assert.equal(isCounted(x), false, 'counted nowhere');
  // Twice is the same; it cannot be taken back once reviewed or after the window.
  const again = await run('ospeli_incidents_withdraw', { incidentId }, 'porter');
  assert.deepEqual(again.events, []);
  const second = await run('ospeli_incidents_report', { ...REPORT, type: 'spill' }, 'porter');
  await run('ospeli_incidents_review', { incidentId: second.incidentId, impact: 'minor', factors: ['process'] }, 'ops-manager');
  await assert.rejects(run('ospeli_incidents_withdraw', { incidentId: second.incidentId }, 'porter'), code('conflict'));
  const third = await run('ospeli_incidents_report', { ...REPORT, type: 'building' }, 'porter');
  advance(11);
  await assert.rejects(run('ospeli_incidents_withdraw', { incidentId: third.incidentId }, 'porter'), code('conflict'));
  // People only.
  assert.equal(listCommands().find((c) => c.name === 'ospeli_incidents_withdraw').agentsMayCall, false);
});

// ---- Critic 3 / panel 4: no Undo after Mark done (core action object) ----
test('#281 panel 4: the role that marked an action done takes it back to in progress within ten minutes; not another role, not after the check, not later', async () => {
  const { core, run, advance } = await site({ synthetic: false });
  const { incidentId } = await run('ospeli_incidents_report', REPORT, 'porter');
  const which = ['on the first stand', 'on the second stand'];
  const mk = async () => (await run('ospeli_actions_create', { title: `Replace the wheel ${which.shift()}`, ownerRole: 'estates-tech', source: { kind: 'incident', id: incidentId } }, 'ops-manager')).actionId;
  const a = await mk();
  await run('ospeli_actions_status', { actionId: a, status: 'in-progress' }, 'estates-tech');
  await run('ospeli_actions_status', { actionId: a, status: 'done' }, 'estates-tech');
  advance(2);
  await assert.rejects(run('ospeli_actions_status', { actionId: a, status: 'in-progress', expectedState: 'done' }, 'porter'), code('forbidden'));
  const u = await run('ospeli_actions_status', { actionId: a, status: 'in-progress', expectedState: 'done' }, 'estates-tech');
  assert.equal(u.state, 'in-progress');
  const act = deriveActions(await core.events()).byId.get(a);
  assert.equal(act.status, 'in-progress', 'the log reads back in progress');
  assert.equal(act.doneAt, null);
  const evs = (await core.events({ subject: a })).filter((e) => e.type === 'action.status');
  assert.deepEqual(evs.map((e) => e.data.status), ['in-progress', 'done', 'in-progress'], 'every entry kept');
  // After the window it is "open it again" (a lead), never an undo.
  await run('ospeli_actions_status', { actionId: a, status: 'done' }, 'estates-tech');
  advance(11);
  await assert.rejects(run('ospeli_actions_status', { actionId: a, status: 'in-progress', expectedState: 'done' }, 'estates-tech'), code('conflict'));
  // Not once "did it work" is recorded.
  const b = await mk();
  await run('ospeli_actions_status', { actionId: b, status: 'done' }, 'estates-tech');
  await run('ospeli_actions_check', { actionId: b, result: 'worked' }, 'ops-manager');
  await assert.rejects(run('ospeli_actions_status', { actionId: b, status: 'in-progress', expectedState: 'done' }, 'estates-tech'), code('conflict'));
  // An edited log cannot undo later than the window either.
  const forged = deriveActions([...(await core.events()), { seq: 1e9, type: 'action.status', subject: a, actorRole: 'estates-tech', at: new Date(Date.parse(END) + 60 * MIN).toISOString(), data: { status: 'in-progress' } }]);
  assert.equal(forged.byId.get(a).status, 'done', 'a late undo in an edited file is left out');
});

// ---- Critic 1: the reporter cannot find the page ----
test('#281 critic 1: every built page is on Journey (or Me), and Journey search finds Incidents for "incident" and "report a problem"', () => {
  const placed = new Set([...JOURNEY.flatMap((s) => s.modules), ...KEEPS_RUNNING, ...SEE_AND_IMPROVE, ...ME_PAGES]);
  for (const m of MODULES.filter((x) => x.load && !x.shell)) assert.ok(placed.has(m.id), `${m.id} is built but not on Journey`);
  const m = MODULES.find((x) => x.id === 'incidents');
  const words = `${m.name} ${CHIP_NAMES[m.id] || ''} ${m.summary}`.toLowerCase();
  for (const q of ['incident', 'report a problem', 'near miss', 'risk']) assert.ok(words.includes(q), `search "${q}" finds the Incidents chip`);
  // Every role may report: the report command is open to all of them.
  assert.deepEqual([...commandByName('ospeli_incidents_report').roles].sort(), ROLES.map((r) => r.id).sort());
});

// ---- Navigation v2: design tokens only ----
test('#281 navigation v2: the module\'s style sheet and screen code write no colour outside the shell\'s variables', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../web/app/modules/incidents/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const bare = (v) => v.replace(/var\(--[\w-]+\)/g, '');
  const LIT = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|\b(?:white|black|red|green|blue|gr[ae]y|orange|yellow|navy|teal|coral)\b/i;
  const found = [];
  for (const m of css.matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) if (!/^(content|font-family)/.test(m[1]) && LIT.test(bare(m[2]))) found.push(`${m[1]}: ${m[2].trim()}`);
  for (const rule of css.matchAll(/([^{}]+)\{/g)) if (!rule[1].trim().startsWith('.mod-incidents') && !rule[1].trim().startsWith('@')) found.push(`rule outside .mod-incidents: ${rule[1].trim()}`);
  const js = readFileSync(new URL('../../web/app/modules/incidents/view.js', import.meta.url), 'utf8');
  for (const m of js.matchAll(/(['"`])((?:(?!\1).)*)\1/g)) if (/^#[0-9a-f]{3,8}$/i.test(m[2]) || /\b(?:rgba?|hsla?)\(/i.test(m[2]) || /style\s*:/.test(m[2])) found.push(`view.js: ${m[0]}`);
  assert.deepEqual(found, []);
});
