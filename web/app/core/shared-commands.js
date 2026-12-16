// The shared commands, built from every module's pack (core/modules.js): the shared task object
// (core/tasks.js), with the kinds of task the modules add, the shared stock item, the shared
// appointment or slot object, the patient code, the shared controlled document and the roster or
// shift object (a module with no category, session type, DOCUMENT_KINDS, kind or team adds no
// commands), the shared action object (core/actions.js; the modules' ACTION_SOURCES and the core's
// process walk, core/walk-actions.js, and the monthly report, core/month-report-actions.js), the
// shared budget line (always offered: its categories are the core's) and the handover.
// The command layer brings them in with every pack (core/command-registry.js, loadAllCommands).
import { taskCommands } from './task-commands.js';
import { stockCommands } from './stock-commands.js';
import { slotCommands } from './slot-commands.js';
import { codeCommands } from './code-commands.js';
import { actionCommands } from './action-commands.js';
import { WALK_ACTIONS } from './walk-actions.js';
import { MONTH_REPORT_ACTIONS } from './month-report-actions.js';
import { documentCommands } from './document-commands.js';
import { rosterCommands } from './roster-commands.js';
import { budgetCommands } from './budget-commands.js';
import { handoverCommands } from './handover-commands.js';

export const sharedCommands = (packs) => [...taskCommands(packs), ...stockCommands(packs), ...slotCommands(packs), ...codeCommands(packs), ...actionCommands([...packs, WALK_ACTIONS, MONTH_REPORT_ACTIONS]), ...documentCommands(packs), ...rosterCommands(packs), ...budgetCommands(packs), ...handoverCommands()];
