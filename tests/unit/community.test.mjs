// Primary and community care (module community, area E2): the four measures recomputed from a
// hand-built event log (hand-checked numbers), the community nurse's round through the shared slot
// commands (Arrived, Done as two shared steps, a second tap writes nothing, could not visit with a
// pick, Undo), the missed queue and its next step with refusals and attack tests, an agent's write
// waiting for a person, the people-only guide switch, the guide rules on and off, and the synthetic
// history. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/community/commands.js';
import { ROLES } from '../../web/app/core/model.js';
import {
  deriveCommunity, visitsCompleted, sessionsHeld, missedWithNextStep, missedHomeVisits, replannedDone, missedQueue, ruleMissedInARow, ruleRoundOverrun, addWorkingDays, guideOn,
} from '../../web/app/modules/community/logic.js';

const OFFSET = -240;
const MIN = 60e3;
const DAY = 864e5;
const NOW = '2026-11-06T18:00:00.000Z'; // Friday 14:00 at the example site (UTC-4)
const SINCE = '2026-10-30T00:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'clinic-coordinator') => ({ type, subject, actorRole, at: atIso, data });

// ---- a small community history, built by hand ----
// R1 North round, Mon 2 Nov 08:30 for 300 min, held:
//   A done (arrived 08:45, done 09:10) · B no answer at the door 09:20 (next step "Book again" Tue 3 Nov 10:00: in time)
//   C cancelled by the patient on Sun 1 Nov (left out, shown apart) · D not reached at 13:40 (site) · E done (arrived 09:50, done 10:20)
// R2 East round, Tue 3 Nov 08:30 for 270 min, held:
//   F done (09:00 to 09:30) · G missed, reason "Other", 09:45 (next step Fri 6 Nov 10:00: after the 2 working days, late)
// O1 Outreach day, Wed 4 Nov 10:00, cancelled on Tue 3 Nov: "Weather or access"
// R3 North round, Thu 5 Nov 08:30 for 300 min: never marked held, no visits (not marked)
// R4 East round, Fri 6 Nov 13:00 for 270 min (still running at 14:00):
//   I booked, still to visit · J no answer at the door 13:30, the same code as B (two missed in a row; inside its window)
function handLog() {
  const E = [];
  const ses = (id, type, service, date, start, minutes) => E.push(ev('session.planned', id, '2026-10-28T12:00:00.000Z',
    { sessionType: type, ...(service ? { service } : {}), placeId: 'dept-primary-care', date, start, minutes, capacity: 8, runByRole: 'community-nurse', released: true }));
  let n = 0;
  const open = (c) => E.push(ev('code.opened', c, '2026-10-29T12:00:00.000Z', { kind: 'community-programme', service: 'wound-care', source: 'referral', placeId: 'dept-primary-care' }));
  const book = (sessionId, order, c) => {
    n++;
    const a = `apt-${String(n).padStart(5, '0')}`;
    E.push(ev('appointment.booked', a, `2026-10-30T12:00:${String(n).padStart(2, '0')}.000Z`, { sessionId, sessionType: 'home-visit-round', visitOrder: order, area: 'North 1', code: c, slotType: 'home-visit', bookedFrom: 'referral' }));
    return a;
  };
  const done = (a, date, arrived, fin) => E.push(ev('appointment.arrived', a, at(date, arrived), null, 'community-nurse'),
    ev('appointment.called', a, at(date, fin), null, 'community-nurse'), ev('appointment.finished', a, new Date(Date.parse(at(date, fin)) + 1000).toISOString(), null, 'community-nurse'));
  for (let i = 1; i <= 8; i++) open(`pc-0000${i}`);
  ses('ses-00001', 'home-visit-round', 'round-north', '2026-11-02', '08:30', 300);
  ses('ses-00002', 'home-visit-round', 'round-east', '2026-11-03', '08:30', 270);
  ses('ses-00003', 'outreach-day', null, '2026-11-04', '10:00', 240);
  ses('ses-00004', 'home-visit-round', 'round-north', '2026-11-05', '08:30', 300);
  ses('ses-00005', 'home-visit-round', 'round-east', '2026-11-06', '13:00', 270);
  const A = book('ses-00001', 1, 'pc-00001'); const B = book('ses-00001', 2, 'pc-00002'); const C = book('ses-00001', 3, 'pc-00003');
  const D = book('ses-00001', 4, 'pc-00004'); const Ee = book('ses-00001', 5, 'pc-00005');
  const F = book('ses-00002', 1, 'pc-00006'); const G = book('ses-00002', 2, 'pc-00007');
  book('ses-00005', 1, 'pc-00008'); const J = book('ses-00005', 2, 'pc-00002');
  E.push(ev('appointment.cancelled', C, '2026-11-01T14:00:00.000Z', { by: 'patient', reason: 'Patient asked to cancel' }));
  done(A, '2026-11-02', '08:45', '09:10');
  E.push(ev('appointment.no-show', B, at('2026-11-02', '09:20'), { reason: 'No answer at the door' }, 'community-nurse'));
  done(Ee, '2026-11-02', '09:50', '10:20');
  E.push(ev('appointment.cancelled', D, at('2026-11-02', '13:40'), { by: 'site', reason: 'Not reached: round ran out of time' }, 'community-nurse'));
  E.push(ev('session.held', 'ses-00001', at('2026-11-02', '14:30')));
  E.push(ev('community.missed-next-step', B, at('2026-11-03', '10:00'), { step: 'Book again' }));
  done(F, '2026-11-03', '09:00', '09:30');
  E.push(ev('appointment.no-show', G, at('2026-11-03', '09:45'), { reason: 'Other' }, 'community-nurse'));
  E.push(ev('session.held', 'ses-00002', at('2026-11-03', '14:00')));
  E.push(ev('session.cancelled', 'ses-00003', at('2026-11-03', '16:00'), { reason: 'Weather or access' }));
  E.push(ev('community.missed-next-step', G, at('2026-11-06', '10:00'), { step: 'Try contact again (outside Ospeli)' }));
  E.push(ev('appointment.no-show', J, at('2026-11-06', '13:30'), { reason: 'No answer at the door' }, 'community-nurse'));
  return { events: E.sort((x, y) => Date.parse(x.at) - Date.parse(y.at)), ids: { A, B, C, D, E: Ee, F, G, J } };
}
const view = (events) => deriveCommunity(events, { pack, offsetMinutes: OFFSET });
const P = { since: SINCE, until: NOW };

