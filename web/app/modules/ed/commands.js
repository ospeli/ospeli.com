// Emergency department flow (area A2): the module's pack (see core/modules.js for the contract).
import { ALL_ROLES } from '../../core/kit.js';
import { CODE_KIND } from './logic.js';

export const id = 'ed';
export const PREFIX = 'ospeli_ed_';
export const EVENT_PREFIX = 'ed.';
export const CODE_KINDS = [
  { id: CODE_KIND, word: 'Emergency attendance', services: { emergency: 'Emergency department' }, sources: ['walk-in', 'referral', 'transfer-in'], placeTypes: ['department'],
    openRoles: ['ae-nic'], stageRoles: ['ae-nic'], closeRoles: ['ae-nic'],
    stages: [{ id: 'ed.arrived', word: 'Arrived', after: [] }, { id: 'ed.triaged', word: 'Triaged', after: ['ed.arrived'] }],
    openStage: 'ed.arrived' },
];
export const COMMANDS = [{
  name: 'ospeli_ed_board', summary: 'Placeholder read for the emergency department board while the module is wired.', kind: 'read', roles: ALL_ROLES, approval: false,
  input: { type: 'object', additionalProperties: false, properties: {} }, output: { type: 'object', properties: {} }, async run() { return {}; }, example: { input: {} },
}];
