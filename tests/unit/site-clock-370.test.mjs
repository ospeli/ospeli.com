// One clock on screen (ospeli/ospeli#370): core/site-clock.js writes times in the site's own clock
// (its utcOffsetMinutes), whatever zone the device is in. Synthetic sites only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteOffsetMinutes, setSiteClock, siteClock, siteHHMM, siteDate, siteMinutes, siteYmd, loadSiteClock } from '../../web/app/core/site-clock.js';
import { timeOfDayAt } from '../../web/app/core/walk.js';
import { walksDatesText } from '../../web/app/modules/result-data.js';

test('the site offset is the first site that names one; none gives null', () => {
  assert.equal(siteOffsetMinutes([{ type: 'building', utcOffsetMinutes: 60 }, { type: 'site' }, { type: 'site', utcOffsetMinutes: -240 }]), -240);
  assert.equal(siteOffsetMinutes([{ type: 'site', utcOffsetMinutes: 0 }]), 0, 'UTC is a clock, not "none"');
  assert.equal(siteOffsetMinutes([{ type: 'site' }]), null);
  assert.equal(siteOffsetMinutes(null), null);
});

test('hh:mm and the date follow the site clock, across midnight and off the hour', () => {
  setSiteClock(-240);
  assert.equal(siteHHMM('2026-12-08T13:45:00Z'), '09:45');
  assert.equal(siteHHMM(Date.parse('2026-12-09T02:10:00Z')), '22:10');
  assert.equal(siteDate('2026-12-09T02:10:00Z', { day: 'numeric' }), '8', 'still the 8th at the site');
  assert.equal(siteHHMM('2026-12-08T13:45:00Z', 330), '19:15', 'an offset passed in wins');
  assert.equal(siteHHMM('not a time'), '');
  setSiteClock(null);
  assert.equal(siteClock(), null);
  const d = new Date('2026-12-08T13:45:00Z');
  assert.equal(siteHHMM(d), d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), 'no site clock: the device\'s own, as before');
});

test('loadSiteClock reads the stored sites, and keeps the last clock if the read fails', async () => {
  assert.equal(await loadSiteClock({ listEntities: async () => [{ type: 'site', utcOffsetMinutes: -300 }] }), -300);
  assert.equal(await loadSiteClock({ listEntities: async () => { throw new Error('closed'); } }), -300);
  setSiteClock(null);
});

// 25 Dec 2026, 30 reviews: "started 20:18" beside a top bar saying 16:18. A walk's times, dates and time of day use the site's clock.
test('a walk is read on the site clock: its time of day, minutes and dates', () => {
  try {
    setSiteClock(-240);
    assert.equal(siteHHMM('2026-12-25T20:18:00Z'), '16:18');
    assert.equal(siteMinutes('2026-12-25T20:18:00Z'), 16 * 60 + 18);
    assert.equal(timeOfDayAt('2026-12-25T20:18:00Z'), 'afternoon');
    assert.equal(siteYmd('2026-12-26T02:00:00Z'), '2026-12-25');
    assert.equal(siteYmd('not a time'), '');
    const range = walksDatesText([{ startedAt: '2026-12-02T02:00:00Z' }, { startedAt: '2026-12-26T02:00:00Z' }]);
    assert.match(range, /\b1\b/); assert.match(range, /\b25\b/); assert.doesNotMatch(range, /26,|26 /);
  } finally { setSiteClock(null); }
});

test('the shared "when" text and the re-audit day use the site\'s day too, not the device\'s or the UTC day (reviewers, 26 Dec 2026)', async () => {
  const { fmtTime } = await import('../../web/app/modules/ui.js');
  const { ruleAuditFailedTwice } = await import('../../web/app/modules/support/logic.js');
  const evening = '2026-12-26T02:30:00Z'; // 22:30 on 25 Dec at the site
  setSiteClock(-240);
  assert.equal(fmtTime(evening), new Date('2026-12-25T22:30:00Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }));
  setSiteClock(null);
  assert.equal(fmtTime(evening), new Date(evening).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), 'no site clock: the device\'s own, as before');
  const audit = (id, at) => ({ id, at, locationId: 'w', score: 50, failed: [] });
  const [s] = ruleAuditFailedTwice([audit('a', '2026-12-20T15:00:00Z'), audit('b', evening)], () => 'Ward', -240);
  assert.deepEqual([s.reauditBy, s.text], ['2027-01-01', 'Re-audit Ward by 1 Jan 2027.'], '7 days after 25 Dec');
});
