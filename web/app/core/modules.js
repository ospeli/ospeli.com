// The modules built on the shared core. Each module's commands.js is a "pack": plain data and
// pure functions, no screen code, so the same file runs in the browser, in tests and on a site's
// own server. The command layer, the task object and the synthetic generator read this list.
//
// A pack exports (tests/unit/module-packs.test.mjs checks every pack against this):
//   id           the module's id, the same as its folder and its page address (#/<id>)
//   PREFIX       every command name starts with it, e.g. 'ospeli_support_'
//   EVENT_PREFIX every event type the module writes starts with it, e.g. 'support.'
//                (a module that uses the shared task object writes task.* through the task
//                commands only, never by itself)
//   COMMANDS     [command]: name, summary, kind, roles, approval, input, output, run, example
//   TASK_TEAMS, TASK_KINDS   optional: its kinds of task for the shared task object
//   STOCK_CATEGORIES, STOCK_ITEMS   optional: its category of stock (with the roles for each verb)
//                and its example items, for the shared stock item (core/stock.js)
//   SESSION_TYPES, SLOT_TYPES   optional: its types of session (timed slots, or a capacity with a
//                visit order; the roles that run, plan, book and mark steps) and of slot, for the
//                shared appointment or slot object (core/slots.js); also NO_SHOW_GRACE_MINUTES and
//                SLOT_REASONS (extra reasons to pick from). The module writes no booking command.
//   CODE_KINDS   optional: its kinds of episode followed by a patient code (services to pick from,
//                stages in order, the roles that open, mark stages and close), for the shared
//                patient code with a stage timeline (core/codes.js); also CODE_CLOSE_REASONS
//                (extra reasons to pick from). The module writes no code command of its own.
//   ACTION_SOURCES  optional: the kinds of record it raises actions from, for the shared action
//                object (core/actions.js: who does what by when, and did it work):
//                [{ kind, roles, checkRoles?, idPattern? }]. kind is one of incident, audit, walk,
//                report, feedback, other; roles raise and change those actions; checkRoles (default
//                roles) record whether a done action worked; idPattern (anchored, default a short
//                prefix and digits such as inc-00012) is the shape of the source record's id. Two
//                modules may declare the same kind: their roles are joined. The module writes no
//                action command of its own; with no module declaring a source there are no
//                ospeli_actions_* commands.
//   DOCUMENT_KINDS   optional: opts the module in to the shared controlled document register
//                (core/documents.js): a list of extra kinds of document { id, word, editRoles,
//                approveRoles }, or [] to use the core's five (policy, procedure, checklist, form,
//                guide). The register's commands (ospeli_documents_*) are offered once any module
//                opts in. The module writes no document command and no document.* event of its own.
//   SHIFT_TEAMS  optional: its teams for the shared roster or shift object (core/rosters.js): each
//                { id, word, placeTypes, staffRoles: { id: word }, shifts: [{ id, word, start, end }]
//                (default shift times; an end at or before the start is the next day), planRoles,
//                recordRoles }. Staffing levels by role only: no team may carry a name, a staff id
//                or a person's hours (a key that looks like one is refused). The module writes no
//                roster command of its own (ospeli_rosters_* and roster.* belong to the core).
//   BUDGET_CATEGORIES optional: { category: { roles: { read, spend, commit } } } for the shared budget
//                line (core/budgets.js): the roles that read the lines, record actual spend, and record
//                and release commitments, for a category on the core's pick list (staff-pay,
//                extra-staff-cover, supplies, medicines, equipment-repairs, utilities,
//                services-contracts, other). A module adds no category and writes no budget command;
//                setting a budget stays with the finance role. It points a cost at a line with
//                ospeli_budgets_actual_record or _commitment_record and a ref { module, id }.
//   KPIS         optional: [{ id, name, unit, definition, source, ... }] with a calculation each
//   seed         optional: (ctx) => [{ t, type, subject, actorRole, data }] synthetic events for
//                the example hospital; ctx = { r, startMs, endMs, days, entities, events }
//
// Only the module crew lead edits this file: one import and one list entry per module.

import * as feedback from '../modules/feedback/commands.js';
import * as support from '../modules/support/commands.js';
import * as stores from '../modules/stores/commands.js';
import * as facilities from '../modules/facilities/commands.js';
import * as transfers from '../modules/transfers/commands.js';
import * as clinics from '../modules/clinics/commands.js';
import * as diagnostics from '../modules/diagnostics/commands.js';
import * as pharmacy from '../modules/pharmacy/commands.js';
import * as maternity from '../modules/maternity/commands.js';
import * as community from '../modules/community/commands.js';
import * as publicHealth from '../modules/public-health/commands.js';

import * as criticalCare from '../modules/critical-care/commands.js';
import * as reporting from '../modules/reporting/commands.js';

export const MODULE_PACKS = [feedback, support, stores, facilities, transfers, clinics, diagnostics, pharmacy, maternity, criticalCare, community, publicHealth, reporting];

export const MODULE_COMMANDS = MODULE_PACKS.flatMap((p) => p.COMMANDS || []);
export const packById = (id) => MODULE_PACKS.find((p) => p.id === id) || null;
