// ospeli/ospeli#349, landed with #362: a change kept in a linked phone's outbox carries the time it
// was tapped. The site server stores that as the event's `at`, its own arrival time as `recordedAt`,
// and marks the event as recorded offline, so a wait does not read short after a cut. A phone's clock
// is not trusted blindly: a clock that is off is corrected by the difference seen when it sends, and a
// tap time in the future (or before the phone last heard from the site) is stored at arrival time and
// marked "time unsure". Synthetic data only (Example General Hospital).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { MirrorAdapter, SiteLink, QUEUED } = await import('../../web/app/core/site.js');
const { MemoryAdapter } = await import('../../web/app/core/db.js');
const { Core } = await import('../../web/app/core/core.js');
const { runCommand } = await import('../../web/app/core/commands.js');

const MIN = 60e3;
const T0 = Date.parse('2026-11-11T13:00:00.000Z'); // Wednesday 09:00 at the example sites: a clinic running
const dir = mkdtempSync(join(tmpdir(), 'ospeli-tap-time-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
// A site server and one clinic receptionist's phone. `t.site` is the site's clock, `t.phone` the
// phone's; the line can go down.
async function desk({ phoneAhead = 0 } = {}) {
  const t = { site: T0, phoneAhead };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: '2026-11-11T12:20:00.000Z', clock: () => new Date(t.site), consoleMode: 'none' });
  sites.push(site);
  await site.consoleLine('add device'); await site.consoleLine('front desk phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('20'))[1]; // clinic receptionist
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const line = { online: true };
  const fetchAs = async (url, init = {}) => {
    if (!line.online) throw new TypeError('Failed to fetch');
    return fetch(new URL(url, `${site.url}/app/`), { ...init, headers: { ...(init.headers || {}), Cookie: cookie, ...(init.method === 'POST' ? { Origin: site.url } : {}) } });
  };
  const phoneClock = () => new Date(t.site + t.phoneAhead);
  const mirror = new MirrorAdapter(new MemoryAdapter());
  const link = new SiteLink({ mirror, fetch: fetchAs, clock: phoneClock });
  link.core = await Core.open({ adapter: mirror, clock: phoneClock });
  const who = await link.session();
  assert.equal(await link.pull(), true);
  const asSite = { type: 'human', role: 'clinic-receptionist', via: 'console' };
  const queue = async () => runCommand(site.core, 'ospeli_clinics_queue', { limit: 300 }, asSite);
  const booked = (await queue()).patients.filter((p) => p.state === 'booked');
  assert.ok(booked.length >= 3, 'patients still to come');
  const arrive = (p) => link.run('ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived', expectedState: 'booked' }, who.device.role).then(() => null, (e) => e);
  const arrivals = async () => site.core.events({ type: 'appointment.arrived' });
  return { site, t, line, link, booked, arrive, arrivals, queue };
}
const iso = (ms) => new Date(ms).toISOString();

test('done_when: Arrived tapped at 09:00 offline and sent at 09:40 gives a 60 min wait at 10:00, with recordedAt 09:40 and the offline mark', async () => {
  const d = await desk();
  const p = d.booked[0];
  const before = (await d.arrivals()).length;
  d.line.online = false;
  const err = await d.arrive(p);
  assert.equal(err?.message, QUEUED, 'kept on the phone');
  assert.equal((await d.arrivals()).length, before, 'nothing at the site yet');
  d.t.site = T0 + 40 * MIN; // the signal comes back 40 minutes later
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  assert.equal(d.link.waiting, 0);
  const got = (await d.arrivals()).slice(before);
  assert.equal(got.length, 1, 'one arrival');
  assert.equal(got[0].subject, p.appointmentId);
  assert.equal(got[0].at, iso(T0), 'the event is timed at the tap');
  assert.equal(got[0].recordedAt, iso(T0 + 40 * MIN), 'and recorded when it reached the site');
  assert.equal(got[0].offline, 'tapped', 'marked as recorded offline');
  d.t.site = T0 + 60 * MIN;
  const row = (await d.queue()).patients.find((x) => x.appointmentId === p.appointmentId);
  assert.equal(row.state, 'arrived');
  assert.equal(row.waitMinutes, 60, 'a 60 min wait, not 20');
});

