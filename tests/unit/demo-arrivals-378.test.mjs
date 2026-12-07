// ospeli/ospeli#378: the Example Polyclinic demo morning. A new phone loads the example at the start
// of the hour (currentHour) and the front desk looks at the queue later in that hour. At 10:20 on
// every weekday (the site's clock), with the clock fixed: at most 1 in 5 of the patients waiting
// arrived more than 30 minutes before their booked time, and the queue shows patients with the
// long-wait prompt ("Check in with them") and patients without it. Today's arrivals look real: most
// within 15 minutes before their own time, a few late, a few very early. The same end time gives the
// same day. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHospital, loadSyntheticHospital, currentHour, UTC_OFFSET_MINUTES } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';

const MIN = 60e3;
const OFF = UTC_OFFSET_MINUTES; // the example site's fixed offset (UTC-4)
// 10:20 at the site on Monday 7 Dec to Friday 11 Dec 2026, and on Monday 11 Jan to Friday 15 Jan 2027.
const local1020 = (date) => new Date(Date.parse(`${date}T10:20:00Z`) - OFF * MIN).toISOString();
const WEEKDAYS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'];
const DESK = { type: 'human', role: 'clinic-receptionist' };

// The queue of every clinic today at both sites, as the front desk sees it at `now`.
async function morning(now) {
  const end = currentHour(Date.parse(now));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(now) });
  await loadSyntheticHospital(core, { end, example: 'polyclinic' });
  const first = await runCommand(core, 'ospeli_clinics_queue', {}, DESK);
  const patients = [];
  for (const c of first.clinics) {
    const q = await runCommand(core, 'ospeli_clinics_queue', { sessionId: c.sessionId }, DESK);
    for (const p of q.patients) patients.push({ ...p, date: c.date, clinic: c.name });
  }
  return { end, patients };
}
const bookedMs = (p) => Date.parse(`${p.date}T${p.slotTime}:00Z`) - OFF * MIN;
const earlyMin = (p) => (bookedMs(p) - Date.parse(p.arrivedAt)) / MIN; // minutes before the booked time (negative: late)

const days = [];
for (const date of WEEKDAYS) {
  test(`done_when (#378) at 10:20 on ${date}: at most 20% of those waiting came over 30 min early; prompted and unprompted both shown`, async () => {
    const now = local1020(date);
    const { patients } = await morning(now);
    days.push(patients);
    const waiting = patients.filter((p) => p.state === 'arrived');
    const show = waiting.map((p) => `${p.clinic} ${p.slotTime} arrived ${p.clocks.arrived} (${Math.round(earlyMin(p))} min early) waiting ${p.waitMinutes}${p.checkIn.due ? ' PROMPT' : ''}`).join('\n');
    assert.ok(waiting.length >= 2, `people waiting at 10:20:\n${show}`);
    const early = waiting.filter((p) => earlyMin(p) > 30);
    assert.ok(early.length / waiting.length <= 0.2, `${early.length} of ${waiting.length} waiting came over 30 min early:\n${show}`);
    assert.ok(waiting.some((p) => p.checkIn.due), `at least one shows "Check in with them":\n${show}`);
    assert.ok(waiting.some((p) => !p.checkIn.due), `at least one shows no prompt:\n${show}`);
  });
}

test('today\'s arrivals look real: most within 15 min before their time, a few late, a few very early', () => {
  assert.equal(days.length, WEEKDAYS.length, 'the weekday tests ran first');
  const arrived = days.flat().filter((p) => p.arrivedAt);
  const e = arrived.map(earlyMin);
  const share = (f) => e.filter(f).length / e.length;
  const words = `${e.length} arrivals; minutes early: ${e.map((x) => Math.round(x)).sort((a, b) => a - b).join(' ')}`;
  assert.ok(e.length >= 50, words);
  assert.ok(share((x) => x >= 0 && x <= 15) >= 0.5, `most within 15 min before: ${words}`);
  assert.ok(share((x) => x < 0) > 0 && share((x) => x < 0) <= 0.25, `a few late: ${words}`);
  assert.ok(share((x) => x > 30) > 0 && share((x) => x > 30) <= 0.1, `a few very early: ${words}`);
});

test('the same end time gives the same demo morning', () => {
  const end = currentHour(Date.parse(local1020(WEEKDAYS[1])));
  assert.deepEqual(generateHospital({ end, example: 'polyclinic' }), generateHospital({ end, example: 'polyclinic' }));
});
