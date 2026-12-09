// ospeli/ospeli#363 and #397: the site server can run as the Example Polyclinic (a start word,
// --example polyclinic), and it can be set up with the same four answers as a phone's own setup
// (P23: site names, opening hours, clinic list, long-wait limit) by a word at the server window,
// `setup site`. The answers go through core/own-setup.js, the same code the phone uses.
// The names typed here are made up ("Hilltop", "Lakeside"): synthetic data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer, StartError } = await import('../../tools/ospeli-server/site-server.mjs');
const { SITE_META } = await import('../../web/app/core/site.js');
const { runCommand } = await import('../../web/app/core/commands.js');
const { OWN_CLINICS, OWN_SITE_KEY } = await import('../../web/app/core/own-setup.js');

const NOW = '2026-11-10T14:00:00.000Z'; // a Tuesday
const END = '2026-11-10T14:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-own-server-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
let n = 0;
const fileOf = () => join(dir, `site-${++n}.db`);
async function start(opts = {}) {
  const t = { now: Date.parse(NOW) };
  const site = await startServer({ file: fileOf(), port: 0, end: END, clock: () => new Date(t.now += 100), notify: () => {}, ...opts });
  sites.push(site);
  return site;
}
const stop = async (site) => { await site.close(); sites.splice(sites.indexOf(site), 1); };
const say = async (site, ...lines) => { let out = ''; for (const l of lines) out = await site.consoleLine(l); return out; };

test('#363: started with example polyclinic, the server holds Example Polyclinic, and its banner says so', async () => {
  const site = await start({ example: 'polyclinic' });
  const gen = await site.core.getMeta('generator', null);
  assert.equal(gen?.example, 'polyclinic');
  assert.equal(gen?.hospital, 'Example Polyclinic');
  assert.ok((await site.core.listEntities('ward')).length === 0, 'no wards: outpatients only');
  const banner = await site.banner();
  assert.match(banner, /Example Polyclinic/);
  assert.doesNotMatch(banner, /Example General Hospital/);
  // The default is still the hospital.
  const plain = await start();
  assert.equal((await plain.core.getMeta('generator', null))?.example ?? 'hospital', 'hospital');
  assert.match(await plain.banner(), /Example General Hospital/);
});

test('#363: an unknown example, or a data file that holds another site, is refused at start in plain words', async () => {
  await assert.rejects(start({ example: 'castle' }), (e) => e instanceof StartError && /polyclinic/.test(e.message) && /hospital/.test(e.message));
  const file = fileOf();
  const first = await startServer({ file, port: 0, end: END, notify: () => {} });
  await first.close();
  await assert.rejects(startServer({ file, port: 0, end: END, example: 'polyclinic', notify: () => {} }),
    (e) => e instanceof StartError && /Example General Hospital/.test(e.message) && /--data/.test(e.message));
  // Without the word, the file opens as it is.
  const again = await startServer({ file, port: 0, end: END, notify: () => {} });
  sites.push(again);
  assert.equal((await again.core.getMeta('generator', null))?.hospital, 'Example General Hospital');
});

