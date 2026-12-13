// ospeli/ospeli#496 item 4 (SIM-1 layer 2 week 3, site-lead.md): the site lead's combining phone offered
// **Finish clinic** on a desk's clinic that it holds only from that desk's weekly file. RUNBOOK 4.3: the
// lead does not close desks' visits or clinics; the phone that added the visits closes them. Finish clinic
// is offered only on a clinic this phone has at least one visit of its own in, or none at all.
// Synthetic phones on clocks moved by hand; patient codes only; made-up site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicFileFrom, addClinicFile } from '../../web/app/core/clinic-pool.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

async function phone(start = '07:00') {
  let t = Date.parse(T(start));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const session = async () => (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const walkIn = async (hhmm) => { at(hhmm); return as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId: await session() }); };
  const step = (appointmentId, s, hhmm) => { at(hhmm); return as('clinic-receptionist')('ospeli_slots_step', { appointmentId, step: s }); };
  const day = async (hhmm) => { at(hhmm); const sid = await session(); return (await as('outpatient-manager')('ospeli_clinics_day_summary', { date: DAY })).clinics.find((c) => c.sessionId === sid); };
  const save = async () => JSON.stringify((await clinicFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file);
  const add = (text) => addClinicFile(core, text, { type: 'human', role: 'outpatient-manager' });
  return { walkIn, step, day, save, add };
}

test('#496 item 4: a clinic held here only from a desk\'s weekly file has no Finish clinic on the lead\'s phone; the desk\'s own phone still has it', async () => {
  const D = await phone();
  const a = await D.walkIn('09:00');
  await D.step(a.appointmentId, 'called', '09:20');
  await D.step(a.appointmentId, 'finished', '09:40');
  const own = await D.day('16:00');
  assert.equal(own.openCount, 0);
  assert.equal(own.mayMarkHeld, true, 'the desk that added the visit may finish its clinic');
  const L = await phone('16:00');
  const r = await L.add(await D.save());
  assert.equal(r.ok, true, r.words);
  const lead = await L.day('16:00');
  assert.equal(lead.used, 1, 'the desk\'s visit is counted on the lead\'s phone');
  assert.equal(lead.openCount, 0);
  assert.equal(lead.mayMarkHeld, false, 'the lead does not finish a desk\'s clinic (RUNBOOK 4.3)');
});

test('#496 item 4: a clinic with no visits, or with one of this phone\'s own beside a desk\'s, is still offered Finish clinic', async () => {
  const L = await phone();
  assert.equal((await L.day('16:00')).mayMarkHeld, true, 'no visits at all: unchanged');
  const D = await phone();
  const a = await D.walkIn('09:00'); await D.step(a.appointmentId, 'called', '09:10'); await D.step(a.appointmentId, 'finished', '09:30');
  const M = await phone();
  const b = await M.walkIn('10:00'); await M.step(b.appointmentId, 'called', '10:10'); await M.step(b.appointmentId, 'finished', '10:30');
  assert.equal((await M.add(await D.save())).ok, true);
  const c = await M.day('16:00');
  assert.equal(c.used, 2);
  assert.equal(c.mayMarkHeld, true, 'this phone ran the clinic too');
});
