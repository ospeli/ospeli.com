// ospeli/ospeli#61 item 1 (panel night list 2, item 9, part 2). `suggestionId` on
// ospeli_maps_try_suggestion and ospeli_maps_hide_suggestion took any text up to 80 characters: an
// agent's text was queued as a proposal and kept in the agent.proposed audit entry, and a person's
// hide kept it in their own audit entry (map.suggestion-hidden, detail.suggestion). It now takes only
// a short id: lower-case letters and digits in parts joined by dashes, 48 characters at most, the
// shape of every id the guide makes. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { EXAMPLES } from '../../web/app/core/processmap.js';

const NOW = '2026-12-29T09:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'map-helper') => ({ type: 'agent', role, agent: name });
const fresh = () => { let t = Date.parse(NOW); return Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) }); };
const run = (core, name, input, actor = human('ops-manager')) => runCommand(core, name, input, actor);
const CMDS = ['ospeli_maps_try_suggestion', 'ospeli_maps_hide_suggestion'];
const TYPED = ['Ask Jane Doe about the delay', 'Mrs Smith bed 4', 'questions please', 'Questions', 'msgs!', 'wait--map-001-s3', '-msgs', 'x'.repeat(49), ''];
const IDS = ['start', 'msgs', 'handoffs', 'blank', 'questions', 'wait-map-001-s3', 'par-map-012-s10', 'walk-wait-map-001-s12', 'walks-compare'];

test('#61 item 1: suggestionId is a short id pattern on both commands', () => {
  for (const name of CMDS) {
    const p = commandByName(name).input.properties.suggestionId;
    assert.equal(typeof p.pattern, 'string', `${name} has a pattern`);
    assert.ok(p.maxLength <= 48, `${name} has a short maximum`);
    for (const id of IDS) assert.deepEqual(validate(commandByName(name).input, { mapId: 'map-001', suggestionId: id }), [], `${name} takes ${id}`);
    for (const text of TYPED) assert.notDeepEqual(validate(commandByName(name).input, { mapId: 'map-001', suggestionId: text }), [], `${name} refuses ${JSON.stringify(text)}`);
  }
});

test('#61 item 1: every id the guide makes fits the pattern (maps from each example, both versions; the walk guides)', async () => {
  const re = new RegExp(commandByName('ospeli_maps_hide_suggestion').input.properties.suggestionId.pattern);
  const max = commandByName('ospeli_maps_hide_suggestion').input.properties.suggestionId.maxLength;
  const core = await fresh();
  let n = 0;
  for (const from of Object.keys(EXAMPLES)) {
    const { mapId } = await run(core, 'ospeli_maps_create', { from });
    for (const version of ['today', 'proposed']) {
      for (const sg of (await run(core, 'ospeli_maps_suggest', { mapId, version })).suggestions) { assert.match(sg.id, re); assert.ok(sg.id.length <= max, sg.id); n++; }
    }
  }
  assert.ok(n > 5);
  // The walk guides' ids are written in core/walk.js: each literal one and each prefix fits.
  const src = readFileSync(new URL('../../web/app/core/walk.js', import.meta.url), 'utf8');
  const lits = [...src.matchAll(/out\.push\(\{ id: '([^']+)'/g)].map((m) => m[1]);
  const prefixes = [...src.matchAll(/out\.push\(\{ id: `([a-z-]+)\$\{/g)].map((m) => m[1]);
  assert.ok(lits.length >= 5 && prefixes.length >= 1);
  for (const id of lits) assert.match(id, re);
  for (const pre of prefixes) assert.match(`${pre}map-999-s99`, re);
});

test('#61 item 1: typed text from an agent is refused before anything is queued, and the trail keeps none of it', async () => {
  const core = await fresh();
  await run(core, 'ospeli_maps_create', { from: 'fault' });
  await run(core, 'ospeli_agents_set_access', { allowed: true }, human('ops-manager'));
  await run(core, 'ospeli_agents_add', { name: 'map-helper', role: 'ops-manager', days: 30 }, human('ops-manager'));
  const text = 'Ask Jane Doe about the delay';
  for (const name of CMDS) {
    await assert.rejects(run(core, name, { mapId: 'map-001', suggestionId: text }, agent('ops-manager')), (e) => e instanceof CommandError && e.code === 'invalid-input');
  }
  assert.equal((await core.proposals()).length, 0, 'nothing queued');
  assert.ok(!JSON.stringify(await core.auditLog()).includes('Jane'), 'no typed text in the trail');
  // A real id still makes a proposal, and a person's accept records it.
  const p = await run(core, 'ospeli_maps_hide_suggestion', { mapId: 'map-001', suggestionId: 'questions' }, agent('ops-manager'));
  assert.equal(p.status, 'proposed');
  await run(core, 'ospeli_proposals_accept', { id: p.proposal.id }, human('ops-manager'));
  const hidden = (await core.auditLog()).filter((e) => e.action === 'map.suggestion-hidden');
  assert.equal(hidden.length, 1); assert.equal(hidden[0].detail.suggestion, 'questions');
});

test('#61 item 1: a person\'s own hide with typed text is refused too, so it never reaches their audit entry', async () => {
  const core = await fresh();
  await run(core, 'ospeli_maps_create', { from: 'fault' });
  await assert.rejects(run(core, 'ospeli_maps_hide_suggestion', { mapId: 'map-001', suggestionId: 'Mrs Smith bed 4' }), (e) => e instanceof CommandError && e.code === 'invalid-input');
  assert.ok(!JSON.stringify(await core.auditLog()).includes('Smith'));
  assert.equal((await run(core, 'ospeli_maps_get', { mapId: 'map-001' })).hidden?.length ?? 0, 0);
});