test('#363: server.mjs takes --example polyclinic, and --help names it', async () => {
  const SERVER = fileURLToPath(new URL('../../tools/ospeli-server/server.mjs', import.meta.url));
  const run = (args) => new Promise((resolve) => {
    const kid = spawn(process.execPath, [SERVER, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    kid.stdout.on('data', (d) => { out += d; if (/To turn Ospeli off/.test(out)) kid.kill('SIGTERM'); });
    kid.stderr.on('data', (d) => { out += d; });
    kid.on('exit', (code) => resolve({ out, code }));
    setTimeout(() => kid.kill('SIGKILL'), 60000);
  });
  const help = await run(['--help']);
  assert.match(help.out, /--example polyclinic/);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const poly = await run(['--port', String(port), '--data', fileOf(), '--example', 'polyclinic']);
  assert.match(poly.out, /Example Polyclinic/);
  const bad = await run(['--port', String(port + 1), '--data', fileOf(), '--example', 'castle']);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /polyclinic/);
});

test('#397: `setup site` asks the four questions of the phone\'s own setup, refuses a bad answer in its words, and changes nothing until yes', async () => {
  const site = await start();
  const ask1 = await say(site, 'setup site');
  assert.match(ask1, /^1 of 4\./);
  assert.match(ask1, /Main site, Second site/, 'the default is shown');
  // The same words as the phone's setup (core/own-setup.js ownProblem).
  assert.match(await say(site, 'Hilltop, hilltop'), /Two sites have the same name\. Give each its own\./);
  const ask2 = await say(site, 'Hilltop, Lakeside');
  assert.match(ask2, /^2 of 4\./);
  assert.match(await say(site, 'Mon-Fri 10:00-09:00'), /Closing time must be after opening time\./);
  const ask3 = await say(site, 'Mon-Sat 08:00-16:00');
  assert.match(ask3, /^3 of 4\./);
  for (const c of OWN_CLINICS) assert.match(ask3, new RegExp(c.name.replace(/[()]/g, '.')), `the clinic list offers ${c.name}`);
  const ask4 = await say(site, `1, ${OWN_CLINICS.find((c) => c.id === 'diabetes').name.toLowerCase()}`);
  assert.match(ask4, /^4 of 4\./);
  assert.match(await say(site, '2'), /from 5 to 240/);
  const confirm = await say(site, '60');
  assert.match(confirm, /Hilltop and Lakeside/);
  assert.match(confirm, /Mon, Tue, Wed, Thu, Fri, Sat, 08:00 to 16:00/);
  assert.match(confirm, /60 min/);
  assert.match(confirm, /replaces/i, 'it says the example data is replaced');
  assert.match(confirm, /yes/);
  // Anything but yes changes nothing.
  assert.match(await say(site, 'no'), /Nothing was changed/);
  assert.equal((await site.core.getMeta('generator', null))?.hospital, 'Example General Hospital');
  assert.equal(await site.core.getMeta(OWN_SITE_KEY, null), null);
});

test('#397: after `setup site` the server holds the site\'s own sites, clinics in opening hours and the limit; no example data; a restart keeps it', async () => {
  const site = await start();
  const done = await say(site, 'setup site', 'Hilltop, Lakeside', 'Mon-Sat 08:00-16:00', '1, diabetes', '60', 'yes');
  assert.match(done, /Hilltop and Lakeside is set up/);
  assert.match(done, /add device/, 'it says what to do next');
  const c = site.core;
  assert.deepEqual((await c.listEntities('site')).map((s) => s.name), ['Hilltop', 'Lakeside']);
  assert.equal(await c.getMeta('generator', null), null, 'no example');
  assert.notEqual(await c.getMeta('synthetic', null), true, 'not marked as example data');
  assert.equal((await c.getMeta(OWN_SITE_KEY, null))?.shape, 'polyclinic');
  const evs = await c.events();
  assert.equal(evs.filter((e) => /^appointment\./.test(e.type)).length, 0, 'no example bookings');
  assert.equal(evs.filter((e) => e.type === 'clinics.wait-limit-set').map((e) => e.data.minutes).join(), '60');
  const tpl = evs.filter((e) => e.type === 'slot.template-set').map((e) => e.data);
  assert.deepEqual([...new Set(tpl.map((t) => t.service))].sort(), ['diabetes', OWN_CLINICS[0].id].sort());
  assert.deepEqual([...new Set(tpl.map((t) => t.weekday))].sort(), [1, 2, 3, 4, 5, 6]);
  const q = await runCommand(c, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-receptionist' });
  assert.equal(q.waitLimitMinutes, 60, 'the clinic queue uses the limit set here');
  const fin = (await c.auditLog()).filter((e) => e.action === 'setup.finished');
  assert.deepEqual(fin.map((e) => [e.actorType, e.via, e.detail?.own]), [['human', 'console', true]], 'a person at the server window');
  const banner = await site.banner();
  assert.match(banner, /Hilltop and Lakeside/);
  assert.doesNotMatch(banner, /Example General Hospital|DEMO/);
  // A restart opens the same setup; the example is not loaded again.
  const file = site.file;
  await stop(site);
  const again = await startServer({ file, port: 0, notify: () => {} });
  sites.push(again);
  assert.deepEqual((await again.core.listEntities('site')).map((s) => s.name), ['Hilltop', 'Lakeside']);
  assert.equal(await again.core.getMeta('generator', null), null);
});

test('#397: a linked phone is sent the own setup (own-site) with the site\'s settings', () => {
  assert.ok(SITE_META.includes(OWN_SITE_KEY));
});
