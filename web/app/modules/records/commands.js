// Health records and information (area C5): the module's pack. Wiring only; the slice follows.
import { ALL_ROLES, WRITE_STATUS, SYNTHETIC, isSynthetic } from '../../core/kit.js';
export const id = 'records';
export const PREFIX = 'ospeli_records_';
export const EVENT_PREFIX = 'records.';
export const COMMANDS = [{
  name: 'ospeli_records_requests', summary: 'Folders asked for and still waiting (slice follows).', kind: 'read', roles: ALL_ROLES, approval: false,
  input: { type: 'object', additionalProperties: false, properties: {} },
  output: { type: 'object', required: ['synthetic'], properties: { synthetic: SYNTHETIC, status: WRITE_STATUS } },
  async run(core) { return { synthetic: await isSynthetic(core) }; },
  example: { input: {} },
}];
