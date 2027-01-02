// "Beds at 2 p.m." (founder, 2 Jan 2027): the sum, worked by hand on small made-up logs, and the commands
// that feed it. The traps: a bed with no nurse, no leaving times entered, after 2 p.m., nobody waiting,
// too few records, maternity beds, a bed still to be cleaned, and a late offline tap.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, describeCommand } from '../../web/app/core/commands.js';
import { aheadRecord, aheadAt, aheadLog, aheadScore, aheadWords, spareWords, AHEAD_DONE } from '../../web/app/core/beds-ahead.js';
import { deriveBoard, canHold } from '../../web/app/core/beds.js';
import { computeKpi } from '../../web/app/core/kpi.js';

const OFF = -240; // the site's clock: 4 hours behind UTC
const at = (day, hhmm) => new Date(`2026-11-${String(day).padStart(2, '0')}T${hhmm}:00.000-04:00`).toISOString();
const WARDS = [{ id: 'ward-a', type: 'ward', name: 'Ward A (medicine)' }, { id: 'ward-b', type: 'ward', name: 'Ward B (surgery)' }, { id: 'ward-m', type: 'ward', name: 'Ward M (maternity)', specialty: 'Maternity' }];
const BEDS = WARDS.flatMap((w) => [1, 2, 3, 4].map((n) => ({ id: `${w.id}-bed-${n}`, type: 'bed', name: `Bed ${n}`, parentId: w.id })));
let n = 0;
const ev = (day, hhmm, type, subject, data = null, more = {}) => ({ seq: ++n, type, subject, at: at(day, hhmm), data, ...more });
const admit = (day, hhmm, enc, bedId) => ev(day, hhmm, 'patient.admitted', enc, { bedId });
const go = (day, hhmm, enc, bedId, leave) => ev(day, hhmm, 'patient.expected-discharge', enc, { bedId, expectedAt: leave });
const ask = (day, hhmm, enc, wardId) => ev(day, hhmm, 'bed.requested', enc, { wardId, added: true });
// Wed 11 to Tue 24 Nov 2026 have records; `perDay` patients a day ask at 12:00 and are taken off at 15:00.
const history = (perDay, days = [11, 12, 13, 16, 17, 18, 19, 20, 23, 24]) => days.flatMap((d) => [
  ev(d, '00:10', 'bed.clean-started', 'ward-b-bed-4'), ev(d, '00:20', 'bed.cleaned', 'ward-b-bed-4'),
  ...Array.from({ length: perDay }, (_, i) => ask(d, '12:00', `enc-${d}${i}00`, 'ward-a')),
  ...Array.from({ length: perDay }, (_, i) => ev(d, '15:00', 'bed.request-cancelled', `enc-${d}${i}00`, { reason: 'went-home' }))]);
const TODAY = 25; // a Wednesday
const look = (events, hhmm = '10:00', day = TODAY) => aheadAt(aheadRecord(BEDS, WARDS, events, OFF), at(day, hhmm));
const checked = () => ev(TODAY, '07:00', 'beds.nurse-cover-checked', 'site-1');

test('the sum by hand: 7 empty + 1 leaving - 3 waiting - 2 usual = 3 to spare', () => {
  const a = look([...history(2), admit(24, '20:00', 'enc-1', 'ward-a-bed-1'), go(TODAY, '08:00', 'enc-1', 'ward-a-bed-1', at(TODAY, '12:00')),
    ask(TODAY, '09:00', 'enc-2', 'ward-a'), ask(TODAY, '09:10', 'enc-3', 'ward-b'), ask(TODAY, '09:20', 'enc-4', null), checked()]);
  assert.deepEqual([a.empty, a.leaving, a.waiting, a.usual.count, a.count], [7, 1, 3, 2, 3]);
  assert.equal(a.state, 'spare'); assert.equal(a.warn, false);
  assert.equal(a.anyWardWaiting, 1);
  assert.equal(a.empty + a.leaving - a.waiting - a.usual.count, a.count, 'the numbers on screen add up');
});

test('nurse cover not checked today: "up to", never a plain "to spare"; yesterday\'s check does not count', () => {
  assert.equal(look([...history(2)]).state, 'if-staffed');
  assert.equal(look([...history(2), ev(24, '23:00', 'beds.nurse-cover-checked', 'site-1')]).state, 'if-staffed');
  assert.equal(look([...history(2), checked()]).state, 'spare');
});

