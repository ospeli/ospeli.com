// Issue #225 (leftover from #208 item 5, part 2): the notes that ospeli_experience_queue_list and
// ospeli_experience_record_get return carry their source, typedBy: "patient-card" for a note a
// patient or visitor typed on the feedback card, otherwise the staff role that typed it. So an agent
// can tell a patient's words from a colleague's. Worked out from what is already stored (the
// record's channel and the role on the event); nothing new is stored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-06T18:00:00.000Z';
const LOG = 'ospeli_experience_complaint_log';
const human = (role) => ({ type: 'human', role });
const run = (core, name, input, role) => runCommand(core, name, input, human(role));

test('#225: notes from the queue and the record say who typed them (patient card or staff role)', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const card = await run(core, LOG, { kind: 'card', channel: 'card', serviceId: 'dept-emergency', rating: 2, note: 'The wait felt long' }, 'receptionist');
  const staff = await run(core, LOG, { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', note: 'Letter says the clinic ran late' }, 'receptionist');
  const bare = await run(core, LOG, { kind: 'concern', channel: 'in-person', serviceId: 'dept-outpatients', theme: 'waiting' }, 'receptionist');
  await run(core, 'ospeli_experience_action_set', { op: 'agree', recordId: staff.recordId, what: 'process-change', ownerRole: 'ward-nurse', dueInDays: 30, note: 'Check the clinic start times' }, 'patient-liaison');

  const q = await run(core, 'ospeli_experience_queue_list', { view: 'all', limit: 500 }, 'patient-liaison');
  const typed = (id) => q.records.find((r) => r.id === id)?.typedBy;
  assert.deepEqual({ card: typed(card.recordId), staff: typed(staff.recordId), bare: typed(bare.recordId) },
    { card: 'patient-card', staff: 'receptionist', bare: null }, 'queue: a card note is the patient\'s, a logged note is the staff role\'s, no note has no source');

  const got = await run(core, 'ospeli_experience_record_get', { recordId: staff.recordId }, 'patient-liaison');
  assert.equal(got.record.typedBy, 'receptionist');
  assert.equal(got.actions[0].typedBy, 'patient-liaison', 'an action note is typed by the role that agreed it');
  const gotCard = await run(core, 'ospeli_experience_record_get', { recordId: card.recordId }, 'patient-liaison');
  assert.equal(gotCard.record.typedBy, 'patient-card');
});
