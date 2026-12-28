// #182 item 25 (panel 28 Dec 2026, decision 2), the two places the batch missed: the map guide's
// question about roles says "times it passed to another role", not "handoffs between roles", and the
// refusal to agree an empty version calls it "What if", not "Proposed", as the map's tabs do.
// Synthetic only: made-up steps and roles; the clock is pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { suggest } from '../../web/app/core/processmap.js';

test('the guide\'s roles question says "times it passed to another role", with no "handoff" left in its words', () => {
  const roles = ['Reception', 'Nurse', 'Doctor', 'Nurse', 'Pharmacy', 'Reception'];
  const sg = suggest(roles.map((role, i) => ({ id: `s${i + 1}`, name: `Step ${i + 1}`, role, wait: 5, work: 5, msg: false, par: false }))).find((s) => s.id === 'handoffs');
  assert.ok(sg, 'five role changes reach the question');
  assert.equal(sg.title, '5 times it passed to another role');
  for (const k of ['title', 'text', 'why', 'basis']) assert.doesNotMatch(sg[k], /hand-?offs?|handovers?/i, `${k}: ${sg[k]}`);
});

test('agreeing an empty What if version is refused in the map\'s own words', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-11-16T09:00:00.000Z') });
  const tap = (name, input = {}) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' });
  const mapId = (await tap('ospeli_maps_create', { from: 'blank' })).mapId;
  await assert.rejects(tap('ospeli_maps_agree', { mapId, version: 'proposed', ownerRole: 'clinic-nurse' }), (err) => {
    assert.equal(err.message, 'The What if version has no steps yet. Add a step first.');
    return true;
  });
  await assert.rejects(tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'clinic-nurse' }), (err) => /^The Today version has no steps yet/.test(err.message));
});