test('no nurse: the bed is never counted, free, to clean, or after its patient leaves, and the mark outlives the day', () => {
  const base = [...history(0), admit(24, '20:00', 'enc-1', 'ward-a-bed-1'), go(TODAY, '08:00', 'enc-1', 'ward-a-bed-1', at(TODAY, '11:00'))];
  const all = look(base);
  assert.deepEqual([all.empty, all.leaving], [7, 1]);
  const a = look([...base, ev(24, '21:00', 'bed.nurse-none', 'ward-a-bed-1'), ev(24, '21:00', 'bed.nurse-none', 'ward-a-bed-2'), ev(TODAY, '08:00', 'bed.nurse-none', 'ward-b-bed-1')]);
  assert.deepEqual([a.empty, a.leaving, a.noNurse, a.oldMarks], [5, 0, 3, 2]);
  const every = look([...history(0), ...BEDS.map((b) => ev(TODAY, '08:00', 'bed.nurse-none', b.id)), checked()]);
  assert.deepEqual([every.empty, every.count, every.state], [0, 0, 'short'], 'no nurse anywhere: no beds to spare, red');
  const back = look([...history(0), ev(TODAY, '08:00', 'bed.nurse-none', 'ward-a-bed-1'), ev(TODAY, '09:00', 'bed.nurse-back', 'ward-a-bed-1')]);
  assert.equal(back.noNurse, 0); assert.equal(back.empty, 8);
});

test('a patient held a bed that has lost its nurse is still waiting; one held a good bed is neither waiting nor free', () => {
  const held = [...history(0), ask(TODAY, '08:00', 'enc-2', 'ward-a'), ev(TODAY, '08:30', 'bed.allocated', 'ward-a-bed-1', { encounter: 'enc-2' })];
  assert.deepEqual([look(held).empty, look(held).waiting], [7, 0]);
  const lost = look([...held, ev(TODAY, '09:00', 'bed.nurse-none', 'ward-a-bed-1')]);
  assert.deepEqual([lost.empty, lost.waiting], [7, 1]);
});

test('no leaving times entered: nobody is counted as leaving, and the old stored time (the moment of the tap) is no time', () => {
  const flag = (t) => look([...history(0), admit(24, '20:00', 'enc-1', 'ward-a-bed-1'), go(TODAY, '08:00', 'enc-1', 'ward-a-bed-1', t)]);
  for (const t of [null, undefined, at(TODAY, '08:00')]) { const a = flag(t); assert.deepEqual([a.leaving, a.noTime, a.pastTime], [0, 1, 0], String(t)); }
});

test('leaving times: in time to clean counts; too late to clean, past, after 2 p.m. and tomorrow do not', () => {
  // No cleans with a measured time in this log beyond the example setting of 60 minutes.
  const leave = (t) => { const a = look([...history(0), admit(24, '20:00', 'enc-1', 'ward-a-bed-1'), go(TODAY, '08:00', 'enc-1', 'ward-a-bed-1', t)]); return [a.leaving, a.leavingLate, a.pastTime, a.noTime]; };
  assert.deepEqual(leave(at(TODAY, '13:00')), [1, 0, 0, 0], 'ready on the stroke of 2 p.m.');
  assert.deepEqual(leave(at(TODAY, '13:01')), [0, 1, 0, 0]);
  assert.deepEqual(leave(at(TODAY, '14:00')), [0, 1, 0, 0]);
  assert.deepEqual(leave(at(TODAY, '09:59')), [0, 0, 1, 0], 'past the time and still here');
  assert.deepEqual(leave(at(TODAY, '14:01')), [0, 0, 0, 0]);
  assert.deepEqual(leave(at(26, '10:00')), [0, 0, 0, 0]);
});

test('a bed still to be cleaned counts only while there is time to clean it', () => {
  const dirty = [...history(0), admit(24, '20:00', 'enc-1', 'ward-a-bed-1'), ev(TODAY, '09:00', 'patient.discharged', 'enc-1', { bedId: 'ward-a-bed-1' }), ev(TODAY, '09:00', 'bed.vacated', 'ward-a-bed-1')];
  const early = look(dirty); assert.deepEqual([early.empty, early.toClean, early.dirtyLate], [8, 1, 0]);
  const late = look(dirty, '13:30'); assert.deepEqual([late.empty, late.toClean, late.dirtyLate], [7, 0, 1]);
});

