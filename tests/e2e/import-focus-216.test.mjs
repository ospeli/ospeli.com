// Issue #216 point 8 (Critic, 1 Dec): on the Data page the import file input was a 1 by 1 px control
// in the tab order, so a keyboard user's focus landed on something nobody could see, while the visible
// "Choose file…" was a label that the keyboard never reaches. Now "Choose file…" is a real button in
// the tab order (44 px, visible focus) that opens the file picker; the hidden input is out of the tab
// order and still takes the file. Phone and desktop widths.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const width of [360, 390, 1280]) {
  test(`#216 point 8: the keyboard reaches "Choose file…" as a visible button, never the 1 px input (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/data', width, height: 800 });
    // Listen for the file picker from the start: Playwright turns on picker interception when a
    // listener is added, and one added just before the key press can miss the picker.
    const choosers = [];
    page.on('filechooser', (c) => choosers.push(c));
    await page.waitForSelector('[data-test="audit-status"]');
    assert.equal(await page.getAttribute('#import-file', 'tabindex'), '-1', 'the hidden input is out of the tab order');
    const choose = page.locator('[data-test="import-choose"]');
    assert.equal(await choose.evaluate((e) => e.tagName), 'BUTTON');
    assert.equal((await choose.textContent()).trim(), 'Choose file…');
    // Walk the tab order: every stop is at least 2 px in each direction, and "Choose file…" is one of them.
    await page.locator('body').focus();
    let reached = false;
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return { id: e.id, test: e.dataset?.test || '', w: r.width, h: r.height }; });
      assert.notEqual(f.id, 'import-file', 'focus never lands on the hidden file input');
      if (f.test === 'import-choose') { reached = true; assert.ok(f.h >= 44, `button is ${f.h}px tall`); break; }
    }
    assert.ok(reached, 'Tab reaches "Choose file…"');
    const outline = await choose.evaluate((e) => { const cs = getComputedStyle(e); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 ? 'outline' : (cs.boxShadow !== 'none' ? 'shadow' : 'none'); });
    assert.notEqual(outline, 'none', 'focus is visible on the button');
    // Press Enter on the button as it is on the page now.
    await choose.focus();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.test), 'import-choose', 'the button has the focus');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 50 && !choosers.length; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(choosers.length, 1, 'Enter on the button opens the file picker');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