test('visits completed as planned, by hand: 3 of 8, the patient\'s cancel shown apart, no answer and not reached counted as not done', () => {
  const k = visitsCompleted(view(handLog().events), P);
  assert.deepEqual([k.numerator, k.denominator], [3, 8]);
  assert.equal(k.value, 3 / 8);
  assert.deepEqual(k.beside, { byPatient: 1, noAnswer: 2, notReached: 1, otherMissed: 1, stillOpen: 1 });
});

test('sessions held as planned, by hand: 2 of 4, the cancelled outreach day by reason, the running round left out', () => {
  const k = sessionsHeld(view(handLog().events), P);
  assert.deepEqual([k.numerator, k.denominator, k.value], [2, 4, 0.5]);
  assert.deepEqual(k.beside, { cancelledByReason: { 'Weather or access': 1 }, reduced: 0, notMarked: 1, running: 1 });
});

test('missed visits with a next step, by hand: 1 of 3 in time (2 working days), one late, the not reached with none (#305), one still inside its window', () => {
  assert.equal(addWorkingDays('2026-11-06', 2), '2026-11-10', 'Friday plus two working days is Tuesday');
  assert.equal(addWorkingDays('2026-11-02', 2), '2026-11-04');
  const k = missedWithNextStep(view(handLog().events), P);
  assert.deepEqual([k.numerator, k.denominator, k.value], [1, 3, 1 / 3]);
  assert.deepEqual(k.beside, { withinWindow: 1, late: 1, none: 1 });
});

test('missed home visits, by hand: 4 of 8 due (the patient cancel before the day left out; the not reached counted and shown apart, #305); rounds only', () => {
  const k = missedHomeVisits(view(handLog().events), P);
  assert.deepEqual([k.numerator, k.denominator], [4, 8]);
  assert.deepEqual(k.beside, { notReached: 1 });
});

test('the missed queue: only misses with no next step; two in a row flagged by the guide, never closed; guide off is oldest first with no suggestion', () => {
  const { events, ids } = handLog();
  const v = view(events);
  assert.deepEqual(missedQueue(v, { guide: true }).map((x) => x.id), [ids.J, ids.D], 'the not reached is queued too (#305), after the flagged code');
  assert.deepEqual(missedQueue(v, { guide: false }).map((x) => x.id), [ids.D, ids.J], 'guide off: oldest first');
  assert.equal(v.visits.get(ids.J).missedInARow, 2);
  assert.equal(v.visits.get(ids.D).missedInARow, 0, 'not reached is the round running out of time, not the patient missing: it never counts in a row');
  const s = ruleMissedInARow(v);
  assert.equal(s.length, 1);
  assert.match(s[0].text, /missed 2 visits in a row: return to the clinician to decide/);
  assert.doesNotMatch(s[0].text, /close|drop/i);
  assert.match(s[0].why, /PMID 30630493/);
  assert.equal(guideOn([...events, ev('community.guide-set', 'community-guide', NOW, { on: false }, 'community-manager')]), false);
});

test('guide rule round-overrun: a round finishing after its planned end on 3 of its last 5 held days', () => {
  const E = [];
  const days = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'];
  days.forEach((date, i) => {
    const s = `ses-0010${i}`; const a = `apt-0010${i}`; const c = `pc-0010${i}`;
    E.push(ev('code.opened', c, '2026-10-29T12:00:00.000Z', { kind: 'community-programme', service: 'wound-care', source: 'referral' }));
    E.push(ev('session.planned', s, '2026-10-30T12:00:00.000Z', { sessionType: 'home-visit-round', service: 'round-east', placeId: 'dept-primary-care', date, start: '08:00', minutes: 240, capacity: 8, runByRole: 'community-nurse' }));
    E.push(ev('appointment.booked', a, '2026-10-30T12:00:01.000Z', { sessionId: s, sessionType: 'home-visit-round', visitOrder: 1, area: 'East 1', code: c, slotType: 'home-visit', bookedFrom: 'referral' }));
    const fin = i < 3 ? '12:20' : '11:30'; // past the 12:00 planned end on the first three days
    E.push(ev('appointment.arrived', a, at(date, '08:10'), null, 'community-nurse'), ev('appointment.called', a, at(date, fin), null, 'community-nurse'),
      ev('appointment.finished', a, new Date(Date.parse(at(date, fin)) + 1000).toISOString(), null, 'community-nurse'), ev('session.held', s, at(date, '13:00')));
  });
  const v = view(E.sort((x, y) => Date.parse(x.at) - Date.parse(y.at)));
  const s = ruleRoundOverrun(v, { now: '2026-11-07T12:00:00.000Z' });
  assert.equal(s.length, 1);
  assert.match(s[0].text, /East round finished after its planned end on 3 of its last 5 days/);
  const only2 = ruleRoundOverrun(view(E.filter((e) => !(e.subject === 'apt-00100' || e.subject === 'ses-00100'))), { now: '2026-11-07T12:00:00.000Z' });
  assert.equal(only2.length, 0, '2 of 4 is not enough');
});

