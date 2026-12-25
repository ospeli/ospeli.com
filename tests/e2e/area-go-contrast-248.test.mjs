// ospeli/ospeli#248 item 1 (Critic, 4 Dec): the "Open the app" button on the area pages was white on
// coral, 3.7:1, under the 4.5:1 the quality bar asks for text. The rule lives in
// scripts/build_areas.py, so it was on every area page that links to the app. axe-core's colour
// contrast rule is run on the button at 360, 390 and 1280 px on two area pages, and every generated
// area page with the button is read for the same white-on-coral pair, so it cannot come back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp } from './helpers.mjs';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AREAS = new URL('../../web/areas/', import.meta.url);

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const width of [360, 390, 1280]) {
  for (const path of ['/areas/supply-chain-stores/', '/areas/process-mapping/']) {
    test(`#248: ${path} at ${width} px: the app button passes axe colour contrast and stays a 44 px target`, async () => {
      const mobile = width < 641;
      const context = await env.browser.newContext({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });
      const page = await context.newPage();
      await page.goto(`${env.base}${path}`);
      await page.waitForSelector('a.btn');
      await page.evaluate(axeSource);
      const out = await page.evaluate(async () => {
        const res = await window.axe.run({ include: [['a.btn']] }, { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] });
        const go = document.querySelector('a.btn');
        const r = go.getBoundingClientRect();
        return { faults: res.violations.flatMap((v) => v.nodes.map((n) => n.failureSummary)), height: r.height, size: parseFloat(getComputedStyle(go).fontSize) };
      });
      await context.close();
      assert.deepEqual(out.faults, [], 'no colour contrast fault on the app button');
      assert.ok(out.height >= 44, `a 44 px target (${out.height})`);
      assert.ok(out.size >= 15, `text 15 px or more (${out.size})`);
    });
  }
}

test('#248: the shared stylesheet never draws the button as white text on coral, and no page has a style of its own', () => {
  const pages = readdirSync(AREAS, { withFileTypes: true }).filter((d) => d.isDirectory())
    .map((d) => new URL(`${d.name}/index.html`, AREAS)).filter((u) => existsSync(u));
  let withButton = 0;
  for (const rule of readFileSync(new URL('../../web/site.css', import.meta.url), 'utf8').match(/\.btn[^{,]*\{[^}]*\}/g)) {
    const coral = /background:\s*(var\(--coral\)|#E0583E)/i.test(rule);
    const white = /(^|[;{\s])color:\s*(#fff\b|#ffffff\b|white\b)/i.test(rule);
    assert.ok(!(coral && white), `white on coral (${rule})`);
  }
  for (const u of pages) {
    const html = readFileSync(u, 'utf8');
    if (!html.includes('class="btn"')) continue;
    withButton += 1;
    assert.doesNotMatch(html, /<style|style="/, `${u.pathname}: styles come from site.css only`);
  }
  assert.ok(withButton >= 10, `area pages with the app button were read (${withButton})`);
});
