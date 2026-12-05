// Performance reporting: the expert panel's points on issue #262 (lane B run 6) that need no
// founder decision.
//   Two "decision to admit" figures. The report's measure "Decision to admit to ward bed (ED)" is the
//   bed board's (its emergency department stays, ae.* events, to arrival in a ward bed). The
//   emergency department board (module ed, #266) counts "Decision to admit to departure" on its own
//   attendances (patient codes of the kind ed-attendance): the first decision to admit to leaving
//   the department, median hours, for admitted attendances that left in the period, codes opened in
//   error left out. The report now says which record its measure uses, and shows the ED board's
//   figure beside it, counted the same way as the ED page from the same events.
// Hand-checked on a hand-built log. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';
import { edDecisionToDeparture, measureRows, periodBounds, csvOf } from '../../web/app/modules/reporting/logic.js';

const NOW = '2026-11-26T18:00:00.000Z'; // Thursday 26 Nov, 14:00 at the example site (UTC-4)
const OFFSET = -240;
// Site time to UTC: 26 Nov is in "this week", 17 to 21 Nov is in "last week" (Mon 16 to Mon 23 Nov).
const loc = (d, hhmm) => new Date(Date.parse(`2026-11-${String(d).padStart(2, '0')}T${hhmm}:00.000Z`) - OFFSET * 60e3).toISOString();
const ev = (type, subject, at, data) => ({ type, subject, at, data, actorRole: 'ae-nic' });
const opened = (c, at) => [ev('code.opened', c, at, { kind: 'ed-attendance', service: 'emergency', placeId: 'dept-emergency', source: 'walk-in' }), ev('code.stage', c, at, { stage: 'ed.arrived' })];
const stage = (c, at, s) => ev('code.stage', c, at, { stage: s });

// Last week, hand-checked:
//   pc-00101 decision to admit Tue 17 Nov 10:00, left Tue 16:00                 -> 6 h
//   pc-00102 decision to admit, then changed to home; left                      -> left out (went home)
//   pc-00103 admit Wed 18 Nov 10:00, home 10:30, admit again 11:00, left 13:00  -> 3 h (the first decision)
//   pc-00104 admit and left, but the code was opened in error                   -> left out
//   pc-00105 admit Thu 19 Nov 08:00, left Fri 20 Nov 04:00                      -> 20 h, over 12 h
//   pc-00106 admit Sun 15 Nov 20:00, left Mon 16 Nov 02:00                      -> 6 h (it left in the period)
//   pc-00110 admit Sat 14 Nov 10:00, left Sat 14 Nov 14:00                      -> left out (left the week before)
//   pc-00107 admit Sat 21 Nov 22:00, still waiting                              -> left out (has not left)
//   pc-00108 left before being seen                                             -> left out
// Median of 3, 6, 6 and 20 = 6 h from 4 admitted patients who left; 1 over 12 h.
// The week before (Mon 9 to Mon 16 Nov, site time): pc-00110 only, 4 h from 1.
const ED_LOG = [
  ...opened('pc-00101', loc(17, '08:00')), stage('pc-00101', loc(17, '09:00'), 'ed.seen'), stage('pc-00101', loc(17, '10:00'), 'ed.decision-admit'),
  stage('pc-00101', loc(17, '11:00'), 'ed.bed-asked'), stage('pc-00101', loc(17, '16:00'), 'ed.departed'), ev('code.closed', 'pc-00101', loc(17, '16:00'), { reason: 'Episode finished' }),
  ...opened('pc-00102', loc(17, '08:00')), stage('pc-00102', loc(17, '08:30'), 'ed.seen'), stage('pc-00102', loc(17, '09:00'), 'ed.decision-admit'),
  stage('pc-00102', loc(17, '09:30'), 'ed.decision-home'), stage('pc-00102', loc(17, '12:00'), 'ed.departed'),
  ...opened('pc-00103', loc(18, '08:00')), stage('pc-00103', loc(18, '09:00'), 'ed.triaged'), stage('pc-00103', loc(18, '09:30'), 'ed.seen'),
  stage('pc-00103', loc(18, '10:00'), 'ed.decision-admit'), stage('pc-00103', loc(18, '10:30'), 'ed.decision-home'), stage('pc-00103', loc(18, '11:00'), 'ed.decision-admit'),
  stage('pc-00103', loc(18, '13:00'), 'ed.departed'),
  ...opened('pc-00104', loc(18, '08:00')), stage('pc-00104', loc(18, '08:10'), 'ed.seen'), stage('pc-00104', loc(18, '08:20'), 'ed.decision-admit'),
  stage('pc-00104', loc(18, '08:30'), 'ed.departed'), ev('code.closed', 'pc-00104', loc(18, '08:40'), { reason: 'Opened in error' }),
  ...opened('pc-00105', loc(19, '06:00')), stage('pc-00105', loc(19, '07:00'), 'ed.seen'), stage('pc-00105', loc(19, '08:00'), 'ed.decision-admit'),
  stage('pc-00105', loc(20, '04:00'), 'ed.departed'),
  ...opened('pc-00106', loc(15, '18:00')), stage('pc-00106', loc(15, '19:00'), 'ed.seen'), stage('pc-00106', loc(15, '20:00'), 'ed.decision-admit'),
  stage('pc-00106', loc(16, '02:00'), 'ed.departed'),
  ...opened('pc-00110', loc(14, '08:00')), stage('pc-00110', loc(14, '09:00'), 'ed.seen'), stage('pc-00110', loc(14, '10:00'), 'ed.decision-admit'),
  stage('pc-00110', loc(14, '14:00'), 'ed.departed'),
  ...opened('pc-00107', loc(21, '20:00')), stage('pc-00107', loc(21, '21:00'), 'ed.seen'), stage('pc-00107', loc(21, '22:00'), 'ed.decision-admit'),
  ...opened('pc-00108', loc(19, '10:00')), stage('pc-00108', loc(19, '11:00'), 'ed.left-before-seen'),
].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

