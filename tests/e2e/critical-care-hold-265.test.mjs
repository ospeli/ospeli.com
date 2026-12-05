// Critical care slice 3 (ospeli/ospeli#265): admissions expected. The charge nurse's task on Update
// unit, end to end on a touch phone: a referral is accepted and on the way, the nurse holds an empty bed
// for it with when it is expected, the bed shows "Held" and is not counted as free, Undo takes the hold
// back, a release (with a reason) is undone, and the held bed is given when the patient arrives. The
// measure "bed held to admitted" equals a recount made here from the stored event log, not with the
// module's code. At 390 px the task is done with no network and survives a reload with no network.
// Targets 44 px, text 15 px, no sideways scroll. Fixed clock; fictional data only (Example General Hospital).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const HOUR = 3600e3; const DAY = 864e5;
async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  if (screen !== 'planned' && await page.evaluate((s) => location.hash === `#/critical-care/${s}`, screen)) await go(page, role, 'planned');
  await page.evaluate((s) => { const x = document.querySelector('.mod-critical-care'); if (x) x.dataset.stale = 'true'; location.hash = `#/critical-care/${s}`; }, screen);
  await waitUntil(page, ([r, s]) => { const x = document.querySelector('.mod-critical-care'); return !!(x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0); }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  await l.tap();
  await waitUntil(page, (was) => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const board = (page) => cmd(page, 'ospeli_critcare_board', {}, 'bed-manager');
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-critical-care button, .mod-critical-care a, .mod-critical-care summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-critical-care *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
});
async function offlineReady(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); }
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller), null);
}

// Recount from the stored log, written from the tile's definition: undone steps left out; each admission
// in the last 30 days into the bed held for that patient is timed from the hold; a hold that ended
// another way in the period (released, the referral ended, admitted elsewhere) is counted unused.
function recount(log, nowIso) {
  const now = Date.parse(nowIso); const since = now - 30 * DAY; const until = now + 1;
  const undone = new Set(log.filter((e) => e.type === 'critcare.undone').map((e) => e.data?.seq));
  const held = new Map(); const waits = []; let unused = 0;
  const inP = (iso) => Date.parse(iso) >= since && Date.parse(iso) < until;
  for (const e of [...log].sort((a, b) => a.seq - b.seq)) {
    if (undone.has(e.seq) || Date.parse(e.at) >= until) continue;
    if (e.type === 'critcare.bed-held' && !held.has(e.subject)) held.set(e.subject, e);
    else if (held.has(e.subject) && ['critcare.admitted', 'critcare.hold-released', 'critcare.referral-ended', 'code.closed'].includes(e.type)) {
      const h = held.get(e.subject); held.delete(e.subject);
      if (e.type === 'critcare.admitted' && e.data?.bedId === h.data.bedId) { if (inP(e.at)) waits.push((Date.parse(e.at) - Date.parse(h.at)) / HOUR); } else if (inP(e.at)) unused += 1;
    }
  }
  const s = [...waits].sort((a, b) => a - b); const m = s.length >> 1;
  const med = s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null;
  return { value: med == null ? 'None yet' : `${med.toFixed(1)} h`, more: `${waits.length} admissions into a held bed. Holds ended unused: ${unused}. Held now: ${held.size}.` };
}
async function tileMatchesTheLog(page, where) {
  const { log, nowIso } = await page.evaluate(async () => ({ log: await window.ospeli.core.events(), nowIso: window.ospeli.core.now() }));
  const shown = await page.evaluate(() => { const li = document.querySelector('.mod-critical-care [data-kpi="cc-hold"]'); return li && { value: li.querySelector('.cc-kpi-value').textContent, more: li.querySelector(':scope > p.meta').textContent }; });
  assert.deepEqual(shown, recount(log, nowIso), `${where}: the measure on Update unit equals the recount from the event log`);
}
const counts = (page) => page.locator('[data-test="counts-line"]').textContent();

