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
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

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

// Security read, 29 Dec: the pick is a person's. An agent's booking into a clinic of another service is
// queued without it; the card says so, and the person's Accept is the pick.
for (const [width, height] of SIZES) {
  test(`#144 point 5 at ${width}x${height}: an agent's booking in a clinic of another service says on the card that Accept books it there on purpose`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'booking-clerk', 'referrals');
    await page.waitForSelector('[data-test="waiting"] > li');
    const row = page.locator('[data-test="waiting"] > li[data-state="waiting"]').first();
    const code = await row.getAttribute('data-code');
    await row.locator('[data-test="book-open"]').tap();
    await row.locator('[data-test="other-clinic"] > summary').tap();
    const slot = row.locator('[data-test="other-slot"]').first();
    await slot.waitFor();
    const [sessionId, slotTime] = [await slot.getAttribute('data-session'), await slot.getAttribute('data-slot')];
    const wards = await page.evaluate(async () => (await window.ospeli.core.listEntities('ward')).map((w) => w.id));
    await run(page, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
    await run(page, 'ospeli_agents_add', { name: 'clinic-bot', role: 'booking-clerk', wards, days: 30 }, 'coo');
    const p = await page.evaluate(async (input) => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, 'ospeli_slots_book', input, { type: 'agent', role: 'booking-clerk', agent: 'clinic-bot' }, { reason: 'Free slot soon' });
    }, { sessionId, slotTime, code, slotType: 'new', bookedFrom: 'referral' });
    assert.equal(p.status, 'proposed');
    await page.reload();
    const item = page.locator(`[data-test="proposals"] .proposal-item[data-proposal="${p.proposal.id}"]`);
    await item.waitFor();
    assert.match(await item.textContent(), /in a clinic of another service: Accept books it there on purpose/);
    await checkPart(page, '[data-test="proposals"]');
    await item.locator('.proposal-yes').tap();
    // Decided: the proposal is accepted and the booking is in the record, with the pick the Accept made.
    await waitUntil(page, async (id) => !['pending', 'accepting'].includes((await window.ospeli.core.proposals()).find((x) => x.id === id)?.status), p.proposal.id);
    const decided = await page.evaluate(async (id) => (await window.ospeli.core.proposals()).find((x) => x.id === id), p.proposal.id);
    assert.equal(decided.status, 'accepted', decided.reason);
    const b = await page.evaluate(async (c) => (await window.ospeli.core.events({ type: 'appointment.booked' })).filter((e) => e.data.code === c).at(-1), code);
    assert.deepEqual([b.data.sessionId, b.data.serviceMismatch, b.actorRole], [sessionId, 'on-purpose', 'booking-clerk']);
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

// A clinic today at 08:00 whose first patient came at 08:30 and was called at 08:35: a late start with nobody waiting at the start.
const LATE_NOBODY = (() => {
  const t = (hhmm) => new Date(Date.parse(`2026-11-10T${hhmm}:00.000Z`) + 240 * 60e3).toISOString(); // the example site is UTC-4
  const ev = (type, subject, at, data = null, actorRole = 'booking-clerk') => ({ type, subject, actorRole, at, data });
  return [
    ev('session.planned', 'ses-90001', '2026-11-01T12:00:00.000Z', { sessionType: 'clinic', service: 'eye', placeId: 'dept-outpatients', date: '2026-11-10', start: '08:00', minutes: 40, slotMinutes: 20, slotTypes: ['new'], runByRole: 'clinic-nurse', released: true }, 'outpatient-manager'),
    ev('code.opened', 'pc-90001', '2026-11-02T12:00:00.000Z', { kind: 'outpatient-referral', service: 'eye', source: 'referral', placeId: 'dept-outpatients' }),
    ev('appointment.booked', 'apt-90001', '2026-11-03T12:00:00.000Z', { sessionId: 'ses-90001', sessionType: 'clinic', slotTime: '08:00', code: 'pc-90001', slotType: 'new', bookedFrom: 'referral' }),
    ev('appointment.arrived', 'apt-90001', t('08:30'), null, 'clinic-receptionist'),
    ev('appointment.called', 'apt-90001', t('08:35'), null, 'clinic-nurse'),
  ];
})();

