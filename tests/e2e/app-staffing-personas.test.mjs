// Staffing and rosters (module staffing, area C1, issue ospeli/ospeli#282): the main personas' whole
// task on a phone, at 360 and 390 px, written by the test-hardening lane (swarm lane C run 2, 4 Dec 2026).
// For each width:
//   - the nurse in charge counts who is there on a running shift that nobody has counted, raises a gap
//     on tomorrow's shift for one registered nurse, and sees it open; the staffing coordinator then marks
//     it covered from the staff pool, and the measures move as the log says they should;
//   - with no network, a gap is raised, the page is reloaded with no network, and the gap is still there;
//   - a gap raised by mistake is taken back on the screen ("Raised in error", the module's own way back:
//     it has no separate undo command): both entries stay in the log, the counts go back, a reload keeps it;
//   - the unit manager reads the four measures and the fill rate by unit on the phone; every figure shown
//     equals a recount made here from the stored event log, with the guide on and then off.
// Plus one test with no screen in it: the overview read equals the same recount, before and after a gap
// is raised and covered.
//
// The recount reads the stored events (core.events) and the site's offset only. Nothing from the module's
// logic.js or commands.js, nor core/rosters.js, is used: the rules are re-stated here from the measure
// definitions ("What it counts") so a slip in the module's code shows as a difference.
//
// The screen is found by what a person sees, not by class names: the screen titles, the unit, day and
// shift words, the button words of the brief and the issue ("Raise a gap", "Count who is there",
// "Mark covered", the cover and reason picks). A card may also carry data-shift="<shift id>"; when it does,
// that is used first.
//
// Counts by staff role only: no names, no staff numbers. Synthetic data only: the example hospital is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: day shifts running, two not counted yet
const WIDTHS = [360, 390];
const MIN = 60e3;
const HOUR = 36e5;
const DAY = 864e5;
const UI = 8000; // how long a person's next step may take to appear
const TITLES = { today: 'Gaps today and tomorrow', week: 'Roster for the week', summary: 'Fill rate by unit' };
const KPI_NAMES = { fill: 'Fill rate', unfilled: 'Unfilled hours', before: 'Gaps covered before the shift', time: 'Time to cover a gap' };
const GRADE = { 'registered-nurse': 'Registered nurse', 'nursing-assistant': 'Nursing assistant', midwife: 'Midwife' };
const COVER_WORD = /staff pool/i;

