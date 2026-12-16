// pilot-1 gate (docs/decisions/2026-12-15-panel-first-real-test.md, item 2): "no entries lost when the
// network drops". At 390x844, on Example Polyclinic, the clinic receptionist and the clinic nurse record
// arrivals, call-ins and finishes; the network drops in the middle of the clinic; they keep recording;
// the page is reloaded with no network; they record more; the network comes back. Checked:
// 1. Two phones linked to the site server (the desk phone and the nurse phone): every tap made with no
//    network waits in the phone's outbox (counted on the status line, still shown on its row with the
//    time of the tap after the reload), reaches the site exactly once when the network is back, timed at
//    the tap and marked offline "tapped"; the outbox settles at 0 on both phones; and what one phone
//    recorded offline reaches the other phone's copy and screen (taps are pooled by the site server).
// 2. Two phones on their own (no site server, option B): the reload with no network opens the app from
//    the phone's own copy, and every tap made before, during and after it is kept once, at its time.
// Synthetic data only: the made-up Example Polyclinic, patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, waitUntil } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { runCommand } = await import('../../web/app/core/commands.js');
const { ROLES } = await import('../../web/app/core/model.js');
const { chromium } = createRequire(import.meta.url)('playwright');

const MIN = 60e3;
const START = Date.parse('2026-11-11T14:00:00.000Z'); // a Wednesday, 10:00 at the example sites (UTC-4), mid-morning clinic
const ZONE = 'Etc/GMT+4';
const ROLE = { desk: ROLES.findIndex((r) => r.id === 'clinic-receptionist') + 1, nurse: ROLES.findIndex((r) => r.id === 'clinic-nurse') + 1 };
const TYPE = { arrived: 'appointment.arrived', called: 'appointment.called', finished: 'appointment.finished' };
const WORD = { arrived: 'Arrived', called: 'Called in', finished: 'Finished' };
const NET = /net::|Failed to (load resource|fetch)|ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_CONNECTION_REFUSED/;
const siteHHMM = (ms) => new Date(ms - 4 * 60 * MIN).toISOString().slice(11, 16); // the example sites' clock
const near = (said, at) => [at - MIN, at, at + MIN].map(siteHHMM).includes(said);

const dir = mkdtempSync(join(tmpdir(), 'ospeli-offline-gate-'));
let browser; let env;
before(async () => { browser = await chromium.launch(); env = await startApp(); });
after(async () => { await browser.close(); await env.close(); rmSync(dir, { recursive: true, force: true }); });

