// The public pages against axe-core's WCAG 2.1 A and AA rules, at a phone's width and a desktop's, with every
// folded part open (28 Dec 2026: until now only the app's own screens were checked). axe-core is installed by CI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp } from './helpers.mjs';

let axe = null;
try { axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* not installed here */ }
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const PAGES = ['/', '/start/', '/start/sheets/', '/404.html', '/areas/', '/privacy/', '/areas/process-mapping/', '/areas/outpatients-and-clinics/', '/areas/emergency-department-flow/', '/areas/support-services/'];
for (const width of [390, 1280]) {
  test(`${width} px: no accessibility fault on the public pages`, { skip: axe ? false : 'axe-core is not installed', timeout: 300000 }, async () => {
    const context = await env.browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    const faults = [];
    for (const p of PAGES) {
      await page.goto(`${env.base}${p}`);
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
      await page.evaluate(axe);
      const got = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] }))
        .violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`));
      faults.push(...got.map((f) => `${p} ${f}`));
    }
    assert.deepEqual(faults, []);
    await context.close();
  });
}
