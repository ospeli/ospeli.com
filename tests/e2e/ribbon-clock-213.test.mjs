// Issue ospeli/ospeli#213 point 1 (design gate item #199): the walk ribbon follows the walk's clock
// rule, the same as the walk screen.
//   - Ready: before the arrival moment the ribbon says "Ready" at 0:00, standing still; its button
//     is named for the moment ("Patient arrived") and its tap says what was saved, never "Hands-on".
//   - A moment as the next step ("Results back"): one tap from the ribbon, no "started. Hands-on.",
//     the segment marked done.
//   - After the patient left: the clock stands still, nothing says "Waiting" or "starts"; the
//     button is "Finish walk" and it opens the walk screen at its Finish button, without finishing.
// Emergency department lists, a synthetic walk; the page's clock is moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const text = async (page, sel) => (await page.textContent(sel)).trim();
const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const actIs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="ribbon-act"]')?.textContent.trim() === w, want);
const stored = async (page) => (await page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []))[0];
const ribbon = (page) => page.evaluate(() => {
  const q = (t) => document.querySelector(`[data-test="${t}"]`);
  const r = q('walk-ribbon'); const act = q('ribbon-act');
  return { shown: !!r && !r.hidden && r.getBoundingClientRect().height > 0, words: q('ribbon-words').textContent, clock: q('ribbon-clock').textContent,
    act: act.textContent.trim(), actName: act.getAttribute('aria-label') || act.textContent.trim(), actH: act.getBoundingClientRect().height,
    openName: q('ribbon-open').getAttribute('aria-label'), all: r.textContent, segs: [...r.querySelectorAll('.wr-seg')].map((s) => s.className.replace('wr-seg ', '')),
    px: parseFloat(getComputedStyle(act).fontSize), wordsPx: parseFloat(getComputedStyle(q('ribbon-words')).fontSize),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
});
const toastText = (page) => page.evaluate(() => document.querySelector('#toast')?.textContent || '');

async function begin(width, height, title = null) {
  const o = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'emergency', clock: '2026-11-19T09:00:00' });
  await o.page.waitForSelector('[data-test="walk-before"]');
  if (title) await o.page.locator('[data-chip="title"]', { hasText: title }).tap();
  await o.page.tap('[data-test="walk-before-ok"]');
  await o.page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  return o;
}
// A step started and done with the walk screen's main button.
async function timeStep(page, name) {
  await page.clock.fastForward(40 * 1000);
  await drawnAs(page, `${name} starts`); await page.tap(main); await drawnAs(page, `${name} done`);
  await page.clock.fastForward(90 * 1000);
  await page.tap(main); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
}
async function leave(page) {
  await page.tap('[data-test="walk-leave"]'); await route(page, '#/home');
  await page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden; });
}
const easy = (r, when) => {
  assert.ok(r.actH >= 44, `${when}: the button is 44 px high or more (${r.actH})`);
  assert.ok(r.px >= 15 && r.wordsPx >= 15, `${when}: 15 px words`);
  assert.ok(r.sideways <= 0, `${when}: no sideways scroll`);
};

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}: Ready on the ribbon: 0:00 standing still, "Patient arrived" is one tap and says what was saved`, async () => {
    const { page, context, errors } = await begin(width, height);
    await page.clock.fastForward(48 * 1000); // the person gets ready: nothing is counted
    await leave(page);
    let r = await ribbon(page);
    assert.equal(r.words, 'Ready', 'not "Waiting" before the patient arrives');
    assert.equal(r.clock, '0:00');
    assert.doesNotMatch(r.all, /Waiting/);
    assert.equal(r.act, 'Patient arrived', 'named for the arrival moment, as on the walk screen');
    assert.doesNotMatch(r.actName, /starts/);
    easy(r, 'ready');
    await page.clock.fastForward(5000);
    assert.equal((await ribbon(page)).clock, '0:00', 'the clock does not tick while Ready');
    await page.locator('[data-test="ribbon-act"]').tap();
    await actIs(page, 'Booked in starts');
    const status = await text(page, '[data-test="ribbon-status"]');
    assert.doesNotMatch(status, /Hands-on|started/, `a moment is not hands-on (${status})`);
    assert.match(status, /Arrived saved/);
    assert.doesNotMatch(await toastText(page), /Hands-on|started/);
    assert.match(await toastText(page), /Arrived saved/);
    const w = await stored(page);
    assert.equal(w.steps.length, 1); assert.equal(w.steps[0].moment, true); assert.equal(w.steps[0].startAt, w.steps[0].endAt, 'one tap, no hands-on time');
    assert.equal(w.current ?? null, null, 'nothing left running');
    r = await ribbon(page);
    assert.equal(r.words, 'Waiting'); assert.equal(r.segs[0], 'is-done');
    // The clock starts at the arrival tap.
    await page.clock.fastForward(10 * 1000);
    await page.waitForFunction(() => document.querySelector('[data-test="ribbon-clock"]').textContent === '0:10');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width}x${height}: a moment as the next step from the ribbon ("Results back") is one tap, done, not hands-on`, async () => {
    const { page, context, errors } = await begin(width, height, 'Arrival by ambulance');
    await drawnAs(page, 'Patient arrived by ambulance'); await page.tap(main);
    for (const name of ['Handover from ambulance crew', 'Booked in', 'Assessed by a nurse', 'Seen by a clinician', 'Tests taken']) await timeStep(page, name);
    await leave(page);
    await page.clock.fastForward(60 * 1000);
    let r = await ribbon(page);
    assert.equal(r.act, 'Results back', 'the button says what happened, not "Results back starts"');
    easy(r, 'before the moment');
    await page.locator('[data-test="ribbon-act"]').tap();
    await actIs(page, 'Decision made starts');
    const status = await text(page, '[data-test="ribbon-status"]');
    assert.doesNotMatch(status, /Hands-on|started/, `a moment is not hands-on (${status})`);
    assert.match(status, /Results back saved/);
    assert.doesNotMatch(await toastText(page), /Hands-on|started/);
    const w = await stored(page);
    const last = w.steps[w.steps.length - 1];
    assert.equal(last.name, 'Results back'); assert.equal(last.moment, true); assert.equal(last.startAt, last.endAt);
    assert.equal(w.current ?? null, null, 'nothing left running');
    r = await ribbon(page);
    assert.equal(r.segs.filter((s) => s === 'is-done').length, 7, 'the moment is a done segment');
    assert.equal(r.segs.includes('is-step'), false);
    assert.equal(r.words, 'Waiting');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width}x${height}: after "Patient left department" the ribbon's clock stands still, nothing waits, and "Finish walk" opens the walk at Finish`, async () => {
    const { page, context, errors } = await begin(width, height);
    await drawnAs(page, 'Patient arrived'); await page.tap(main);
    for (const name of ['Booked in', 'Triage', 'Seen by a clinician', 'Test or scan', 'Results looked at', 'Treatment and advice']) await timeStep(page, name);
    await leave(page);
    await page.clock.fastForward(30 * 1000);
    assert.equal((await ribbon(page)).act, 'Patient left department');
    await page.locator('[data-test="ribbon-act"]').tap();
    await actIs(page, 'Finish walk');
    let r = await ribbon(page);
    assert.doesNotMatch(r.all, /Waiting/, `nothing reads as waiting (${r.all})`);
    assert.doesNotMatch(r.all, /starts/);
    assert.doesNotMatch(await text(page, '[data-test="ribbon-status"]'), /Hands-on|started/);
    assert.equal(r.segs.every((s) => s === 'is-done'), true, `every segment done (${r.segs})`);
    assert.match(r.actName, /^Finish walk/, 'the button is named for what it does');
    easy(r, 'after left');
    // Arrival to leaving, from the stored tap times: 6 steps of 40 s + 90 s, then 30 s before the
    // leaving tap, plus the taps' own time (the page's clock runs on between fast-forwards).
    const tapped = await stored(page);
    const sec = Math.floor((Date.parse(tapped.steps.at(-1).endAt) - Date.parse(tapped.steps[0].startAt)) / 1000);
    assert.ok(sec >= 810 && sec < 840, `arrival to leaving is about 13:30 (${sec} s)`);
    assert.equal(r.clock, `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, 'the ribbon shows arrival to leaving');
    await page.clock.fastForward(45 * 1000);
    assert.equal((await ribbon(page)).clock, r.clock, 'the clock stands still after the patient left');
    const before = await stored(page);
    // The tap opens the walk screen at its Finish button; it does not finish the walk from here.
    await page.locator('[data-test="ribbon-act"]').tap();
    await route(page, '#/process/walk');
    await drawnAs(page, 'Finish walk');
    assert.equal(await page.getAttribute(main, 'data-cmd'), 'ospeli_walks_finish');
    assert.equal(await text(page, '[data-test="walk-timer"]'), r.clock, 'the same clock as the walk screen');
    const w = await stored(page);
    assert.equal(w.status, 'walking', 'the walk is not finished from another page');
    assert.equal(w.steps.length, before.steps.length, 'no step was started');
    // The walk screen's own finish: its "Check the names" step comes first.
    await page.tap(main);
    await page.waitForSelector('[data-test="walk-check-count"]');
    assert.deepEqual(errors, []);
    await context.close();
  });

  // The ribbon also redraws when the saved walk changes. When that redraw lands before the tap's
  // own answer (a slow device), the new state must still be shown with the tap's words, never a
  // bare "Walk: Waiting." (this race failed the tests above about one run in six).
  test(`${width}x${height}: when the saved walk arrives before the tap's answer, the ribbon still says what was saved`, async () => {
    const { page, context, errors } = await begin(width, height);
    await leave(page);
    // Hold the command's answer back 400 ms after the walk is saved (and its change announced).
    await page.evaluate(() => {
      const core = window.ospeli.core; const orig = core.updateMeta.bind(core);
      core.updateMeta = (id, ...rest) => orig(id, ...rest).then((v) => (id === 'process-walks' ? new Promise((ok) => setTimeout(() => ok(v), 400)) : v));
      window.__seen = [];
      const look = () => window.__seen.push({ act: document.querySelector('[data-test="ribbon-act"]').textContent.trim(), said: document.querySelector('[data-test="ribbon-status"]').textContent });
      new MutationObserver(look).observe(document.querySelector('[data-test="walk-ribbon"]'), { childList: true, characterData: true, subtree: true });
    });
    await page.locator('[data-test="ribbon-act"]').tap();
    await actIs(page, 'Booked in starts');
    await page.waitForFunction(() => /Arrived saved/.test(document.querySelector('[data-test="ribbon-status"]').textContent));
    const seen = await page.evaluate(() => window.__seen);
    const shown = seen.filter((s) => s.act === 'Booked in starts');
    assert.ok(shown.length > 0);
    assert.deepEqual(shown.filter((s) => !/Arrived saved/.test(s.said)), [], 'the new state is never shown without the words of the tap');
    assert.equal(seen.some((s) => /^Walk: /.test(s.said)), false, `the state is not spoken over the tap's words (${seen.map((s) => s.said).join(' / ')})`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
