// ospeli/ospeli#494 (SIM-1 layer 2 week 3): the Main site desk's Friday 16:00 weekly file was added on
// Monday 25 Jan 09:00, before Monday's clinic had ended, and the combining phone said "Last file: Fri 22
// Jan, before the last clinic day (Mon 25 Jan). Ask that phone for a newer file." Friday's file covered
// the whole week. done_when: a file saved Fri 16:00, added Mon 09:00 with Monday's clinic open 08:00 to
// 11:00, is not marked old (the card's "Ask that phone for a newer file" is said only for a stale row);
// added at 12:00 the same Monday, after the clinic ended, it still is. Made-up rows and sessions only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { weekFilesModel } from '../../web/app/core/week-pool.js';

const site = { id: 'site-own-1', type: 'site', name: 'Main site', utcOffsetMinutes: 0 };
const planned = (date) => ({ type: 'session.planned', subject: `ses-${date}`, at: '2027-01-15T07:00:00.000Z', data: { date, start: '08:00', minutes: 180, placeId: 'dept-own-1-consulting' } });
const events = [planned('2027-01-22'), planned('2027-01-25'),
  { type: 'appointment.arrived', subject: 'apt-1', at: '2027-01-22T08:10:00.000Z', data: null }];
const row = (addedAt) => ({ key: 'phone-a', sites: ['Main site'], roles: ['Clinic receptionist'], savedAt: '2027-01-22T16:00:00.000Z', addedAt });

test('done_when (#494): a Friday 16:00 file added Monday 09:00, Monday\'s clinic still open, is not "before the last clinic day"', () => {
  const m = weekFilesModel({ rows: [row('2027-01-25T09:00:00.000Z')], events, entities: [site], now: '2027-01-25T09:00:00.000Z' });
  assert.equal(m.rows.length, 1);
  assert.equal(m.rows[0].stale, false, `marked old against ${m.lastClinicWords}`);
  assert.equal(m.lastClinicDay, '2027-01-22');
});

test('#494: added at 12:00 the same Monday, after Monday\'s clinic ended (08:00 to 11:00), the Friday file is old: ask for a newer one', () => {
  const m = weekFilesModel({ rows: [row('2027-01-25T12:00:00.000Z')], events, entities: [site], now: '2027-01-25T12:00:00.000Z' });
  assert.equal(m.rows[0].stale, true);
  assert.equal(m.lastClinicDay, '2027-01-25');
  assert.equal(m.lastClinicWords, 'Mon 25 Jan');
});

test('#494: a tap made today, with today\'s clinic still open, does not make a Friday file old', () => {
  const m = weekFilesModel({ rows: [row('2027-01-25T09:30:00.000Z')], events: [...events, { type: 'appointment.arrived', subject: 'apt-2', at: '2027-01-25T09:20:00.000Z', data: null }],
    entities: [site], now: '2027-01-25T09:30:00.000Z' });
  assert.equal(m.rows[0].stale, false);
});

test('#494: the card says "Ask that phone for a newer file" only for a row marked old', () => {
  const src = readFileSync(new URL('../../web/app/modules/week-pool-card.js', import.meta.url), 'utf8');
  const line = src.split('\n').find((l) => l.includes('Ask that phone for a newer file'));
  assert.match(line, /r\.stale \?/);
});