test('the time a bed takes to be ready is the median of this site\'s own cleans, in steps of 5 minutes', () => {
  const cleans = Array.from({ length: 11 }, (_, i) => { const d = 12 + i; return [ev(d, '01:00', 'bed.vacated', 'ward-b-bed-4'), ev(d, '02:28', 'bed.cleaned', 'ward-b-bed-4')]; }).flat();
  const a = look([...history(0), ...cleans].sort((x, y) => (x.at < y.at ? -1 : 1)));
  assert.deepEqual(a.clean, { minutes: 90, known: true });
  assert.deepEqual(look(history(0)).clean, { minutes: 60, known: false });
});

test('a day with nobody waiting and nobody expected: the empty beds, less the usual', () => {
  const a = look([...history(0), checked()]);
  assert.deepEqual([a.waiting, a.leaving, a.usual.count, a.count, a.state], [0, 0, 0, 8, 'spare']);
  const full = look([...history(0), ...BEDS.map((b, i) => admit(24, '20:00', `enc-${900 + i}`, b.id)), checked()]);
  assert.deepEqual([full.empty, full.waiting, full.count, full.state], [0, 0, 0, 'short'], 'a full hospital with nobody waiting has no bed to spare');
});

test('from 2 p.m. there is no count and no warning; one minute before there is', () => {
  const events = [...history(3), ...BEDS.map((b, i) => admit(24, '20:00', `enc-${900 + i}`, b.id))];
  assert.equal(look(events, '13:59').state, 'short');
  for (const t of ['14:00', '18:00', '23:59']) { const a = look(events, t); assert.deepEqual([a.state, a.warn], ['past', false], t); }
  assert.equal(look(events, '00:01', 26).state, 'short', 'the next day counts again');
});

test('usual new patients: rounded up, only the hours still to come, weekdays with weekdays', () => {
  const some = history(0).concat(ask(24, '12:00', 'enc-70', 'ward-a'), ev(24, '13:00', 'bed.request-cancelled', 'enc-70', { reason: 'went-home' }));
  assert.equal(look(some).usual.average, 0.1); assert.equal(look(some).usual.count, 1, '0.1 a day is rounded up to 1');
  assert.equal(look(some, '12:30').usual.count, 0, 'noon has gone by');
  assert.equal(look(some, '10:00', 28).usual.count, null, 'a Saturday has no weekend days of records here');
  assert.equal(look(some, '10:00', 28).usual.weekend, true);
});

test('usual new patients: each patient once, at their first need; planned admissions in, maternity and mistakes out', () => {
  const day = (d) => [
    ask(d, '11:00', `enc-${d}1`, 'ward-a'), ev(d, '11:30', 'bed.allocated', 'ward-a-bed-1', { encounter: `enc-${d}1` }), admit(d, '12:00', `enc-${d}1`, 'ward-a-bed-1'),
    ev(d, '13:00', 'patient.discharged', `enc-${d}1`, { bedId: 'ward-a-bed-1' }), ev(d, '13:10', 'bed.clean-started', 'ward-a-bed-1'), ev(d, '13:20', 'bed.cleaned', 'ward-a-bed-1'),
    ev(d, '11:00', 'bed.allocated', 'ward-b-bed-1', { encounter: `enc-${d}2` }), ev(d, '12:00', 'bed.allocation-cancelled', 'ward-b-bed-1'), // planned: no request
    ask(d, '11:00', `enc-${d}3`, 'ward-m'), ev(d, '13:00', 'bed.request-cancelled', `enc-${d}3`, { reason: 'went-home' }),
    ask(d, '11:00', `enc-${d}4`, 'ward-a'), ev(d, '11:05', 'bed.request-cancelled', `enc-${d}4`, { reason: 'mistake' })];
  const a = look([16, 17, 18, 19, 20, 23, 24].flatMap(day));
  assert.equal(a.usual.average, 2);
});

