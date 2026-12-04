// Critical care capacity (area A8): the module's pack. Wiring only; the slice follows.
import { ALL_ROLES, WRITE_STATUS, SYNTHETIC, isSynthetic } from '../../core/kit.js';
export const id = 'critical-care';
export const PREFIX = 'ospeli_critcare_';
export const EVENT_PREFIX = 'critcare.';
export const COMMANDS = [{
  name: 'ospeli_critcare_board', summary: 'The critical care unit now: beds, waits and step-downs (slice follows).', kind: 'read', roles: ALL_ROLES, approval: false,
  input: { type: 'object', additionalProperties: false, properties: {} },
  output: { type: 'object', required: ['synthetic'], properties: { synthetic: SYNTHETIC, status: WRITE_STATUS } },
  async run(core) { return { synthetic: await isSynthetic(core) }; },
  example: { input: {} },
}];