// ---------------------------------------------------------------- page helpers
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const gapsRead = (page, role = 'staffing-coordinator') => run(page, 'ospeli_staffing_gaps', { limit: 300 }, role);
const overview = (page) => run(page, 'ospeli_staffing_overview', {}, 'unit-manager');
const typed = (page, type) => page.evaluate(async (t) => (await window.ospeli.core.events({ type: t })).map((e) => ({ type: e.type, subject: e.subject, actorRole: e.actorRole, data: e.data })), type);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('#main button, #main a, #main summary, #main select, #main input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44 && !el.closest('.sr-only')) out.push(`${el.tagName} "${(el.textContent || el.value || '').trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('#main *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});

// Open the staffing page as this role and go to one of its screens by its title (a tab or link, or
// the screen the role lands on). A screen that never shows its title is the first thing a person misses.
async function openScreen(page, role, which) {
  await setRole(page, role);
  await page.evaluate(() => { location.hash = location.hash === '#/staffing' ? '#/staffing/' : '#/staffing'; });
  await page.waitForFunction(() => /^#\/staffing/.test(document.documentElement.dataset.route || ''));
  const title = TITLES[which];
  const main = page.locator('#main');
  const shown = () => main.getByText(title, { exact: false }).first().isVisible().catch(() => false);
  const t0 = Date.now();
  while (!(await shown()) && Date.now() - t0 < UI) {
    const tab = main.getByRole('link', { name: title }).or(main.getByRole('tab', { name: title })).or(main.getByRole('button', { name: title })).first();
    if (await tab.count()) { await tab.tap(); }
    await page.waitForTimeout(200);
  }
  assert.ok(await shown(), `${role}: the staffing page shows the screen "${title}" (the page says: "${(await main.innerText()).trim().slice(0, 120)}")`);
}

// The card for one shift, found the way a person finds it: the unit, the day and the shift. The innermost
// element that names the unit once, the day and the shift word, and holds a button. Marked so it can be tapped.
async function card(page, s) {
  const found = await waitUntil(page, ([id, unit, day, shift]) => {
    for (const el of document.querySelectorAll('[data-c2-card]')) el.removeAttribute('data-c2-card');
    const main = document.querySelector('#main');
    if (!main) return false;
    let hit = main.querySelector(`[data-shift="${id}"], [data-shift-id="${id}"]`);
    if (!hit) {
      const dayRe = new RegExp(`\\b${day}\\b`, 'i'); const shiftRe = new RegExp(`\\b${shift}\\b`, 'i');
      const all = [...main.querySelectorAll('*')].filter((el) => {
        const t = el.textContent || '';
        return t.split(unit).length === 2 && dayRe.test(t) && shiftRe.test(t) && el.querySelector('button');
      });
      hit = all.find((el) => !all.some((o) => o !== el && el.contains(o))) || null;
    }
    if (!hit) return false;
    hit.setAttribute('data-c2-card', '1');
    return true;
  }, [s.shiftId, s.placeName, s.day, s.shift], { timeout: UI }).catch(() => false);
  assert.ok(found, `a card on the screen for ${s.placeName}, ${s.day} ${s.shift} shift (${s.shiftId}), with a button on it`);
  return page.locator('[data-c2-card]');
}
// Where the next picks appear after a tap: an open dialog if there is one, else the card.
async function scopeAfterTap(page, crd) {
  const dlg = page.locator('dialog[open], [role="dialog"]:visible');
  return (await dlg.count()) ? dlg.last() : crd;
}
// Tap a button by its words, inside a scope, waiting for it the way a person waits for the screen.
async function tapButton(scope, name, what) {
  const b = scope.getByRole('button', { name }).or(scope.getByRole('radio', { name })).or(scope.getByRole('option', { name })).first();
  try { await b.waitFor({ state: 'visible', timeout: UI }); } catch { assert.fail(`${what}: no button "${name}" on the screen`); }
  await b.tap();
}
// Wait until the log has more events of this type than before; returns the new ones.
async function newEvents(page, type, before, { timeout = UI } = {}) {
  const ok = await waitUntil(page, async ([t, n]) => (await window.ospeli.core.events({ type: t })).length > n, [type, before.length], { timeout }).catch(() => false);
  return ok ? (await typed(page, type)).slice(before.length) : [];
}
// After a pick, a save button may still be needed: tap it when the log has not moved yet.
async function saveIfAsked(page, scope, type, before) {
  let got = await newEvents(page, type, before, { timeout: 1500 });
  if (got.length) return got;
  const save = scope.getByRole('button', { name: /^(save|confirm|done|ok|raise( a| the)? gap|raise|mark covered|record|count|close( the)? gap|take it back|undo)\b/i }).last();
  if (await save.count()) await save.tap();
  got = await newEvents(page, type, before);
  return got;
}
// Set a number for one staff role in a count form: a number box, a list to pick from, or minus/plus.
async function setNumber(scope, grade, n) {
  const word = GRADE[grade];
  const box = scope.getByRole('spinbutton', { name: new RegExp(word, 'i') }).or(scope.getByLabel(new RegExp(word, 'i'))).first();
  if (await box.count()) {
    const tag = await box.evaluate((el) => el.tagName);
    if (tag === 'SELECT') await box.selectOption(String(n)); else await box.fill(String(n));
    return;
  }
  assert.fail(`the count form has a number for ${word}`);
}

// ---------------------------------------------------------------- the independent recount
// From the stored events, with the measure definitions re-stated (see the overview read's "definition"):
//   Fill rate: on counted shifts that start in the period, for each staff role min(filled now, needed),
//     summed, over places needed, as a percent to one decimal.
//   Unfilled hours: on counted shifts that start in the period, places not filled times the shift's hours.
//   Gaps covered before the shift: gaps (not closed) on shifts that start in the period, fully covered
//     before the shift started, over those gaps.
//   Time to cover a gap: gaps fully covered in the period, median hours from raised to fully covered.
// The period: the last 28 days on the site's own calendar, today included, up to now.
const LOG = ['roster.pattern-set', 'roster.planned', 'roster.recorded', 'roster.late-change', 'staffing.gap-raised', 'staffing.gap-covered', 'staffing.gap-closed'];
const KINDS = ['own', 'extraHours', 'staffPool', 'agency', 'moved'];
const TEAMS = ['ward-nursing', 'ed-nursing'];
const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const [evs, ents] = await Promise.all([core.events({ type: types }), core.listEntities()]);
  return {
    events: evs.map((e) => ({ type: e.type, subject: e.subject, at: e.at, actorRole: e.actorRole, data: e.data || {} })),
    offset: ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0,
    names: Object.fromEntries(ents.filter((e) => e.type === 'ward' || e.type === 'department').map((e) => [e.id, typeof e.name === 'string' ? e.name : e.name?.en ?? e.id])),
    now: new Date(Date.now()).toISOString(),
  };
}, LOG);