test('too few days of records: no "to spare" answer, but still red when it is already zero or below', () => {
  const few = history(1, [20, 23, 24]);
  const a = look([...few, checked()]);
  assert.deepEqual([a.state, a.count, a.usual.days], ['not-known', null, 3]);
  const full = look([...few, ...BEDS.map((b, i) => admit(24, '20:00', `enc-${900 + i}`, b.id)), ask(TODAY, '09:00', 'enc-2', 'ward-a')]);
  assert.deepEqual([full.state, full.warn, full.before], ['short', true, -1]);
  assert.equal(look([]).state, 'not-known', 'an empty log is not "8 to spare"');
});

test('maternity beds and patients are in no line of the total', () => {
  const a = look([...history(0), ask(TODAY, '09:00', 'enc-2', 'ward-m')]);
  assert.deepEqual([a.empty, a.waiting], [8, 0]);
  const m = a.wards.find((w) => w.id === 'ward-m'); assert.deepEqual([m.inTotal, m.empty, m.waiting], [false, 4, 1]);
});

test('a total above zero still names a ward with more waiting than beds', () => {
  const a = look([...history(0), ...[1, 2, 3, 4].map((i) => admit(24, '20:00', `enc-${900 + i}`, `ward-a-bed-${i}`)), ask(TODAY, '09:00', 'enc-2', 'ward-a')]);
  assert.equal(a.count, 3); assert.deepEqual(a.wardsShort, ['ward-a']);
});

test('the log: the first hour at zero or below, what 2 p.m. turned out to be, and the score', () => {
  const fill = BEDS.filter((b) => b.parentId !== 'ward-m').map((b, i) => admit(TODAY, '10:30', `enc-${900 + i}`, b.id));
  const events = [...history(0), ...fill, ask(TODAY, '11:30', 'enc-2', 'ward-a')];
  const [d] = aheadLog(aheadRecord(BEDS, WARDS, events, OFF), at(TODAY, '16:00'));
  assert.equal(d.day, '2026-11-25');
  assert.deepEqual(d.checks.map((c) => [c.hour, c.count]), [[10, 8], [11, 0], [12, -1], [13, -1]]);
  assert.equal(d.warning.hour, 11);
  assert.deepEqual(d.outcome, { count: -1, empty: 0, waiting: 1, none: true });
  const score = aheadScore([d, { checks: [{}], warning: null, outcome: { none: true } }, { checks: [{}], warning: { hour: 10 }, outcome: { none: false } }, { checks: [{}], warning: null, outcome: null }]);
  assert.deepEqual(score, { days: 3, warned: 2, warnedRight: 1, missed: 1 });
});

test('the log shows what was known at each hour: a tap sent later does not change the hours before it arrived', () => {
  const late = ask(TODAY, '09:00', 'enc-2', 'ward-a'); Object.assign(late, { offline: 'outbox', recordedAt: at(TODAY, '12:30') });
  const [d] = aheadLog(aheadRecord(BEDS, WARDS, [...history(0), late], OFF), at(TODAY, '13:30'));
  assert.deepEqual(d.checks.map((c) => c.count), [8, 8, 8, 7]);
});

// ---- found by an independent tester, 2 Jan 2027: each was wrong before its fix ----
test('a patient held a maternity bed that loses its nurse is still counted as waiting, under the ward they need', () => {
  const a = look([...history(0), ask(TODAY, '08:00', 'enc-2', 'ward-a'), ev(TODAY, '08:10', 'bed.allocated', 'ward-m-bed-1', { encounter: 'enc-2' }), ev(TODAY, '08:20', 'bed.nurse-none', 'ward-m-bed-1'), checked()]);
  assert.deepEqual([a.waiting, a.heldNoNurse, a.count], [1, 1, 7]);
  assert.equal(a.wards.find((w) => w.id === 'ward-a').waiting, 1);
});

test('no answer says a plain "N beds to spare" while cover is unchecked or the usual figure is unknown', () => {
  assert.equal(aheadWords(look([...history(0)])), 'Up to 8 beds to spare');
  assert.equal(aheadWords(look([...history(0, [20, 23]), checked()])), 'Not known yet');
  assert.equal(aheadWords(look([...history(0), checked()])), '8 beds to spare');
  const [d] = aheadLog(aheadRecord(BEDS, WARDS, [...history(0, [20, 23])], OFF), at(TODAY, '11:00'));
  assert.deepEqual(d.checks.map((c) => c.state), ['not-known', 'not-known']);
});