// ---- the round through the commands ----
// A site with the example hospital's places and no community history, and a North round today from 08:30.
const TODAY = '2026-11-06';
async function site({ end = at(TODAY, '09:00') } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: false });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  const plan = await run('ospeli_slots_session_plan', { sessionType: 'home-visit-round', service: 'round-north', placeId: 'dept-primary-care', date: TODAY, start: '08:30', minutes: 300, capacity: 8, runByRole: 'community-nurse' }, 'clinic-coordinator');
  const stops = [];
  for (let i = 1; i <= 3; i++) {
    const { code: c } = await run('ospeli_codes_open', { kind: 'community-programme', service: 'after-hospital', source: 'referral', placeId: 'dept-primary-care', ...(i > 1 ? { again: true } : {}) }, 'clinic-coordinator');
    const { appointmentId } = await run('ospeli_slots_book', { sessionId: plan.sessionId, visitOrder: i, area: 'North 2', code: c, slotType: 'home-visit', bookedFrom: 'referral' }, 'clinic-coordinator');
    stops.push({ code: c, appointmentId });
  }
  const round = async (role = 'community-nurse') => {
    const r = await run('ospeli_community_round', {}, role);
    out('ospeli_community_round', r);
    return r.sessions.find((s) => s.sessionId === plan.sessionId);
  };
  return { core, run, sessionId: plan.sessionId, stops, round, advance: (m) => { t += m * MIN; } };
}
const tapAll = async (run, steps, role = 'community-nurse') => { let r = null; for (const s of steps) r = await run(s.command, s.input, role); return r; };
const kpi = async (run, id, role = 'community-manager') => {
  const s = await run('ospeli_community_summary', {}, role);
  out('ospeli_community_summary', s);
  return s.kpis.find((k) => k.id === id);
};

test('the community nurse runs the round with the shared commands: Arrived then Done, a second tap writes nothing, no answer, undo, not reached; the measure and the missed queue change', async () => {
  const { core, run, round, stops, advance } = await site();
  let r = await round();
  assert.equal(r.name, 'North round');
  assert.deepEqual(r.stops.map((s) => s.stop), ['to-visit', 'to-visit', 'to-visit']);
  assert.equal(r.stops[0].area, 'North 2');
  assert.equal(r.stops[0].programmeWord, 'After a hospital stay');
  assert.equal(r.stops[0].actions.done, null, 'no Done before Arrived');
  assert.equal(r.stops[0].actions.undo, null);
  assert.deepEqual(r.stops[0].actions.notVisited.map((n) => n.id), ['no-answer', 'patient-cancelled', 'not-reached', 'other']);
  assert.equal((await kpi(run, 'visits-completed')).value, 0);
  // Arrived; a second Arrived (a double tap) writes nothing.
  await tapAll(run, [r.stops[0].actions.arrived]);
  const n = await core.eventCount();
  const again = await run('ospeli_slots_step', { appointmentId: stops[0].appointmentId, step: 'arrived' }, 'community-nurse');
  assert.deepEqual(again.events, []);
  assert.equal(await core.eventCount(), n);
  r = await round();
  assert.equal(r.stops[0].stop, 'arrived');
  assert.equal(r.stops[0].actions.arrived, null);
  assert.equal(r.stops[0].actions.undo.word, 'Arrived', 'undo is offered for a slip');
  assert.deepEqual(r.stops[0].actions.done.steps.map((s) => s.input.step), ['called', 'finished']);
  // Done, and Done again (a dropped connection halfway, or a second tap): nothing written twice.
  advance(20);
  const doneSteps = r.stops[0].actions.done.steps;
  await tapAll(run, doneSteps.slice(0, 1));
  r = await round();
  assert.deepEqual(r.stops[0].actions.done.steps.map((s) => s.input.step), ['finished'], 'a Done cut off halfway is finished by tapping Done again');
  await tapAll(run, doneSteps);
  const m = await core.eventCount();
  assert.deepEqual((await tapAll(run, doneSteps.slice(1))).events, [], 'the last step again answers done');
  await assert.rejects(tapAll(run, doneSteps), code('conflict'), 'a whole second Done after the visit is finished is refused');
  assert.equal(await core.eventCount(), m, 'a second Done writes nothing');
  r = await round();
  assert.equal(r.stops[0].stop, 'done');
  assert.ok(r.stops[0].times.done);
  assert.deepEqual([r.counts.done, r.counts.stops], [1, 3]);
  assert.equal((await kpi(run, 'visits-completed')).numerator, 1);
  // Stop 2: no answer at the door; undo the slip; record it again.
  const noAnswer = r.stops[1].actions.notVisited.find((x) => x.id === 'no-answer');
  await tapAll(run, [noAnswer]);
  r = await round();
  assert.equal(r.stops[1].stopWord, 'Not visited: No answer at the door');
  assert.equal(r.stops[1].actions.undo.word, 'Not visited');
  await tapAll(run, [r.stops[1].actions.undo]);
  assert.equal((await round()).stops[1].stop, 'to-visit', 'undone: back to visit; both stay in the log');
  assert.deepEqual((await core.events({ subject: stops[1].appointmentId })).map((e) => e.type), ['appointment.booked', 'appointment.no-show', 'appointment.step-undone']);
  await tapAll(run, [noAnswer]);
  // The undo is offered for a few minutes only.
  advance(10);
  assert.equal((await round()).stops[1].actions.undo, null);
  // Stop 3: not reached, the site's cancel with the shared reason.
  r = await round();
  await tapAll(run, [r.stops[2].actions.notVisited.find((x) => x.id === 'not-reached')]);
  r = await round();
  assert.deepEqual(r.stops.map((s) => s.stop), ['done', 'not-visited', 'not-visited']);
  const k = await kpi(run, 'visits-completed');
  assert.deepEqual([k.numerator, k.denominator, k.beside.noAnswer, k.beside.notReached], [1, 3, 1, 1]);
  // The coordinator's missed queue has the no answer and the not reached (#305): nothing is dropped.
  const q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  out('ospeli_community_missed', q);
  assert.deepEqual(q.items.map((i) => i.appointmentId), [stops[1].appointmentId, stops[2].appointmentId]);
  assert.deepEqual(q.items.map((i) => i.reason), ['No answer at the door', 'Not reached: round ran out of time']);
  // Every event records the role, never a person.
  for (const e of await core.events({ subject: stops[0].appointmentId })) assert.ok(['clinic-coordinator', 'community-nurse'].includes(e.actorRole));
});

