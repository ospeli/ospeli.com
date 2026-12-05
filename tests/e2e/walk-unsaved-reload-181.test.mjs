// ospeli/ospeli#181 point 3, the part still open after design/walk-gate: words chosen or typed in a
// sheet and not yet saved come back after a reload (a phone that locked, a tab reopened). Synthetic
// outpatient walks on a phone; the page's own clock is moved by the test. Nothing is saved to the
// walk until the person saves, as before: the unsaved words are kept on this phone only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);
const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const pressed = (page, sel = '[data-chip][aria-pressed="true"]') => page.locator(sel).allTextContents();
async function reload(page) {
  await page.reload(); await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('[data-test="walk"]');
}

async function begin(width, height) {
  const o = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'outpatients', clock: '2026-11-19T09:00:00' });
  const { page } = o;
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  // "Patient arrived" is a one-tap moment: the clock starts.
  await page.tap(main);
  await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
  return o;
}

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} px: a role tapped, a step typed under "More options" and a tick, not yet saved, are all back after a reload (#181 point 3)`, async () => {
    const { context, page, errors } = await begin(width, height);
    // A step not on the list, ended unnamed: the naming sheet opens.
    await page.clock.fastForward(60000);
    await page.tap('[data-test="walk-other"]'); await state(page, 'step');
    await page.tap('[data-test="walk-extra-later"]');
    await page.clock.fastForward(60000);
    await page.tap(main); await state(page, 'waiting');
    await page.waitForSelector('[data-test="walk-sheet"]');
    const role = (await page.locator('[data-test="walk-row-role"] [data-chip="role"]').first().textContent()).trim();
    await page.locator('[data-test="walk-row-role"] [data-chip="role"]').first().tap();
    await page.tap('[data-test="walk-own"]');
    await page.waitForSelector('#wk-name');
    await page.fill('#wk-name', 'Phoned the ward');
    await page.check('#wk-msg');
    // Nothing is saved yet.
    assert.deepEqual((await stored(page))[0].steps.map((s) => [s.name, s.role]).at(-1), [null, null]);

    // The phone locks; the tab is reloaded a minute later.
    await page.clock.fastForward(60000);
    await reload(page);
    await page.waitForSelector('[data-test="walk-sheet"]');
    assert.equal(await page.getAttribute('[data-test="walk-more"]', 'aria-expanded'), 'true', '"More options" is open again');
    assert.equal(await page.inputValue('#wk-name'), 'Phoned the ward', 'the typed step is back');
    assert.deepEqual(await pressed(page, '[data-test="walk-row-role"] [aria-pressed="true"]'), [role], 'the tapped role is back');
    assert.equal(await page.isChecked('#wk-msg'), true, 'the tick is back');

    // Save stores what the person chose, never anything else.
    await page.tap('[data-test="walk-save"]');
    await page.waitForSelector('[data-test="walk-sheet"]', { state: 'detached' });
    const st = (await stored(page))[0].steps.at(-1);
    assert.deepEqual([st.name, st.role, !!st.msg], ['Phoned the ward', role, true]);
    // Saved: a later reload opens no sheet.
    await reload(page);
    assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360 px: the name and role of a step of the person\'s own, typed while it runs, are back after a reload and go with the step (#181 point 3)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await page.clock.fastForward(60000);
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.fill('#wk-xname', 'Fetched a wheelchair');
  const role = (await page.locator('[data-chip="xrole"]').first().textContent()).trim();
  await page.locator('[data-chip="xrole"]').first().tap();
  await page.clock.fastForward(30000);
  await reload(page);
  await state(page, 'step');
  await page.waitForSelector('[data-test="walk-extra"]');
  assert.equal(await page.inputValue('#wk-xname'), 'Fetched a wheelchair', 'the typed name is back');
  assert.deepEqual(await pressed(page, '[data-chip="xrole"][aria-pressed="true"]'), [role], 'the tapped role is back');
  // "Step done" keeps them with the step.
  await page.clock.fastForward(30000);
  await page.tap(main); await state(page, 'waiting');
  const st = (await stored(page))[0].steps.at(-1);
  assert.deepEqual([st.name, st.role], ['Fetched a wheelchair', role]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('360 px: a walk name typed and not yet saved is back after a reload, and Save names the walk (#181 point 3)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await page.tap('[data-test="walk-rename"]');
  await page.fill('#wk-rename', 'Outpatient blood test');
  await reload(page);
  await page.waitForSelector('[data-test="walk-rename-form"]');
  assert.equal(await page.inputValue('#wk-rename'), 'Outpatient blood test');
  await page.tap('[data-test="walk-rename-save"]');
  await page.waitForSelector('[data-test="walk-rename-form"]', { state: 'detached' });
  assert.equal((await stored(page))[0].title, 'Outpatient blood test');
  // Saved: a later reload opens no form.
  await reload(page);
  assert.equal(await page.locator('[data-test="walk-rename-form"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
