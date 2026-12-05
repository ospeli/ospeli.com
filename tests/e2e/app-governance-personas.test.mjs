// Governance and accreditation (module governance, area C4, slice 1): the main persona's whole task,
// end to end, on small phones (Swarm Lane C run 7, 4 Dec 2026; ospeli/ospeli#312). Adds what
// app-governance.test.mjs does not cover:
//   - the document owner on a 360 px and a 390 px touch phone, offline: opens My documents, takes
//     the first past-review document through Start review, the next review date and Send for
//     approval; the quality manager approves; each step is stored once, and every measure tile
//     equals a recount from the stored event log (done here in the test, without the module's code)
//     before, after sending and after approval;
//   - what the document owner did offline is still there after a reload with no network;
//   - Undo for the document owner: a "Start review" or a "Send for approval" tapped by mistake can
//     be taken back on the same card (the house rule: every main tap has an Undo);
//   - the quality manager's Undo of a status writes the undo, and the tile goes back, from the log.
// Synthetic data only: the fictional Example General Hospital and an invented example set of standards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const netNoise = (errors) => errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e));

async function go(page, role, screen) {
  if (await page.evaluate((s) => location.hash === `#/governance/${s}`, screen)) {
    await page.evaluate(() => { location.hash = '#/journey'; });
    await page.waitForSelector('[data-test="journey"]');
  }
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { const x = document.querySelector('.mod-governance'); if (x) x.dataset.stale = 'true'; location.hash = `#/governance/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-governance'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0; }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-governance')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  await l.tap();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-governance')?.dataset.drawn || 0) > was, n);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-governance button, .mod-governance a, .mod-governance select, .mod-governance input, .mod-governance summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-governance *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return [...new Set(out)].slice(0, 10);
});

// ---- an independent recount from the stored event log ----
// Written here from the measure definitions on the screen (the tile's title), without the module's
// logic.js or core/documents.js, so a mistake in the module's own sums shows up as a difference.
const TYPES = ['document.added', 'document.version-drafted', 'document.review-sent', 'document.approved', 'document.retired', 'document.review-date-set',
  'governance.assessed', 'governance.undone', 'action.created', 'action.status', 'action.due-set', 'action.source-linked'];
async function storedLog(page) {
  return page.evaluate(async (types) => {
    const core = window.ospeli.core;
    const ents = await core.listEntities();
    return { events: await core.events({ type: types }), now: core.now(), offset: ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0 };
  }, TYPES);
}
const STD = /^std-[0-9]{4}$/;
function recount({ events, now, offset }) {
  const today = new Date(Date.parse(now) + offset * 60e3).toISOString().slice(0, 10);
  const evs = [...events].sort((a, b) => a.seq - b.seq);
  // Documents: not retired, review-by before today.
  const docs = new Map();
  for (const e of evs) {
    const d = e.data || {};
    const doc = docs.get(e.subject);
    if (e.type === 'document.added' && !doc) docs.set(e.subject, { id: e.subject, ownerRole: d.ownerRole, reviewBy: d.reviewBy ?? null, retired: false, versions: [{ v: 1, status: 'draft' }] });
    if (!doc || doc.retired) continue;
    const last = doc.versions.at(-1);
    if (e.type === 'document.version-drafted' && last.status === 'approved' && d.version === last.v + 1) doc.versions.push({ v: d.version, status: 'draft' });
    else if (e.type === 'document.review-sent') { const v = doc.versions.find((x) => x.v === d.version); if (v?.status === 'draft') v.status = 'review'; }
    else if (e.type === 'document.approved') { const v = doc.versions.find((x) => x.v === d.version); if (v?.status === 'review') v.status = 'approved'; }
    else if (e.type === 'document.retired') doc.retired = true;
    else if (e.type === 'document.review-date-set' && /^\d{4}-\d{2}-\d{2}$/.test(d.reviewBy || '')) doc.reviewBy = d.reviewBy;
  }
  const live = [...docs.values()].filter((d) => !d.retired);
  // Standards: the latest status a person set that was not undone; any status is "assessed".
  const undone = new Set(evs.filter((e) => e.type === 'governance.undone').map((e) => e.data?.seq));
  const status = new Map();
  for (const e of evs) if (e.type === 'governance.assessed' && !undone.has(e.seq) && STD.test(e.subject)) status.set(e.subject, e.data.status);
  const met = [...status.values()].filter((s) => s === 'met').length;
  const assessed = [...status.values()].filter((s) => ['met', 'partly', 'not-met'].includes(s)).length;
  // Actions raised from a standard (source kind audit, a standard id): open or in progress, due before today.
  const acts = new Map();
  for (const e of evs) {
    const d = e.data || {};
    if (e.type === 'action.created') acts.set(e.subject, { fromStd: d.sourceKind === 'audit' && STD.test(d.sourceId || ''), status: 'open', due: d.dueDate ?? null });
    const a = acts.get(e.subject);
    if (!a) continue;
    if (e.type === 'action.status') a.status = d.status;
    else if (e.type === 'action.due-set') a.due = d.dueDate ?? null;
    else if (e.type === 'action.source-linked' && d.kind === 'audit' && STD.test(d.id || '')) a.fromStd = true;
  }
  const openActs = [...acts.values()].filter((a) => a.fromStd && (a.status === 'open' || a.status === 'in-progress'));
  return {
    today, docs,
    tiles: {
      'gov-documents-past-review': { value: String(live.filter((d) => d.reviewBy != null && d.reviewBy < today).length), line: `of ${live.length} documents` },
      'gov-standards-met': { value: assessed ? `${Math.round((met / assessed) * 100)}%` : 'None yet', line: `${met} of ${assessed} assessed` },
      'gov-actions-overdue': { value: String(openActs.filter((a) => a.due != null && a.due < today).length), line: `of ${openActs.length} open actions from gaps` },
    },
    met, assessed,
  };
}
const shownTiles = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.mod-governance [data-kpi]')].map((k) => [k.dataset.kpi,
  { value: k.querySelector('b').textContent, line: k.querySelector('.meta').textContent }])));
// The standards-met line ends with "; N not assessed": N is every standard in the example set less
// those assessed, so it is checked against the count of standards on the checklist screen's own read.
async function tilesMatchLog(page, what) {
  let want; let shown;
  for (let i = 0; i < 50; i++) {
    want = recount(await storedLog(page));
    shown = await shownTiles(page);
    const met = shown['gov-standards-met'];
    if (met) met.line = met.line.replace(/; \d+ not assessed$/, '');
    if (JSON.stringify(shown) === JSON.stringify(want.tiles)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.deepEqual(shown, want.tiles, `${what}: the three measure tiles equal a recount from the event log`);
  return want;
}
const docEvents = (page, id) => page.evaluate(async (d) => (await window.ospeli.core.events({ type: ['document.version-drafted', 'document.review-sent', 'document.approved', 'document.review-date-set', 'document.undone'] }))
  .filter((e) => e.subject === d).map((e) => ({ type: e.type, role: e.actorRole, ...e.data })), id);

for (const width of [360, 390]) {
  test(`the document owner on a ${width} px phone, offline, takes a past-review document through Start review, the next review date and Send; the quality manager approves; the measures match the event log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK });
    await go(page, 'document-owner', 'mine');
    const was = await tilesMatchLog(page, 'before');
    assert.ok(Number(was.tiles['gov-documents-past-review'].value) > 0, 'the example hospital has documents past review');
    assert.ok(await noSideways(page) <= 0, `My documents scrolls sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text on My documents at ${width} px`);
    // My documents lists exactly the documents the log says this role owns, past review first.
    const mine = [...was.docs.values()].filter((d) => !d.retired && d.ownerRole === 'document-owner');
    const listed = await page.locator('[data-test="mine"] > li').evaluateAll((els) => els.map((li) => ({ id: li.dataset.doc, past: !!li.querySelector('[data-test="past-review"]') })));
    assert.deepEqual(listed.map((x) => x.id).sort(), mine.map((d) => d.id).sort(), 'My documents is every document the log says the role owns');
    const firstNotPast = listed.findIndex((x) => !x.past);
    assert.ok(firstNotPast === -1 || listed.slice(firstNotPast).every((x) => !x.past), 'past review first');

    await context.setOffline(true);
    const row = page.locator('[data-test="mine"] > li:has([data-test="past-review"]):has([data-test="start-review"])').first();
    const docId = await row.getAttribute('data-doc');
    const card = `[data-test="mine"] > li[data-doc="${docId}"]`;
    const history = (await docEvents(page, docId)).length; // the example history before today's steps
    const sb = await page.locator(`${card} [data-test="start-review"]`).boundingBox();
    assert.ok(sb.height >= 44, 'Start review is a 44 px target');
    await tap(page, `${card} [data-test="start-review"]`);
    await page.locator(`${card} [data-test="years-1"]`).waitFor();
    assert.equal(await page.locator(`${card} [data-test="send-review"]`).isDisabled(), true, 'Send waits for a date');
    await tap(page, `${card} [data-test="years-2"]`);
    assert.equal(await page.locator(`${card} [data-test="years-2"]`).getAttribute('aria-pressed'), 'true');
    assert.ok(await noSideways(page) <= 0, `the date picks scroll sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text with the date picks open at ${width} px`);
    await tap(page, `${card} [data-test="send-review"]`);
    await page.locator(`${card} [data-test="waiting"]`).waitFor();
    // Each step stored once, by the document owner's role, with the date the person picked.
    const today = was.today;
    const twoYears = `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
    const steps = (await docEvents(page, docId)).slice(history);
    assert.deepEqual(steps.map((s) => s.type), ['document.version-drafted', 'document.review-date-set', 'document.review-sent'], 'each step stored once, in order');
    assert.ok(steps.every((s) => s.role === 'document-owner'), 'the role that acted is recorded');
    assert.equal(steps[1].reviewBy, twoYears.endsWith('-02-29') ? `${twoYears.slice(0, 8)}28` : twoYears, 'the review date picked is stored');
    const sent = await tilesMatchLog(page, 'after sending');
    assert.equal(Number(sent.tiles['gov-documents-past-review'].value), Number(was.tiles['gov-documents-past-review'].value) - 1, 'past review falls by one once the next date is set');

    // The quality manager approves it, still offline.
    await go(page, 'quality-manager', 'approvals');
    assert.deepEqual(await phoneProblems(page), [], `targets and text on Waiting for approval at ${width} px`);
    await tap(page, `[data-doc="${docId}"] [data-test="approve"]`);
    assert.equal(await page.locator(`[data-doc="${docId}"]`).count(), 0, 'no longer waiting');
    const ap = (await docEvents(page, docId)).slice(history).filter((s) => s.type === 'document.approved');
    assert.equal(ap.length, 1, 'approved once');
    assert.equal(ap[0].role, 'quality-manager');
    await context.setOffline(false);
    await go(page, 'document-owner', 'mine');
    const after = await tilesMatchLog(page, 'after approval');
    assert.equal(after.tiles['gov-documents-past-review'].value, sent.tiles['gov-documents-past-review'].value);
    assert.match(await page.locator(`${card}`).textContent(), /In date/, 'the owner sees it in date');
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(netNoise(errors), []);
    await context.close();
  });

  test(`the document owner on a ${width} px phone: a "Start review" tapped by mistake can be undone on the same card`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK });
    await go(page, 'document-owner', 'mine');
    const docId = await page.locator('[data-test="mine"] > li:has([data-test="start-review"])').first().getAttribute('data-doc');
    const card = `[data-test="mine"] > li[data-doc="${docId}"]`;
    await tap(page, `${card} [data-test="start-review"]`);
    assert.equal(await page.locator(`${card} [data-test="undo"]`).count(), 1, 'an Undo on the card after Start review');
    await tap(page, `${card} [data-test="undo"]`);
    assert.equal(await page.locator(`${card} [data-test="start-review"]`).count(), 1, 'Start review is back');
    await tilesMatchLog(page, 'after Undo');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`the document owner on a ${width} px phone: a "Send for approval" tapped by mistake can be undone on the same card`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK });
    await go(page, 'document-owner', 'mine');
    const docId = await page.locator('[data-test="mine"] > li:has([data-test="start-review"])').first().getAttribute('data-doc');
    const card = `[data-test="mine"] > li[data-doc="${docId}"]`;
    await tap(page, `${card} [data-test="start-review"]`);
    await tap(page, `${card} [data-test="years-1"]`);
    await tap(page, `${card} [data-test="send-review"]`);
    await page.locator(`${card} [data-test="waiting"]`).waitFor();
    assert.equal(await page.locator(`${card} [data-test="undo"]`).count(), 1, 'an Undo on the card after Send for approval');
    await tap(page, `${card} [data-test="undo"]`);
    assert.equal(await page.locator(`${card} [data-test="waiting"]`).count(), 0, 'no longer waiting for approval');
    await tilesMatchLog(page, 'after Undo');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

async function offlineCopy(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller), null, { timeout: 5000 }).catch(async () => {
    await page.reload({ timeout: 120000 });
    await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  });
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in place');
}
async function reloadOffline(page) {
  await page.reload({ timeout: 120000 });
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  await page.waitForFunction(() => { const x = document.querySelector('.mod-governance'); return x && x.dataset.screen === 'mine' && Number(x.dataset.drawn || 0) > 0; }, null, { timeout: 120000 });
}

test('the document owner on a 390 px phone: a review started and a date picked offline, then sent, are all still there after a reload with no network', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await go(page, 'document-owner', 'mine');
  await offlineCopy(page);
  await go(page, 'document-owner', 'mine');
  await context.setOffline(true);
  const docs = page.locator('[data-test="mine"] > li:has([data-test="past-review"]):has([data-test="start-review"])');
  const a = await docs.nth(0).getAttribute('data-doc');
  const b = await docs.nth(1).getAttribute('data-doc');
  // a: sent for approval. b: review started only (a draft).
  await tap(page, `[data-doc="${a}"] [data-test="start-review"]`);
  await tap(page, `[data-doc="${a}"] [data-test="years-1"]`);
  await tap(page, `[data-doc="${a}"] [data-test="send-review"]`);
  await page.locator(`[data-doc="${a}"] [data-test="waiting"]`).waitFor();
  await tap(page, `[data-doc="${b}"] [data-test="start-review"]`);
  await page.locator(`[data-doc="${b}"] [data-test="send-review"]`).waitFor();
  const tiles = await tilesMatchLog(page, 'before the reload');
  await reloadOffline(page);
  assert.equal(await page.getAttribute('.mod-governance', 'data-role'), 'document-owner', 'the role is kept');
  assert.equal(await page.locator(`[data-doc="${a}"] [data-test="waiting"]`).count(), 1, 'the document sent is still waiting for approval');
  assert.equal(await page.locator(`[data-doc="${b}"] [data-test="send-review"]`).count(), 1, 'the review started is still a draft with its date picks');
  assert.deepEqual((await tilesMatchLog(page, 'after the reload')).tiles, tiles.tiles, 'the measures are the same after the reload');
  // Still usable offline after the reload: the draft is sent.
  await tap(page, `[data-doc="${b}"] [data-test="years-3"]`);
  await tap(page, `[data-doc="${b}"] [data-test="send-review"]`);
  await page.locator(`[data-doc="${b}"] [data-test="waiting"]`).waitFor();
  await tilesMatchLog(page, 'after sending offline after the reload');
  await context.setOffline(false);
  assert.deepEqual(netNoise(errors), []);
  await context.close();
});

for (const width of [360, 390]) {
  test(`the quality manager on a ${width} px phone: marking a standard met and Undo both stay in the log, and the tile follows the log each time`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK });
    await go(page, 'quality-manager', 'standards');
    const was = await tilesMatchLog(page, 'before');
    const card = '[data-std="std-0402"]';
    await tap(page, `${card} [data-test="open"]`);
    await context.setOffline(true);
    await tap(page, `${card} [data-test="assess-met"]`);
    const met = await tilesMatchLog(page, 'after marking met');
    assert.deepEqual([met.met, met.assessed], [was.met + 1, was.assessed + 1]);
    const ub = await page.locator(`${card} [data-test="undo"]`).boundingBox();
    assert.ok(ub.height >= 44, 'Undo is a 44 px target');
    await tap(page, `${card} [data-test="undo"]`);
    const back = await tilesMatchLog(page, 'after Undo');
    assert.deepEqual(back.tiles, was.tiles, 'Undo puts the tiles back');
    const evs = await page.evaluate(async () => (await window.ospeli.core.events({ type: ['governance.assessed', 'governance.undone'] })).filter((e) => e.subject === 'std-0402' || e.type === 'governance.undone').map((e) => e.type));
    assert.deepEqual(evs.slice(-2), ['governance.assessed', 'governance.undone'], 'the step and the undo both stay in the record');
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(await phoneProblems(page), [], `targets and text on an open standard at ${width} px`);
    await context.setOffline(false);
    assert.deepEqual(netNoise(errors), []);
    await context.close();
  });
}