test('a phone whose clock is 10 min fast gives the same wait as one whose clock is right', async () => {
  const d = await desk({ phoneAhead: 10 * MIN });
  const p = d.booked[0];
  const before = (await d.arrivals()).length;
  d.line.online = false;
  assert.equal((await d.arrive(p))?.message, QUEUED);
  d.t.site = T0 + 40 * MIN;
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  const [ev] = (await d.arrivals()).slice(before);
  assert.equal(ev.at, iso(T0), 'corrected by the difference seen when it was sent');
  assert.equal(ev.offline, 'tapped');
  d.t.site = T0 + 60 * MIN;
  assert.equal((await d.queue()).patients.find((x) => x.appointmentId === p.appointmentId).waitMinutes, 60);
});

test('a queued change with a time in the future is stored at arrival time and marked "time unsure"', async () => {
  const d = await desk();
  const p = d.booked[0];
  const before = (await d.arrivals()).length;
  d.line.online = false;
  d.t.phoneAhead = 3 * 60 * MIN; // the phone's clock jumps three hours ahead for the tap...
  assert.equal((await d.arrive(p))?.message, QUEUED);
  d.t.phoneAhead = 0; // ...and is right again by the time it sends
  d.t.site = T0 + 40 * MIN;
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  const [ev] = (await d.arrivals()).slice(before);
  assert.equal(ev.at, iso(T0 + 40 * MIN), 'stored at the time it reached the site');
  assert.equal(ev.recordedAt, iso(T0 + 40 * MIN));
  assert.equal(ev.offline, 'time-unsure');
});

test('a tap time from before the phone last heard from the site is stored at arrival time and marked "time unsure"', async () => {
  const d = await desk();
  const p = d.booked[0];
  const before = (await d.arrivals()).length;
  d.line.online = false;
  d.t.phoneAhead = -2 * 60 * MIN; // the phone's clock goes back two hours for the tap
  assert.equal((await d.arrive(p))?.message, QUEUED);
  d.t.phoneAhead = 0;
  d.t.site = T0 + 40 * MIN;
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  const [ev] = (await d.arrivals()).slice(before);
  assert.equal(ev.at, iso(T0 + 40 * MIN));
  assert.equal(ev.offline, 'time-unsure');
});

test('a change sent at once (with signal) has no offline mark and is timed by the site', async () => {
  const d = await desk();
  const p = d.booked[0];
  const before = (await d.arrivals()).length;
  assert.equal(await d.arrive(p), null);
  const [ev] = (await d.arrivals()).slice(before);
  assert.equal(ev.at, iso(T0));
  assert.equal(ev.recordedAt, iso(T0));
  assert.equal('offline' in ev, false);
});

test('three arrivals tapped offline reach the site once each, in order, each with its own tap time', async () => {
  const d = await desk();
  const before = (await d.arrivals()).length;
  d.line.online = false;
  for (let i = 0; i < 3; i += 1) {
    d.t.site = T0 + i * 5 * MIN;
    assert.equal((await d.arrive(d.booked[i]))?.message, QUEUED);
  }
  assert.equal(d.link.waiting, 3);
  d.t.site = T0 + 40 * MIN;
  d.line.online = true;
  assert.equal(await d.link.pull(), true);
  assert.equal(await d.link.pull(), true); // a second sync sends nothing again
  const got = (await d.arrivals()).slice(before);
  assert.deepEqual(got.map((e) => e.subject), d.booked.slice(0, 3).map((p) => p.appointmentId));
  assert.deepEqual(got.map((e) => e.at), [0, 5, 10].map((m) => iso(T0 + m * MIN)));
  assert.ok(got.every((e) => e.offline === 'tapped' && e.recordedAt === iso(T0 + 40 * MIN)));
});

test('an event file with an unknown offline mark is refused on import; a known one is accepted', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(T0) });
  const exported = { ...(await core.exportData()), synthetic: true };
  const ev = { seq: 1, type: 'appointment.arrived', subject: 'apt-00001', actorRole: 'clinic-receptionist', at: iso(T0), recordedAt: iso(T0 + MIN), data: null };
  const bad = await core.validateImport({ ...exported, events: [{ ...ev, offline: 'whenever' }] }).catch((e) => e);
  const good = await core.validateImport({ ...exported, events: [{ ...ev, offline: 'tapped' }] }).catch((e) => e);
  const words = (r) => JSON.stringify(r?.errors ?? r?.message ?? r);
  assert.match(words(bad), /offline/);
  assert.doesNotMatch(words(good), /offline|field Ospeli does not write/);
});