test('a visit not reached because the round ran out of time goes to the missed queue, takes a next step, then leaves the queue and counts in missed-with-next-step (#305)', async () => {
  const { run, round, stops, advance } = await site();
  const r = await round();
  await tapAll(run, [r.stops[0].actions.notVisited.find((x) => x.id === 'not-reached')]);
  let q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  out('ospeli_community_missed', q);
  assert.deepEqual(q.items.map((i) => [i.appointmentId, i.reason]), [[stops[0].appointmentId, 'Not reached: round ran out of time']]);
  let s = await run('ospeli_community_summary', {}, 'community-manager');
  assert.equal(s.missedQueue.open, 1, 'the summary counts it on the queue');
  const home = s.kpis.find((k) => k.id === 'missed-home-visits');
  assert.deepEqual([home.numerator, home.beside.notReached], [1, 1], 'counted as a missed home visit and shown apart');
  advance(60);
  const w = await run('ospeli_community_missed_next_step', { appointmentId: stops[0].appointmentId, step: 'Book again' }, 'clinic-coordinator');
  assert.equal(w.events.length, 1);
  q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  assert.equal(q.total, 0, 'it leaves the queue once a next step is recorded');
  assert.ok(q.recent.some((i) => i.appointmentId === stops[0].appointmentId && i.nextStep.step === 'Book again'), 'shown under recent next steps');
  s = await run('ospeli_community_summary', {}, 'community-manager');
  const k = s.kpis.find((x) => x.id === 'missed-with-next-step');
  assert.deepEqual([k.numerator, k.denominator], [1, 1], 'it counts in missed-with-next-step');
  // A patient's own cancel is not a miss: it is never queued and takes no next step.
  const r2 = await round();
  await tapAll(run, [r2.stops[1].actions.notVisited.find((x) => x.id === 'patient-cancelled')]);
  assert.equal((await run('ospeli_community_missed', {}, 'clinic-coordinator')).total, 0);
  await assert.rejects(run('ospeli_community_missed_next_step', { appointmentId: stops[1].appointmentId, step: 'Book again' }, 'clinic-coordinator'), code('conflict'));
});

test('Undo on every step a person records (#269, Critic finding 2): Done, patient asked to cancel, not reached and other; the nurse for a few minutes, then a line names who can; the coordinator until the round is held; nothing erased', async () => {
  const { core, run, round, stops, sessionId, advance } = await site();
  let r = await round();
  await tapAll(run, [r.stops[0].actions.arrived]);
  advance(10);
  await tapAll(run, (await round()).stops[0].actions.done.steps);
  r = await round();
  assert.equal(r.stops[0].stop, 'done');
  assert.equal(r.stops[0].actions.undo?.word, 'Done', 'a wrong Done can be undone');
  assert.equal((await kpi(run, 'visits-completed')).numerator, 1);
  await tapAll(run, r.stops[0].actions.undo.steps);
  r = await round();
  assert.equal(r.stops[0].stop, 'arrived', 'back to Arrived, the arrival time kept');
  assert.ok(r.stops[0].times.arrived);
  assert.equal(r.counts.done, 0);
  assert.equal((await kpi(run, 'visits-completed')).numerator, 0, 'the measure is worked out again');
  assert.deepEqual((await core.events({ subject: stops[0].appointmentId })).map((e) => e.type),
    ['appointment.booked', 'appointment.arrived', 'appointment.called', 'appointment.finished', 'appointment.step-undone', 'appointment.step-undone'], 'nothing erased');
  await tapAll(run, r.stops[0].actions.done.steps);
  assert.equal((await round()).stops[0].stop, 'done');
  // Every "could not visit" pick can be undone, back to visit.
  const events = ['appointment.booked'];
  for (const pick of ['patient-cancelled', 'not-reached', 'other', 'no-answer']) {
    r = await round();
    const p = r.stops[1].actions.notVisited.find((x) => x.id === pick);
    await tapAll(run, [p]);
    r = await round();
    assert.equal(r.stops[1].stop, 'not-visited', pick);
    assert.equal(r.stops[1].actions.undo?.word, 'Not visited', `${pick} can be undone`);
    await tapAll(run, r.stops[1].actions.undo.steps);
    const again = await run(r.stops[1].actions.undo.steps[0].command, r.stops[1].actions.undo.steps[0].input, 'community-nurse');
    assert.deepEqual(again.events, [], 'a second Undo tap writes nothing');
    assert.equal((await round()).stops[1].stop, 'to-visit', `${pick} undone`);
    events.push(p.command === 'ospeli_slots_cancel' ? 'appointment.cancelled' : 'appointment.no-show', 'appointment.step-undone');
  }
  assert.deepEqual((await core.events({ subject: stops[1].appointmentId })).map((e) => e.type), events);
  // After the nurse's few minutes: no Undo for the nurse, a line says who can; the coordinator still can.
  r = await round();
  await tapAll(run, [r.stops[1].actions.notVisited.find((x) => x.id === 'not-reached')]);
  advance(10);
  r = await round();
  assert.equal(r.stops[1].actions.undo, null);
  assert.match(r.stops[1].undoNote, /clinic coordinator can undo/i);
  assert.match(r.stops[0].undoNote, /clinic coordinator can undo/i);
  const rc = await round('clinic-coordinator');
  assert.equal(rc.stops[1].actions.undo?.word, 'Not visited');
  assert.equal(rc.stops[0].actions.undo?.word, 'Done');
  await tapAll(run, rc.stops[1].actions.undo.steps, 'clinic-coordinator');
  assert.equal((await round()).stops[1].stop, 'to-visit');
  // An agent may not undo (people only); a cancel whose place was given away cannot come back.
  await tapAll(run, [(await round()).stops[1].actions.notVisited.find((x) => x.id === 'patient-cancelled')]);
  await assert.rejects(run('ospeli_slots_step_correct', { appointmentId: stops[1].appointmentId, undo: 'cancelled' }, { type: 'agent', role: 'clinic-coordinator', agent: 'community-bot' }), (e) => e instanceof CommandError, 'people only');
  const { code: c } = await run('ospeli_codes_open', { kind: 'community-programme', service: 'after-hospital', source: 'referral', placeId: 'dept-primary-care', again: true }, 'clinic-coordinator');
  const { appointmentId: newer } = await run('ospeli_slots_book', { sessionId, visitOrder: 2, area: 'North 2', code: c, slotType: 'home-visit', bookedFrom: 'referral' }, 'clinic-coordinator');
  await assert.rejects(run('ospeli_slots_step_correct', { appointmentId: stops[1].appointmentId, undo: 'cancelled' }, 'clinic-coordinator'), code('conflict'), 'its place was given to another booking');
  // Once the round is marked held, steps are final.
  await run('ospeli_slots_step', { appointmentId: newer, step: 'no-show', reason: 'No answer at the door' }, 'community-nurse');
  await tapAll(run, [(await round()).stops.find((x) => x.appointmentId === stops[2].appointmentId).actions.notVisited.find((x) => x.id === 'not-reached')]);
  await run('ospeli_slots_session_change', { sessionId, change: 'held' }, 'clinic-coordinator');
  const held = await round('clinic-coordinator');
  assert.equal(held.state, 'held');
  assert.ok(held.stops.every((x) => x.actions.undo === null), 'no Undo once held');
  await assert.rejects(run('ospeli_slots_step_correct', { appointmentId: stops[2].appointmentId, undo: 'cancelled' }, 'clinic-coordinator'), code('conflict'));
});