function watch(page, errors) {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !NET.test(m.text())) errors.push(m.text()); });
}
// Open the clinic queue on clinic `s` (chosen on the chip when the phone shows another).
async function onClinic(page, s) {
  await page.evaluate(() => { if (!/^#\/clinics\/queue/.test(location.hash)) location.hash = '#/clinics/queue'; });
  await page.waitForSelector('.cl [data-test="clinic"]', { timeout: 60000 });
  if ((await page.getAttribute('.cl [data-test="clinic"]', 'data-session')) !== s) {
    await page.locator(`.cl-pick button[data-session="${s}"]`).tap();
    await page.waitForFunction((x) => document.querySelector('.cl [data-test="clinic"]')?.dataset.session === x, s, { timeout: 15000 });
  }
}
// One tap of a row's step button; answers the time of the tap by the phone's clock.
async function tapStep(page, id, step) {
  const btn = page.locator(`.cl li[data-appointment="${id}"] [data-step="${step}"]:not([disabled])`).first();
  await btn.waitFor({ timeout: 20000 });
  await page.waitForTimeout(TAP_GUARD_MS + 100);
  const at = await page.evaluate(() => Date.now());
  await btn.tap();
  return at;
}
const waitingIs = (page, n) => page.waitForFunction((k) => document.querySelector('[data-test="site-status"]')?.dataset.waiting === String(k), n, { timeout: 15000 });

// ---- 1. two phones linked to the site server ----
test('pilot-1 gate at 390x844, two linked phones: desk and nurse taps made with no network (and across a reload with none) reach the site once each at their tap times, and each phone sees the other\'s', { timeout: 420000 }, async () => {
  const base = Date.now();
  const t = { jump: 0 };
  const clock = () => new Date(START + (Date.now() - base) + t.jump);
  const site = await startServer({ file: join(dir, 'site.db'), port: 0, end: new Date(START - 60 * MIN).toISOString(), example: 'polyclinic', clock, consoleMode: 'none', notify: () => {} });
  const phones = {};
  try {
    // The clinic running now (patients waiting and one in with the clinician) with the most still to come.
    const asDesk = { type: 'human', role: 'clinic-receptionist', via: 'console' };
    const today = (await runCommand(site.core, 'ospeli_clinics_queue', {}, asDesk)).clinics;
    let best = null;
    for (const c of today) {
      const q = await runCommand(site.core, 'ospeli_clinics_queue', { sessionId: c.sessionId, limit: 300 }, asDesk);
      if (q.clinic?.date !== q.date) continue;
      const by = (s) => q.patients.filter((p) => p.state === s).map((p) => p.appointmentId);
      const x = { s: c.sessionId, booked: by('booked'), arrived: by('arrived'), called: by('called') };
      if (x.arrived.length >= 2 && x.called.length >= 1 && (!best || x.booked.length > best.booked.length)) best = x;
    }
    assert.ok(best && best.booked.length >= 6 && best.arrived.length >= 2 && best.called.length >= 1, `a clinic running now with 6 to come, 2 waiting and 1 in: ${JSON.stringify(best)}`);
    const S = best.s;
    const [b1, b2, b3, b4, b5, b6] = best.booked;
    const [a1, a2] = best.arrived;
    const [c1] = best.called;

    async function linkPhone(key, label, role) {
      await site.consoleLine('add device');
      await site.consoleLine(label);
      const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(role)))[1];
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, timezoneId: ZONE });
      await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
      const page = await context.newPage();
      await page.clock.install({ time: clock() });
      const errors = [];
      watch(page, errors);
      await page.goto(`${site.url}/app/`);
      await page.waitForSelector('html[data-ready="connect"]');
      await page.fill('[data-test="connect-code"]', code);
      await page.locator('[data-test="connect-btn"]').tap();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
      await onClinic(page, S);
      phones[key] = { context, page, errors, taps: [] };
      return phones[key];
    }
    const desk = await linkPhone('desk', 'front desk phone', ROLE.desk);
    const nurse = await linkPhone('nurse', 'nurse phone', ROLE.nurse);
    // Every phone's clock and the site's move on together (timers on the phones run too).
    const later = async (minutes) => {
      t.jump += minutes * MIN;
      for (const p of Object.values(phones)) await p.page.clock.fastForward(minutes * MIN);
    };
    const atSite = async (type, id) => (await site.core.events({ type })).filter((e) => e.subject === id);
    const untilAtSite = async (type, id) => {
      for (let i = 0; i < 150 && !(await atSite(type, id)).length; i += 1) await new Promise((r) => setTimeout(r, 100));
      return atSite(type, id);
    };

    // Online: the desk marks three arrivals, the nurse calls one patient in.
    for (const id of [b1, b2, b3]) {
      await tapStep(desk.page, id, 'arrived');
      assert.equal((await untilAtSite(TYPE.arrived, id)).length, 1, `the arrival of ${id} reached the site`);
      await later(1);
    }
    await tapStep(nurse.page, a1, 'called');
    assert.equal((await untilAtSite(TYPE.called, a1)).length, 1, 'the online call-in reached the site');
    // The nurse phone has the desk's three arrivals before the network drops.
    await nurse.page.waitForFunction((ids) => ids.every((x) => document.querySelector(`.cl li[data-appointment="${x}"]`)?.dataset.state === 'arrived'), [b1, b2, b3], { timeout: 30000 });
    const from = (await site.core.events()).reduce((m, e) => Math.max(m, e.seq), 0);

    // The network drops in the middle of the clinic, on both phones.
    for (const p of [desk, nurse]) {
      await p.context.setOffline(true);
      await p.page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
    }
    const offTap = async (p, id, step) => {
      const at = await tapStep(p.page, id, step);
      p.taps.push({ id, step, at });
      await waitingIs(p.page, p.taps.length);
      await p.page.waitForFunction((x) => document.querySelector(`.cl li[data-appointment="${x}"] [data-test="queued"]`), id, { timeout: 15000 });
      await later(2);
    };
    const offWalkIn = async (p) => {
      if (!(await p.page.$('.cl [data-test="add-panel"]'))) await p.page.locator('.cl [data-test="add-here"]').tap();
      await p.page.locator(`.cl [data-test="add-clinic"][data-session="${S}"]`).tap();
      await p.page.waitForFunction(() => document.querySelector('.cl [data-test="add-booked"], .cl [data-test="add-no-slots"]'), null, { timeout: 15000 });
      await p.page.waitForTimeout(TAP_GUARD_MS + 100);
      const at = await p.page.evaluate(() => Date.now());
      await p.page.locator('.cl [data-test="add-walk-in"]').tap();
      p.taps.push({ walkIn: true, at });
      await waitingIs(p.page, p.taps.length);
      await p.page.waitForFunction(() => !document.querySelector('.cl [data-test="add-panel"]'), null, { timeout: 15000 });
      await later(2);
    };
    await offTap(desk, b4, 'arrived');
    await offTap(nurse, c1, 'finished');
    await offTap(desk, b5, 'arrived');
    await offTap(nurse, a1, 'finished');
    await offWalkIn(desk);
    await offTap(nurse, a2, 'called');
    await offTap(desk, b1, 'called'); // the desk calls in too (#393)
    for (const [k, n] of [['desk', 4], ['nurse', 3]]) assert.match(await phones[k].page.textContent('[data-test="site-status"]'), new RegExp(`Waiting to send: ${n}\\.`), `${k} phone's status line`);
    assert.equal((await site.core.events()).filter((e) => e.seq > from).length, 0, 'nothing reached the site with no network');

    // Each phone's page is reloaded with no network: everything kept is still there, with its time.
    for (const [k, p] of Object.entries(phones)) {
      await p.page.reload();
      await p.page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await p.page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
      const drift = Math.abs(await p.page.evaluate(() => Date.now()) - clock().getTime());
      assert.ok(drift < 10e3, `${k} phone's clock still runs with the site's after the reload (${drift} ms apart)`);
      await onClinic(p.page, S);
      await waitingIs(p.page, p.taps.length);
      for (const x of p.taps.filter((y) => y.id)) {
        await p.page.waitForFunction((id) => document.querySelector(`.cl li[data-appointment="${id}"] [data-test="queued"]`), x.id, { timeout: 15000 });
        const said = await p.page.textContent(`.cl li[data-appointment="${x.id}"] [data-test="queued"]`);
        const m = new RegExp(`^${WORD[x.step]} (\\d\\d:\\d\\d), waiting to send`).exec(said.trim());
        assert.ok(m && near(m[1], x.at), `${k} phone after the reload, ${x.id}: "${said}" (tapped ${siteHHMM(x.at)})`);
      }
      for (const x of p.taps.filter((y) => y.walkIn)) {
        const kept = await p.page.textContent('.cl [data-test="add-kept"]');
        const m = /walk-in at (\d\d:\d\d)/.exec(kept);
        assert.ok(m && near(m[1], x.at), `the walk-in kept after the reload: "${kept}" (tapped ${siteHHMM(x.at)})`);
      }
    }

    // Still no network: more taps after the reload.
    await offTap(desk, b6, 'arrived');
    await offTap(nurse, b3, 'called');
    await offTap(desk, b2, 'called');
    assert.equal((await site.core.events()).filter((e) => e.seq > from).length, 0, 'still nothing at the site');

    // The network comes back.
    await later(5);
    for (const p of [desk, nurse]) await p.context.setOffline(false);
    for (const p of [desk, nurse]) {
      await p.page.waitForFunction(() => document.documentElement.dataset.site === 'connected' && document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 45000 });
    }
    await desk.page.waitForTimeout(6000); // a few more syncs send nothing again
    for (const p of [desk, nurse]) {
      assert.equal(await p.page.locator('[data-test="site-status"]').getAttribute('data-waiting'), '0', 'the outbox settled at 0');
      assert.equal(await p.page.locator('[data-test="site-status"]').isHidden(), true, 'nothing waiting: the line goes');
    }

    // The site holds every tap exactly once, timed at the tap, marked as made with no network.
    const since = async (type) => (await site.core.events({ type })).filter((e) => e.seq > from);
    const all = [...desk.taps, ...nurse.taps];
    const walk = desk.taps.find((x) => x.walkIn);
    const booked = await since('appointment.booked');
    assert.equal(booked.length, 1, 'one new booking: the walk-in');
    assert.equal(booked[0].data.bookedFrom, 'walk-in');
    walk.id = booked[0].subject; walk.step = 'arrived';
    for (const [step, type] of Object.entries(TYPE)) {
      const got = await since(type);
      const want = all.filter((x) => x.step === step);
      assert.equal(got.length, want.length, `exactly ${want.length} ${type} since the network dropped (got ${got.map((e) => e.subject)})`);
      for (const x of want) {
        const e = got.filter((y) => y.subject === x.id);
        assert.equal(e.length, 1, `${type} for ${x.id} once`);
        assert.ok(Math.abs(Date.parse(e[0].at) - x.at) < 10e3, `${type} for ${x.id} timed at its tap (${e[0].at} vs ${new Date(x.at).toISOString()})`);
        assert.equal(e[0].offline, 'tapped', `${type} for ${x.id} marked as made with no network`);
      }
    }
    // Each phone's copy holds the other phone's offline taps, once each, at the site's times.
    const siteTimes = {};
    for (const x of all) siteTimes[`${x.step}|${x.id}`] = (await since(TYPE[x.step])).find((e) => e.subject === x.id).at;
    for (const [k, p, other] of [['desk', desk, nurse], ['nurse', nurse, desk]]) {
      const want = other.taps.map((x) => ({ type: TYPE[x.step], id: x.id, at: siteTimes[`${x.step}|${x.id}`] }));
      await waitUntil(p.page, async (w) => {
        const core = window.ospeli.core;
        for (const x of w) if ((await core.events({ type: x.type })).filter((e) => e.subject === x.id && e.at === x.at).length !== 1) return false;
        return true;
      }, want, { timeout: 30000 });
    }
    // On the nurse's screen: the desk's offline arrivals and call-ins, the walk-in included.
    await onClinic(nurse.page, S);
    const states = { [b4]: 'arrived', [b5]: 'arrived', [b6]: 'arrived', [walk.id]: 'arrived', [b1]: 'called', [b2]: 'called', [a2]: 'called', [b3]: 'called' };
    await nurse.page.waitForFunction((w) => Object.entries(w).every(([id, s]) => document.querySelector(`.cl li[data-appointment="${id}"]`)?.dataset.state === s), states, { timeout: 30000 })
      .catch(async () => assert.fail(`the nurse phone's queue: ${JSON.stringify(await nurse.page.$$eval('.cl li[data-appointment]', (ls) => ls.map((l) => `${l.dataset.appointment}:${l.dataset.state}`)))}`));
    assert.ok(await nurse.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    for (const [k, p] of Object.entries(phones)) assert.deepEqual(p.errors, [], `${k} phone: no page errors`);
  } finally {
    for (const p of Object.values(phones)) await p.context.close().catch(() => {});
    await site.close();
  }
});