test('the ED board\'s decision to admit to departure is counted as the ED page counts it, hand-checked', () => {
  const lw = periodBounds('last-week', NOW, OFFSET);
  const r = edDecisionToDeparture(ED_LOG, { since: lw.since, until: lw.until });
  assert.deepEqual({ value: r.value, denominator: r.denominator, over: r.over, numerator: r.numerator }, { value: 6, denominator: 4, over: 1, numerator: 1 });
  // pc-00110 left on Sat 14 Nov, in the week before.
  const wb = edDecisionToDeparture(ED_LOG, { since: lw.before.since, until: lw.before.until });
  assert.deepEqual([wb.value, wb.denominator], [4, 1]);
  // No attendance in the log: no data, never 0.
  assert.deepEqual([edDecisionToDeparture([], { since: lw.since, until: lw.until }).value, edDecisionToDeparture([], { since: lw.since, until: lw.until }).denominator], [null, 0]);
  // A stage out of order (left before a decision, then an admit) is ignored, as on the ED page.
  const bad = [...opened('pc-00109', loc(17, '08:00')), stage('pc-00109', loc(17, '09:00'), 'ed.decision-admit'), stage('pc-00109', loc(17, '12:00'), 'ed.departed')];
  assert.equal(edDecisionToDeparture(bad, { since: lw.since, until: lw.until }).denominator, 0, 'a decision before "Seen" is not a stage the ED board accepts');
});

test('the report says which record its decision-to-admit measure uses, and shows the ED board\'s figure beside it', async () => {
  const period = periodBounds('last-week', NOW, OFFSET);
  const rows = measureRows(ED_LOG, { period, bedCount: 10, offsetMinutes: OFFSET });
  assert.equal(rows.length, 8, 'still the same eight measures on the report');
  const dtb = rows.find((r) => r.id === 'decision-to-bed');
  assert.match(dtb.howCounted, /bed board's emergency department stays/i, `howCounted: "${dtb.howCounted}"`);
  assert.ok(dtb.alongside, 'the ED board\'s figure is beside it');
  const a = dtb.alongside;
  assert.equal(a.id, 'ed.decision-to-departure');
  assert.match(a.name, /Decision to admit to departure/);
  assert.match(a.record, /emergency department board/i);
  assert.deepEqual([a.value, a.denominator, a.over, a.display], [6, 4, 1, '6.0 h']);
  assert.deepEqual([a.before.value, a.before.denominator, a.before.display], [4, 1, '4.0 h']);
  assert.match(a.why, /different/i, 'says why the two figures differ');
  // The CSV carries which record the measure uses (in its how-counted line).
  const csv = csvOf({ reportId: 'r', site: { name: 'x' }, period, measures: rows, tooFew: [], synthetic: true, utcOffsetMinutes: OFFSET });
  assert.match(csv, /bed board's emergency department stays/i);

  // On the example hospital without the ED board: the report says there is no ED board record yet.
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await loadSyntheticHospital(core, { end: NOW, modules: true });
  const rep = await runCommand(core, 'ospeli_reporting_report_get', { siteId: 'site-main', period: 'last-week' }, { type: 'human', role: 'ops-manager' });
  const b = rep.measures.find((m) => m.id === 'decision-to-bed').alongside;
  const hasEd = (await core.events()).some((e) => e.type === 'code.opened' && e.data?.kind === 'ed-attendance');
  if (!hasEd) assert.deepEqual([b.value, b.display], [null, 'No data']);
});
