// Security and audit, 3 Dec (night 10). The ward gate in the command layer can only check a command
// that says where it acts (wardOf). Five commands in Facilities and Transfers did not, so an agent
// given one ward, or none, could queue proposals about buildings and vehicles (ospeli/ospeli#126).
// This test reads the whole command registry, so the next module cannot repeat that quietly:
// every change an agent may propose names where it acts, or is on the short list below, each with
// its reason. Adding to the list is a decision for a person to review, not a way to pass the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listCommands, commandByName } from '../../web/app/core/commands.js';

// Process maps are a site's own drawings of how work flows: they sit in no ward or place, hold step
// and role words only (checked for personal details when typed), and change no operational record.
const NO_PLACE = new Set([
  'ospeli_maps_create', 'ospeli_maps_step_add', 'ospeli_maps_step_update', 'ospeli_maps_step_move', 'ospeli_maps_step_remove',
  'ospeli_maps_try_suggestion', 'ospeli_maps_hide_suggestion', 'ospeli_maps_reset_proposed',
]);

test('every change an agent may propose says where it acts, so the ward gate can check it', () => {
  const open = listCommands().map((c) => commandByName(c.name))
    .filter((c) => c.kind === 'write' && c.agents !== false && typeof c.wardOf !== 'function')
    .map((c) => c.name);
  const unexpected = open.filter((n) => !NO_PLACE.has(n));
  assert.deepEqual(unexpected, [], `these commands can be proposed by an agent and name no ward or place (give each a wardOf; a place outside a ward answers OUTSIDE_WARDS from core/kit.js): ${unexpected.join(', ')}`);
  // The list does not outlive its commands.
  for (const n of NO_PLACE) assert.ok(open.includes(n), `${n} is on the no-place list but no longer needs to be`);
});