// ---- 2. phones on their own (no site server) ----
test('pilot-1 gate at 390x844, phones on their own: the desk\'s and the nurse\'s taps before, during and after a reload with no network are all kept once, at their times', { timeout: 300000 }, async () => {
  async function ownPhone(role) {
    const p = await openPage(env, { width: 390, height: 844, touch: true, clock: new Date(START).toISOString(), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: ZONE });
    await p.page.evaluate(async (r) => { await window.ospeli.core.setMeta('role', r); }, role);
    await p.page.reload();
    await p.page.waitForSelector('html[data-ready="true"]');
    // The app's own copy is in place (as on a phone opened once before).
    await p.page.evaluate(() => navigator.serviceWorker.ready);
    for (let i = 0; i < 5 && !(await p.page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i += 1) {
      await p.page.reload();
      await p.page.waitForSelector('html[data-ready="true"]');
    }
    assert.ok(await p.page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the app\'s own copy is in charge');
    // The clinic running now (patients waiting and one in) with the most still to come, as on the linked phones.
    const best = await p.page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const core = window.ospeli.core;
      const who = { type: 'human', role: 'clinic-receptionist' };
      let top = null;
      for (const c of (await runCommand(core, 'ospeli_clinics_queue', {}, who)).clinics) {
        const q = await runCommand(core, 'ospeli_clinics_queue', { sessionId: c.sessionId, limit: 300 }, who);
        if (q.clinic?.date !== q.date) continue;
        const n = (st) => q.patients.filter((x) => x.state === st).length;
        const x = { s: c.sessionId, booked: n('booked'), arrived: n('arrived'), called: n('called') };
        if (x.arrived >= 2 && x.called >= 1 && (!top || x.booked > top.booked)) top = x;
      }
      return top;
    });
    assert.ok(best && best.booked >= 2, `a clinic running now with 2 to come, 2 waiting and 1 in: ${JSON.stringify(best)}`);
    await onClinic(p.page, best.s);
    return { ...p, taps: [], s: best.s };
  }
  const phones = { desk: await ownPhone('clinic-receptionist'), nurse: await ownPhone('clinic-nurse') };
  try {
    // A tap of the first row offering `step`; kept with the time of the tap.
    const tap = async (p, step) => {
      const used = p.taps.map((x) => x.id);
      const id = await waitUntil(p.page, ([s, u]) => [...document.querySelectorAll(`.cl li[data-appointment] [data-step="${s}"]:not([disabled])`)].map((b) => b.closest('li').dataset.appointment).find((x) => !u.includes(x)) || null, [step, used], { timeout: 20000 });
      const at = await tapStep(p.page, id, step);
      p.taps.push({ id, step, at });
      await p.page.waitForFunction(([x, s]) => document.querySelector(`.cl li[data-appointment="${x}"]`)?.dataset.state === s, [id, step], { timeout: 15000 });
      for (const q of Object.values(phones)) await q.page.clock.fastForward(2 * MIN);
    };
    // With network.
    await tap(phones.desk, 'arrived');
    await tap(phones.nurse, 'called');
    // No network: more taps, a reload, more taps.
    for (const p of Object.values(phones)) await p.context.setOffline(true);
    await tap(phones.desk, 'arrived');
    await tap(phones.nurse, 'finished');
    for (const p of Object.values(phones)) {
      await p.page.reload();
      await p.page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await onClinic(p.page, p.s);
      for (const x of p.taps) assert.equal(await p.page.getAttribute(`.cl li[data-appointment="${x.id}"]`, 'data-state'), x.step, `${x.id} still ${x.step} after the reload with no network`);
    }
    await tap(phones.desk, 'called'); // the desk calls in too (#393)
    await tap(phones.nurse, 'called');
    // The network comes back: each phone's own record holds every tap once, at its time.
    for (const p of Object.values(phones)) await p.context.setOffline(false);
    for (const [k, p] of Object.entries(phones)) {
      const got = await p.page.evaluate(async (taps) => {
        const core = window.ospeli.core;
        const out = [];
        for (const x of taps) out.push((await core.events({ type: x.type })).filter((e) => e.subject === x.id).map((e) => Date.parse(e.at)));
        return out;
      }, p.taps.map((x) => ({ id: x.id, type: TYPE[x.step] })));
      p.taps.forEach((x, i) => {
        assert.equal(got[i].length, 1, `${k} phone: ${TYPE[x.step]} for ${x.id} once`);
        assert.ok(Math.abs(got[i][0] - x.at) < 10e3, `${k} phone: ${TYPE[x.step]} for ${x.id} at its tap`);
      });
      assert.equal(p.taps.length, 3, `${k} phone made three taps`);
      assert.deepEqual(p.errors.filter((e) => !NET.test(e)), [], `${k} phone: no page errors`);
    }
  } finally {
    for (const p of Object.values(phones)) await p.context.close().catch(() => {});
  }
});
