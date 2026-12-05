// Finance and budgets (module finance, area D1): the main personas' whole task on a phone, by touch,
// at 360 x 640 and 390 x 844, written by the test-hardening lane (swarm 4 Dec 2026, lane C run 4).
//   - the budget holder (a department manager) picks their department, records an order and spend in
//     whole units, flags the line the guide points at and clears it, with every figure on the screen
//     equal to a recount of the stored log after each step;
//   - the finance officer reads the whole site on a phone, with the guide on and off;
//   - mid-task, the page is reloaded with no network: the department picked, the order saved before and
//     the spend saved with no network are all still there after a second reload with no network;
//   - Undo of the holder's own last entry (red today: there is no Undo, ospeli/ospeli#297 blocker 3);
//   - the invoice for an order recorded as spend (red today: the order stays committed, #297 blocker 1);
//   - the total card names the lines at risk (red today: it says "On plan", #297 blocker 7).
// Every figure the page shows (the pick list, the month line, the total card, each line's words and
// figures and year to date, the four measures and the guide's suggestions) is checked against a
// recount made here, straight from the IndexedDB stores the app writes ("ospeli": events, entities),
// without the module's own code (logic.js, commands.js) or the shared core/budgets.js. The rules are
// restated from the definitions on the page. Synthetic data only: the example site is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: day 10 of November
const PHONES = [{ width: 360, height: 640 }, { width: 390, height: 844 }];
const ESTATES = 'bl-2026-equipment-repairs-dept-estates';
const UTIL = 'bl-2026-utilities-dept-estates';
const MIN = 60e3;

// ---------------------------------------------------------------- page helpers (as in app-finance.test.mjs)
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role) {
  await setRole(page, role);
  await page.evaluate(() => {
    const x = document.querySelector('.fn');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/finance') location.hash = '#/finance/_';
    location.hash = '#/finance';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.fn'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="month-line"]'); }, role);
}
// The pick list is a native select: a tap opens the phone's own list, and the choice is made there.
async function pick(page, cc) {
  await page.locator('.fn [data-test="cost-centre"]').tap();
  await page.selectOption('.fn [data-test="cost-centre"]', cc);
  await page.waitForFunction((c) => document.querySelector('.fn [data-test="cost-centre"]')?.value === c && document.querySelector('.fn [data-test="total"]'), cc);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.fn button, .fn a, .fn summary, .fn select, .fn input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.fn *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const lineSel = (id) => `.fn [data-line="${id}"][data-test="line"]`;
const commas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// The stored log, read from IndexedDB the way the app stores it: no app code at all.
const storedLog = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const r = indexedDB.open('ospeli');
  r.onerror = () => reject(r.error);
  r.onsuccess = () => {
    const db = r.result;
    const tx = db.transaction(['events', 'entities'], 'readonly');
    const out = { now: Date.now() };
    tx.objectStore('events').getAll().onsuccess = (e) => {
      out.events = e.target.result.filter((x) => /^(budget|finance)\./.test(x.type)).sort((a, b) => a.seq - b.seq)
        .map((x) => ({ seq: x.seq, type: x.type, subject: x.subject, actorRole: x.actorRole, at: x.at, data: x.data || {} }));
    };
    tx.objectStore('entities').getAll().onsuccess = (e) => {
      const ents = e.target.result;
      out.offset = ents.find((x) => x.type === 'site' && x.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
      out.places = Object.fromEntries(ents.filter((x) => ['site', 'building', 'department', 'ward', 'store'].includes(x.type)).map((x) => [x.id, typeof x.name === 'string' ? x.name : x.id]));
    };
    tx.oncomplete = () => { db.close(); resolve(out); };
  };
}));

