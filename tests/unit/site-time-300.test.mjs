// ospeli/ospeli#300 (and #33 point 4): day and month edges follow the site's own clock, including a
// change of clocks for summer time. The site is in a UTC-5/-4 zone: summer time ends at 02:00 on
// 1 Nov 2026 (06:00Z) and starts at 02:00 on 8 Mar 2026 (07:00Z). Synthetic events only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { computeKpi } from '../../web/app/core/kpi.js';
import { deriveSlots, localDate as slotDate, localInstant } from '../../web/app/core/slots.js';
import { localDate as codeDate } from '../../web/app/core/codes.js';
import { expiryMs } from '../../web/app/core/stock.js';
import { siteZone, offsetAt, localDate, localMonth, localHour, monthBounds, validTimeZone } from '../../web/app/core/sitetime.js';

const NY = 'America/New_York';
const LON = 'Europe/London';
const iso = (ms) => new Date(ms).toISOString();

test('the site clock: offsets follow summer time; a fixed offset never moves', () => {
  assert.equal(offsetAt('2026-10-31T12:00:00Z', NY), -240);
  assert.equal(offsetAt('2026-11-02T12:00:00Z', NY), -300);
  assert.equal(offsetAt('2026-07-01T12:00:00Z', LON), 60);
  assert.equal(offsetAt('2026-07-01T12:00:00Z', -240), -240);
  assert.equal(validTimeZone(NY), true);
  assert.equal(validTimeZone('Not/AZone'), false);
});

test('month edges on both sides of the change of clocks', () => {
  // 23:30 on 30 Nov at the site is 04:30Z on 1 Dec (after the change, -5 h): still November.
  assert.equal(localMonth('2026-12-01T04:30:00Z', NY), '2026-11');
  assert.equal(localMonth('2026-12-01T05:30:00Z', NY), '2026-12');
  // 00:30 on 1 Nov (before the change, -4 h) is 04:30Z: November, not October.
  assert.equal(localMonth('2026-11-01T04:30:00Z', NY), '2026-11');
  assert.equal(localMonth('2026-11-01T03:30:00Z', NY), '2026-10');
  assert.deepEqual(monthBounds('2026-11', NY), { since: '2026-11-01T04:00:00.000Z', until: '2026-12-01T05:00:00.000Z' });
  assert.deepEqual(monthBounds('2026-03', NY), { since: '2026-03-01T05:00:00.000Z', until: '2026-04-01T04:00:00.000Z' });
  assert.deepEqual(monthBounds('2026-12', NY), { since: '2026-12-01T05:00:00.000Z', until: '2027-01-01T05:00:00.000Z' });
  // A fixed offset gives the old answer: the bug #300 describes.
  assert.deepEqual(monthBounds('2026-11', -240), { since: '2026-11-01T04:00:00.000Z', until: '2026-12-01T04:00:00.000Z' });
});

test('day edges: the change days are 23 and 25 hours long, other days 24', () => {
  const len = (a, b, z) => (localInstant(b, '00:00', z) - localInstant(a, '00:00', z)) / 36e5;
  assert.equal(len('2026-11-01', '2026-11-02', NY), 25);
  assert.equal(len('2026-03-08', '2026-03-09', NY), 23);
  assert.equal(len('2026-10-25', '2026-10-26', LON), 25);
  assert.equal(len('2026-11-03', '2026-11-04', NY), 24);
  assert.equal(localDate('2026-11-02T04:30:00Z', NY), '2026-11-01'); // 23:30 on 1 Nov
  assert.equal(localDate('2026-11-01T03:30:00Z', NY), '2026-10-31'); // 23:30 on 31 Oct
  // A time skipped when the clocks go forward moves forward by the gap: 02:30 on 8 Mar reads 03:30.
  assert.equal(iso(localInstant('2026-03-08', '02:30', NY)), '2026-03-08T07:30:00.000Z');
  assert.equal(localHour(localInstant('2026-03-08', '02:30', NY), NY), 3);
});

test('the site zone comes from the site; an older fixed offset still works; none stays UTC until #41 is decided', () => {
  assert.equal(siteZone([{ type: 'site', timeZone: NY, utcOffsetMinutes: -240 }]), NY, 'the named zone wins');
  assert.equal(siteZone([{ type: 'site', utcOffsetMinutes: -240 }]), -240);
  assert.equal(siteZone([{ type: 'site', timeZone: 'Not/AZone', utcOffsetMinutes: -240 }]), -240);
  assert.equal(siteZone([{ type: 'ward', timeZone: NY }, { type: 'site' }]), 0);
  assert.equal(siteZone([], 'Europe/London'), 'Europe/London');
});

