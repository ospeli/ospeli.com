// Design audit 4 Dec 2026 (watch item, Now in the Laboratory): the example hospital's laboratory
// showed "In the lab · oldest 54 h 58 min" at a first look. In the example data a blood culture's
// first report ("no growth so far" or a first positive) was drawn around 40 hours after receipt, with
// a long tail up to three days, so a culture sat in the lab for two or three days on most opens.
// A first report is now drawn around 16 hours after receipt and is never later than 24 hours, so the
// oldest request in the lab on an ordinary day is under a day; the other groups are unchanged.
// The counts still come from the same list (Now and Diagnostics agree; tested in the e2e suite).
// Synthetic data only: the fictional Example General Hospital, generated from its seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHospital } from '../../web/app/core/generator.js';
import { deriveRequests, isOpen, minutesInStep } from '../../web/app/modules/diagnostics/logic.js';

const HOUR = 3600e3;
// Twenty-four end times spread over a month and over the hours of the day.
const ENDS = Array.from({ length: 24 }, (_, i) => new Date(Date.parse('2026-11-10T00:00:00Z') + i * 31 * HOUR).toISOString());
const DAY_MIN = 24 * 60;

test('the example laboratory: no request sits in the lab for more than a day, at 24 end times over a month', () => {
  let cultures = 0;
  for (const end of ENDS) {
    const { events } = generateHospital({ end });
    const open = [...deriveRequests(events).values()].filter((r) => isOpen(r) && r.state === 'received');
    const ages = open.map((r) => [r.id, r.testGroup, minutesInStep(r, end)]);
    const old = ages.filter(([, , m]) => m > DAY_MIN);
    assert.deepEqual(old, [], `at ${end}: in the lab for more than 24 h: ${JSON.stringify(old)}`);
    cultures += open.filter((r) => r.testGroup === 'culture').length;
  }
  assert.ok(cultures >= 12, `blood cultures are still in the lab overnight on the example (${cultures} over 24 opens)`);
});

test('the example laboratory: every released blood culture had its first report within 24 h of receipt, the middle one between 12 and 20 h', () => {
  const { events } = generateHospital({ end: '2026-11-19T14:00:00.000Z' });
  const done = [...deriveRequests(events).values()].filter((r) => r.testGroup === 'culture' && r.state === 'released' && r.receivedAt);
  assert.ok(done.length >= 30, `enough cultures released in the month (${done.length})`);
  const hours = done.map((r) => (Date.parse(r.lastStepAt) - Date.parse(r.receivedAt)) / HOUR).sort((a, b) => a - b);
  assert.ok(hours.at(-1) <= 24 + 1 / 60, `latest first report ${hours.at(-1).toFixed(1)} h`);
  const median = hours[Math.floor(hours.length / 2)];
  assert.ok(median >= 12 && median <= 20, `median first report ${median.toFixed(1)} h`);
});
