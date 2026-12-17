// ospeli/ospeli#505: a tap that waits behind older changes in the outbox (and the sync after them) can go
// out live long after it was made. Checked: when the live send starts more than the answer wait after the
// tap, it carries the same tap-time headers as the outbox (Ospeli-Tapped-At, Ospeli-Sent-At,
// Ospeli-Synced-At), so the site times the change at the tap with the offline mark; a prompt live send
// carries none and is timed by the site as ever. Synthetic data only (Example General Hospital).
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
const dir = mkdtempSync(join(tmpdir(), 'ospeli-late-tap-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

let n = 0;
// A site server and one clinic receptionist's phone on one clock `t.now`. The line can go down, and a
// send of a chosen appointment can be slow: the clock moves on by `slow.ms` while it is on its way.
// Every command sent is noted with its headers.
async function desk() {
  const t = { now: T0 };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: '2026-11-11T12:20:00.000Z', clock: () => new Date(t.now), consoleMode: 'none' });
  sites.push(site);
  await site.consoleLine('add device'); await site.consoleLine('front desk phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('20'))[1]; // clinic receptionist
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const line = { online: true };
  const slow = { id: null, ms: 0 };
  const sent = [];
  const fetchAs = async (url, init = {}) => {
    if (!line.online) throw new TypeError('Failed to fetch');
    const { signal, ...rest } = init; // eslint-disable-line no-unused-vars
    if (String(url).includes('/commands/')) {
      const id = JSON.parse(init.body).input?.appointmentId;
      sent.push({ id, headers: { ...(init.headers || {}) } });
      if (id && id === slow.id) t.now += slow.ms; // a slow send: the clock runs on while it is on its way
    }
    return fetch(new URL(url, `${site.url}/app/`), { ...rest, headers: { ...(init.headers || {}), Cookie: cookie, ...(init.method === 'POST' ? { Origin: site.url } : {}) } });
  };
  const clock = () => new Date(t.now);
  const mirror = new MirrorAdapter(new MemoryAdapter());
  const link = new SiteLink({ mirror, fetch: fetchAs, clock });
  link.core = await Core.open({ adapter: mirror, clock });
  const who = await link.session();
  assert.equal(await link.pull(), true);
  const booked = (await runCommand(site.core, 'ospeli_clinics_queue', { limit: 300 }, { type: 'human', role: 'clinic-receptionist', via: 'console' })).patients.filter((p) => p.state === 'booked');
  assert.ok(booked.length >= 2, 'patients still to come');
  const arrive = (p) => link.run('ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived', expectedState: 'booked' }, who.device.role).then(() => 'saved', (e) => e.message);
  const arrival = async (p) => (await site.core.events({ type: 'appointment.arrived' })).find((e) => e.subject === p.appointmentId);
  return { t, line, slow, sent, link, booked, arrive, arrival };
}
const iso = (ms) => new Date(ms).toISOString();
const TIMES = ['Ospeli-Tapped-At', 'Ospeli-Sent-At', 'Ospeli-Synced-At'];

test('a tap that waits behind a slow outbox send goes out live with its tap time, and the site times it at the tap', async () => {
  const d = await desk();
  const [first, second] = d.booked;
  d.line.online = false;
  assert.equal(await d.arrive(first), QUEUED, 'the first tap is kept on the phone');
  d.t.now = T0 + 5 * MIN;
  d.line.online = true;
  Object.assign(d.slow, { id: first.appointmentId, ms: 90e3 }); // the kept change takes 90 s to go
  const tapAt = d.t.now;
  assert.equal(await d.arrive(second), 'saved');
  const live = d.sent.filter((s) => s.id === second.appointmentId);
  assert.equal(live.length, 1, 'the second tap was sent once, live');
  assert.equal(live[0].headers['Ospeli-Tapped-At'], iso(tapAt), 'carries the time of the tap');
  assert.equal(live[0].headers['Ospeli-Sent-At'], iso(tapAt + 90e3), 'and the time it went');
  assert.ok(live[0].headers['Ospeli-Synced-At'] <= iso(tapAt), 'and when the phone last heard from the site, before the tap');
  const ev = await d.arrival(second);
  assert.equal(ev.at, iso(tapAt), 'the site times the change at the tap');
  assert.equal(ev.recordedAt, iso(tapAt + 90e3), 'and records when it arrived');
  assert.equal(ev.offline, 'tapped', 'with the same mark as a change from the outbox');
  assert.equal((await d.arrival(first)).at, iso(T0), 'the kept change is still timed at its own tap');
});

test('a prompt live tap carries no tap-time headers and is timed by the site as ever', async () => {
  const d = await desk();
  const [p] = d.booked;
  d.t.now = T0 + 3 * MIN;
  assert.equal(await d.arrive(p), 'saved');
  const live = d.sent.filter((s) => s.id === p.appointmentId);
  assert.equal(live.length, 1);
  for (const h of TIMES) assert.equal(live[0].headers[h], undefined, `no ${h}`);
  assert.ok(live[0].headers['Idempotency-Key'], 'still sent with its key');
  const ev = await d.arrival(p);
  assert.equal(ev.at, iso(T0 + 3 * MIN));
  assert.equal(ev.offline, undefined, 'no offline mark');
});
