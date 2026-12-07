// The one-page monthly report as a source of actions (pilot pack P19, ospeli/ospeli#356). The
// report's fifth part is one action sentence a person types: it is kept as an action on the shared
// action object (core/actions.js, source kind "report", "Monthly report"), so it is saved in the
// event log, exported, audited and followed up like every other action, and the report reads it
// back from there. No report-specific action command: the ospeli_actions_* commands are the core's.
//
// Declared here in the shape a pack's ACTION_SOURCES takes (core/modules.js), as the process walk
// is (core/walk-actions.js); commands.js passes it to actionCommands beside the modules' packs.
// The source record is the month: November 2026 is "month-202611" (a short prefix and digits).

// The roles that read the report for the owner and type its sentence (example setting a site changes).
export const REPORT_ROLES = ['outpatient-manager', 'ops-manager', 'coo'];
export const REPORT_SOURCE_PATTERN = '^month-[0-9]{6}$';
export const MONTH_REPORT_ACTIONS = { id: 'month-report', ACTION_SOURCES: [{ kind: 'report', roles: REPORT_ROLES, idPattern: REPORT_SOURCE_PATTERN }] };

const MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
// The action source id of a month ("2026-11" -> "month-202611"), or null.
export function reportSourceId(month) {
  const m = MONTH.exec(String(month ?? ''));
  return m ? `month-${m[1]}${m[2]}` : null;
}
