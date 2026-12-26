// ospeli/ospeli#218 (design audit, 1 Dec; a process-walk facilitator with a stopwatch, on a phone):
// a short paused walk read "under 1 min waiting (1% of the time seen on this walk)" and "under 1 min"
// on every row. The share is now worked out from the seconds and times under a minute say seconds,
// the same on the screen, the table, Copy as text and the print view. The walk is made through the
// command layer with the page's clock moved by hand: synthetic pharmacy steps and times only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const SHOTS = process.env.SHOTS_218 || null;

const NAMES = [['Prescription handed in', 'Patient'], ['Checked', 'Pharmacy staff'], ['Labelled', 'Pharmacy staff'], ['Picked', 'Pharmacy staff'], ['Final check', 'Pharmacist'], ['Handed over', 'Pharmacist']];
// [wait, hands-on, pause during the wait: [seen before it, not seen]]. Waiting 21 s, hands-on 15 s, not seen 4 s.
const AUDIT = [[3, 2], [4, 3], [9, 3, [5, 4]], [2, 2], [2, 3], [1, 2]];
const SECONDS_SHARE = Math.round((100 * 21) / (21 + 15)); // 58: waiting over the time seen

async function walkAudit(page) {
  await run(page, 'ospeli_walks_start', { title: 'Prescription', guidanceSeen: true, department: 'pharmacy' });
  for (const [i, [wait, work, pause]] of AUDIT.entries()) {
    if (pause) {
      await page.clock.fastForward(pause[0] * 1000); await run(page, 'ospeli_walks_pause');
      await page.clock.fastForward(pause[1] * 1000); await run(page, 'ospeli_walks_resume');
      await page.clock.fastForward((wait - pause[0]) * 1000);
    } else await page.clock.fastForward(wait * 1000);
    await run(page, 'ospeli_walks_step_start');
    await page.clock.fastForward(work * 1000);
    await run(page, 'ospeli_walks_step_done');
    await run(page, 'ospeli_walks_step_name', { name: NAMES[i][0], role: NAMES[i][1] });
  }
  return run(page, 'ospeli_walks_finish');
}

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} by ${height}: a short paused walk's share is from the seconds, and no "under 1 min" where the seconds are known`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', width, height, touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-01T09:00:00Z', department: 'pharmacy' });
    const { mapId } = await walkAudit(page);
    await page.goto(`${env.appUrl}#/process/${mapId}`);
    await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    const totals = flat(await page.textContent('[data-test="walk-answer"] .wa-big + .wa-line'));
    const share = Number(totals.match(/\((\d+)% of the time seen on this walk\)/)?.[1]);
    assert.ok(Math.abs(share - SECONDS_SHARE) <= 2, `share ${share}% beside ${SECONDS_SHARE}% from the seconds: "${totals}"`);
    // #430: the walk was paused during a wait, so its one waiting total says "at least" here as on its own line in Copy as text.
    assert.equal(totals, 'at least 21 s waiting (58% of the time seen on this walk) · 15 s hands-on');
    const answer = flat(await page.textContent('[data-test="walk-answer"]'));
    assert.match(answer, /40 s start to finish on this walk/);
    assert.match(answer, /4 s not seen \(walk paused\): not counted as waiting or hands-on\./);
    // A quick try names its longest short wait (paused during it: "at least"), never "No wait" above a waiting share.
    assert.match(answer, /Longest wait: at least 9 s before “[^”]+”\. A quick try: real waits are usually longer\./);
    assert.doesNotMatch(answer, /No wait of/);
    const table = flat(await page.innerText('[data-test="result-table"]'));
    assert.match(table, /wait at least 9 s · 3 s/);
    assert.match(table, /wait 3 s · 2 s/);
    const panel = flat(await page.innerText('[data-test="result-panel"]'));
    assert.doesNotMatch(`${answer} ${table} ${panel}`, /under 1 min/);
    if (SHOTS) { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: `${SHOTS}/result-218-${width}x${height}.png`, fullPage: true }); }
    // Copy as text says the same.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.tap('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.ok(copied.includes('at least 21 s waiting (58% of the time seen on this walk) · 15 s hands-on'), copied);
    assert.match(copied, /: wait at least 9 s · 3 s\n/);
    assert.doesNotMatch(copied, /under 1 min/);
    // Phone rules: no sideways scroll, text 15 px or more outside captions, the 360 px height limit.
    await page.evaluate(() => window.scrollTo(0, 0));
    const look = await page.evaluate(() => {
      const px = (e) => parseFloat(getComputedStyle(e).fontSize);
      const texts = [...document.querySelectorAll('.result-head *, [data-test="result-panel"] *')].filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
      return { sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: texts.filter((e) => px(e) < 15 && !e.closest('caption')).map((e) => `${e.tagName}.${e.className}:${px(e)}`),
        tall: Math.round(document.querySelector('[data-test="result-panel"]').getBoundingClientRect().bottom - document.querySelector('.result-head').getBoundingClientRect().top) };
    });
    assert.ok(look.sw <= 0, `sideways scroll ${look.sw}`);
    assert.deepEqual(look.small, []);
    if (width === 360) assert.ok(look.tall <= 2.5 * 640, `the Result tab is ${look.tall} px tall`);
    // Print: the same words on paper.
    await page.emulateMedia({ media: 'print' });
    const printed = flat(await page.innerText('[data-test="walk-answer"]'));
    assert.match(printed, /at least 21 s waiting \(58% of the time seen on this walk\) · 15 s hands-on/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
