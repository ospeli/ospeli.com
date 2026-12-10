// Pilot pack P14 (ospeli/ospeli#344): "Both sites now". Now shows each site's state with the age of
// its data: a short state line from Clinics, and "last heard N min ago" from the newest event recorded
// for that site; a site with nothing for 30 min or more is called quiet in plain words. Phones gone
// quiet: devices linked to the site server not heard from in 30 min, by device label, never a person.
// Fixed clock; Example Polyclinic's own places; synthetic data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPolyclinicModel } from '../../web/app/core/example-site.js';
import { lastHeardBySite, heardWords, sitesNowModel, quietDevices, QUIET_MINUTES } from '../../web/app/modules/sites-now.js';

const NOW = '2026-11-10T14:00:00.000Z'; // a Tuesday, 10:00 at the example site
const ago = (min) => new Date(Date.parse(NOW) - min * 60000).toISOString();
const entities = buildPolyclinicModel();
const sites = entities.filter((e) => e.type === 'site');

// A small synthetic day: Central busy up to 2 min ago; Riverside's newest event exactly 30 min ago.
// Appointments carry their place only through their session, as the clinics module stores them.
const events = [
  { type: 'session.planned', subject: 'ses-1', at: ago(300), data: { placeId: 'dept-central-consulting' } },
  { type: 'session.planned', subject: 'ses-2', at: ago(290), data: { placeId: 'dept-riverside-consulting' } },
  { type: 'appointment.booked', subject: 'apt-1', at: ago(280), data: { sessionId: 'ses-1' } },
  { type: 'appointment.booked', subject: 'apt-2', at: ago(270), data: { sessionId: 'ses-2' } },
  { type: 'appointment.arrived', subject: 'apt-2', at: ago(30), data: null },
  { type: 'appointment.arrived', subject: 'apt-1', at: ago(20), data: null },
  { type: 'workorder.assigned', subject: 'wo-1', at: ago(5), data: { asset: 'asset-central-ac-1' } },
  { type: 'appointment.called', subject: 'apt-1', at: ago(2), data: null },
  { type: 'budget.set', subject: 'bl-x', at: ago(1), data: { costCentreId: 'dept-nowhere' } }, // no site: never counted
];
const clinics = { date: '2026-11-10', clinics: [
  { sessionId: 'ses-1', placeId: 'dept-central-consulting', date: '2026-11-10', counts: { waiting: 3 } },
  { sessionId: 'ses-2', placeId: 'dept-riverside-consulting', date: '2026-11-10', counts: { waiting: 0 } },
] };
const waits = { 'site-central': 47 };

test('the newest event for each site is found through the event\'s place, its session or an earlier event of the same subject', () => {
  const last = lastHeardBySite(entities, events);
  assert.equal(last.get('site-central'), ago(2));
  assert.equal(last.get('site-riverside'), ago(30));
});

test('done_when: a site with no events for 30 min shows "last heard 30 min ago" and is called quiet in plain words', () => {
  const model = sitesNowModel({ sites, entities, events, clinics, waits, nowIso: NOW });
  const river = model.sites.find((s) => s.id === 'site-riverside');
  assert.equal(river.heard, 'last heard 30 min ago');
  assert.equal(river.quiet, true);
  assert.equal(river.quietWords, `Quiet: nothing recorded here for ${QUIET_MINUTES} min or more.`);
  const central = model.sites.find((s) => s.id === 'site-central');
  assert.equal(central.heard, 'last heard 2 min ago');
  assert.equal(central.quiet, false);
  assert.equal(central.quietWords, '');
  assert.equal(central.state, '3 waiting to be seen · longest wait 47 min since arriving');
  assert.equal(river.state, 'No one waiting to be seen');
  assert.equal(model.title, 'Both sites now');
  assert.deepEqual(model.sites.map((s) => s.name), ['Central site', 'Riverside site']);
});

test('29 min is not quiet yet; a site with no event at all says so; a site with no clinic today says so', () => {
  const at29 = new Date(Date.parse(ago(30)) + 60000).toISOString();
  const m = sitesNowModel({ sites, entities, events: events.filter((e) => e.subject !== 'apt-1' && e.subject !== 'wo-1').map((e) => (e.subject === 'apt-2' && e.type === 'appointment.arrived' ? { ...e, at: at29 } : e)), clinics: { date: '2026-11-10', clinics: [] }, waits: {}, nowIso: NOW });
  const river = m.sites.find((s) => s.id === 'site-riverside');
  assert.equal(river.heard, 'last heard 29 min ago');
  assert.equal(river.quiet, false);
  assert.equal(river.state, 'No clinic today');
  const none = sitesNowModel({ sites, entities, events: [], clinics: null, waits: {}, nowIso: NOW });
  assert.equal(none.sites[0].heard, 'nothing recorded yet');
  assert.equal(none.sites[0].quiet, true);
  assert.equal(none.sites[0].state, 'Clinics not counted on this device');
});