test('a day with only a nurse mark, maternity work or a typed-in admission is not a day with no new patients', () => {
  const thin = [11, 12, 13, 16, 17, 18, 19, 20, 23, 24].flatMap((d) => [ev(d, '08:00', 'bed.nurse-none', 'ward-m-bed-1'), ev(d, '08:30', 'bed.nurse-back', 'ward-m-bed-1'), ev(d, '09:00', 'bed.cleaned', 'ward-m-bed-2'), admit(d, '09:00', `enc-8${d}`, 'ward-m-bed-3')]);
  const a = look([admit(10, '09:00', 'enc-800', 'ward-a-bed-1'), ...thin, checked()]);
  assert.deepEqual([a.usual.count, a.state], [null, 'not-known']);
});

test('a full day on which nothing is entered is still in today\'s log', () => {
  const full = [...history(0), ...BEDS.map((b, i) => admit(24, '20:00', `enc-${900 + i}`, b.id))];
  const log = aheadLog(aheadRecord(BEDS, WARDS, full, OFF), at(TODAY, '14:10'));
  assert.equal(log[0].day, '2026-11-25'); assert.equal(log[0].warning.hour, 10); assert.equal(log[0].outcome.none, true);
});

test('the usual figure in the log uses only what had arrived by each hour; a later "added by mistake" does not rewrite it', () => {
  const late = { ...ask(24, '12:00', 'enc-77', 'ward-a'), offline: 'outbox', recordedAt: at(TODAY, '10:30') };
  const off = ev(TODAY, '12:30', 'bed.request-cancelled', 'enc-77', { reason: 'mistake' });
  const gone = ev(24, '13:00', 'bed.request-cancelled', 'enc-77', { reason: 'went-home' });
  const usualAt = (events, t) => look(events, t).usual.count;
  assert.deepEqual([usualAt([...history(0), late, gone], '10:00'), usualAt([...history(0), late, gone], '11:00')], [0, 1]);
  assert.deepEqual([usualAt([...history(0), ask(24, '13:30', 'enc-77', 'ward-a'), off], '12:00'), usualAt([...history(0), ask(24, '13:30', 'enc-77', 'ward-a'), off], '13:00')], [1, 0]);
});

test('now: a tap stamped ahead of a clock that moved back still counts', () => {
  const rec = aheadRecord(BEDS, WARDS, [...history(0), ev(TODAY, '10:50', 'bed.out-of-service', 'ward-a-bed-1', { reason: 'Other' })], OFF);
  assert.equal(aheadAt(rec, at(TODAY, '10:00'), { live: true }).empty, 7);
});

test('the time to clean is not set by maternity, nor by taps made together', () => {
  const cleans = (bed, to) => Array.from({ length: 11 }, (_, i) => [ev(12 + i, '01:00', 'bed.vacated', bed), ev(12 + i, to, 'bed.cleaned', bed)]).flat();
  assert.deepEqual(look([...history(0), ...cleans('ward-m-bed-1', '01:10')]).clean, { minutes: 60, known: false });
  assert.deepEqual(look([...history(0), ...cleans('ward-b-bed-3', '01:00')]).clean, { minutes: 30, known: true });
});

test('everything left out is said once: a bed with no nurse is not also promised "once the time is updated"; after 2 p.m. leavers are named', () => {
  const base = [...history(0), admit(24, '20:00', 'enc-1', 'ward-a-bed-1')];
  const a = look([...base, go(TODAY, '08:00', 'enc-1', 'ward-a-bed-1', at(TODAY, '09:00')), ev(TODAY, '09:30', 'bed.nurse-none', 'ward-a-bed-1')]);
  assert.deepEqual([a.noNurse, a.pastTime], [1, 0]);
  assert.equal(look([...base, go(TODAY, '08:00', 'enc-1', 'ward-a-bed-1', at(TODAY, '16:00'))]).leavingAfter, 1);
  assert.equal(look([...base, go(TODAY, '08:00', 'enc-1', 'ward-a-bed-1', at(26, '10:00'))]).leavingAfter, 0);
});

test('words: short, none, one bed', () => {
  assert.deepEqual([-3, -1, 0, 1, 4].map(spareWords), ['3 beds short', '1 bed short', 'No beds to spare', '1 bed to spare', '4 beds to spare']);
});