test('a device far from the site gets the same site answers', () => {
  const url = new URL('../../web/app/core/sitetime.js', import.meta.url).href;
  const script = `const t = await import(${JSON.stringify(url)});
    console.log(JSON.stringify([t.localMonth('2026-12-01T04:30:00Z', 'America/New_York'), t.monthBounds('2026-11', 'America/New_York'), t.localInstant('2026-11-01', '00:00', 'America/New_York')]));`;
  const run = (TZ) => {
    const p = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    return p.stdout;
  };
  assert.equal(run('Pacific/Kiritimati'), run('UTC'));
});

// ---- the core paths routed through the site clock ----
const out = (at, n) => ({ seq: n, at, type: 'patient.discharged', subject: `enc-${n}`, actorRole: 'system', data: { bedId: 'b1' } });
// 11:30 at the site on both days: 15:30Z before the change (-4 h), 16:30Z after it (-5 h).
const DISCHARGES = [out('2026-10-30T15:30:00.000Z', 1), out('2026-11-02T16:30:00.000Z', 2)];

test('KPI: discharge timing reads the hour on the site clock across the change', () => {
  const o = { since: '2026-10-01T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z', bedCount: 4 };
  const r = computeKpi('discharge-timing', DISCHARGES, { ...o, zone: NY });
  assert.equal(r.value, 100, 'both at 11:30 site time');
  assert.equal(r.byHour[11], 2);
  // Older callers that pass a fixed offset get the old answer, unchanged.
  assert.equal(computeKpi('discharge-timing', DISCHARGES, { ...o, utcOffsetMinutes: -240 }).value, 50);
});

test('KPI command: ospeli_kpi_get counts in the zone named on the site', async () => {
  let t = Date.parse('2026-11-05T12:00:00Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await core.putEntity({ id: 'site-x', type: 'site', name: 'Example site', utcOffsetMinutes: -240, timeZone: NY }, 'coo');
  await core.putEntity({ id: 'ward-x', type: 'ward', name: 'Ward X', parentId: 'site-x' }, 'coo');
  await core.putEntity({ id: 'b1', type: 'bed', name: 'Bed 1', parentId: 'ward-x' }, 'coo');
  await core.appendEvents(DISCHARGES.map(({ seq, ...e }) => e), 'system', 'test log');
  const r = await runCommand(core, 'ospeli_kpi_get', { id: 'discharge-timing', days: 30 }, { type: 'human', role: 'coo' });
  assert.equal(r.value, 100);
});

test('clinic days: a session at 09:00 on the site is placed by the site clock after the change', () => {
  const planned = (id, date) => ({ seq: 1, at: '2026-10-01T12:00:00.000Z', type: 'session.planned', subject: id, actorRole: 'outpatient-manager',
    data: { sessionType: 'clinic', service: 'eye', placeId: 'dept-x', date, start: '09:00', minutes: 240, slotMinutes: 15, runByRole: 'clinic-nurse' } });
  const d = deriveSlots([planned('ses-00001', '2026-10-30'), planned('ses-00002', '2026-11-02')], { zone: NY });
  assert.equal(iso(d.sessions.get('ses-00001').startMs), '2026-10-30T13:00:00.000Z');
  assert.equal(iso(d.sessions.get('ses-00002').startMs), '2026-11-02T14:00:00.000Z');
  assert.equal(slotDate('2026-11-02T04:30:00Z', NY), '2026-11-01');
  assert.equal(codeDate('2026-12-01T04:30:00Z', NY), '2026-11-30');
  // A fixed offset is read as before.
  assert.equal(iso(deriveSlots([planned('ses-00002', '2026-11-02')], { offsetMinutes: -240 }).sessions.get('ses-00002').startMs), '2026-11-02T13:00:00.000Z');
});

test('stock expiry: an item expiring on 1 Nov is usable to midnight that night on the site clock', () => {
  assert.equal(iso(expiryMs('2026-11-01', NY)), '2026-11-02T05:00:00.000Z');
  assert.equal(iso(expiryMs('2026-10-31', NY)), '2026-11-01T04:00:00.000Z');
  assert.equal(iso(expiryMs('2026-11-01', -240)), '2026-11-02T04:00:00.000Z');
});
