// ospeli/ospeli#335 (split from #166 item 6): the page and Me call it "AI helpers", but the browser
// tab said "Agents · Ospeli" (the registry name). The tab and every list built from the registry now
// say "AI helpers". The route (#/agents) and the command names (ospeli_agents_*) stay as they are.
// Checked at 360, 390 and 1280 px. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { moduleById } from '../../web/app/modules/registry.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('the registry names the page "AI helpers" and keeps its id (#335)', () => {
  assert.equal(moduleById('agents').name, 'AI helpers');
});

for (const [width, height] of [[360, 740], [390, 844], [1280, 860]]) {
  test(`${width}px: #/agents has the tab title "AI helpers · Ospeli" and the page heading says the same (#335)`, async () => {
    const phone = width < 641;
    const { context, page, errors } = await openPage(env, { width, height, touch: phone, path: '#/agents', clock: '2026-11-10T14:00:00Z' });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/agents' && document.querySelector('main h1'));
    assert.equal(await page.title(), 'AI helpers · Ospeli');
    assert.equal((await page.textContent('main h1')).trim(), 'AI helpers');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