for (const [width, height] of SIZES) {
  test(`#144 first arrival at ${width}x${height}: Clinic measures say how many late starts had nobody waiting at the start`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'outpatient-manager', 'summary');
    await page.waitForSelector('[data-test="site-measures"]');
    await page.evaluate((E) => window.ospeli.core.appendEvents(E, 'system', 'a late clinic with nobody here at the start'), LATE_NOBODY);
    await page.reload();
    await page.waitForSelector('[data-test="site-measures"] [data-measure="late"]');
    const s = await run(page, 'ospeli_clinics_day_summary', {}, 'outpatient-manager');
    const cols = [...s.siteMeasures.sites, ...(s.siteMeasures.both ? [{ id: 'both', ...s.siteMeasures.both }] : [])];
    assert.ok(cols.some((c) => c.lateStartsNobodyHere >= 1), 'the added clinic is counted');
    for (const c of cols) {
      const sub = page.locator(`[data-test="site-measures"] [data-site="${c.id}"] [data-measure="late"] [data-test="sm-sub"]`);
      if (c.lateStarts) assert.equal(await sub.textContent(), `${c.lateStartsNobodyHere} with nobody waiting at the start.`);
      else assert.equal(await sub.count(), 0);
    }
    await checkPart(page, '[data-test="site-measures"] .cl-sm-grid');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

for (const [width, height] of SIZES) {
  test(`#151 point 4 at ${width}x${height}: the desk's slip for a waiting patient shows the number large, the clinic and booked time only (no place, no site); Print prints only the slip; Copy; nothing stored`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'clinic-receptionist', 'queue');
    await page.waitForSelector('.cl-rows > li [data-test="slip"]');
    const kept = () => page.evaluate(async () => ({ events: (await window.ospeli.core.events()).length, audit: (await window.ospeli.core.auditLog()).length,
      local: JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])) }));
    assert.deepEqual([...new Set(await page.locator('.cl-rows > li:has([data-test="slip"])').evaluateAll((li) => li.map((x) => x.dataset.state)))], ['arrived'], 'offered while the patient is at the desk, waiting');
    const before = await kept();
    const id = await page.locator('.cl-rows > li:has([data-test="slip"])').first().getAttribute('data-appointment');
    const row = page.locator(`.cl-rows > li[data-appointment="${id}"]`); // pinned by id: a redraw can reorder the list
    let q = await run(page, 'ospeli_clinics_queue', {}, 'clinic-receptionist');
    for (const c of q.clinics) {
      if (q.patients.some((x) => x.appointmentId === id)) break;
      q = await run(page, 'ospeli_clinics_queue', { sessionId: c.sessionId }, 'clinic-receptionist');
    }
    const p = q.patients.find((x) => x.appointmentId === id);
    assert.ok(p, 'the row\'s patient is on the queue read');
    await row.locator('[data-test="slip"] > summary').tap();
    const card = row.locator('[data-test="slip-card"]');
    await card.waitFor();
    const lines = await card.locator('p').allTextContents();
    // Security read, 29 Dec: the clinic's name, never its place or site (panel record item 4).
    assert.deepEqual(lines, ['Patient number', p.label.replace(/^Patient /, ''), q.clinic.serviceWord, p.slotTime ? `Booked for ${p.slotTime}` : 'Walk-in']);
    for (const where of [q.clinic.siteName, q.clinic.name.slice(q.clinic.serviceWord.length + 2)].filter(Boolean)) assert.ok(!(await card.textContent()).includes(where), `not on the slip: ${where}`);
    assert.ok(parseFloat(await card.locator('.cl-slip-code').evaluate((e) => getComputedStyle(e).fontSize)) >= 48, 'the number at 48 px or more');
    assert.doesNotMatch(await card.textContent(), /apt-|pc-|ses-|arrived|waiting/i, 'no id, step or wait on the slip');
    await checkPart(page, `[data-appointment="${id}"] [data-test="slip"]`);
    // Print: only the slip is on the paper; after the print the page is as it was.
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
    await row.locator('[data-test="slip-print"]').tap();
    assert.equal(await page.evaluate(() => window.__printed), 1);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.print-slip-root [data-test="slip-card"]').isVisible(), true, 'the slip is printed');
    const others = await page.evaluate(() => [...document.body.children].filter((x) => !x.classList.contains('print-slip-root') && getComputedStyle(x).display !== 'none' && x.tagName !== 'SCRIPT').map((x) => `${x.tagName}.${x.className}`));
    assert.deepEqual(others, [], 'nothing else is printed');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({ media: 'screen' });
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('print-slip') || !!document.querySelector('.print-slip-root')), false);
    // Copy: the same three things as text.
    await page.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } }); });
    await row.locator('[data-test="slip-copy"]').tap();
    await page.waitForFunction(() => window.__copied.length === 1);
    assert.equal(await page.evaluate(() => window.__copied[0]), [p.label, q.clinic.serviceWord, lines[3]].join('\n'));
    assert.deepEqual(await kept(), before, 'nothing stored: no event, no audit entry, nothing kept on the phone');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