export function recount({ events, offset, now }) {
  const patterns = new Map(); const shifts = new Map(); const gaps = new Map();
  for (const e of events) {
    const d = e.data;
    if (e.type === 'roster.pattern-set') { if (TEAMS.includes(d.team)) patterns.set(e.subject, { placeId: d.placeId }); continue; }
    if (e.type === 'roster.planned') {
      const p = patterns.get(d.patternId);
      if (p && !shifts.has(e.subject)) shifts.set(e.subject, { id: e.subject, placeId: p.placeId, start: Date.parse(d.startAt), end: Date.parse(d.endAt), roles: d.roles.map((r) => ({ ...r })), counted: null, now: null });
      continue;
    }
    if (e.type === 'roster.recorded') {
      const s = shifts.get(e.subject);
      if (s && !s.counted) { s.counted = Date.parse(e.at); s.now = Object.fromEntries(d.roles.map((r) => [r.staffRole, Object.fromEntries(KINDS.map((k) => [k, r[k] || 0]))])); }
      continue;
    }
    if (e.type === 'roster.late-change') { const s = shifts.get(e.subject); if (s?.now?.[d.staffRole]) s.now[d.staffRole][d.cover] += d.change; continue; }
    const t = Date.parse(e.at);
    if (e.type === 'staffing.gap-raised') {
      const s = shifts.get(d.shiftId);
      if (s && !gaps.has(e.subject) && (!s.counted || t < s.counted)) gaps.set(e.subject, { shift: s, count: d.count, raised: t, covered: 0, coveredAt: null, closed: false });
      continue;
    }
    const g = gaps.get(e.subject);
    if (!g || g.closed || (g.shift.counted && t >= g.shift.counted)) continue;
    if (e.type === 'staffing.gap-covered') { g.covered += d.count; if (g.covered >= g.count && g.coveredAt == null) g.coveredAt = t; }
    if (e.type === 'staffing.gap-closed' && g.covered < g.count) g.closed = true;
  }
  const t = Date.parse(now);
  const today = new Date(t + offset * MIN).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${today}T00:00:00.000Z`) - 27 * DAY).toISOString().slice(0, 10);
  const since = Date.parse(`${from}T00:00:00.000Z`) - offset * MIN;
  const inP = (s) => s.start >= since && s.start < t;
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const one = (x) => Math.round(x * 10) / 10;
  const measures = (keep) => {
    let needed = 0; let filled = 0; let missing = 0;
    for (const s of shifts.values()) {
      if (!s.now || !inP(s) || !keep(s)) continue;
      const h = (s.end - s.start) / HOUR;
      for (const r of s.roles) {
        const there = KINDS.reduce((n, k) => n + s.now[r.staffRole][k], 0);
        needed += r.needed; filled += Math.min(there, r.needed); missing += Math.max(0, r.needed - there) * h;
      }
    }
    const mine = [...gaps.values()].filter((g) => !g.closed && inP(g.shift) && keep(g.shift));
    const early = mine.filter((g) => g.coveredAt != null && g.coveredAt < g.shift.start).length;
    const times = [...gaps.values()].filter((g) => g.coveredAt != null && g.coveredAt >= since && g.coveredAt < t && keep(g.shift)).map((g) => (g.coveredAt - g.raised) / HOUR).sort((a, b) => a - b);
    const m = times.length ? (times.length % 2 ? times[(times.length - 1) / 2] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2) : null;
    return { fill: pct(filled, needed), filled, needed, unfilled: one(missing), before: pct(early, mine.length), early, raised: mine.length, time: m == null ? null : one(m), covered: times.length };
  };
  const units = [...new Set([...shifts.values()].filter(inP).map((s) => s.placeId))];
  return { all: measures(() => true), byUnit: Object.fromEntries(units.map((u) => [u, measures((s) => s.placeId === u)])) };
}

// The number shown for a label: the innermost element that names it once and holds a number.
async function shownNumber(page, label) {
  return page.evaluate((name) => {
    const main = document.querySelector('#main');
    const all = [...main.querySelectorAll('*')].filter((el) => {
      if (!el.getClientRects().length) return false;
      const t = el.innerText || '';
      return t.split(name).length === 2 && /\d/.test(t.replace(name, ''));
    });
    const hit = all.find((el) => !all.some((o) => o !== el && el.contains(o)));
    if (!hit) return null;
    const m = /(-?\d+(?:[.,]\d+)?)/.exec(hit.innerText.replace(name, ''));
    return m ? m[1].replace(',', '.') : null;
  }, label);
}
// Shown to the precision it is shown at: "98 %" equals 97.7, "97.7 %" equals 97.7, "97.6 %" does not.
function sameAsShown(shown, value) {
  if (shown == null || value == null) return shown == null && value == null;
  const dec = (shown.split('.')[1] || '').length;
  return Math.abs(Number(shown) - value) <= 0.5 * 10 ** -dec + 1e-9;
}
async function tilesEqualRecount(page, where) {
  const r = recount(await storedLog(page));
  const log = await storedLog(page);
  for (const [k, name] of Object.entries(KPI_NAMES)) {
    const shown = await shownNumber(page, name);
    assert.ok(shown != null || r.all[k] == null, `${where}: the tile "${name}" shows a number (recount ${r.all[k]})`);
    assert.ok(sameAsShown(shown, r.all[k]), `${where}: "${name}" shows ${shown}, the recount from the log is ${r.all[k]}`);
  }
  for (const [pid, m] of Object.entries(r.byUnit)) {
    const name = log.names[pid] || pid;
    const shown = await shownNumber(page, name);
    assert.ok(sameAsShown(shown, m.fill), `${where}: fill rate for ${name} shows ${shown}, the recount is ${m.fill}`);
  }
  return r;
}

// The shifts the tasks use, picked from the gaps read (which is what the screen is drawn from).
async function pickShifts(page) {
  const g = await gapsRead(page);
  const uncounted = g.shifts.find((s) => s.state === 'planned' && s.mayCount && s.started && s.team === 'ward-nursing');
  const clear = g.shifts.find((s) => s.day === 'tomorrow' && s.shift === 'day' && s.team === 'ward-nursing' && s.openGaps === 0 && s.roles.some((r) => r.grade === 'registered-nurse'));
  assert.ok(uncounted, 'a ward\'s day shift running now and not counted yet (seeded)');
  assert.ok(clear, 'a ward\'s shift tomorrow with no gap yet (seeded)');
  return { uncounted, clear, read: g };
}

// ---------------------------------------------------------------- the main task, nurse in charge then coordinator
for (const width of WIDTHS) {
  test(`at ${width} px the nurse in charge counts a running shift and raises a gap for tomorrow, the coordinator marks it covered from the staff pool, and the measures move as the log says`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK });
    const { uncounted, clear } = await pickShifts(page);
    const before = (await overview(page)).kpis;

    // 1. The nurse in charge opens the page on the phone.
    await openScreen(page, 'ward-nurse', 'today');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(await phoneProblems(page), [], 'targets 44 px and text 15 px on the phone');

    // 2. Count who is there on the running shift: one registered nurse fewer than needed.
    const rn = uncounted.roles.find((r) => r.grade === 'registered-nurse');
    const others = uncounted.roles.filter((r) => r !== rn);
    let crd = await card(page, uncounted);
    const recBefore = await typed(page, 'roster.recorded');
    await tapButton(crd, /count( who is there| present|)/i, 'count who is there');
    let scope = await scopeAfterTap(page, crd);
    await setNumber(scope, 'registered-nurse', rn.needed - 1);
    for (const r of others) await setNumber(scope, r.grade, r.needed);
    const rec = await saveIfAsked(page, scope, 'roster.recorded', recBefore);
    assert.equal(rec.length, 1, 'one count saved');
    assert.equal(rec[0].subject, uncounted.shiftId);
    assert.equal(rec[0].actorRole, 'ward-nurse', 'saved as the role, never a person');
    const there = (g) => KINDS.reduce((n, k) => n + (rec[0].data.roles.find((x) => x.staffRole === g)[k] || 0), 0);
    assert.equal(there('registered-nurse'), rn.needed - 1);
    for (const r of others) assert.equal(there(r.grade), r.needed);
    crd = await card(page, uncounted);
    assert.match(await crd.innerText(), /not covered|short|1 gap|missing/i, 'the card says one place is not covered');

    // 3. Raise a gap for one registered nurse on tomorrow's day shift.
    const raisedBefore = await typed(page, 'staffing.gap-raised');
    crd = await card(page, clear);
    await tapButton(crd, /raise( a)? gap/i, 'raise a gap');
    scope = await scopeAfterTap(page, crd);
    const gradePick = scope.getByRole('button', { name: /registered nurse/i }).or(scope.getByRole('radio', { name: /registered nurse/i })).first();
    if (await gradePick.count()) await gradePick.tap();
    else {
      const sel = scope.getByLabel(/role|grade/i).first();
      if (await sel.count()) await sel.selectOption({ label: 'Registered nurse' });
    }
    const raised = await saveIfAsked(page, scope, 'staffing.gap-raised', raisedBefore);
    assert.equal(raised.length, 1, 'one gap raised');
    assert.deepEqual(raised[0].data, { shiftId: clear.shiftId, grade: 'registered-nurse', count: 1 });
    assert.equal(raised[0].actorRole, 'ward-nurse');
    const gapId = raised[0].subject;
    crd = await card(page, clear);
    assert.match(await crd.innerText(), /\bopen\b/i, 'the gap shows as open on the card');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll after the raise');

    // 4. The staffing coordinator, on a phone too, sees it and marks it covered from the staff pool.
    await openScreen(page, 'staffing-coordinator', 'today');
    crd = await card(page, clear);
    const covBefore = await typed(page, 'staffing.gap-covered');
    await tapButton(crd, /mark covered|record cover|covered/i, 'mark covered');
    scope = await scopeAfterTap(page, crd);
    await tapButton(scope, COVER_WORD, 'the staff pool pick');
    const cov = await saveIfAsked(page, scope, 'staffing.gap-covered', covBefore);
    assert.equal(cov.length, 1, 'one cover saved');
    assert.equal(cov[0].subject, gapId);
    assert.deepEqual(cov[0].data, { cover: 'staffPool', count: 1 });
    assert.equal(cov[0].actorRole, 'staffing-coordinator');
    crd = await card(page, clear);
    assert.match(await crd.innerText(), /covered/i, 'the gap shows as covered');
    assert.deepEqual(await phoneProblems(page), [], 'targets 44 px and text 15 px for the coordinator');

    // 5. The measures move as the log says: one more gap covered (time to cover), the count is in the fill rate.
    const after = (await overview(page)).kpis;
    const k = (list, id) => list.find((x) => x.id === id);
    assert.equal(k(after, 'staffing-time-to-cover').numerator, k(before, 'staffing-time-to-cover').numerator + 1, 'one more gap covered in the period');
    assert.equal(k(after, 'staffing-fill-rate').denominator, k(before, 'staffing-fill-rate').denominator + uncounted.needed, 'the counted shift joins the fill rate');
    assert.equal(k(after, 'staffing-fill-rate').numerator, k(before, 'staffing-fill-rate').numerator + uncounted.needed - 1, 'with one place not filled');
    await openScreen(page, 'staffing-coordinator', 'summary');
    await tilesEqualRecount(page, `${width} px, after the task`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- offline: raised with no network, kept after a reload with no network
for (const width of WIDTHS) {
  test(`at ${width} px with no network a gap is raised, and it is still there after a reload with no network`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/staffing' });
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    }
    assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
    const { clear } = await pickShifts(page);
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await openScreen(page, 'ward-nurse', 'today');
    const raisedBefore = await typed(page, 'staffing.gap-raised');
    let crd = await card(page, clear);
    await tapButton(crd, /raise( a)? gap/i, 'raise a gap, offline');
    const scope = await scopeAfterTap(page, crd);
    const gradePick = scope.getByRole('button', { name: /registered nurse/i }).or(scope.getByRole('radio', { name: /registered nurse/i })).first();
    if (await gradePick.count()) await gradePick.tap();
    const raised = await saveIfAsked(page, scope, 'staffing.gap-raised', raisedBefore);
    assert.equal(raised.length, 1, 'the gap is saved with no network');
    const logBefore = await typed(page, 'staffing.gap-raised');
    const text = await (await card(page, clear)).innerText();
    // Reload, still with no network.
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    await openScreen(page, 'ward-nurse', 'today');
    crd = await card(page, clear);
    assert.match(await crd.innerText(), /\bopen\b/i, 'the gap still shows as open');
    assert.equal(await crd.innerText(), text, 'the card is the same after the reload');
    assert.deepEqual(await typed(page, 'staffing.gap-raised'), logBefore, 'the stored log is the same after the reload');
    await openScreen(page, 'ward-nurse', 'week');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- taking back a gap raised by mistake
// The module offers no separate undo; its way back is closing the gap as "Raised in error" (a pick).
for (const width of WIDTHS) {
  test(`at ${width} px a gap raised by mistake is taken back on the screen: both stay in the log, the counts go back, and a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK });
    const { clear, read } = await pickShifts(page);
    const ov0 = await overview(page);
    const made = await run(page, 'ospeli_staffing_gap_raise', { shiftId: clear.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
    assert.equal(made.status, 'done', 'the mistaken gap (made as the nurse in charge would)');
    await openScreen(page, 'ward-nurse', 'today');
    let crd = await card(page, clear);
    assert.match(await crd.innerText(), /\bopen\b/i);
    const closedBefore = await typed(page, 'staffing.gap-closed');
    await tapButton(crd, /undo|raised in error|take (it )?back|close( the)? gap|remove/i, 'take back the gap');
    const scope = await scopeAfterTap(page, crd);
    const reason = scope.getByRole('button', { name: /raised in error/i }).or(scope.getByRole('radio', { name: /raised in error/i })).first();
    if (await reason.count()) await reason.tap();
    const closed = await saveIfAsked(page, scope, 'staffing.gap-closed', closedBefore);
    assert.equal(closed.length, 1, 'one gap closed');
    assert.equal(closed[0].subject, made.gapId);
    assert.deepEqual(closed[0].data, { reason: 'Raised in error' });
    assert.equal(closed[0].actorRole, 'ward-nurse');
    const kept = (await typed(page, 'staffing.gap-raised')).filter((e) => e.subject === made.gapId);
    assert.equal(kept.length, 1, 'the raise stays in the log beside the close');
    const read1 = await gapsRead(page);
    assert.equal(read1.counts.openGaps, read.counts.openGaps, 'open gaps back to what they were');
    const ov1 = await overview(page);
    assert.deepEqual(ov1.kpis.map((x) => [x.id, x.value]), ov0.kpis.map((x) => [x.id, x.value]), 'the measures are as before');
    crd = await card(page, clear);
    assert.doesNotMatch(await crd.innerText(), /\bopen\b/i, 'the card no longer shows an open gap');
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    await openScreen(page, 'ward-nurse', 'today');
    crd = await card(page, clear);
    assert.doesNotMatch(await crd.innerText(), /\bopen\b/i, 'still taken back after a reload');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the unit manager reads the measures on a phone
for (const width of WIDTHS) {
  test(`at ${width} px the unit manager reads the four measures and the fill rate by unit; each equals a recount from the stored log, with the guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK });
    await openScreen(page, 'unit-manager', 'summary');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(await phoneProblems(page), [], 'targets 44 px and text 15 px on the phone');
    const r = await tilesEqualRecount(page, `${width} px, guide on`);
    assert.ok(r.all.needed > 0 && r.all.raised > 0 && r.all.covered > 0, 'the seeded history has counted shifts, gaps and covers');
    const text = await page.locator('#main').innerText();
    assert.doesNotMatch(text, /\b(rank|ranking|top performer|best nurse|worst)\b/i, 'nothing ranks staff');
    // The guide off: one switch, people only. Its suggestions go; every measure stays the same.
    const sw = page.locator('#main').getByRole('switch', { name: /guide/i }).or(page.locator('#main').getByRole('checkbox', { name: /guide/i }))
      .or(page.locator('#main').getByRole('button', { name: /guide/i })).first();
    try { await sw.waitFor({ state: 'visible', timeout: UI }); } catch { assert.fail('a guide switch on the unit manager\'s screen'); }
    const setBefore = await typed(page, 'staffing.guide-set');
    await sw.tap();
    const set = await saveIfAsked(page, page.locator('#main'), 'staffing.guide-set', setBefore);
    assert.equal(set.length, 1, 'the switch is saved');
    assert.deepEqual(set[0].data, { on: false });
    assert.equal(set[0].actorRole, 'unit-manager');
    await waitUntil(page, () => !/gaps? open on|has not been counted: count who is there/i.test(document.querySelector('#main').innerText), null, { timeout: UI });
    await tilesEqualRecount(page, `${width} px, guide off`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- no screen: the overview read equals the recount
test('the overview read\'s four measures and its by-unit rows equal a recount from the stored log, before and after a gap is raised and covered', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 800, touch: true, clock: CLOCK });
  const check = async (where) => {
    const ov = await overview(page);
    const r = recount({ ...(await storedLog(page)), now: ov.asOf });
    const k = (id) => ov.kpis.find((x) => x.id === id);
    assert.equal(k('staffing-fill-rate').value, r.all.fill, `${where}: fill rate`);
    assert.equal(k('staffing-fill-rate').numerator, r.all.filled, `${where}: places filled`);
    assert.equal(k('staffing-fill-rate').denominator, r.all.needed, `${where}: places needed`);
    assert.equal(k('staffing-unfilled-hours').value, r.all.unfilled, `${where}: unfilled hours`);
    assert.equal(k('staffing-covered-before-start').value, r.all.before, `${where}: gaps covered before the shift`);
    assert.equal(k('staffing-covered-before-start').denominator, r.all.raised, `${where}: gaps counted`);
    assert.equal(k('staffing-time-to-cover').value, r.all.time, `${where}: time to cover`);
    assert.equal(k('staffing-time-to-cover').numerator, r.all.covered, `${where}: gaps covered`);
    assert.deepEqual(ov.byUnit.map((u) => u.placeId).sort(), Object.keys(r.byUnit).sort(), `${where}: the same units`);
    for (const u of ov.byUnit) {
      const m = r.byUnit[u.placeId];
      assert.deepEqual([u.fillRate, u.unfilledHours, u.gapsRaised, u.coveredBeforeStart], [m.fill, m.unfilled, m.raised, m.early], `${where}: ${u.placeId}`);
    }
    return r;
  };
  const r0 = await check('as seeded');
  const { clear } = await pickShifts(page);
  const made = await run(page, 'ospeli_staffing_gap_raise', { shiftId: clear.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
  assert.equal(made.status, 'done');
  await page.clock.fastForward(90 * MIN); // cover found an hour and a half later
  const cov = await run(page, 'ospeli_staffing_gap_cover', { gapId: made.gapId, cover: 'staffPool' }, 'staffing-coordinator');
  assert.equal(cov.status, 'done');
  assert.equal(cov.state, 'covered');
  await page.clock.fastForward(MIN);
  const r1 = await check('after a gap raised and covered');
  assert.equal(r1.all.covered, r0.all.covered + 1, 'one more gap covered in the period');
  assert.deepEqual(errors, []);
  await context.close();
});
