// ospeli/ospeli#408: the one-page monthly report (P19) and the owner's CSV (P24) say how patients felt.
// done_when: on the Example Polyclinic seed the outpatient manager opens #/month-report and finds, for
// each site, the counts of complaints, concerns, compliments and feedback cards (good or very good of
// all) for the month; the counts equal those of ospeli_experience_queue_list and the themes board
// (ospeli_experience_themes_get) for the same month; the owner CSV has a "Feedback" section with the
// same totals. Fails when the page or the CSV shows no feedback count, or when a row names a person
// or a role. Counts for the service, never a person or free text. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';

// RFC 4180, as owner-export-361.test.mjs parses it (copied: importing that file would run its tests).
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { /* the \n ends the record */ }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

// Thursday 10:20 at the example site (UTC-4), 3 December: the report's and the CSV's month is November.
const CLOCK = '2026-12-03T14:20:00Z';
const MONTH = '2026-11';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

function sections(rows) {
  const out = {}; let cur = null;
  for (const r of rows) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

// What the feedback module's own commands say for the month, per site (a service's site found up its parents).
async function expected(page) {
  return page.evaluate(async (month) => {
    const core = window.ospeli.core;
    const { runCommand } = await import('/app/core/commands.js');
    const { monthBounds } = await import('/app/modules/monthly-report.js');
    const { ROLES } = await import('/app/core/model.js');
    const ents = await core.listEntities();
    const byId = new Map(ents.map((e) => [e.id, e]));
    const siteOf = (id) => { let e = byId.get(id); while (e && e.type !== 'site') e = byId.get(e.parentId); return e?.id || 'no-site'; };
    const sites = ents.filter((e) => e.type === 'site').map((s) => ({ id: s.id, name: s.name }));
    const off = ents.find((e) => e.type === 'site').utcOffsetMinutes;
    const b = monthBounds(month, off);
    const who = { type: 'human', role: 'ops-manager' };
    const blank = () => ({ complaints: 0, concerns: 0, compliments: 0, cards: 0, cardsGood: 0 });
    // The themes board for the month, by service, summed per site.
    const board = await runCommand(core, 'ospeli_experience_themes_get', { month }, who);
    const fromBoard = {};
    for (const row of board.byService) { const c = (fromBoard[siteOf(row.serviceId)] ||= blank()); for (const k of Object.keys(c)) c[k] += row[k]; }
    // The queue (every record, full format), received in the month, per site.
    const q = await runCommand(core, 'ospeli_experience_queue_list', { view: 'all', limit: 500 }, who);
    const fromQueue = {};
    for (const r of q.records) {
      if (!(r.receivedAt >= b.from && r.receivedAt < b.to)) continue;
      const c = (fromQueue[siteOf(r.serviceId)] ||= blank());
      if (r.kind === 'complaint') c.complaints += 1; else if (r.kind === 'concern') c.concerns += 1;
      else if (r.kind === 'compliment') c.compliments += 1; else if (r.kind === 'card') { c.cards += 1; if (r.rating >= 4) c.cardsGood += 1; }
    }
    return { sites, fromBoard, fromQueue, totals: board.totals, queueTruncated: q.truncated, roleNames: ROLES.map((r) => r.name), roleIds: ROLES.map((r) => r.id) };
  }, MONTH);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// A row must name no person or role: no role's name or id, no record id, no typed note.
function noPersonOrRole(text, want, what) {
  for (const n of want.roleNames) assert.ok(!text.includes(n), `${what} names the role "${n}": ${text}`);
  for (const id of want.roleIds) assert.ok(!new RegExp(`\\b${id}\\b`).test(text), `${what} names the role id "${id}": ${text}`);
  assert.ok(!/fb-\d{5}/i.test(text), `${what} names a feedback record: ${text}`);
}

test('done_when (#408): the monthly report and the owner CSV give each site\'s feedback counts for the month, equal to the feedback module\'s own', async () => {
  const opened = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const { context, page, errors } = opened;
  await setRole(page, 'outpatient-manager');
  await page.evaluate((m) => { location.hash = `#/month-report?month=${m}`; }, MONTH);
  await page.waitForSelector('[data-test="month-report"] [data-part="action"]');
  const want = await expected(page);
  assert.equal(want.queueTruncated, false, 'the queue read holds every record');
  assert.deepEqual(want.fromQueue, want.fromBoard, 'the queue and the themes board agree for the month');
  assert.deepEqual(want.sites.map((s) => s.id), ['site-central', 'site-riverside']);

  // The page: one line per site, counts only.
  assert.equal(await page.locator('[data-test="mr-feedback"]').count(), 1, 'the report shows the month\'s feedback');
  let sum = 0;
  for (const s of want.sites) {
    const c = want.fromBoard[s.id];
    assert.ok(c, `${s.name}: the seed has feedback in November`);
    sum += c.complaints + c.concerns + c.compliments + c.cards;
    const line = (await page.innerText(`[data-test="mr-feedback"] [data-feedback-site="${s.id}"]`)).replace(/\s+/g, ' ');
    assert.ok(line.startsWith(s.name), `${s.name}: the line names its site: ${line}`);
    for (const part of [plural(c.complaints, 'complaint', 'complaints'), plural(c.concerns, 'concern', 'concerns'), plural(c.compliments, 'compliment', 'compliments'),
      c.cards ? `${c.cardsGood} of ${plural(c.cards, 'feedback card', 'feedback cards')} good or very good` : 'no feedback cards']) assert.ok(line.includes(part), `${s.name}: "${part}" in "${line}"`);
    noPersonOrRole(line, want, `${s.name} line`);
  }
  assert.ok(sum > 0);
  noPersonOrRole(await page.innerText('[data-test="mr-feedback"]'), want, 'the feedback block');

  // The owner's CSV, from the Data page: a "Feedback" section with the same counts, and a both-sites row.
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('[data-test="month-csv"]');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-test="month-csv"]')]);
  const file = join(tmpdir(), `report-feelings-${process.pid}.csv`);
  await download.saveAs(file);
  const s = sections(parseCsv(readFileSync(file, 'utf8').slice(1)));
  assert.ok(s.Feedback, 'the CSV has a Feedback section');
  assert.deepEqual(s.Feedback.header, ['Site', 'Complaints', 'Concerns', 'Compliments', 'Feedback cards', 'Cards good or very good']);
  const rows = s.Feedback.rows;
  const both = { complaints: 0, concerns: 0, compliments: 0, cards: 0, cardsGood: 0 };
  for (const site of want.sites) {
    const c = want.fromBoard[site.id];
    for (const k of Object.keys(both)) both[k] += c[k];
    const r = rows.find((x) => x.Site === site.name);
    assert.ok(r, `a Feedback row for ${site.name}`);
    assert.deepEqual([r.Complaints, r.Concerns, r.Compliments, r['Feedback cards'], r['Cards good or very good']].map(Number),
      [c.complaints, c.concerns, c.compliments, c.cards, c.cardsGood], `${site.name}: CSV = themes board`);
  }
  const all = rows.find((x) => x.Site === 'Both sites');
  assert.ok(all, 'a both-sites row');
  assert.deepEqual([all.Complaints, all.Concerns, all.Compliments, all['Feedback cards'], all['Cards good or very good']].map(Number),
    [both.complaints, both.concerns, both.compliments, both.cards, both.cardsGood], 'both sites = the sum');
  assert.deepEqual(both, { complaints: want.totals.complaints, concerns: want.totals.concerns, compliments: want.totals.compliments, cards: want.totals.cards, cardsGood: want.totals.cardsGood }, 'both sites = the board\'s totals');
  for (const r of rows) noPersonOrRole(Object.values(r).join(' '), want, `CSV row ${r.Site}`);
  // The other sections are still there.
  for (const k of ['Clinic measures', 'Walks', 'Actions']) assert.ok(s[k], `section ${k}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('no feedback recorded on this device for the month: the line is left out and the report says why', async () => {
  const opened = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const { context, page, errors } = opened;
  await setRole(page, 'outpatient-manager');
  // October 2026: before the seed's month, so nothing was recorded.
  await page.evaluate(() => { location.hash = '#/month-report?month=2026-10'; });
  await page.waitForSelector('[data-test="month-report"] [data-part="action"]');
  assert.equal(await page.locator('[data-feedback-site]').count(), 0, 'no site line');
  assert.match(await page.innerText('[data-test="mr-feedback"]'), /No patient feedback recorded on this device for October 2026/);
  assert.deepEqual(errors, []);
  await context.close();
});
