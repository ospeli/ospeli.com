// IT, digital and cyber: which screens a role has, and which screen decides an agent's proposal
// (ospeli/ospeli#148, #299). Plain data and rules, no screen code: the view uses it, and the shell's
// "Waiting for your decision" (modules/screens.js) reads it to link to the right screen.
//
// IT problem reports are tasks of the shared task object, so their commands start ospeli_tasks_ like
// cleaning and transport's. A proposal on an IT report is decided here, on the desk's queue, never on
// Cleaning and transport: the kind (it-…) says so for a new report, and for one already open the task
// id is looked up in the IT queue (itTaskIds).
import { PROBLEM_IDS } from './logic.js';

export const TITLES = { report: 'Report an IT problem', queue: 'Service desk queue', checks: 'Security checks and measures' };
export function screensFor(role) {
  if (role === 'it-desk') return ['queue', 'report', 'checks'];
  if (role === 'it-lead') return ['checks', 'queue', 'report'];
  return ['report'];
}
// True when a proposal is about an IT problem report.
export function isItProposal(p, { itTaskIds = new Set() } = {}) {
  if (!/^ospeli_tasks_/.test(p?.command || '')) return false;
  const i = p.input || {};
  return PROBLEM_IDS.includes(i.kind) || itTaskIds.has(i.taskId);
}
// The screens whose card shows this proposal, best first.
export function shownOn(p, opts = {}) {
  if (isItProposal(p, opts)) return ['queue'];
  if (/^ospeli_(it|actions)_/.test(p?.command || '')) return ['checks'];
  return [];
}