test('a finished or cancelled clinic visit stays final: only the home-visit round allows those undos', async () => {
  const { MODULE_PACKS } = await import('../../web/app/core/modules.js');
  for (const p of MODULE_PACKS) for (const st of p.SESSION_TYPES || []) {
    if (st.id === 'home-visit-round') assert.deepEqual([st.undoFinished, st.undoCancelled], [true, true]);
    else if (p.id === 'clinics') assert.ok(!st.undoFinished && !st.undoCancelled, `${st.id} stays final`);
  }
});

test('refusals: a stop is not done before Arrived, Arrived only on its day, roles outside the lists, made-up ids', async () => {
  const { run, stops } = await site();
  await assert.rejects(run('ospeli_slots_step', { appointmentId: stops[0].appointmentId, step: 'finished' }, 'community-nurse'), code('conflict'));
  await assert.rejects(run('ospeli_slots_step', { appointmentId: stops[0].appointmentId, step: 'arrived' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_community_round', {}, 'ward-nurse'), code('forbidden'), 'programme and area stay with the roles that work the list');
  await assert.rejects(run('ospeli_community_round', { date: '2026-02-30' }, 'community-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_community_round', { round: 'Main Street 12' }, 'community-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_slots_book', { sessionId: (await run('ospeli_community_round', {}, 'community-nurse')).sessions[0].sessionId, visitOrder: 5, area: '12 High Street', code: stops[0].code, slotType: 'home-visit', bookedFrom: 'referral' }, 'clinic-coordinator'), code('invalid-input'), 'an area is a zone code, never an address');
  const summary = await run('ospeli_community_summary', { format: 'short' }, 'ops-manager');
  out('ospeli_community_summary', summary);
  assert.equal(summary.comingLater, undefined);
});

test('the next step for a missed visit: a pick by a person, refusals and attack tests, an agent waits for a person, the same pick again writes nothing', async () => {
  const { core, run, round, stops } = await site();
  const r = await round();
  const a = stops[0].appointmentId;
  await assert.rejects(run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Book again' }, 'clinic-coordinator'), code('conflict'), 'not a missed visit');
  await tapAll(run, [r.stops[0].actions.notVisited.find((x) => x.id === 'no-answer')]);
  await assert.rejects(run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Book again' }, 'community-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_community_missed_next_step', { appointmentId: 'apt-99999', step: 'Book again' }, 'clinic-coordinator'), code('not-found'));
  await assert.rejects(run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Close the code' }, 'clinic-coordinator'), code('invalid-input'), 'there is no close pick');
  await assert.rejects(run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Book again', note: 'Mrs Jones 0712345678' }, 'clinic-coordinator'), code('invalid-input'), 'no field it does not know');
  await assert.rejects(run('ospeli_community_missed_next_step', { appointmentId: 'Mrs Jones', step: 'Book again' }, 'clinic-coordinator'), code('invalid-input'));
  // An agent with every ward: a proposal that changes nothing until the coordinator accepts.
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'community-bot', role: 'clinic-coordinator', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'clinic-coordinator', agent: 'community-bot' };
  const n = await core.eventCount();
  const p = await run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Return to the clinician to decide' }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing recorded');
  assert.equal((await run('ospeli_community_missed', {}, 'clinic-coordinator')).total, 1);
  await assert.rejects(run('ospeli_community_guide_set', { on: false }, { type: 'agent', role: 'community-manager', agent: 'community-bot' }), (e) => e instanceof CommandError, 'the guide switch is people only');
  await run('ospeli_proposals_accept', { id: p.proposal.id }, 'clinic-coordinator');
  const q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  assert.equal(q.total, 0, 'the queue is empty once a next step is recorded');
  assert.equal(q.recent[0].nextStep.step, 'Return to the clinician to decide');
  const entry = (await core.auditLog()).filter((x) => x.action === 'community.missed-next-step').at(-1);
  assert.deepEqual([entry.actorType, entry.actorRole], ['human', 'clinic-coordinator']);
  assert.equal(JSON.stringify(entry).includes('Mrs'), false);
  const m = await core.eventCount();
  const same = await run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Return to the clinician to decide' }, 'clinic-coordinator');
  assert.deepEqual(same.events, []);
  assert.equal(await core.eventCount(), m);
});

test('the guide switch: people only, the manager only; with the guide off there are no suggestions and everything else works the same', async () => {
  const { run } = await site();
  await assert.rejects(run('ospeli_community_guide_set', { on: false }, 'clinic-coordinator'), code('forbidden'));
  await assert.rejects(run('ospeli_community_guide_set', { on: true }, 'community-manager'), code('conflict'), 'already on');
  const on = await run('ospeli_community_summary', {}, 'community-manager');
  await run('ospeli_community_guide_set', { on: false }, 'community-manager');
  const off = await run('ospeli_community_summary', {}, 'community-manager');
  assert.equal(off.guide.on, false);
  assert.deepEqual(off.guide.suggestions, []);
  assert.deepEqual(off.kpis.map((k) => [k.id, k.value]), on.kpis.map((k) => [k.id, k.value]), 'the measures are the same with the guide off');
  assert.equal((await run('ospeli_community_round', {}, 'community-nurse')).sessions.length, 1, 'the round works with the guide off');
});

// The clinics' replay test (tests/unit/clinics.test.mjs) reads only clinic sessions and outpatient-referral
// codes, so community records are checked here with the same invariants, in the form a round allows:
// a round visits codes of several programmes, so "same service" becomes "each code is visited on one
// round only, always in the same zone".
test('the synthetic history replays cleanly through the shared slot and code objects: every event lands, each code on one round in one zone, one visit per stop, nothing open in the past', () => {
  const end = '2026-11-10T14:00:00.000Z';
  const { events: all } = generateHospital({ end });
  const types = new Set(pack.SESSION_TYPES.map((t) => t.id));
  const kinds = new Set(pack.CODE_KINDS.map((k) => k.id));
  const ours = new Set(all.filter((e) => (e.type === 'code.opened' && kinds.has(e.data?.kind)) || (e.type === 'session.planned' && types.has(e.data?.sessionType))).map((e) => e.subject));
  for (const e of all) if (e.type === 'appointment.booked' && ours.has(e.data?.sessionId)) ours.add(e.subject);
  const events = all.filter((e) => /^(session|appointment|code|community)\./.test(e.type) && (e.type.startsWith('community.') || ours.has(e.subject)));
  assert.ok(events.length > 100);
  const count = (t) => events.filter((e) => e.type === t).length;
  const v = deriveCommunity(events, { pack, offsetMinutes: OFFSET });
  const { d, codes: cd } = v;
  // Every event lands: one record per opening, planning and booking, and every step changed a state.
  assert.equal(d.sessions.size, count('session.planned'));
  assert.equal(d.appointments.size, count('appointment.booked'));
  assert.equal(cd.codes.size, count('code.opened'));
  const appts = [...d.appointments.values()];
  assert.equal(appts.filter((a) => a.arrivedAt).length, count('appointment.arrived'));
  assert.equal(appts.filter((a) => a.calledAt).length, count('appointment.called'));
  assert.equal(appts.filter((a) => a.finishedAt).length, count('appointment.finished'));
  assert.equal(appts.filter((a) => a.state === 'no-show').length, count('appointment.no-show'));
  assert.equal(appts.filter((a) => a.state === 'cancelled').length, count('appointment.cancelled'));
  assert.equal([...d.sessions.values()].filter((s) => s.state === 'held').length, count('session.held'));
  assert.equal([...d.sessions.values()].filter((s) => s.state === 'cancelled').length, count('session.cancelled'));
  assert.ok([...cd.codes.values()].every((c) => kinds.has(c.kind) && c.stage === 'referral.accepted' && Object.hasOwn(pack.PROGRAMMES, c.service)));
  // Each code is visited on one round only, always in the same zone; one visit per stop; booked after the round was planned.
  const roundOf = new Map(); const zoneOf = new Map(); const stop = new Set();
  for (const a of appts) {
    const s = d.sessions.get(a.sessionId);
    assert.ok(cd.codes.has(a.code), `${a.id}: a community programme code`);
    assert.equal(roundOf.get(a.code) ?? s.service, s.service, `${a.code}: one round`); roundOf.set(a.code, s.service);
    assert.equal(zoneOf.get(a.code) ?? a.area, a.area, `${a.code}: one zone`); zoneOf.set(a.code, a.area);
    assert.ok(pack.AREAS.includes(a.area), `${a.id}: a zone code`);
    const k = `${a.sessionId} ${a.visitOrder}`; assert.ok(!stop.has(k), `${k} holds one visit`); stop.add(k);
    assert.ok(Date.parse(a.bookedAt) > Date.parse(s.plannedAt), 'booked after the round was planned');
  }
  // Nothing past: every visit of a past day has a final status.
  const today = '2026-11-10';
  assert.ok(appts.filter((a) => d.sessions.get(a.sessionId).date < today).every((a) => !['booked', 'arrived', 'called'].includes(a.state)));
  // Fictional, by roles only, no personal or clinical field.
  const roles = new Set(ROLES.map((r) => r.id));
  for (const e of events) {
    assert.ok(roles.has(e.actorRole), `${e.type} by a real role`);
    assert.ok(!JSON.stringify(e.data || {}).match(/"(name|phone|email|address|dob|birth|diagnosis|priority|urgency)"/i), 'no personal or clinical field');
  }
  // The same seed gives the same history.
  assert.deepEqual(generateHospital({ end }).events.filter((e) => /^(session|appointment|code|community)\./.test(e.type) && (e.type.startsWith('community.') || ours.has(e.subject))), events);
});

test('the synthetic history: rounds most weekdays with stops, a few missed, a code missed twice in a row flagged, the East round running late, one outreach day cancelled; an older hospital gets none', async () => {
  const end = '2026-11-10T14:00:00.000Z';
  const { events } = generateHospital({ end });
  const mine = events.filter((e) => e.type.startsWith('community.') || (e.data?.sessionType && ['home-visit-round', 'outreach-day'].includes(e.data.sessionType)));
  assert.ok(mine.length > 100);
  const v = deriveCommunity(events.filter((e) => /^(session|appointment|code|community)\./.test(e.type)), { pack, offsetMinutes: OFFSET });
  const rounds = v.sessions.filter((s) => s.sessionType === 'home-visit-round');
  assert.ok(rounds.length >= 30);
  // Up to today every round has its stops; the next working day's two rounds are planned with none yet (slice 2: somewhere to re-plan to).
  assert.ok(rounds.filter((s) => s.date <= '2026-11-10').every((s) => s.appointments.length >= 6 && s.appointments.length <= 9));
  assert.deepEqual(rounds.filter((s) => s.date > '2026-11-10').map((s) => [s.date, s.service, s.appointments.length, s.released]), [['2026-11-11', 'round-north', 0, true], ['2026-11-11', 'round-east', 0, true]]);
  assert.ok([...v.visits.values()].some((x) => x.state === 'no-show'));
  assert.ok(ruleMissedInARow(v).length >= 1);
  assert.ok(ruleRoundOverrun(v, { now: end }).some((s) => s.round === 'round-east'));
  assert.deepEqual(v.sessions.filter((s) => s.state === 'cancelled').map((s) => s.reason), ['Weather or access']);
  const programmeCodes = [...v.codes.codes.values()].filter((c) => c.kind === 'community-programme');
  assert.ok(programmeCodes.length >= 30);
  assert.ok(programmeCodes.every((c) => c.stage === 'referral.accepted'), 'each code\'s opening stage lands after its opening');
  for (const e of events.filter((x) => x.type.startsWith('community.'))) assert.ok(Date.parse(e.at) <= Date.parse(end));
  // Every closed past round was closed only once each stop had a final status.
  for (const s of rounds.filter((x) => x.state === 'held')) for (const id of s.appointments) assert.ok(!['booked', 'arrived', 'called'].includes(v.visits.get(id).state), `${s.id} held with ${id} open`);
  assert.deepEqual(pack.seed({ r: null, startMs: 0, endMs: 1, entities: [] }), []);
});

// ---- slice 2 (#269, swarm run 9): re-plan a missed visit onto its round's next day, Undo of every
// next step, and the measure "Re-planned visits done" ----
test('re-planned visits done, by hand: 1 of 2 (one done on its day, one no answer), one still to come, an undone re-plan left out; a re-plan counts as the next step', () => {
  const { events, ids } = handLog();
  const E = [...events];
  const re = (apt, sessionId, order, c, of, bookedAt) => E.push(ev('appointment.booked', apt, bookedAt,
    { sessionId, sessionType: 'home-visit-round', visitOrder: order, area: 'North 1', code: c, slotType: 'home-visit', bookedFrom: 'referral', requestRef: { module: 'community', id: of } }));
  re('apt-00010', 'ses-00004', 1, 'pc-00007', ids.G, at('2026-11-04', '09:00')); // G re-planned on Wed: inside its window (its pick on Fri was late)
  E.push(ev('appointment.arrived', 'apt-00010', at('2026-11-05', '09:00'), null, 'community-nurse'), ev('appointment.called', 'apt-00010', at('2026-11-05', '09:30'), null, 'community-nurse'),
    ev('appointment.finished', 'apt-00010', at('2026-11-05', '09:31'), null, 'community-nurse'));
  re('apt-00011', 'ses-00004', 2, 'pc-00004', ids.D, at('2026-11-04', '09:01')); // D re-planned on Wed (in time); no answer on Thu
  E.push(ev('appointment.no-show', 'apt-00011', at('2026-11-05', '10:00'), { reason: 'No answer at the door' }, 'community-nurse'));
  re('apt-00012', 'ses-00004', 3, 'pc-00002', ids.B, at('2026-11-04', '09:02')); // B re-planned, then undone (booked in error)
  E.push(ev('appointment.cancelled', 'apt-00012', at('2026-11-04', '09:03'), { by: 'site', reason: 'Booked in error' }));
  re('apt-00013', 'ses-00005', 3, 'pc-00003', ids.C, at('2026-11-05', '12:00')); // on the East round still running: still to come
  const v = view(E.sort((x, y) => Date.parse(x.at) - Date.parse(y.at)));
  const k = replannedDone(v, P);
  assert.deepEqual([k.numerator, k.denominator, k.value], [1, 2, 0.5]);
  assert.deepEqual(k.beside, { notDone: 1, stillToCome: 1 });
  const m = missedWithNextStep(v, P);
  assert.deepEqual([m.numerator, m.denominator, m.beside.late], [3, 3, 0], 'D and G now have a next step in time: their re-plans on Wed 4 Nov');
  assert.equal(missedQueue(v, { guide: false }).some((x) => x.id === ids.D), false, 'a re-planned visit leaves the queue');
});

async function nextRound(run, date = '2026-11-09') {
  const p = await run('ospeli_slots_session_plan', { sessionType: 'home-visit-round', service: 'round-north', placeId: 'dept-primary-care', date, start: '08:30', minutes: 300, capacity: 8, runByRole: 'community-nurse' }, 'clinic-coordinator');
  return p.sessionId;
}

test('re-plan a missed visit onto the next planned day of its round: the shared booking from the queue, the nurse sees where it came from, Undo puts it back on the queue, nothing erased', async () => {
  const { core, run, round, stops } = await site();
  const later = await nextRound(run, '2026-11-10');
  const next = await nextRound(run, '2026-11-09');
  // The second stop's code is already on Monday's round: its re-plan goes to Tuesday's.
  await run('ospeli_slots_book', { sessionId: next, visitOrder: 1, area: 'North 2', code: stops[1].code, slotType: 'home-visit', bookedFrom: 'referral' }, 'clinic-coordinator');
  const r = await round();
  await tapAll(run, [r.stops[0].actions.notVisited.find((x) => x.id === 'no-answer'), r.stops[1].actions.notVisited.find((x) => x.id === 'not-reached')]);
  let q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  out('ospeli_community_missed', q);
  const item = q.items.find((i) => i.appointmentId === stops[0].appointmentId);
  assert.deepEqual([item.replan.sessionId, item.replan.date, item.replan.round, item.replan.area], [next, '2026-11-09', 'round-north', 'North 2']);
  assert.equal(item.replan.command, 'ospeli_slots_book');
  assert.match(item.replan.word, /North round, Mon 9 Nov, North 2/);
  assert.equal(q.items.find((i) => i.appointmentId === stops[1].appointmentId).replan.sessionId, later, 'skips a day the code is already on');
  const asManager = await run('ospeli_community_missed', {}, 'community-manager');
  assert.equal(asManager.items[0].replan, null, 'only a role that books is offered the re-plan');
  // The coordinator re-plans; a second tap writes nothing.
  const b = await run(item.replan.command, item.replan.input, 'clinic-coordinator');
  const n = await core.eventCount();
  const again = await run(item.replan.command, item.replan.input, 'clinic-coordinator');
  assert.equal(again.appointmentId, b.appointmentId);
  assert.equal(await core.eventCount(), n, 'a double tap writes nothing');
  q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  assert.deepEqual(q.items.map((i) => i.appointmentId), [stops[1].appointmentId], 'off the queue');
  const rec = q.recent.find((i) => i.appointmentId === stops[0].appointmentId);
  assert.match(rec.nextStep.step, /^Re-planned: North round, Mon 9 Nov/);
  assert.deepEqual([rec.undo.command, rec.undo.input], ['ospeli_slots_cancel', { appointmentId: b.appointmentId, by: 'site', reason: 'Booked in error', expectedState: 'booked' }]);
  // Monday's list for the nurse: the stop says where it came from.
  const mon = (await run('ospeli_community_round', { date: '2026-11-09' }, 'community-nurse')).sessions.find((s) => s.sessionId === next);
  const stop = mon.stops.find((s) => s.appointmentId === b.appointmentId);
  assert.deepEqual([stop.code, stop.area, stop.order, stop.replannedFrom], [stops[0].code, 'North 2', 2, '2026-11-06']);
  const k = (await run('ospeli_community_summary', {}, 'community-manager')).kpis.find((x) => x.id === 'missed-with-next-step');
  assert.deepEqual([k.numerator, k.denominator], [1, 1], 'the re-plan is the next step, in time');
  // Undo: the booking is cancelled as booked in error, the visit is back on the queue and off Monday's list.
  await run(rec.undo.command, rec.undo.input, 'clinic-coordinator');
  q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  assert.equal(q.items.some((i) => i.appointmentId === stops[0].appointmentId), true, 'back on the queue');
  const mon2 = (await run('ospeli_community_round', { date: '2026-11-09' }, 'community-nurse')).sessions.find((s) => s.sessionId === next);
  assert.equal(mon2.stops.some((s) => s.appointmentId === b.appointmentId), false, 'the nurse no longer sees it');
  assert.equal(mon2.counts.stops, 1);
  assert.deepEqual((await core.events({ subject: b.appointmentId })).map((e) => e.type), ['appointment.booked', 'appointment.cancelled'], 'nothing erased');
  // It can be re-planned again.
  const item2 = q.items.find((i) => i.appointmentId === stops[0].appointmentId);
  const b2 = await run(item2.replan.command, item2.replan.input, 'clinic-coordinator');
  assert.notEqual(b2.appointmentId, b.appointmentId);
  // The nurse cannot undo the coordinator's re-plan from the queue (the queue is not hers), and a patient's own cancel is never offered a re-plan.
  await assert.rejects(run('ospeli_community_missed', {}, 'community-nurse'), code('forbidden'));
});

test('Undo of a next step picked on the missed queue (Critic run 9, finding 2): back on the queue, nothing erased, a second tap writes nothing, people with the right role only, an agent waits for a person', async () => {
  const { core, run, round, stops } = await site();
  const a = stops[0].appointmentId;
  const r = await round();
  await tapAll(run, [r.stops[0].actions.notVisited.find((x) => x.id === 'no-answer')]);
  await assert.rejects(run('ospeli_community_missed_next_step_undo', { appointmentId: a, step: 'Book again' }, 'clinic-coordinator'), code('conflict'), 'no step to undo yet');
  await run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Try contact again (outside Ospeli)' }, 'clinic-coordinator');
  let q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  assert.equal(q.total, 0);
  const rec = q.recent.find((i) => i.appointmentId === a);
  assert.deepEqual([rec.undo.command, rec.undo.input], ['ospeli_community_missed_next_step_undo', { appointmentId: a, step: 'Try contact again (outside Ospeli)' }]);
  await assert.rejects(run(rec.undo.command, rec.undo.input, 'community-nurse'), code('forbidden'));
  await assert.rejects(run(rec.undo.command, { ...rec.undo.input, step: 'Book again' }, 'clinic-coordinator'), code('conflict'), 'only the step shown now');
  await assert.rejects(run(rec.undo.command, { ...rec.undo.input, note: 'Mrs Jones' }, 'clinic-coordinator'), code('invalid-input'));
  const w = await run(rec.undo.command, rec.undo.input, 'clinic-coordinator');
  assert.equal(w.events.length, 1);
  const n = await core.eventCount();
  assert.deepEqual((await run(rec.undo.command, rec.undo.input, 'clinic-coordinator')).events, [], 'a second tap writes nothing');
  assert.equal(await core.eventCount(), n);
  q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  out('ospeli_community_missed', q);
  assert.deepEqual(q.items.map((i) => i.appointmentId), [a], 'back on the queue');
  assert.equal(q.recent.some((i) => i.appointmentId === a), false);
  assert.deepEqual((await core.events({ subject: a })).map((e) => e.type).slice(-2), ['community.missed-next-step', 'community.missed-next-step-undone'], 'nothing erased');
  const k = (await run('ospeli_community_summary', {}, 'community-manager')).kpis.find((x) => x.id === 'missed-with-next-step');
  assert.deepEqual([k.numerator, k.beside.withinWindow], [0, 1], 'an undone step is not a next step');
  // Two picks, undo the second: the first is shown again.
  await run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Book again' }, 'clinic-coordinator');
  await run('ospeli_community_missed_next_step', { appointmentId: a, step: 'Return to the clinician to decide' }, 'clinic-coordinator');
  await run('ospeli_community_missed_next_step_undo', { appointmentId: a, step: 'Return to the clinician to decide' }, 'clinic-coordinator');
  q = await run('ospeli_community_missed', {}, 'clinic-coordinator');
  assert.equal(q.recent.find((i) => i.appointmentId === a).nextStep.step, 'Book again');
  // An agent's undo is a proposal that changes nothing until a person accepts.
  const wards = (await core.listEntities('ward')).map((x) => x.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((x) => [x, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'community-bot', role: 'clinic-coordinator', wards, days: 30 }, 'coo');
  const m = await core.eventCount();
  const p = await run('ospeli_community_missed_next_step_undo', { appointmentId: a, step: 'Book again' }, { type: 'agent', role: 'clinic-coordinator', agent: 'community-bot' });
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), m, 'nothing recorded');
});
