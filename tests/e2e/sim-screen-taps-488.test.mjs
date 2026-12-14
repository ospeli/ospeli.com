// #488 fix item 5: the simulator tapped commands, not screens. Here one made-up morning is tapped on the
// desk's own screen at 390x844 on touch, after the own set-up with its defaults: six walk-ins added with
// "Add a patient here now", five called in with Call in, one taken off with "Yes, left before being
// seen". Clinic day must then say what happened: 5 seen, 1 left, and the median wait worked out by the
// simulator's own rule (stream.mjs happenedOf) from the same minutes. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';
import { happenedOf } from '../../tools/sim-clinic/stream.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const DAY = '2026-11-10'; // a Tuesday; the phone is set to UTC, as in desk-did-not-come-sim
const iso = (hhmm) => `${DAY}T${hhmm}:00Z`;
const min = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
// The morning: arrive, and called in or left (site clock).
const MORNING = [
  { n: 1, arrive: '08:02', called: '08:10' },
  { n: 2, arrive: '08:04', called: '08:20' },
  { n: 3, arrive: '08:06', called: '08:31' },
  { n: 4, arrive: '08:09', left: '08:30' },
  { n: 5, arrive: '08:12', called: '08:40' },
  { n: 6, arrive: '08:15', called: '08:47' },
];
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });

test('#488 item 5 at 390x844: a morning tapped on the desk screen; Clinic day says what happened', { timeout: 300000 }, async () => {
  const { page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: iso('07:50'), example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);

  const codes = () => page.locator('#main .cl-row[data-code]').evaluateAll((rs) => rs.map((r) => r.dataset.code));
  const tap = async (loc) => { await read(page); await loc.first().tap(); };
  const at = async (hhmm) => { await page.clock.setSystemTime(new Date(iso(hhmm))); await read(page); };
  // Every tap of the morning in time order.
  const taps = MORNING.flatMap((p) => [{ t: p.arrive, p, what: 'arrived' }, p.called ? { t: p.called, p, what: 'called' } : { t: p.left, p, what: 'left' }])
    .sort((a, b) => min(a.t) - min(b.t));
  const code = new Map();
  for (const { t, p, what } of taps) {
    await at(t);
    if (what === 'arrived') {
      const before = new Set(await codes());
      await tap(page.locator('#main [data-test="add-here"]'));
      await tap(page.locator('#main [data-test="add-clinic"][data-service="general-medicine"]'));
      await tap(page.locator('#main [data-test="add-walk-in"]'));
      let fresh = [];
      for (let i = 0; i < 50 && !fresh.length; i++) { fresh = (await codes()).filter((c) => !before.has(c)); if (!fresh.length) await page.waitForTimeout(200); }
      assert.equal(fresh.length, 1, `P${p.n} ${t}: one new row`);
      code.set(p.n, fresh[0]);
    } else {
      const row = page.locator(`#main .cl-row[data-code="${code.get(p.n)}"]`);
      if (what === 'called') await tap(row.locator('[data-test="main-action"]'));
      else {
        await tap(row.locator('[data-test="left"] > summary'));
        await tap(row.getByRole('button', { name: 'Yes, left before being seen' }));
      }
      const want = what === 'called' ? 'called' : 'cancelled';
      await page.waitForFunction(([c, s]) => document.querySelector(`#main .cl-row[data-code="${c}"]`)?.dataset.state === s || !document.querySelector(`#main .cl-row[data-code="${c}"]`), [code.get(p.n), want], { timeout: 10000 });
    }
  }

  // What happened, by the simulator's own rule, from the same minutes.
  const stream = MORNING.map((p) => ({ n: p.n, kind: 'walk-in', outcome: p.called ? 'seen' : 'left', arrive: min(p.arrive), called: p.called ? min(p.called) : null, left: p.left ? min(p.left) : null }));
  const happened = happenedOf(stream);
  assert.deepEqual([happened.seen, happened.left, happened.medianWaitMin], [5, 1, 25]);

  await at('09:00');
  await page.evaluate(() => { location.hash = '#/clinics/summary'; });
  await page.waitForSelector('#main [data-measure="wait"]', { timeout: 30000 });
  const cols = await page.locator('#main .cl-sm-col').evaluateAll((cs) => cs.map((c) => ({
    site: c.dataset.site,
    wait: c.querySelector('[data-measure="wait"] dd')?.textContent,
    sub: c.querySelector('[data-measure="wait"] [data-test="sm-sub"]')?.textContent || '',
    text: c.textContent,
  })));
  const mine = cols.find((c) => /Median of 5 patients called in\./.test(c.sub));
  assert.ok(mine, `a column with the 5 seen: ${JSON.stringify(cols)}`);
  assert.match(mine.wait, /^25 min/, `the median wait as happened: ${mine.wait}`);
  // The day's left-before-being-seen count, as tapped.
  const left = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'appointment.cancelled' })).filter((e) => e.data?.by === 'patient').length);
  assert.equal(left, happened.left);
  assert.deepEqual(errors, []);
});
