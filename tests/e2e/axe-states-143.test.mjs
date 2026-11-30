// Issue ospeli/ospeli#143 (split from #90 point 4): run axe-core on the states a route-by-route
// check does not reach. tests/e2e/premerge.test.mjs runs axe on every built page as it first
// opens; this file opens the states a person gets to with a tap: the bed dialog, Find a bed,
// a process map, a job in progress, and the two previews (demo/bed-board/, demo/ed-flow/).
// At 360, 390 and 1280 px. A serious or critical WCAG 2.1 A/AA fault fails the test.
//
// Faults the page already has before the tap are on tests/premerge-known.json (the ratchet that
// file's header describes) and are not counted again here: this file is about what the open state
// adds. axe-core is installed by the pipeline (.github/workflows/nightly.yml) and locally with
//   npm install --no-save --no-package-lock axe-core@4.14.1
// Without it, the tests skip and say so. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* skipped below */ }
const SKIP = axeSource ? false : 'axe-core is not installed: run npm install --no-save --no-package-lock axe-core@4.14.1';
const known = JSON.parse(readFileSync(new URL('../premerge-known.json', import.meta.url), 'utf8'));
const WIDTHS = [360, 390, 1280];

let env;
before(async () => { if (!SKIP) env = await startApp(); });
after(async () => { if (env) await env.close(); });

// Serious and critical faults only, each named by rule and kind of element (as premerge does),
// with the node's HTML and axe's summary so a red run says what to fix.
async function seriousFaults(page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    const sig = (sel) => {
      const n = typeof sel === 'string' ? document.querySelector(sel) : null;
      if (!n) return String(sel).slice(0, 60);
      const cls = [...n.classList].sort().slice(0, 4).join('.');
      return n.tagName.toLowerCase() + (cls ? `.${cls}` : n.id ? `#${n.id}` : '');
    };
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes.map((node) => ({
      key: `${v.id}: ${sig(node.target[node.target.length - 1])}`,
      detail: `${v.id} (${v.impact}) ${node.html.slice(0, 160)} | ${(node.failureSummary || '').replace(/\s+/g, ' ').slice(0, 200)}`,
    })));
  });
}
// A fault in a file this fix could not change, by rule AND element (never a whole rule), each with
// the issue it is reported on. Delete the line when that file is fixed; never add one to make a
// test pass.
//   - The process map's step buttons (web/app/modules/process.js, the Module crew's file) say
//     "Step 1: <name>, <role>, waits ..." while the step shows "Step 1 / <name> / waits ...": the
//     role sits between the shown words (label in name, WCAG 2.5.3). Reported on ospeli/ospeli#143.
const NOT_MINE = [['label-content-name-mismatch', /^button(\.[\w-]+)*\.pm-step(\.|$)/]];
const fresh = (faults, route) => {
  const ok = new Set(known.pages?.[route]?.axe || []);
  const mine = (f) => !NOT_MINE.some(([rule, el]) => f.key.startsWith(`${rule}: `) && el.test(f.key.slice(rule.length + 2)));
  return [...new Map(faults.filter((f) => !ok.has(f.key) && mine(f)).map((f) => [f.key, f.detail])).values()];
};
const phone = (w) => w < 1024;
const app = (width, path) => openPage(env, { width, height: phone(width) ? 780 : 860, path, clock: '2026-11-09T00:40:00Z', touch: phone(width) });
const tap = async (page, loc, width) => { if (phone(width)) await loc.tap(); else await loc.click(); };

for (const width of WIDTHS) {
  test(`#143 axe at ${width} px: the bed dialog open`, { skip: SKIP }, async () => {
    const { context, page } = await app(width, '#/beds/ward-a1');
    await page.waitForSelector('[data-test="bed-grid"] .bed');
    await page.focus('.bed');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog[open] [data-action]');
    const faults = fresh(await seriousFaults(page), '#/beds');
    await context.close();
    assert.deepEqual(faults, []);
  });

  test(`#143 axe at ${width} px: Find a bed open`, { skip: SKIP }, async () => {
    const { context, page } = await app(width, '#/beds');
    await setRole(page, 'bed-manager');
    await page.waitForSelector('[data-find]');
    await page.locator('[data-find]').first().focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.banner');
    const faults = fresh(await seriousFaults(page), '#/beds');
    await context.close();
    assert.deepEqual(faults, []);
  });

  test(`#143 axe at ${width} px: a process map open`, { skip: SKIP }, async () => {
    const { context, page } = await app(width, '#/process');
    await page.waitForSelector('[data-test="map-chooser"]');
    await tap(page, page.locator('[data-from="discharge"]'), width);
    await page.waitForSelector('[data-test="pm-stats"]');
    const faults = fresh(await seriousFaults(page), '#/process');
    await context.close();
    assert.deepEqual(faults, []);
  });

  test(`#143 axe at ${width} px: a job in progress`, { skip: SKIP }, async () => {
    const { context, page } = await app(width, '#/engineering');
    await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const nurse = { type: 'human', role: 'ward-nurse' };
      for (const [assetId, fault, priority] of [['asset-a1-sink-1', 'Tap leaking', 'urgent'], ['asset-b1-sink-1', 'Tap leaking', 'high'], ['asset-a2-ac-1', 'AC not cooling', 'routine']]) {
        await runCommand(window.ospeli.core, 'ospeli_workorders_report_fault', { assetId, fault, priority }, nurse);
      }
    });
    await page.clock.fastForward('30:00:00');
    await setRole(page, 'estates-tech');
    const card = page.locator('[data-test="wo-queue"][data-role="estates-tech"] [data-test="next-card"][data-mode="suggest"]');
    await card.waitFor();
    await tap(page, card.locator('[data-cmd="ospeli_workorders_start"]'), width);
    await page.waitForSelector('[data-test="next-card"][data-mode="started"]');
    const faults = fresh(await seriousFaults(page), '#/engineering');
    await context.close();
    assert.deepEqual(faults, []);
  });

  for (const [path, ready, open] of [
    ['/demo/bed-board/', '.bed', async (page) => { await page.locator('.bed').first().click(); await page.waitForSelector('.sheet'); }],
    ['/demo/ed-flow/', '#stats .stat', null],
  ]) {
    test(`#143 axe at ${width} px: preview ${path}${open ? ', as opened and with a bed open' : ''}`, { skip: SKIP }, async () => {
      const context = await env.browser.newContext({ viewport: { width, height: 860 } });
      const page = await context.newPage();
      await page.goto(env.base + path);
      await page.waitForSelector(ready);
      const all = (await seriousFaults(page)).map((f) => f.detail);
      if (open) { await open(page); all.push(...(await seriousFaults(page)).map((f) => f.detail)); }
      await context.close();
      assert.deepEqual([...new Set(all)], []);
    });
  }
}
