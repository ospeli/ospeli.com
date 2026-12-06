// A process walk as a source of actions (pilot pack P3, ospeli/ospeli#326): a finding on a walk's
// Result (the longest wait) can become an action on the shared action object (core/actions.js),
// and the next walk of the same map shows it with that step's wait before and after.
//
// Walks and process maps are part of the core, not a module pack, so the walk source is declared
// here in the shape a pack's ACTION_SOURCES takes (core/modules.js) and commands.js passes it to
// actionCommands beside the modules' packs. No walk-specific action command: the ospeli_actions_*
// commands are the core's.
//
// The source record is the map's step: map-001's step map-001-s5 is "map001-5", a short prefix and
// digits (the core's default source id shape), so no name can ride in it. Nothing is stored on the
// map: the action's own log says which step it answers and when it was raised.
import { ALL_ROLES } from './kit.js';

// Anyone who may walk and map may raise an action from a walk and say whether it worked, as for
// the map commands (ALL_ROLES). Marking done stays people only (the witness rule, #227).
export const WALK_ACTIONS = { id: 'walk', ACTION_SOURCES: [{ kind: 'walk', roles: ALL_ROLES }] };

const STEP_ID = /^map-([0-9]{1,8})-s([0-9]{1,6})$/;
const SOURCE_ID = /^map([0-9]{1,8})-([0-9]{1,6})$/;

// The action source id of a map step, or null for a step id of another shape.
export function walkSourceId(stepId) {
  const m = STEP_ID.exec(String(stepId ?? ''));
  return m ? `map${m[1]}-${m[2]}` : null;
}
// The map step an action source id names, or null.
export function stepIdOfSource(id) {
  const m = SOURCE_ID.exec(String(id ?? ''));
  return m ? `map-${m[1]}-s${m[2]}` : null;
}
