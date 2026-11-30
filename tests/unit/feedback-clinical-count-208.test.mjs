// Issue #208 item 4 (Expert panel, 29 Nov): there is no clinical theme, by design, so the themes
// board could not show how much feedback was about clinical care. ospeli_experience_themes_get now
// gives one count, clinicalMarked: the complaints and concerns in the period that were marked as
// passed to clinical review (now or earlier). A count only: no ids, no detail, nothing by theme.
// The module notes say how the eight themes sit against a published taxonomy and claim no match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';
import * as L from '../../web/app/modules/feedback/logic.js';

const END = '2026-11-06T18:00:00.000Z';
const TH = 'ospeli_experience_themes_get';
const UPD = 'ospeli_experience_record_update';
const run = (core, name, input, role) => runCommand(core, name, input, { type: 'human', role });

test('#208 item 4: themes_get counts the complaints and concerns marked for clinical review, and nothing else about them', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadHospital(core, { end: END });
  t += 60e3;
  const before = await run(core, TH, { format: 'short' }, 'quality-lead');
  assert.equal(typeof before.clinicalMarked, 'number');
  // The count is what the stored events say: records received in the period that were ever marked.
  const recs = [...L.deriveRecords(await core.events()).values()].filter((r) => r.receivedAt >= before.period.since && r.receivedAt < before.period.until);
  assert.equal(before.clinicalMarked, recs.filter((r) => r.clinicalPeriods.length > 0).length);

  const a = await run(core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'other', clinical: true }, 'receptionist');
  const b = await run(core, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'phone', serviceId: 'dept-outpatients', theme: 'waiting' }, 'receptionist');
  await run(core, 'ospeli_experience_complaint_log', { kind: 'compliment', channel: 'letter', serviceId: 'dept-outpatients', theme: 'food' }, 'receptionist');
  t += 60e3;
  await run(core, UPD, { recordId: b.recordId, step: 'clinical-review' }, 'patient-liaison');
  t += 60e3;
  // Back from clinical review: it was still marked, so it still counts.
  await run(core, UPD, { recordId: b.recordId, step: 'clinical-return' }, 'patient-liaison');
  t += 60e3;
  const after = await run(core, TH, {}, 'quality-lead');
  assert.equal(after.clinicalMarked, before.clinicalMarked + 2);
  assert.ok(after.clinicalMarked <= after.totals.complaints + after.totals.concerns);
  // No detail: not by theme, not by service, and no record ids.
  for (const row of [...after.byTheme, ...after.byService]) assert.equal(row.clinicalMarked, undefined);
  assert.doesNotMatch(JSON.stringify(after), new RegExp(`${a.recordId}|${b.recordId}`));
  // The service filter applies to it as to the other counts.
  const one = await run(core, TH, { serviceId: 'dept-outpatients', format: 'short' }, 'quality-lead');
  assert.ok(one.clinicalMarked >= 2 && one.clinicalMarked <= one.totals.complaints + one.totals.concerns);
});

test('#208 item 4: the command list says themes_get gives the clinical review count', () => {
  const cmds = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8'));
  const list = Array.isArray(cmds) ? cmds : cmds.commands;
  const th = list.find((c) => c.name === TH);
  assert.ok(th.output.properties.clinicalMarked, 'clinicalMarked is in the output schema');
  assert.ok(th.output.required.includes('clinicalMarked'));
});

test('#208 item 4: the module notes set the themes against the published taxonomy the issue names, and claim no match', () => {
  const notes = readFileSync(new URL('../../web/app/modules/feedback/README.md', import.meta.url), 'utf8');
  assert.match(notes, /Healthcare Complaints Analysis Tool/);
  assert.match(notes, /10\.1136\/bmjqs-2015-004596/);
  assert.match(notes, /Gillespie/);
  assert.match(notes, /quality and safety/i);
  assert.match(notes, /no match|does not match|not a match/i);
  for (const name of Object.values(L.THEMES).map((v) => v.name.replace(/ \(.*\)$/, ''))) assert.ok(notes.includes(name), `notes name the theme ${name}`);
});