// ---- the commands ----
const who = (role) => ({ type: 'human', role });
async function site(start = at(TODAY, '10:00')) {
  let t = Date.parse(start);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await core.putEntities([{ id: 'site-1', type: 'site', name: 'Example site', utcOffsetMinutes: OFF }, ...WARDS.map((w) => ({ ...w, parentId: 'site-1' })), ...BEDS], 'system', 'test');
  await core.appendEvents([...history(1), ...[1, 2, 3, 4].map((i) => admit(24, '20:00', `enc-${900 + i}`, `ward-a-bed-${i}`))].map(({ seq, ...e }) => ({ ...e, actorRole: 'ward-nurse' })), 'system', 'test');
  const run = (name, input, role) => runCommand(core, `ospeli_beds_${name}`, input, who(role));
  return { core, run, pass: (m) => { t += m * 60e3; }, refused: (p) => p.then(() => null, (e) => e) };
}

test('adding a patient: the next number after every number used, no name kept, and a double tap asks first', async () => {
  const { core, run, refused, pass } = await site();
  const a = await run('request', { wardId: 'ward-a' }, 'unit-clerk');
  assert.equal(a.label, 'Patient 24001', 'after enc-24000, the highest in the log');
  const again = await refused(run('request', { wardId: 'ward-a' }, 'unit-clerk'));
  assert.equal(again.code, 'conflict'); assert.equal(again.detail.confirm, 'again');
  assert.equal((await run('request', { wardId: 'ward-a', again: true }, 'unit-clerk')).label, 'Patient 24002');
  assert.equal((await run('request', {}, 'ae-nic')).label, 'Patient 24003', 'another ward is another patient');
  pass(3); assert.equal((await run('request', { wardId: 'ward-a' }, 'unit-clerk')).label, 'Patient 24004');
  assert.deepEqual((await core.events({ type: 'bed.requested' })).at(-1).data, { wardId: 'ward-a', added: true });
  assert.equal((await run('ahead', {}, 'bed-manager')).waiting, 4);
  assert.equal((await refused(run('request', { wardId: 'ward-zz' }, 'ae-nic'))).code, 'not-found');
  assert.equal((await refused(run('request', {}, 'cleaner'))).code, 'forbidden');
});

test('taking a patient off: two roles only, a reason, never while a bed is held', async () => {
  const { run, refused } = await site();
  const { encounter } = await run('request', { wardId: 'ward-b' }, 'bed-manager');
  assert.equal((await refused(run('request_cancel', { encounter, reason: 'mistake' }, 'ward-nurse'))).code, 'forbidden');
  await run('allocate', { bedId: 'ward-b-bed-1', encounter }, 'bed-manager');
  assert.match((await refused(run('request_cancel', { encounter, reason: 'mistake' }, 'bed-manager'))).message, /Release the bed first/);
  await run('cancel_allocation', { bedId: 'ward-b-bed-1' }, 'bed-manager');
  await run('request_cancel', { encounter, reason: 'mistake' }, 'bed-manager');
  assert.equal((await run('ahead', {}, 'bed-manager')).waiting, 0);
  assert.equal((await refused(run('request_cancel', { encounter, reason: 'mistake' }, 'bed-manager'))).code, 'conflict');
});

test('a bed with no nurse is not offered, cannot be held, and can be once the nurse is back', async () => {
  const { core, run, refused } = await site();
  const { encounter } = await run('request', { wardId: 'ward-b' }, 'bed-manager');
  const free = async () => (await run('find_free', { wardId: 'ward-b' }, 'bed-manager')).totalFree;
  assert.equal(await free(), 4);
  await run('set_nurse', { bedId: 'ward-b-bed-1', hasNurse: false }, 'ward-nurse');
  assert.equal(await free(), 3);
  assert.match((await refused(run('allocate', { bedId: 'ward-b-bed-1', encounter }, 'bed-manager'))).message, /No nurse/);
  assert.equal((await refused(run('set_nurse', { bedId: 'ward-b-bed-1', hasNurse: false }, 'ward-nurse'))).code, 'conflict');
  assert.equal((await run('board', { wardId: 'ward-b' }, 'ward-nurse')).beds[0].noNurse, true);
  await run('set_nurse', { bedId: 'ward-b-bed-1', hasNurse: true }, 'ward-nurse');
  await run('allocate', { bedId: 'ward-b-bed-1', encounter }, 'bed-manager');
  await run('admit', { bedId: 'ward-b-bed-1' }, 'ward-nurse');
  assert.equal((await core.events({ type: 'patient.admitted' })).at(-1).data.route, 'not-recorded', 'never recorded as an emergency by default');
  assert.equal(canHold(deriveBoard(BEDS, await core.events()).beds.get('ward-b-bed-1')), false);
});

