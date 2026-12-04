// The first-screen helpers checked in a real browser (ospeli/ospeli#231): a pinned control passes
// assertPinnedOnScreen only when it is fixed or sticky and wholly on the screen; an element in the
// page's flow fails it, however near the top; and fitsFirstScreen fails an element that ends 10 px
// above the fold, because a first-screen check keeps 30 px to spare.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, fitsFirstScreen, assertPinnedOnScreen, pinnedOnScreen, assertShownInView } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const PAGE = `<!doctype html><meta name="viewport" content="width=device-width">
<style>body { margin: 0; font: 16px sans-serif; } button { height: 48px; }</style>
<div style="position: sticky; top: 0"><button id="sticky">Sticky</button></div>
<main style="height: 2000px">
  <button id="flow" style="position: absolute; top: 10px">In the page's flow</button>
  <button id="fold" style="position: absolute; top: 582px">Ends 10 px above the fold</button>
  <button id="room" style="position: absolute; top: 562px">Ends 30 px above the fold</button>
  <button id="below" style="position: absolute; top: 900px">Below the fold</button>
</main>
<div id="bar" style="position: fixed; left: 0; right: 0; bottom: 0"><button id="in-bar">In a fixed bar</button></div>
<button id="fixed" style="position: fixed; left: 0; bottom: 60px">Fixed</button>
<button id="half" style="position: fixed; left: 0; bottom: -20px">Fixed, half off</button>`;

test('360 by 640: the pinned helper passes only fixed or sticky controls wholly on the screen; 10 px from the fold does not fit the first screen', async () => {
  const context = await env.browser.newContext({ viewport: { width: 360, height: 640 } });
  const page = await context.newPage();
  await page.setContent(PAGE);
  const at = (id) => page.locator(`#${id}`);
  const fails = async (fn, re, what) => { await assert.rejects(fn, re, what); };

  // Pinned: fixed, inside a fixed bar, sticky.
  await assertPinnedOnScreen(at('fixed'), 'a fixed button');
  await assertPinnedOnScreen(at('in-bar'), 'a button in a fixed bar');
  await assertPinnedOnScreen(at('sticky'), 'a sticky button');
  assert.equal(await pinnedOnScreen(at('fixed')), '');
  // Not pinned: wholly on the screen, near the top, but in the page's flow.
  await fails(() => assertPinnedOnScreen(at('flow'), 'a button in the flow'), /a button in the flow: not pinned/, 'a non-fixed element fails');
  await fails(() => assertPinnedOnScreen(at('fold'), 'near the fold'), /not pinned/, 'so the pinned helper is no way round the 30 px rule');
  // Pinned, but partly off the screen; or not there at all.
  await fails(() => assertPinnedOnScreen(at('half'), 'half off'), /pinned \(fixed\) but not wholly on the screen/);
  await fails(() => assertPinnedOnScreen(at('nothing'), 'missing'), /missing: not found/);

  // First screen: 10 px to spare fails, 30 px fits, below the fold fails.
  const box = async (id) => at(id).boundingBox();
  assert.equal(Math.round((await box('fold')).y + (await box('fold')).height), 630, 'the button ends 10 px above the fold');
  assert.equal(fitsFirstScreen(await box('fold'), 640), false, '10 px from the fold does not fit the first screen');
  assert.equal(fitsFirstScreen(await at('fold').evaluate((e) => e.getBoundingClientRect()), 640), false, 'nor as a measured rectangle');
  assert.equal(fitsFirstScreen(await box('room'), 640), true, '30 px from the fold fits');
  assert.equal(fitsFirstScreen(await box('below'), 640), false, 'below the fold does not');

  // Shown in view: as the page is now, scrolled or not.
  await assertShownInView(at('flow'), 'at the top');
  await fails(() => assertShownInView(at('below'), 'below'), /below: not wholly in view/);
  await page.evaluate(() => document.querySelector('#below').scrollIntoView({ block: 'center' }));
  await assertShownInView(at('below'), 'after it is scrolled into view');
  await context.close();
});
