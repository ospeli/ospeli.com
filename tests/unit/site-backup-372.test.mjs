// ospeli/ospeli#372 (r4): a linked phone said "Backups are made there" while the site's computer made
// no daily copy. done_when: a test fails if the phone says backups are made while the server makes
// none; the handover on a linked phone shows the date of the server's last copy, and is flagged when
// there is none or it is more than a clinic day old. The server tells phones (with its device list):
// on and the newest copy's time, off, or on with its setting lost. Made-up data; test passphrase only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { siteBackupWords, SITE_BACKUP_STALE_HOURS } = await import('../../web/app/modules/home.js');
const { setSiteClock } = await import('../../web/app/core/site-clock.js');

const END = '2026-11-08T12:00:00.000Z';
const HOUR = 3600e3;
const TEST_PASSPHRASE = 'test only kettle harbour pine ribbon'; // test only
const dir = mkdtempSync(join(tmpdir(), 'ospeli-site-backup-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

const timers = () => ({ setInterval: (fn, ms) => ({ fn, ms, unref() { return this; } }), clearInterval: () => {} });
async function linked(name) {
  const clock = { now: Date.parse(END) + HOUR };
  const site = await startServer({ file: join(dir, name, 'site.db'), port: 0, end: END, clock: () => new Date(clock.now), timers: timers(), consoleMode: 'none' });
  sites.push(site);
  await site.consoleLine('add device'); await site.consoleLine('desk phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('20'))[1];
  const res = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const sync = async () => (await fetch(`${site.url}/api/v1/sync?devices=none`, { headers: { Cookie: cookie } })).json();
  return { site, clock, sync };
}

test('the server tells a linked phone its automatic backup is off, then on with the newest copy\'s time', async () => {
  const { site, clock, sync } = await linked('a');
  assert.deepEqual((await sync()).backup, { auto: 'off' });
  const folder = join(dir, 'usb'); mkdirSync(folder);
  await site.consoleLine(`auto backup ${folder}`); await site.consoleLine(TEST_PASSPHRASE);
  assert.match(await site.consoleLine(TEST_PASSPHRASE), /^Automatic backup is on\./);
  const b = (await sync()).backup;
  assert.equal(b.auto, 'on');
  assert.equal(b.failing, false);
  assert.ok(Math.abs(Date.parse(b.lastAt) - clock.now) < 5000, `the copy made just now: ${b.lastAt}`);
  assert.ok(!JSON.stringify(b).includes(TEST_PASSPHRASE) && !JSON.stringify(b).includes(folder), 'no passphrase or folder sent to phones');
});

test('done_when: the phone never says backups are made when none are; it gives the date and flags none or stale', () => {
  setSiteClock(-240);
  const now = '2026-11-10T20:00:00.000Z'; // Tue 16:00 at the site
  for (const b of [null, { auto: 'off' }, { auto: 'lost' }, { auto: 'on', lastAt: null }]) {
    const w = siteBackupWords(b, now);
    assert.equal(w.flagged, true, JSON.stringify(b));
    assert.doesNotMatch(w.text, /Backups are made there/);
  }
  assert.match(siteBackupWords({ auto: 'off' }, now).text, /Automatic backup is off there/);
  const fresh = siteBackupWords({ auto: 'on', lastAt: '2026-11-10T13:05:00.000Z' }, now);
  assert.equal(fresh.flagged, false);
  assert.match(fresh.text, /last automatic backup was .*(10 Nov|Nov 10).* 09:05\.$/);
  const stale = siteBackupWords({ auto: 'on', lastAt: new Date(Date.parse(now) - (SITE_BACKUP_STALE_HOURS + 1) * HOUR).toISOString() }, now);
  assert.equal(stale.flagged, true);
  assert.match(stale.text, /more than a day ago/);
  assert.equal(siteBackupWords({ auto: 'on', lastAt: '2026-11-10T13:05:00.000Z', failing: true }, now).flagged, true);
  setSiteClock(null);
});