// Tap "Record spend" or "Record an order" on a line, type the amount, check the Save button says it,
// tap Save, and wait for the entry in the stored log.
async function record(page, lineId, verb, units) {
  const line = page.locator(lineSel(lineId));
  const before = (await storedLog(page)).events.length;
  if (!(await line.locator(`[data-test="record-${verb}"][open]`).count())) await line.locator(`[data-test="record-${verb}"] summary`).tap();
  const save = line.locator(`[data-test="save-${verb}"]`);
  assert.equal(await save.textContent(), 'Type an amount first', 'nothing is typed in advance');
  assert.ok(await save.isDisabled());
  await line.locator(`[data-test="amount-${verb}"]`).tap();
  await line.locator(`[data-test="amount-${verb}"]`).fill(String(units));
  assert.equal(await save.textContent(), `Save ${commas(units)} units`);
  await save.tap();
  const type = verb === 'spend' ? 'budget.actual-recorded' : 'budget.commitment-recorded';
  for (let i = 0; i < 100; i++) {
    const log = await storedLog(page);
    if (log.events.length > before) {
      const e = log.events.at(-1);
      assert.deepEqual([e.type, e.data.lineId, e.data.amount, e.actorRole], [type, lineId, units * 100, 'budget-holder'], 'one entry, in minor units, by the budget holder');
      return e;
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`no ${type} stored after Save`);
}

// ---------------------------------------------------------------- the independent recount
// Rules restated from the page's own words ("Measures and what they count", "The rules and their basis").
const SET_CATS = { 'staff-pay': 'Staff pay', 'extra-staff-cover': 'Extra staff cover', supplies: 'Supplies', medicines: 'Medicines', 'equipment-repairs': 'Equipment and repairs',
  utilities: 'Utilities', 'services-contracts': 'Services and contracts', other: 'Other' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const RULES = [['commitments-tip-over', 'Commitments would take the month over', 'Check the open commitments on the line before ordering more.'],
  ['spending-ahead', 'Spending ahead of the month', 'Look at what is driving spend before the month ends.'],
  ['over-year-to-date', 'Over plan for the year so far', 'Talk to the finance officer about the rest of the year.']];

export function recount({ events, offset, places, now }, cc) {
  // The site's settings, the lines and every entry, in the order stored.
  let currency = 'XXX'; let yearStart = 1; let settingsSet = false;
  const lines = new Map(); const entries = new Map(); const flags = new Map(); let guide = true;
  const lineOf = (d) => {
    if (!SET_CATS[d.category] || typeof d.costCentreId !== 'string' || !Number.isInteger(d.year)) return null;
    const id = `bl-${d.year}-${d.category}-${d.costCentreId}`;
    if (d.lineId != null && d.lineId !== id) return null;
    if (!lines.has(id)) lines.set(id, { id, cc: d.costCentreId, cat: d.category, year: d.year, plan: Array(12).fill(0), spent: Array(12).fill(0), committed: Array(12).fill(0) });
    return lines.get(id);
  };
  const okAmount = (a) => Number.isInteger(a) && a >= 1 && a <= 1e12;
  for (const e of events) {
    const d = e.data;
    if (e.type === 'budget.settings-set' && !settingsSet) { currency = d.currency; yearStart = d.yearStartMonth; settingsSet = true; }
    else if (e.type === 'budget.set') { const l = lineOf(d); if (l && l.id === e.subject && d.currency === currency && d.months?.length === 12) l.plan = [...d.months]; }
    else if (e.type === 'budget.actual-recorded' || e.type === 'budget.commitment-recorded') {
      const l = lineOf(d);
      if (!l || entries.has(e.subject) || d.currency !== currency || !okAmount(d.amount) || !(d.month >= 1 && d.month <= 12)) continue;
      const kind = e.type === 'budget.actual-recorded' ? 'spent' : 'committed';
      if (kind === 'spent' && !['entered', 'sheet'].includes(d.source)) continue;
      entries.set(e.subject, { kind, line: l, month: d.month, amount: d.amount, released: 0, reversed: false });
      l[kind][d.month - 1] += d.amount;
    } else if (e.type === 'budget.commitment-released') {
      const c = entries.get(d.commitmentId);
      if (entries.has(e.subject) || !c || c.kind !== 'committed' || c.reversed || !okAmount(d.amount) || d.amount > c.amount - c.released) continue;
      entries.set(e.subject, { kind: 'release', line: c.line, month: c.month, amount: d.amount, of: c, reversed: false });
      c.released += d.amount; c.line.committed[c.month - 1] -= d.amount;
    } else if (e.type === 'budget.entry-reversed') {
      const t = entries.get(d.reverses);
      if (entries.has(e.subject) || !t || t.kind === 'reversal' || t.reversed || d.amount !== t.amount || (t.kind === 'committed' && t.released > 0)) continue;
      entries.set(e.subject, { kind: 'reversal' }); t.reversed = true;
      if (t.kind === 'release') { t.line.committed[t.month - 1] += t.amount; t.of.released -= t.amount; } else t.line[t.kind][t.month - 1] -= t.amount;
    } else if (e.type === 'finance.guide-set' && typeof d.on === 'boolean') guide = d.on;
    else if (e.type === 'finance.flag-raised' && /^ff-\d{5,}$/.test(e.subject) && !flags.has(e.subject)) flags.set(e.subject, { line: d.lineId, at: e.at, cleared: false });
    else if (e.type === 'finance.flag-cleared' && flags.has(e.subject)) flags.get(e.subject).cleared = true;
  }
  // This month at the site.
  const local = new Date(now + offset * MIN);
  const calMonth = local.getUTCMonth() + 1; const calYear = local.getUTCFullYear();
  const year = calMonth >= yearStart ? calYear : calYear - 1; const month = ((calMonth - yearStart + 12) % 12) + 1;
  const day = local.getUTCDate(); const days = new Date(Date.UTC(calYear, calMonth, 0)).getUTCDate();
  const periodOf = (iso) => { const t = new Date(Date.parse(iso) + offset * MIN); const m = t.getUTCMonth() + 1; return [m >= yearStart ? t.getUTCFullYear() : t.getUTCFullYear() - 1, ((m - yearStart + 12) % 12) + 1]; };
  // Money: whole units, half away from zero, "units" while the currency is XXX.
  const unit = currency === 'XXX' ? 'units' : currency;
  const whole = (x) => Math.sign(x) * Math.floor((Math.abs(x) + 50) / 100);
  const fig = (x) => `${commas(whole(x))} ${unit}`.replace(/^-0 /, '0 ');
  // Lane C run 6: words and shares follow the panel's blocker 2, built by lane B run 6 (ospeli/ospeli#297):
  // "1 unit" in the singular, a minus kept on an amount under 1 unit, and a share that is not nothing
  // never reads "0%" ("under 0.1%"). Run 4's recount said "1 units" and "(0%)", which the panel ruled wrong.
  const one = currency === 'XXX' ? 'unit' : currency;
  const words = (x) => { const a = Math.abs(x); const sign = x < 0 ? 'minus ' : ''; if (a > 0 && a < 50) return `${sign}under 1 ${one}`; const n = whole(a); return `${sign}${commas(n)} ${n === 1 ? one : unit}`; };
  const share = (num, den) => { const v = Math.round(Math.abs((num * 1000) / den)) / 10; return num !== 0 && v === 0 ? 'under 0.1%' : `${v}%`; };
  const pct = (num, den) => (den ? ` (${share(num, den)})` : '');
  const monthOf = (l) => {
    const plan = l.plan[month - 1]; const spent = l.spent[month - 1]; const committed = l.committed[month - 1];
    const left = plan - spent - committed;
    const state = spent > plan ? 'over' : spent + committed > plan ? 'at-risk' : plan === 0 && spent === 0 && committed === 0 ? 'none' : 'on';
    return { plan, spent, committed, left, state };
  };
  const monthWords = (f) => (f.state === 'over' ? (f.plan === 0 ? `No plan this month, and ${words(f.spent)} spent` : `Over plan by ${words(f.spent - f.plan)}${pct(f.spent - f.plan, f.plan)}`)
    : f.state === 'at-risk' ? `On plan so far, but the ${words(f.committed)} committed would take it ${words(f.spent + f.committed - f.plan)} over`
      : f.state === 'none' ? 'Nothing planned, spent or committed this month' : `On plan: ${words(f.left)} left to spend after commitments`);
  const ytdOf = (l) => {
    const plan = l.plan.slice(0, month).reduce((s, x) => s + x, 0); const spent = l.spent.slice(0, month).reduce((s, x) => s + x, 0);
    const v = plan - spent;
    const state = spent * 100 > plan * 105 ? 'over' : spent > plan ? 'just-over' : 'on';
    if (plan === 0 && spent === 0) return { state, text: 'Year to date: nothing planned or spent yet' };
    return { state, plan, spent, text: state === 'over' ? `Year to date: over plan by ${words(-v)}${pct(-v, plan)}` : state === 'just-over' ? `Year to date: ${words(-v)} over plan, within 5%` : `Year to date: ${words(v)} under plan` };
  };
  const ofYear = [...lines.values()].filter((l) => l.year === year);
  const name = (id) => places[id] ?? id;
  // The pick list: each cost centre with a line this year, by name, with how many are over plan this month.
  const ccs = [...new Set(ofYear.map((l) => l.cc))].map((id) => ({ id, name: name(id), over: ofYear.filter((l) => l.cc === id && monthOf(l).state === 'over').length }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const options = [...(ccs.length > 1 || cc === '_site' ? ['Whole site'] : []), ...ccs.map((c) => `${c.name}${c.over ? ` (${c.over} over plan)` : ''}`)];
  const chosen = ofYear.filter((l) => cc === '_site' || l.cc === cc);
  const RANK = { over: 0, 'at-risk': 1, on: 2, none: 3 };
  const key = (f) => (f.state === 'over' ? -(f.spent - f.plan) : f.state === 'at-risk' ? -(f.spent + f.committed - f.plan) : f.left);
  const rows = chosen.map((l) => ({ l, f: monthOf(l) })).sort((a, b) => RANK[a.f.state] - RANK[b.f.state] || key(a.f) - key(b.f) || (a.l.id < b.l.id ? -1 : 1));
  // The total card.
  const t = chosen.reduce((s, l) => { const f = monthOf(l); return { plan: s.plan + f.plan, spent: s.spent + f.spent, committed: s.committed + f.committed }; }, { plan: 0, spent: 0, committed: 0 });
  t.left = t.plan - t.spent - t.committed;
  t.state = t.spent > t.plan ? 'over' : t.spent + t.committed > t.plan ? 'at-risk' : t.plan === 0 && t.spent === 0 && t.committed === 0 ? 'none' : 'on';
  const totalWords = t.state === 'over' ? `Over plan this month by ${words(t.spent - t.plan)}` : t.state === 'at-risk' ? `On plan so far this month, but what is committed would take you ${words(t.spent + t.committed - t.plan)} over`
    : t.state === 'none' ? 'Nothing planned for this month yet' : `On plan this month: ${words(t.left)} left to spend after commitments`;
  // The measures.
  const used = rows.filter((r) => r.f.state !== 'none');
  const over = used.filter((r) => r.f.state === 'over').length;
  const ids = new Set(chosen.map((l) => l.id));
  const raised = [...flags.values()].filter((f) => { const [y, m] = periodOf(f.at); return ids.has(f.line) && y === year && m === month; });
  const cleared = raised.filter((f) => f.cleared).length;
  const openFlag = (id) => [...flags.values()].some((f) => f.line === id && !f.cleared);
  // The guide: three fixed rules on each line's own figures, none on a line already flagged, none while off.
  const sugg = [];
  if (guide) {
    for (const { l, f } of rows) {
      if (openFlag(l.id)) continue;
      const y = ytdOf(l);
      const holds = { 'commitments-tip-over': f.state === 'at-risk',
        'spending-ahead': day >= 7 && f.plan > 0 && f.state !== 'over' && f.spent * days * 100 > f.plan * day * 125,
        'over-year-to-date': y.state === 'over' };
      for (const [id] of RULES) if (holds[id]) sugg.push(`${id} ${l.id}`);
    }
  }
  return {
    screen: {
      options,
      monthLine: `${MONTHS[calMonth - 1]} ${calYear}, day ${day} of ${days}. Money in whole ${unit}.`,
      total: { state: t.state, words: totalWords, plan: fig(t.plan), committed: fig(t.committed), spent: fig(t.spent) },
      lines: rows.map(({ l, f }) => ({ id: l.id, name: `${SET_CATS[l.cat]}${cc === '_site' ? ` · ${name(l.cc)}` : ''}`, state: f.state, words: monthWords(f), plan: fig(f.plan), committed: fig(f.committed), spent: fig(f.spent), ytd: ytdOf(l).text })),
      kpis: {
        'lines-over-plan': `Lines over plan this month: ${used.length ? `${over} of ${used.length}` : 'None yet'}`,
        'committed-not-spent': `Committed but not yet spent, this month: ${fig(t.committed)}`,
        'left-after-commitments': `Left to spend after commitments: ${fig(t.left)}`,
        'flags-checked': `Flags checked by a person: ${raised.length ? `${share(cleared, raised.length)} (${cleared} of ${raised.length})` : 'None yet'}`,
      },
      guideOn: String(guide),
      suggestions: sugg.sort(), // the guide's own order is not a figure: compared as a set
    },
    counts: { over, used: used.length, atRisk: rows.filter((r) => r.f.state === 'at-risk').length, ytdOver: rows.filter((r) => ytdOf(r.l).state === 'over').length,
      committed: t.committed, spent: t.spent, left: t.left, raised: raised.length, cleared },
    lineFigures: Object.fromEntries(rows.map(({ l, f }) => [l.id, f])),
  };
}

// What the page shows, read from the screen.
const readScreen = (page) => page.evaluate(() => {
  const root = document.querySelector('.fn');
  const text = (el) => { if (!el) return null; const c = el.cloneNode(true); c.querySelectorAll('.sr-only').forEach((x) => x.remove()); return c.textContent; };
  const figs = (el) => Object.fromEntries([...el.querySelectorAll(':scope > dl.fn-figs > div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent]));
  const total = root.querySelector('[data-test="total"]');
  const tf = total ? figs(total) : {};
  return {
    options: [...root.querySelectorAll('[data-test="cost-centre"] option')].filter((o) => o.value).map((o) => o.textContent),
    monthLine: text(root.querySelector('[data-test="month-line"]')),
    total: total ? { state: total.dataset.state, words: text(total.querySelector('.fn-total-words')), plan: tf.Plan, committed: tf['Committed, not yet spent'], spent: tf.Spent } : null,
    lines: [...root.querySelectorAll('[data-test="line"]')].map((li) => { const f = figs(li); return { id: li.dataset.line, name: text(li.querySelector('.fn-line-name')), state: li.dataset.state,
      words: text(li.querySelector('[data-test="line-words"]')), plan: f.Plan, committed: f.Committed, spent: f.Spent, ytd: text(li.querySelector(':scope > p.meta')) }; }),
    kpis: Object.fromEntries([...root.querySelectorAll('[data-kpi]')].map((k) => [k.dataset.kpi, text(k.querySelector('p'))])),
    guideOn: root.querySelector('[data-test="guide"]')?.dataset.on ?? null,
    suggestions: [...root.querySelectorAll('[data-test="suggestions"] li')].map((li) => `${li.dataset.rule} ${li.dataset.line}`).sort(),
  };
});
// Every figure shown, against the recount. A screen drawn a moment before the last write is asked
// again for up to ten seconds before the difference is reported.
async function screenEqualsRecount(page, cc, when) {
  const end = Date.now() + 10000;
  let shown; let want;
  for (;;) {
    want = recount(await storedLog(page), cc);
    shown = await readScreen(page);
    try { assert.deepEqual(shown, want.screen); break; } catch (err) { if (Date.now() > end) throw new Error(`${when}: the page differs from the recount of the stored log\n${err.message}`); }
    await page.waitForTimeout(250);
  }
  return want;
}

// ---------------------------------------------------------------- the budget holder: the whole task
for (const { width, height } of PHONES) {
  test(`the budget holder on a ${width}x${height} touch phone picks their department, records an order and spend, flags the line the guide points at and clears it, and every figure equals a recount of the stored log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/finance' });
    await asRole(page, 'budget-holder');
    assert.equal(await page.locator('.fn [data-test="pick-first"]').count(), 1, 'nothing is chosen for them');
    assert.equal(await page.locator('.fn [data-test="line"]').count(), 0, 'no lines until they pick');
    await pick(page, 'dept-estates');
    const start = await screenEqualsRecount(page, 'dept-estates', `${width} px, after picking Facilities`);
    assert.ok(start.counts.used >= 2 && start.counts.atRisk >= 1, `the example month has something to look at: ${JSON.stringify(start.counts)}`);
    assert.equal(await page.locator('.fn [data-test="line"]').first().getAttribute('data-line'), ESTATES, 'the line at risk comes first');
    assert.ok((await page.locator('.fn [data-test="line"]').first().boundingBox()).y < height, 'the first line starts on the first screen');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');

    // An order of 250 on utilities: committed goes up by exactly 250, nothing else moves.
    await record(page, UTIL, 'commit', 250);
    const a = await screenEqualsRecount(page, 'dept-estates', `${width} px, after the order`);
    assert.equal(a.counts.committed, start.counts.committed + 25000);
    assert.equal(a.counts.spent, start.counts.spent);
    // Spend of 1,200 on the same line.
    await record(page, UTIL, 'spend', 1200);
    const b = await screenEqualsRecount(page, 'dept-estates', `${width} px, after the spend`);
    assert.equal(b.counts.spent, a.counts.spent + 120000);
    assert.equal(b.counts.left, start.counts.left - 25000 - 120000);
    assert.deepEqual(await phoneProblems(page), [], `${width} px, after recording: targets and text`);

    // The guide points at the line at risk, with its numbers; one tap flags it.
    const sugg = page.locator(`.fn [data-test="suggestions"] li[data-line="${ESTATES}"][data-rule="commitments-tip-over"]`);
    assert.match(await sugg.textContent(), /if all of it is spent, the month ends .* over/);
    await sugg.locator('[data-test="flag-line"]').tap();
    await page.waitForSelector(`${lineSel(ESTATES)} [data-test="flag"]`);
    const c = await screenEqualsRecount(page, 'dept-estates', `${width} px, after the flag`);
    assert.equal(c.counts.raised, b.counts.raised + 1);
    // And clears it with what was done.
    await page.locator(`${lineSel(ESTATES)} [data-test="clear-flag"] summary`).tap();
    await page.locator(`${lineSel(ESTATES)} [data-outcome="Order or spend held back"]`).tap();
    await waitUntil(page, (l) => !document.querySelector(`.fn [data-line="${l}"] [data-test="flag"]`), ESTATES);
    const d = await screenEqualsRecount(page, 'dept-estates', `${width} px, after the flag is cleared`);
    assert.equal(d.counts.cleared, c.counts.cleared + 1);
    const log = (await storedLog(page)).events.filter((e) => e.actorRole === 'budget-holder').map((e) => e.type);
    assert.deepEqual(log, ['budget.commitment-recorded', 'budget.actual-recorded', 'finance.flag-raised', 'finance.flag-cleared'], 'four entries, each by the budget holder');

    // The measures open by touch, with the same figures.
    await page.locator('.fn [data-test="kpis"] summary').tap();
    await page.waitForSelector('.fn [data-test="kpis"][open]');
    assert.match(await page.locator('.fn [data-kpi="flags-checked"]').textContent(), /: 100% \(1 of 1\)/);
    await screenEqualsRecount(page, 'dept-estates', `${width} px, measures open`);
    assert.deepEqual(await phoneProblems(page), [], `${width} px, end of the task: targets and text`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the finance officer on a phone
for (const { width, height } of PHONES) {
  test(`the finance officer on a ${width}x${height} touch phone reads the whole site, every figure equal to a recount of the stored log, with the guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/finance' });
    await asRole(page, 'finance-officer');
    assert.equal(await page.locator('.fn [data-test="cost-centre"]').inputValue(), '_site', 'the whole site first');
    const on = await screenEqualsRecount(page, '_site', `${width} px, guide on`);
    assert.ok(on.screen.lines.length >= 8 && on.screen.suggestions.length >= 1, 'the example site has lines and something the guide points at');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets and text`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await page.locator('.fn [data-test="guide-switch"]').tap();
    await page.waitForSelector('.fn [data-test="guide"][data-on="false"]');
    const off = await screenEqualsRecount(page, '_site', `${width} px, guide off`);
    assert.deepEqual(off.screen.suggestions, []);
    assert.deepEqual({ ...off.screen, guideOn: null, suggestions: null }, { ...on.screen, guideOn: null, suggestions: null }, 'every figure is the same with the guide off');
    await page.locator('.fn [data-test="guide-switch"]').tap();
    await page.waitForSelector('.fn [data-test="guide"][data-on="true"]');
    assert.deepEqual((await screenEqualsRecount(page, '_site', `${width} px, guide on again`)).screen, on.screen);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- offline: reloaded mid-task with no network
for (const { width, height } of PHONES) {
  test(`at ${width}x${height} the budget holder reloads mid-task with no network: the department picked, the order saved before and the spend saved with no network are all still there after a second reload`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/finance' });
    await asRole(page, 'budget-holder');
    // Imaging (not the first in the list), so the reload has to remember the pick.
    await pick(page, 'dept-imaging');
    const line = 'bl-2026-services-contracts-dept-imaging';
    const order = await record(page, line, 'commit', 180);
    const shownBefore = (await screenEqualsRecount(page, 'dept-imaging', `${width} px, online`)).screen;
    // The app's offline copy: the service worker in charge of the page.
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    }
    assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
    await context.setOffline(true);
    const reload = async () => {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await page.waitForSelector('.fn [data-test="total"]', { timeout: 60000 });
      assert.equal(await page.evaluate(() => navigator.onLine), false, 'no network');
    };
    await reload();
    assert.equal(await page.locator('.fn [data-test="cost-centre"]').inputValue(), 'dept-imaging', 'the department picked is remembered');
    assert.deepEqual((await screenEqualsRecount(page, 'dept-imaging', `${width} px, offline after the first reload`)).screen, shownBefore, 'the same figures after the reload');
    assert.ok((await storedLog(page)).events.some((e) => e.subject === order.subject), 'the order is in the stored log');
    // Offline: spend of 95 on the same line, then reload again with no network.
    const spend = await record(page, line, 'spend', 95);
    const shownOffline = (await screenEqualsRecount(page, 'dept-imaging', `${width} px, offline after the spend`)).screen;
    assert.notDeepEqual(shownOffline, shownBefore, 'the spend moved the figures');
    const logBefore = (await storedLog(page)).events;
    await reload();
    assert.equal(await page.locator('.fn [data-test="cost-centre"]').inputValue(), 'dept-imaging');
    assert.deepEqual((await storedLog(page)).events, logBefore, 'the stored log is the same after the reload');
    assert.ok(logBefore.some((e) => e.subject === spend.subject), 'the spend saved with no network is kept');
    assert.deepEqual((await screenEqualsRecount(page, 'dept-imaging', `${width} px, offline after the second reload`)).screen, shownOffline);
    assert.deepEqual(await phoneProblems(page), [], `${width} px, offline: targets and text`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- Undo of the holder's own last entry
// Red until #297 blocker 3 is built: after Save there is no Undo, and the holder may not put their own
// entry right (ospeli_budgets_correct is for the finance officer only).
for (const { width, height } of PHONES) {
  test(`DEFECT #297 blocker 3 (no Undo for the budget holder's own entry): at ${width}x${height} the holder records an order then spend by mistake, taps Undo, and only the spend is taken back`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/finance' });
    await asRole(page, 'budget-holder');
    await pick(page, 'dept-estates');
    await record(page, UTIL, 'commit', 300);
    const before = await screenEqualsRecount(page, 'dept-estates', `${width} px, after the order`);
    const slip = await record(page, UTIL, 'spend', 7500);
    await screenEqualsRecount(page, 'dept-estates', `${width} px, after the spend typed by mistake`);
    // Undo, on the line or in the message after Save, by one tap.
    const undo = page.locator('.fn button:visible, #toast button:visible').filter({ hasText: /^Undo/ });
    let found = true;
    try { await undo.first().waitFor({ timeout: 5000 }); } catch { found = false; }
    assert.ok(found, `${width} px: after Save the budget holder sees an Undo button (none on the page or in the message)`);
    assert.ok((await undo.first().boundingBox()).height >= 44, 'Undo is at least 44 px tall');
    await undo.first().tap();
    const log = await waitUntil(page, async (s) => {
      const r = await new Promise((res) => { const o = indexedDB.open('ospeli'); o.onsuccess = () => { const q = o.result.transaction('events').objectStore('events').getAll(); q.onsuccess = () => { o.result.close(); res(q.result); }; }; });
      return r.find((e) => e.type === 'budget.entry-reversed' && e.data?.reverses === s) || null;
    }, slip.subject);
    assert.equal(log.actorRole, 'budget-holder', 'the reversing entry is the holder\'s own');
    assert.equal(log.data.amount, 750000, 'it takes back the spend, all of it');
    const after = await screenEqualsRecount(page, 'dept-estates', `${width} px, after Undo`);
    assert.deepEqual(after.screen, before.screen, 'every figure is back to what it was before the mistake; the order stays');
    const stored = (await storedLog(page)).events;
    assert.ok(stored.some((e) => e.subject === slip.subject), 'the mistaken entry stays in the log');
    assert.equal(stored.filter((e) => e.type === 'budget.entry-reversed' && e.actorRole === 'budget-holder').length, 1, 'one undo, and only of the spend');
    assert.equal(await page.locator('.fn button:visible, #toast button:visible').filter({ hasText: /^Undo/ }).count(), 0, 'no second undo');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the invoice for an order
// Red until #297 blocker 1 is built: the order stays committed after its invoice is recorded as spend,
// so one purchase is counted twice and there is no button to release the order.
test('DEFECT #297 blocker 1 (an order and its invoice are counted twice): at 390x844 the holder records an order of 400, then the invoice of 400 for it, and the line shows the order as spent, not still committed', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  await pick(page, 'dept-estates');
  const start = (await screenEqualsRecount(page, 'dept-estates', 'before the order')).lineFigures[ESTATES];
  await record(page, ESTATES, 'commit', 400);
  await screenEqualsRecount(page, 'dept-estates', 'after the order');
  // The invoice arrives: the holder records it as spend for that order.
  await record(page, ESTATES, 'spend', 400);
  // Saying which order it pays, or releasing the order, is one tap on the line.
  const release = page.locator(`${lineSel(ESTATES)} [data-cmd="ospeli_budgets_commitment_release"]`);
  if (await release.count()) { await release.first().tap(); await page.waitForTimeout(500); }
  const now = (await screenEqualsRecount(page, 'dept-estates', 'after the invoice')).lineFigures[ESTATES];
  assert.deepEqual({ committed: now.committed, spent: now.spent }, { committed: start.committed, spent: start.spent + 40000 },
    'committed is back where it was and spent is up by 400: the purchase is counted once');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- the headline
// Red until #297 blocker 7 is built: the total card says "On plan this month" while a line is at risk
// this month or over plan for the year.
test('DEFECT #297 blocker 7 (the headline hides risk): at 390x844 the total card for the whole site says how many lines are at risk this month and over for the year', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'finance-officer');
  const want = await screenEqualsRecount(page, '_site', 'whole site');
  assert.ok(want.counts.atRisk + want.counts.ytdOver > 0, 'the example site has lines at risk or over for the year');
  const words = await page.locator('.fn [data-test="total"]').textContent();
  assert.match(words, new RegExp(`${want.counts.atRisk} at risk this month, ${want.counts.ytdOver} over for the year`), `the total card says: "${words}"`);
  assert.deepEqual(errors, []);
  await context.close();
});

// ================================================================ lane C run 6: what lane B run 6 added (#297)
// Lane B added Undo, "Did this spend pay for an order?", "Orders not yet paid" (Paid, Cancelled) and the
// headline counts. Each is tested here by touch on a phone, every figure against the same recount.
const tapOpen = async (loc) => { if (!(await loc.getAttribute('open') !== null)) await loc.locator(':scope > summary').tap(); };
const orderButtons = (page, id) => page.locator(`${lineSel(id)} [data-cmd="ospeli_budgets_commitment_release"]:visible`);

// Undo of an order (not only spend), at 360 by touch: the order is taken back and every figure returns.
test('at 360x640 the budget holder records an order by mistake and Undo takes it back: every figure as before, the order stays in the log', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  await pick(page, 'dept-estates');
  const before = await screenEqualsRecount(page, 'dept-estates', '360 px, before the order');
  const slip = await record(page, UTIL, 'commit', 650);
  await screenEqualsRecount(page, 'dept-estates', '360 px, after the order typed by mistake');
  const undo = page.locator(`${lineSel(UTIL)} [data-test="undo"]`);
  await undo.waitFor({ timeout: 5000 });
  assert.ok((await undo.boundingBox()).height >= 44, 'Undo is at least 44 px tall');
  await undo.tap();
  const rev = await waitUntil(page, async (s) => (await window.ospeli.core.events()).find((e) => e.type === 'budget.entry-reversed' && e.data?.reverses === s) || null, slip.subject);
  assert.deepEqual([rev.actorRole, rev.data.amount], ['budget-holder', 65000]);
  assert.deepEqual((await screenEqualsRecount(page, 'dept-estates', '360 px, after Undo')).screen, before.screen, 'every figure is back');
  assert.equal(await page.locator('.fn [data-test="undo"]').count(), 0, 'no second Undo');
  assert.deepEqual(await phoneProblems(page), []);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// "Orders not yet paid" > Cancelled, at 360 by touch: the order's open amount leaves committed; spend does not move.
test('at 360x640 the budget holder cancels an open order from "Orders not yet paid": committed drops by the order, spent does not move, every figure equals the recount', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  await pick(page, 'dept-estates');
  const order = await record(page, UTIL, 'commit', 320);
  const a = await screenEqualsRecount(page, 'dept-estates', '360 px, after the order');
  await tapOpen(page.locator(`${lineSel(UTIL)} [data-test="orders"]`));
  const row = page.locator(`${lineSel(UTIL)} [data-test="orders"] li[data-order="${order.subject}"]`);
  assert.match(await row.locator('p').first().textContent(), /^Order of 320 units, this month$/);
  const cancel = row.getByRole('button', { name: 'Cancelled' });
  assert.ok((await cancel.boundingBox()).height >= 44, 'Cancelled is at least 44 px tall');
  await cancel.tap();
  const rel = await waitUntil(page, async (s) => (await window.ospeli.core.events()).find((e) => e.type === 'budget.commitment-released' && e.data?.commitmentId === s) || null, order.subject);
  assert.deepEqual([rel.actorRole, rel.data.amount, rel.data.reason], ['budget-holder', 32000, 'Cancelled']);
  const b = await screenEqualsRecount(page, 'dept-estates', '360 px, after Cancelled');
  assert.equal(b.counts.committed, a.counts.committed - 32000);
  assert.equal(b.counts.spent, a.counts.spent);
  assert.equal(await row.count(), 0, 'the cancelled order is no longer listed');
  assert.deepEqual(await phoneProblems(page), []);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Part of an order paid: an invoice smaller than the order releases only the invoice; the rest stays open.
test('at 390x844 an invoice of 200 for an order of 500, marked paid with one tap, releases 200 and leaves 300 of the order open', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  await pick(page, 'dept-estates');
  const start = await screenEqualsRecount(page, 'dept-estates', 'before');
  const order = await record(page, UTIL, 'commit', 500);
  await record(page, UTIL, 'spend', 200);
  const ask = page.locator(`${lineSel(UTIL)} [data-test="paid-ask"]`);
  await ask.waitFor({ timeout: 5000 });
  const paid = ask.locator(`[data-order="${order.subject}"]`);
  assert.match(await paid.textContent(), /^Order of 500 units, this month: paid$/);
  await paid.tap();
  const rel = await waitUntil(page, async (s) => (await window.ospeli.core.events()).find((e) => e.type === 'budget.commitment-released' && e.data?.commitmentId === s) || null, order.subject);
  assert.equal(rel.data.amount, 20000, 'only the invoice is released');
  const end = await screenEqualsRecount(page, 'dept-estates', 'after paid');
  assert.equal(end.counts.committed, start.counts.committed + 30000, 'the other 300 of the order is still committed');
  assert.equal(end.counts.spent, start.counts.spent + 20000);
  await tapOpen(page.locator(`${lineSel(UTIL)} [data-test="orders"]`));
  assert.match(await page.locator(`${lineSel(UTIL)} [data-test="orders"] li[data-order="${order.subject}"] p`).first().textContent(), /^Order of 300 units \(of 500 units\), this month$/);
  assert.deepEqual(errors, []);
  await context.close();
});

// Undo after the spend was marked as paying an order. Undo promises "every figure as it was" before the
// Save; with the order's release left in place, the order vanishes from committed as well.
// RED today (lane C run 6, #297): the purchase disappears from both committed and spent. Defect:
// web/app/modules/finance/view.js line 160 clears only paidAsk when an order is marked paid, so the
// Undo of line 155 is still offered for that spend; web/app/modules/finance/commands.js line 187 refuses
// Undo of an order with a release, but not of the spend the release was for.
for (const { width, height } of PHONES) {
  test(`DEFECT (Undo after "paid" drops the order, #297): at ${width}x${height} the holder records spend, marks it as paying an order, then taps Undo: every figure is back to before the spend (the order is committed again), or Undo is not offered`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/finance' });
    await asRole(page, 'budget-holder');
    await pick(page, 'dept-estates');
    const order = await record(page, UTIL, 'commit', 400);
    const before = await screenEqualsRecount(page, 'dept-estates', `${width} px, after the order`);
    const slip = await record(page, UTIL, 'spend', 400);
    const paid = page.locator(`${lineSel(UTIL)} [data-test="paid-ask"] [data-order="${order.subject}"]`);
    await paid.waitFor({ timeout: 5000 });
    await paid.tap();
    await waitUntil(page, async (s) => (await window.ospeli.core.events()).some((e) => e.type === 'budget.commitment-released' && e.data?.commitmentId === s), order.subject);
    await screenEqualsRecount(page, 'dept-estates', `${width} px, after paid`);
    const undo = page.locator(`${lineSel(UTIL)} [data-test="undo"]`);
    if (await undo.count()) {
      await undo.tap();
      await waitUntil(page, async (s) => (await window.ospeli.core.events()).some((e) => e.type === 'budget.entry-reversed' && e.data?.reverses === s), slip.subject);
      const after = await screenEqualsRecount(page, 'dept-estates', `${width} px, after Undo`);
      assert.deepEqual(after.lineFigures[UTIL], before.lineFigures[UTIL], 'Undo of the spend leaves the order committed again, as before the spend');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// The headline for the budget holder's own department, after an order tips a line (blocker 7 was tested
// for the whole site only).
test('at 360x640 the budget holder\'s total card counts their own lines at risk this month and over for the year, before and after an order tips a second line', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  await pick(page, 'dept-estates');
  const say = async (want) => {
    const words = await page.locator('.fn [data-test="total"]').textContent();
    assert.match(words, new RegExp(`${want.counts.atRisk} at risk this month, ${want.counts.ytdOver} over for the year`), `the total card says: "${words}"`);
  };
  const a = await screenEqualsRecount(page, 'dept-estates', 'before');
  await say(a);
  const f = a.lineFigures[UTIL];
  assert.equal(f.state, 'on', 'utilities starts on plan');
  await record(page, UTIL, 'commit', Math.ceil((f.left + 100) / 100));
  const b = await screenEqualsRecount(page, 'dept-estates', 'after the order');
  assert.equal(b.counts.atRisk, a.counts.atRisk + 1, 'the order puts utilities at risk');
  await say(b);
  assert.deepEqual(errors, []);
  await context.close();
});