test('leaving times: none is stored as none, a past one is refused, and it can be changed', async () => {
  const { core, run, refused } = await site();
  const bedId = 'ward-a-bed-1';
  await run('flag_expected_discharge', { bedId }, 'ward-nurse');
  assert.equal((await core.events({ type: 'patient.expected-discharge' })).at(-1).data.expectedAt, null);
  assert.equal((await run('ahead', {}, 'coo')).noTime, 1);
  for (const t of [at(TODAY, '09:00'), at(TODAY, '10:00')]) assert.equal((await refused(run('set_leaving_time', { bedId, expectedAt: t }, 'ward-nurse'))).code, 'invalid-input');
  await run('set_leaving_time', { bedId, expectedAt: at(TODAY, '12:00') }, 'ward-nurse');
  const a = await run('ahead', {}, 'coo'); assert.deepEqual([a.noTime, a.leaving], [0, 1]);
  assert.equal((await run('get', { bedId }, 'ward-nurse')).bed.expectedAt, at(TODAY, '12:00'));
  await run('set_leaving_time', { bedId, expectedAt: null }, 'ward-nurse');
  assert.equal((await run('ahead', {}, 'coo')).leaving, 0);
});

test('what was done: the flow coordinator only, only about a warning, from the list, with the numbers then', async () => {
  const { core, run, refused } = await site();
  assert.match((await refused(run('ahead_record', { done: ['ed-told'] }, 'bed-manager'))).message, /nothing to record/);
  for (let i = 1; i <= 4; i++) await run('take_out_of_service', { bedId: `ward-b-bed-${i}`, reason: 'Other' }, 'bed-manager');
  assert.equal((await run('ahead', {}, 'bed-manager')).state, 'short');
  assert.equal((await refused(run('ahead_record', { done: ['ed-told'] }, 'ward-nurse'))).code, 'forbidden');
  assert.equal((await refused(run('ahead_record', { done: [] }, 'bed-manager'))).code, 'invalid-input');
  assert.equal((await refused(run('ahead_record', { done: ['Told Maria'] }, 'bed-manager'))).code, 'invalid-input');
  await run('ahead_record', { done: ['ed-told', 'nurse-asked', 'ed-told'] }, 'bed-manager');
  const saved = (await core.events({ type: 'beds.ahead-acted' }))[0].data;
  assert.deepEqual(saved, { day: '2026-11-25', done: ['nurse-asked', 'ed-told'], count: -1, empty: 0, leaving: 0, waiting: 0, usual: 1 });
  const log = await run('ahead_log', { days: 1 }, 'bed-manager');
  assert.deepEqual(log.days[0].acted[0].done, ['nurse-asked', 'ed-told']);
});

test('every new change is people only, and nothing on the done list is about sending a patient home', () => {
  for (const c of ['ahead_record', 'request', 'request_cancel', 'set_nurse', 'nurse_cover_checked', 'set_leaving_time']) assert.equal(describeCommand(`ospeli_beds_${c}`).agentsMayCall, false, c);
  assert.ok(Object.values(AHEAD_DONE).every((w) => !/discharg|home|leav/i.test(w)));
});

test('patient-hours waiting: a patient taken off the list stops adding hours', () => {
  const events = [ev(TODAY, '08:00', 'ae.decision-to-admit', 'enc-5'), ev(TODAY, '08:00', 'bed.requested', 'enc-5', { wardId: 'ward-a' }), ev(TODAY, '10:00', 'bed.request-cancelled', 'enc-5', { reason: 'went-home' })];
  const k = computeKpi('patient-hours-waiting-bed', events, { since: at(TODAY, '00:00'), until: at(TODAY, '20:00') });
  assert.deepEqual([k.value, k.waiting, k.leftWithoutBed], [2, 0, 1]);
});
