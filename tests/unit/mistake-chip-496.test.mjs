// ospeli/ospeli#496 item 2: the waiting list's "Seen before, nothing booked" and first-appointment rows
// gave no way to tell which patient numbers the desk added by mistake (taken off with "Added by mistake",
// RUNBOOK 4.5 asks the lead for that count). A code whose every appointment was taken off as booked in
// error now says so (addedByMistake), and a walk-in who left before being seen does not.
// Synthetic phone on a clock moved by hand; codes only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { BOOKED_IN_ERROR, LEFT_REASON } from '../../web/app/core/slots.js';
import { CODE_KIND } from '../../web/app/modules/clinics/logic.js';

test('#496 item 2: a walk-in taken off as added by mistake is marked addedByMistake on the waiting list; one who left is not', async () => {
  let t = Date.parse('2026-11-10T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const desk = as('clinic-receptionist');
  const sid = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const wrong = await desk('ospeli_clinics_add_here', { sessionId: sid });
  const left = await desk('ospeli_clinics_add_here', { sessionId: sid });
  t += 60e3;
  await desk('ospeli_slots_cancel', { appointmentId: wrong.appointmentId, by: 'site', reason: BOOKED_IN_ERROR, expectedState: 'arrived' });
  await desk('ospeli_slots_cancel', { appointmentId: left.appointmentId, by: 'patient', reason: LEFT_REASON, expectedState: 'arrived' });
  const list = await as('outpatient-manager')('ospeli_codes_list', { kind: CODE_KIND, state: 'open', booked: false, limit: 500 });
  const row = (label) => list.codes.find((c) => c.label === label);
  assert.equal(row(wrong.label)?.addedByMistake, true, JSON.stringify(row(wrong.label)));
  assert.equal(row(left.label)?.addedByMistake, false);
});
