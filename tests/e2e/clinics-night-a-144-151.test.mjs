// After-pilot lane A (panel night list, 28 Dec): the screens of #144 point 5 (a code booked into a clinic
// of another service: the person always picks "Book here anyway" or "Pick another clinic"), #144 "added
// on the day" and first arrival (Clinic day's measures), and #151 point 4 (a slip for the patient: code,
// service, clinic and booked time only; Print shows only the slip; nothing stored). Each screen at
// 360 x 640 and 390 x 844: axe finds nothing in the new part, targets 44 px, text 15 px or more, no
// sideways scroll. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday morning at the example hospital: clinics running
const SIZES = [[360, 640], [390, 844]];

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const at = async (width, height, role, screen) => {
  const p = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '' });
  await setRole(p.page, role);
  await p.page.goto(`${env.appUrl}#/clinics/${screen}`);
  return p;
};
// axe (WCAG 2.0/2.1 A and AA) on one part of the page, and in it: every target 44 px, every text 15 px;
// on the whole page: no sideways scroll.
async function checkPart(page, sel) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  const faults = await page.evaluate(async (s) => {
    const el = document.querySelector(s);
    if (!el) return [`${s}: not on the page`];
    const res = await window.axe.run(el, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    const out = res.violations.flatMap((v) => v.nodes.map((n) => `axe ${v.id} ${n.target.join(' ')}`));
    const shown = (n) => { const r = n.getBoundingClientRect(); const c = getComputedStyle(n); return r.width > 1 && r.height > 1 && c.display !== 'none' && c.visibility !== 'hidden'; };
    for (const n of el.querySelectorAll('*')) {
      if (!shown(n) || n.closest('.sr-only')) continue;
      if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`text "${n.textContent.trim().slice(0, 30)}" is ${getComputedStyle(n).fontSize}`);
    }
    for (const n of el.querySelectorAll('a[href], button, summary, input, select')) {
      if (!shown(n) || n.disabled) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) out.push(`target "${n.textContent.trim().slice(0, 30)}" is ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (over > 0) out.push(`the page scrolls sideways by ${over}px`);
    return out;
  }, sel);
  assert.deepEqual(faults, [], `${sel}: ${faults.join('; ')}`);
}
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

for (const [width, height] of SIZES) {
  test(`#144 point 5 at ${width}x${height}: a slot in another clinic asks first; "Pick another clinic" books nothing, "Book here anyway" books it with the pick`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'booking-clerk', 'referrals');
    await page.waitForSelector('[data-test="waiting"] > li');
    const row = page.locator('[data-test="waiting"] > li[data-state="waiting"]').first();
    const code = await row.getAttribute('data-code');
    const service = await row.getAttribute('data-service');
    await row.locator('[data-test="book-open"]').tap();
    await row.locator('[data-test="other-clinic"] > summary').tap();
    const slot = row.locator('[data-test="other-slot"]').first();
    await slot.waitFor();
    const sessionId = await slot.getAttribute('data-session');
    await checkPart(page, `[data-code="${code}"] [data-test="other-clinic"]`);
    const n = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'appointment.booked' })).length);
    await slot.tap();
    const ask = row.locator('[data-test="other-service"]');
    await ask.waitFor();
    assert.match(await ask.textContent(), /Another clinic's list.*was added to the .* list\. .* is in the .*Book here only if this clinic will see them\./s);
    assert.deepEqual(await page.evaluate(async () => (await window.ospeli.core.events({ type: 'appointment.booked' })).length), n, 'nothing booked before the pick');
    await checkPart(page, `[data-code="${code}"] [data-test="other-service"]`);
    // Pick another clinic: back to the choices, nothing booked.
    await ask.locator('[data-test="other-service-no"]').tap();
    await row.locator('[data-test="other-slot"]').first().waitFor();
    assert.equal(await row.locator('[data-test="other-service"]').count(), 0);
    // Book here anyway: booked, with the pick kept on the booking.
    await row.locator(`[data-test="other-slot"][data-session="${sessionId}"]`).tap();
    await ask.locator('[data-test="other-service-yes"]').tap();
    await page.waitForSelector(`[data-test="waiting"] [data-code="${code}"][data-state="booked"]`);
    const b = await page.evaluate(async (c) => (await window.ospeli.core.events({ type: 'appointment.booked' })).filter((e) => e.data.code === c).at(-1), code);
    assert.deepEqual([b.data.sessionId, b.data.serviceMismatch], [sessionId, 'on-purpose']);
    const ses = (await run(page, 'ospeli_slots_sessions', { sessionType: 'clinic', to: '2026-12-15', limit: 500 }, 'booking-clerk')).sessions.find((s) => s.id === sessionId);
    assert.notEqual(ses.service, service, 'a clinic of another service');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

for (const [width, height] of SIZES) {
  test(`#144 added on the day at ${width}x${height}: the missed rate and utilisation keep their figure and say how many were added on the day`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'outpatient-manager', 'summary');
    await page.waitForSelector('[data-kpi="slot-utilisation"] [data-test="added-on-day"]');
    const s = await run(page, 'ospeli_clinics_day_summary', {}, 'outpatient-manager');
    const k = Object.fromEntries(s.kpis.map((x) => [x.id, x]));
    const said = (id) => page.textContent(`[data-kpi="${id}"] [data-test="added-on-day"]`);
    assert.equal(await said('missed-appointment-rate'), `Of the ${k['missed-appointment-rate'].denominator} due, added on the day: ${k['missed-appointment-rate'].addedOnTheDay} (booked on the clinic's own day, walk-ins included).`);
    assert.equal(await said('slot-utilisation'), `Of the ${k['slot-utilisation'].numerator} used, added on the day: ${k['slot-utilisation'].addedOnTheDay} (booked on the clinic's own day, walk-ins included).`);
    assert.ok(k['slot-utilisation'].addedOnTheDay <= k['slot-utilisation'].numerator && k['missed-appointment-rate'].addedOnTheDay <= k['missed-appointment-rate'].denominator);
    await checkPart(page, '[data-kpi="missed-appointment-rate"]');
    await checkPart(page, '[data-kpi="slot-utilisation"]');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