for (const width of [360, 390]) {
  test(`the charge nurse at ${width} px${width === 390 ? ', offline' : ''}: holds a bed for an admission expected, Undo, release, Undo, then gives the held bed; the measure matches the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width === 390 ? 844 : 740, clock: CLOCK, touch: true });
    await go(page, 'cc-nic', 'unit');
    if (width === 390) await offlineReady(page);
    // A patient accepted from theatres, on the way (the team's decision; recorded as a referral).
    const { code } = await cmd(page, 'ospeli_codes_open', { kind: 'critical-care-stay', service: 'theatres', source: 'referral' }, 'cc-nic');
    let b = await board(page);
    const bed = b.beds.find((x) => !x.closed && !x.code && !x.heldFor && x.staffed);
    assert.ok(bed, 'a free staffed bed in the example');
    const freeBefore = b.counts.staffedFree;
    if (width === 390) await context.setOffline(true);
    await go(page, 'cc-nic', 'stepdown'); await go(page, 'cc-nic', 'unit');
    await tileMatchesTheLog(page, 'before');
    const row = `[data-test="referrals"] [data-code="${code}"]`;
    // Hold: pick the bed and when. Nothing is picked in advance.
    await tap(page, `${row} [data-test="hold-open"]`);
    assert.equal(await page.locator(`${row} [data-test="save-hold"]`).isDisabled(), true, 'nothing picked in advance');
    await tap(page, `${row} [data-test="hold-form"] [data-test="pick-${bed.id}"]`);
    await tap(page, `${row} [data-test="hold-form"] [data-test="pick-60"]`);
    assert.deepEqual(await phoneProblems(page), []);
    await tap(page, `${row} [data-test="save-hold"]`);
    assert.match(await page.locator(`${row} [data-test="held"]`).textContent(), new RegExp(`${bed.word} held · expected by \\d\\d:\\d\\d`));
    assert.match(await page.locator(`[data-bed="${bed.id}"] .cc-state`).textContent(), /^Held for P/);
    assert.equal(await page.locator(`[data-bed="${bed.id}"] [data-test="close-open"]`).count(), 0, 'a held bed is not closed from its card');
    assert.match(await counts(page), new RegExp(`Free and staffed ${freeBefore - 1} · Held for an admission expected 1`));
    await tileMatchesTheLog(page, 'held');
    // Undo the hold: free again; both steps stay in the record.
    assert.match(await page.locator(`${row} [data-test="undo"]`).textContent(), /Undo: bed held/);
    await tap(page, `${row} [data-test="undo"]`);
    assert.equal(await page.locator(`${row} [data-test="held"]`).count(), 0);
    assert.match(await counts(page), new RegExp(`Free and staffed ${freeBefore}(?! · Held)`));
    // Hold again, for real.
    await tap(page, `${row} [data-test="hold-open"]`);
    await tap(page, `${row} [data-test="hold-form"] [data-test="pick-${bed.id}"]`);
    await tap(page, `${row} [data-test="hold-form"] [data-test="pick-120"]`);
    await tap(page, `${row} [data-test="save-hold"]`);
    if (width === 390) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]');
      await go(page, 'cc-nic', 'unit');
      assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
      assert.match(await page.locator(`${row} [data-test="held"]`).textContent(), /held/, 'the hold survives a reload with no network');
    }
    // Release by mistake, then Undo the release: held again.
    await tap(page, `${row} [data-test="release-open"]`);
    await tap(page, `${row} [data-test="release-form"] [data-test="pick-bed-needed"]`);
    await tap(page, `${row} [data-test="save-release"]`);
    assert.equal(await page.locator(`${row} [data-test="held"]`).count(), 0);
    await tileMatchesTheLog(page, 'released');
    await tap(page, `${row} [data-test="undo"]`);
    assert.match(await page.locator(`${row} [data-test="held"]`).textContent(), /held/);
    // 40 minutes later the patient arrives: give the held bed.
    await page.clock.setFixedTime(new Date(Date.parse(await page.evaluate(() => window.ospeli.core.now())) + 40 * 60e3));
    await go(page, 'cc-nic', 'stepdown'); await go(page, 'cc-nic', 'unit');
    await tap(page, `${row} [data-test="referral-open"]`);
    await tap(page, `${row} [data-test="pick-${bed.id}"]`);
    await tap(page, `${row} [data-test="save-admit"]`);
    b = await board(page);
    assert.deepEqual([b.beds.find((x) => x.id === bed.id).code, b.beds.find((x) => x.id === bed.id).heldFor, b.counts.held], [code, null, 0]);
    await tileMatchesTheLog(page, 'admitted into the held bed');
    const kept = (await page.evaluate((c) => window.ospeli.core.events({ subject: c }), code)).map((e) => e.type);
    assert.ok(kept.includes('critcare.bed-held') && kept.includes('critcare.hold-released') && kept.filter((t) => t === 'critcare.undone').length === 2);
    assert.deepEqual(await phoneProblems(page), []);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

test('roles: a held bed is refused to another referral; read-only and flow roles see no hold button but see the measure', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  const a = (await cmd(page, 'ospeli_codes_open', { kind: 'critical-care-stay', service: 'other-hospital', source: 'transfer-in' }, 'cc-nic')).code;
  const other = (await cmd(page, 'ospeli_codes_open', { kind: 'critical-care-stay', service: 'ed', source: 'referral' }, 'cc-nic')).code;
  const bed = (await board(page)).beds.find((x) => !x.closed && !x.code && !x.heldFor);
  await cmd(page, 'ospeli_critcare_hold_bed', { code: a, bedId: bed.id, expectedInMinutes: 30 }, 'cc-nic');
  await go(page, 'cc-nic', 'stepdown'); await go(page, 'cc-nic', 'unit');
  // The other referral is not offered the held bed.
  await tap(page, `[data-code="${other}"] [data-test="referral-open"]`);
  assert.equal(await page.locator(`[data-code="${other}"] [data-test="pick-${bed.id}"]`).count(), 0, 'the held bed is not offered to someone else');
  for (const role of ['ops-manager', 'bed-manager']) {
    await go(page, role, 'unit');
    assert.equal(await page.locator('[data-test="hold-open"], [data-test="release-open"]').count(), 0, `${role}: no hold button`);
    assert.equal(await page.locator('[data-kpi="cc-hold"]').count(), 1, `${role}: sees the measure`);
    assert.match(await page.locator(`[data-bed="${bed.id}"] .cc-state`).textContent(), /^Held for P/);
  }
  assert.deepEqual(errors, []);
  await context.close();
});
