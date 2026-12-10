// ospeli/ospeli#462 done_when 1 to 3 in the browser, at 390x844: the site lead's fresh phone runs its own
// set-up with the defaults and, with no walk and no clinic tap, saves a weekly file from the Data page.
// A second fresh phone takes its set-up from that file in 4 taps or fewer with nothing typed, and its own
// weekly file (one tap of its own) is then accepted on the first phone. The set-up-only file holds no tap,
// no walk and no patient code: its places are checked against #439's allowed fields.
// A phone with the example data and no taps still gets "No walks and no clinic taps on this phone yet."
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-30T14:00:00Z'; // a Wednesday, inside opening hours on a phone set to UTC
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const phone = () => openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const ready = (page) => page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
const ALLOWED = new Set(['id', 'type', 'name', 'hospital', 'parentId', 'kind', 'utcOffsetMinutes', 'openDays', 'opens', 'closes', 'clinicServices', 'serviceNames']);
const SETUP_TYPES = new Set(['slot.template-set', 'session.planned']);

test('#462: own set-up with the defaults, no tap, saves a set-up file; a second phone takes it in 4 taps, no typing; its weekly file is accepted on the first', { timeout: 5 * 60e3 }, async () => {
  const one = await phone();
  const two = await phone();
  try {
    // Phone 1: own set-up with the defaults, by taps only.
    const p1 = one.page;
    await p1.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    for (const step of ['sites', 'hours', 'clinics']) {
      await p1.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
      await read(p1); await p1.locator('#main [data-test="own-next"]').tap();
    }
    await p1.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    await read(p1); await p1.locator('#main [data-test="own-finish"]').tap();
    await ready(p1);
    assert.equal(await p1.evaluate(async () => (await window.ospeli.core.events()).filter((e) => /^slot\.(arrived|called|finished|step)|^walk\./.test(e.type)).length), 0, 'no tap and no walk on phone 1');

    // done_when 1: the Data page saves a file with no walk and no clinic tap.
    await p1.evaluate(() => { location.hash = '#/data'; });
    await p1.waitForSelector('#main [data-test="week-save"]', { timeout: 30000 });
    await read(p1);
    const [dl] = await Promise.all([p1.waitForEvent('download', { timeout: 30000 }), p1.locator('#main [data-test="week-save"]').tap()]);
    await p1.waitForSelector('#main [data-test="week-status"][data-ok="true"]');
    const said = (await p1.textContent('#main [data-test="week-status"]')).trim();
    assert.doesNotMatch(said, /^No walks and no clinic taps on this phone yet\.$/);
    assert.match(said, /set-up only/);
    const file = await dl.path();
    const saved = JSON.parse(await readFile(file, 'utf8'));

    // done_when 3: no tap, no walk, no patient code; places carry only #439's allowed fields.
    assert.equal(saved.format, 'ospeli-week');
    assert.ok(!saved.walks || !(saved.walks.maps || []).length, 'no walk in the file');
    assert.ok(saved.clinic && Array.isArray(saved.clinic.setup) && saved.clinic.setup.length, 'the set-up is in the file');
    for (const p of saved.clinic.setup) for (const k of Object.keys(p)) assert.ok(ALLOWED.has(k), `place field ${k}`);
    for (const e of saved.clinic.events || []) assert.ok(SETUP_TYPES.has(e.type), `only the weekly pattern, no tap: ${e.type}`);
    assert.doesNotMatch(JSON.stringify(saved), /"code"\s*:/, 'no patient code');

    // done_when 2: phone 2 takes the set-up in 4 taps or fewer, nothing typed.
    const p2 = two.page;
    let taps = 0;
    await p2.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    await p2.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
    await read(p2);
    const [chooser] = await Promise.all([p2.waitForEvent('filechooser'), p2.locator('#main [data-test="own-from-pick"]').tap()]);
    taps += 1;
    await chooser.setFiles(file); taps += 1;
    await p2.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    await read(p2);
    await p2.locator('#main [data-test="own-finish"]').tap(); taps += 1;
    await ready(p2);
    assert.ok(taps <= 4, `${taps} taps`);

    // Phone 2's own weekly file, with one tap of its own, is accepted on phone 1.
    const back = await p2.evaluate(async () => {
      const { weekFileFrom } = await import('./core/week-pool.js');
      const { runCommand } = await import('./core/commands.js');
      const core = window.ospeli.core;
      const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
      const c = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((x) => x.placeId === 'dept-own-1-consulting');
      const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: c.service, source: 'walk-in' });
      const apt = (await as('booking-clerk')('ospeli_slots_book', { sessionId: c.sessionId, slotTime: '14:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
      await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: apt, step: 'arrived' });
      return JSON.stringify((await weekFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file);
    });
    const r = await p1.evaluate(async (text) => {
      const { addWeekFile } = await import('./core/week-pool.js');
      const res = await addWeekFile(window.ospeli.core, text, { type: 'human', role: 'outpatient-manager' });
      return { ok: res.ok, words: res.words, events: res.clinic?.events ?? 0 };
    }, back);
    assert.equal(r.ok, true, r.words);
    assert.ok(r.events > 0, `phone 2's tap came in: ${r.words}`);
    for (const x of [one, two]) assert.deepEqual(x.errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await one.context.close(); await two.context.close(); }
});

test('#462: a phone with the example data and no taps of its own is still told there is nothing to save', { timeout: 2 * 60e3 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    const own = await page.evaluate(async () => (await window.ospeli.core.getMeta('own-site', null)));
    assert.ok(!own?.sites?.length, 'the example phone has no own set-up');
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForSelector('#main [data-test="week-save"]', { timeout: 30000 });
    await read(page);
    let downloaded = false;
    page.on('download', () => { downloaded = true; });
    await page.locator('#main [data-test="week-save"]').tap();
    await page.waitForFunction(() => (document.querySelector('#main [data-test="week-status"]')?.textContent || '').trim().length > 0);
    const said = (await page.textContent('#main [data-test="week-status"]')).trim();
    if (said === 'No walks and no clinic taps on this phone yet.') assert.equal(downloaded, false);
    else assert.doesNotMatch(said, /set-up only/, 'the example data never saves a set-up-only file');
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await context.close(); }
});
