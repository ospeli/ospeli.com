// A linked phone on a Wi-Fi that swallows a request: no refusal and no answer, so the browser would wait
// for minutes. The tap must not hang with it: after a set wait the change is kept on the phone (#325),
// timed at its tap (#349), sent once with its own key when the line is back, and a sync that never
// answers shows "Not connected" and does not hold up the next one. Synthetic data only.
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

const T0 = Date.parse('2026-11-11T13:00:00.000Z'); // Wednesday 09:00 at the example sites: a clinic running
const dir = mkdtempSync(join(tmpdir(), 'ospeli-no-answer-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

// `line.mode`: 'up'; 'swallowed': the request never reaches the site and nothing comes back;
// 'answer lost': the site does it, and its answer never comes back; 'half': the answer starts and stops.
async function desk(name) {
  const t = { now: T0 };
  const site = await startServer({ file: join(dir, `${name}.db`), port: 0, end: '2026-11-11T12:20:00.000Z', clock: () => new Date(t.now), consoleMode: 'none' });
  sites.push(site);
  await site.consoleLine('add device'); await site.consoleLine('front desk phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('20'))[1]; // clinic receptionist
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const line = { mode: 'up' };
  const never = () => new Promise(() => {});
  const fetchAs = async (url, init = {}) => {
    if (line.mode === 'swallowed') return never();
    if (line.mode === 'down') throw new TypeError('Failed to fetch');
    const { signal, ...rest } = init; // eslint-disable-line no-unused-vars
    const r = await fetch(new URL(url, `${site.url}/app/`), { ...rest, headers: { ...(init.headers || {}), Cookie: cookie, ...(init.method === 'POST' ? { Origin: site.url } : {}) } });
    if (line.mode === 'answer lost') { await r.text(); return never(); }
    if (line.mode === 'half') return { ok: r.ok, status: r.status, headers: r.headers, json: never };
    return r;
  };
  const clock = () => new Date(t.now);
  const mirror = new MirrorAdapter(new MemoryAdapter());
  const link = new SiteLink({ mirror, fetch: fetchAs, clock });
  link.core = await Core.open({ adapter: mirror, clock });
  const who = await link.session();
  assert.equal(await link.pull(), true);
  Object.assign(link, { answerMs: 300, syncMs: 300, bodyMs: 300 }); // short waits once the first full copy is in
  const patients = (await runCommand(site.core, 'ospeli_clinics_queue', { limit: 300 }, { type: 'human', role: 'clinic-receptionist', via: 'console' })).patients.filter((p) => p.state === 'booked');
  const arrive = (p) => link.run('ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived', expectedState: 'booked' }, who.device.role).then(() => 'saved', (e) => e.message);
  const arrivals = async (p) => (await site.core.events({ type: 'appointment.arrived' })).filter((e) => e.subject === p.appointmentId);
  return { t, line, link, patients, arrive, arrivals };
}
const within = (p, ms = 3000) => { let timer; return Promise.race([p, new Promise((r) => { timer = setTimeout(() => r('still waiting'), ms); })]).finally(() => clearTimeout(timer)); };

for (const mode of ['swallowed', 'answer lost', 'half']) {
  test(`${mode}: the tap is kept on the phone, timed at the tap, and reaches the site exactly once`, async () => {
    const d = await desk(mode.replace(' ', '-'));
    const p = d.patients[0];
    d.line.mode = mode;
    const said = d.arrive(p);
    if (mode !== 'swallowed') while (!(await d.arrivals(p)).length) await new Promise((r) => { setTimeout(r, 5); }); // the site has made it
    d.t.now = T0 + 12e3; // the phone's clock runs on while it waits for an answer
    assert.equal(await within(said), QUEUED, 'kept on the phone, not left hanging');
    assert.equal(d.link.waiting, 1); assert.equal(d.link.connected, false);
    assert.equal((await d.link.queued())[0].at, new Date(T0).toISOString(), 'the time of the tap, not of giving up');
    d.t.now = T0 + 5 * 60e3;
    d.line.mode = 'up';
    assert.equal(await within(d.link.pull()), true);
    assert.equal(d.link.waiting, 0); assert.equal(d.link.connected, true);
    const got = await d.arrivals(p);
    assert.equal(got.length, 1, 'exactly one arrival');
    assert.equal(got[0].at, new Date(T0).toISOString());
  });
}

test('a sync that never answers shows "Not connected", and the next one is free to run', async () => {
  const d = await desk('sync');
  d.line.mode = 'swallowed';
  assert.equal(await within(d.link.pull()), false);
  assert.equal(d.link.connected, false);
  d.line.mode = 'up';
  assert.equal(await within(d.link.pull()), true);
  assert.equal(d.link.connected, true);
});

test('the phone says it lost its network while a sync hangs: that sync is dropped and the site asked again at once, so "Not connected" does not wait for it', async () => {
  const d = await desk('lost');
  d.link.syncMs = 60e3; // long: only the drop can end it here
  d.line.mode = 'swallowed';
  const hung = d.link.pull();
  await new Promise((r) => { setTimeout(r, 50); });
  d.line.mode = 'down'; // now refused at once, as a browser does with no network
  assert.equal(await within(d.link.recheck()), false);
  assert.equal(await within(hung), false, 'the hung one ended too');
  assert.equal(d.link.connected, false);
  // A site reached on its own Wi-Fi with no internet: the same event, and the phone stays connected.
  d.line.mode = 'up';
  assert.equal(await within(d.link.recheck()), true);
  assert.equal(d.link.connected, true);
});
