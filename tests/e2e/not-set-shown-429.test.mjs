// ospeli/ospeli#429, the leftovers (Builder night 15, 9 Dec 2026): a step saved with a name and no
// role never reads "Not set" to a person after the walk either. Check the names and the map say "No role
// yet", the Result prints no role and offers "Add the role", and Edit map's role field is empty
// (never the stored word), optional, and offers the department's own roles. What is stored is unchanged.
// Synthetic walk only; the clock is the page's own, moved forward by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.OSPELI_SHOTS;
const shot = async (page, name, fullPage = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }); };
const main = '[data-test="walk-main"]';
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const maps = (page) => page.evaluate(async () => {
  const { runCommand } = await import('./core/commands.js');
  const who = { type: 'human', role: document.documentElement.dataset.role };
  const list = (await runCommand(window.ospeli.core, 'ospeli_maps_list', {}, who)).maps;
  return Promise.all(list.map((m) => runCommand(window.ospeli.core, 'ospeli_maps_get', { mapId: m.id }, who)));
});

for (const [width, height, touch] of [[360, 740, true], [390, 844, true], [1280, 860, false]]) {
  test(`${width} px, day surgery: a step with a name and no role never reads "Not set" on Check the names, the Result or Edit map; the role can stay empty`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, department: 'day-surgery', path: '#/process/walk', clock: '2026-12-07T08:00:00' });
    const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
    await page.waitForSelector('[data-test="walk-before"]');
    await tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await tap(main); await drawnAs(page, 'Admission checks starts');
    // A step of one's own, named "Gowned", saved with no role (the role is optional since 7 Dec).
    await page.clock.fastForward(60000);
    await tap('[data-test="walk-other"]'); await page.waitForSelector('[data-test="walk"][data-state="step"]');
    if (await page.locator('[data-test="walk-extra-later"]').count()) await tap('[data-test="walk-extra-later"]');
    await page.clock.fastForward(60000);
    await tap(main); await page.waitForSelector('[data-test="walk-sheet"]');
    await tap('[data-test="walk-own"]');
    await page.locator('#wk-name').pressSequentially('Gowned');
    await tap('[data-test="walk-save"]');
    await page.waitForSelector('[data-test="walk-flash"]');
    await page.clock.fastForward(45000);

    // Finish: the first walk asks "Check the names". The row says nothing for the role and offers "Add role".
    await tap('[data-test="walk-finish"]');
    await page.waitForSelector('[data-test="walk-check"]');
    const check = await text(page, '[data-test="walk-check"]');
    assert.doesNotMatch(check, /Not set/, 'Check the names never says "Not set"');
    // The row says in plain, quiet words that no role was given; its one button stays "Change", as on
    // every row (Adoption lead: one pattern, and the name can still be put right from it).
    const row = page.locator('[data-test="walk-check-row"][data-n="2"]');
    assert.match((await row.textContent()).replace(/\s+/g, ' '), /^2\. Gowned · No role yet/);
    assert.equal(await row.locator('[data-test="walk-check-no-role"]').count(), 1);
    assert.equal((await row.locator('[data-test="walk-check-change"]').textContent()).trim(), 'Change');
    await row.scrollIntoViewIfNeeded(); await shot(page, `429b-check-${width}`);
    await (touch ? row.locator('[data-test="walk-check-change"]').tap() : row.locator('[data-test="walk-check-change"]').click());
    assert.deepEqual(await row.locator('[data-test="walk-check-role"]').allTextContents(), ['Reception', 'Day-ward nurse', 'Transport assistant', 'Operating-room team', 'Recovery nurse', 'Patient'], 'the department\'s roles, none pressed');
    assert.equal(await row.locator('[data-test="walk-check-role"][aria-pressed="true"]').count(), 0);
    await shot(page, `429b-check-open-${width}`);
    await tap('[data-test="walk-check-later"]');

    // The Result: no "Not set" anywhere; the step offers "Add the role".
    await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    assert.doesNotMatch(await text(page, '#main'), /Not set/, 'the Result never says "Not set"');
    const link = page.locator('[data-test="name-step"]');
    assert.equal(await link.count(), 1);
    assert.equal((await link.textContent()).trim(), 'Add the role');
    // Read out, the name and the link are two things, not "GownedAdd the role".
    assert.doesNotMatch(await text(page, '[data-test="result-table"]'), /GownedAdd|Gowned ·\s*Add/);
    await shot(page, `429b-result-${width}`, true);
    const [m] = await maps(page);
    const step = m.today.steps.find((s) => s.name === 'Gowned');
    assert.equal(step.role, 'Not set', 'what is stored is unchanged: the map keeps its own word for "no role given"');

    // Edit map, opened at the role: the field is empty, says what it is for, and offers the department's roles.
    await link.click();
    await page.waitForSelector('#st-role');
    assert.equal(await page.inputValue('#st-role'), '', 'never the literal words in the field');
    assert.equal(await page.getAttribute('#st-role', 'required'), null, 'a step saved with no role can stay so');
    assert.equal(await text(page, 'label[for="st-role"]'), 'Who does it (optional: a role, never a name)', '"optional" is in the label, where it stays while typing');
    const offered = await page.locator('#st-roles option').evaluateAll((o) => o.map((x) => x.value));
    for (const r of ['Reception', 'Day-ward nurse', 'Transport assistant', 'Operating-room team', 'Recovery nurse']) assert.ok(offered.includes(r), `${r} is offered (${offered})`);
    assert.ok(!offered.includes('Not set'), '"Not set" is not a role to choose');
    assert.doesNotMatch(await text(page, '#main'), /Not set/, 'Edit map never says "Not set"');
    assert.match(await text(page, '#main'), /No role yet/, 'the map says so in plain words where a role would be');
    await shot(page, `429b-edit-${width}`);
    await shot(page, `429b-edit-whole-${width}`, true);
    // The name is changed and the role left empty: saved, not refused.
    await page.fill('#st-name', 'Gowned and checked');
    await page.locator('#st-name').press('Enter');
    await waitUntil(page, async () => {
      const { runCommand } = await import('./core/commands.js');
      const who = { type: 'human', role: document.documentElement.dataset.role };
      const id = (await runCommand(window.ospeli.core, 'ospeli_maps_list', {}, who)).maps[0].id;
      return (await runCommand(window.ospeli.core, 'ospeli_maps_get', { mapId: id }, who)).today.steps.some((s) => s.name === 'Gowned and checked');
    });
    let after = (await maps(page))[0].today.steps.find((s) => s.name === 'Gowned and checked');
    assert.equal(after.role, 'Not set');
    assert.doesNotMatch(await text(page, '#main'), /Not set/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