test('heard words: under a minute, minutes, hours, more than a day; never negative', () => {
  assert.equal(heardWords(ago(0), NOW), 'last heard just now');
  assert.equal(heardWords(ago(-3), NOW), 'last heard just now', 'a time ahead of this device\'s clock is not "in -3 min"');
  assert.equal(heardWords(ago(30), NOW), 'last heard 30 min ago');
  assert.equal(heardWords(ago(70), NOW), 'last heard 1 h 10 min ago');
  assert.equal(heardWords(ago(60 * 26), NOW), 'last heard more than a day ago');
  assert.equal(heardWords(null, NOW), 'nothing recorded yet');
});

test('phones gone quiet: by device label only, not heard from in 30 min, oldest first', () => {
  const list = [
    { label: 'Front desk tablet', heardAt: ago(45) },
    { label: 'Riverside waiting room phone', heardAt: ago(30) },
    { label: 'Clinic room 2 phone', heardAt: ago(29) },
    { label: 'Old tablet', heardAt: null },
  ];
  const q = quietDevices(list, NOW);
  assert.deepEqual(q.map((d) => d.label), ['Old tablet', 'Front desk tablet', 'Riverside waiting room phone']);
  assert.deepEqual(q.map((d) => d.heard), ['nothing heard yet', 'last heard 45 min ago', 'last heard 30 min ago']);
  for (const d of q) assert.deepEqual(Object.keys(d).sort(), ['heard', 'heardAt', 'label'], 'a label and a time, nothing about a person');
});

// The site server says when it last heard from each linked device; a device keeps that list with its
// copy of the site's data, so Now can show it with no connection too.
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { MirrorAdapter, SiteLink, SITE_DEVICES } = await import('../../web/app/core/site.js');
const { MemoryAdapter } = await import('../../web/app/core/db.js');
const { Core } = await import('../../web/app/core/core.js');
const dir = mkdtempSync(join(tmpdir(), 'ospeli-sites-now-'));
const open = [];
after(async () => { for (const s of open) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

test('the site server tells a linked device when it last heard from each device, by label; one silent for 30 min is a phone gone quiet', async () => {
  const t = { now: Date.parse(NOW) };
  const site = await startServer({ file: join(dir, 'site.db'), port: 0, end: NOW, clock: () => new Date(t.now) });
  open.push(site);
  const pair = async (label) => {
    await site.consoleLine('add device'); await site.consoleLine(label);
    const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1];
    const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const fetchAs = (url, init = {}) => fetch(new URL(url, `${site.url}/app/`), { ...init, headers: { ...(init.headers || {}), Cookie: cookie } });
    const link = new SiteLink({ mirror: new MirrorAdapter(new MemoryAdapter()), fetch: fetchAs, clock: () => new Date(t.now) });
    link.core = await Core.open({ adapter: link.mirror });
    return link;
  };
  const desk = await pair('front desk tablet');
  const room = await pair('clinic room phone');
  assert.equal(await desk.pull(), true);
  t.now += 31 * 60000;
  assert.equal(await room.pull(), true);
  const kept = await room.core.getMeta(SITE_DEVICES);
  assert.ok(kept && Array.isArray(kept.list), 'the list is kept on the device');
  assert.deepEqual(kept.list.map((d) => d.label).sort(), ['clinic room phone', 'front desk tablet']);
  for (const d of kept.list) assert.deepEqual(Object.keys(d).sort(), ['heardAt', 'label'], 'a label and a time: no role, no id, no person');
  const nowIso = new Date(t.now).toISOString();
  assert.deepEqual(quietDevices(kept.list, nowIso).map((d) => [d.label, d.heard]), [['front desk tablet', 'last heard 31 min ago']]);
  // The same list again changes nothing on the device (no write every few seconds).
  assert.equal(await room.pull(), true);
  assert.deepEqual(await room.core.getMeta(SITE_DEVICES), kept);
  // The copy is read-only: a page cannot write the list.
  await assert.rejects(room.mirror.put('meta', { id: SITE_DEVICES, value: null }));
  // Only a device that asks is sent the list, and only when it differs from the one it holds: a sync
  // that does not ask gets exactly the answer it got before.
  const plain = await room._call('/sync');
  assert.equal('devices' in plain.body, false);
  const held = await room._call(`/sync?devices=${kept.tag}`);
  assert.equal('devices' in held.body, false, 'the same list is not sent again');
  const fresh = await room._call('/sync?devices=none');
  assert.deepEqual(fresh.body.devices, kept.list);
});
