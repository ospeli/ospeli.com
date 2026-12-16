// The deploy copy (scripts/build-dist.mjs: comments and extra spaces taken out of the shipped
// JavaScript and CSS, cold-start gate, panel call 16 Dec 2026) opens a new phone on the clinic queue
// at 390x844 with no page or console errors, as the source does, and its first screen fetches fewer
// bytes of JavaScript and CSS. Prints both totals for the run's log. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { startApp } from './helpers.mjs';
import { buildDist } from '../../scripts/build-dist.mjs';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: clinics are running
let tmp; let source; let dist;
before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'ospeli-dist-e2e-'));
  const report = await buildDist({ src: WEB, out: path.join(tmp, 'dist') });
  assert.deepEqual(report.keptAsIs, []);
  source = await startApp({ root: WEB });
  dist = await startApp({ root: path.join(tmp, 'dist') });
});
after(async () => {
  await source?.close(); await dist?.close();
  if (tmp) await rm(tmp, { recursive: true, force: true });
});

const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });

// A new phone (the app's own first example), first screen: the clinic queue. Returns the JavaScript
// and CSS files the page fetched to draw it, and their bytes as served from that folder.
async function firstScreen(env, root) {
  const context = await env.browser.newContext({ ospeliExample: null, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
    const page = await context.newPage();
    await page.clock.install({ time: new Date(CLOCK) });
    const errors = []; const fetched = new Set();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { const p = new URL(r.url()).pathname; if (/\.(m?js|css)$/.test(p)) fetched.add(p); });
    await page.goto(env.appUrl);
    await page.waitForSelector('html[data-ready="true"]');
    if (await page.locator('#dept-sheet[open][data-asking="first"]').count()) {
      await page.locator('#dept-sheet [data-test="dept-close"]').press('Enter');
      await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
    }
    if (!/^#\/clinics/.test(await page.evaluate(() => document.documentElement.dataset.route || ''))) {
      await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    }
    await onQueue(page);
    // What the queue holds, as its parts (not its words, which name minutes that run on).
    const parts = await page.evaluate(() => [...document.querySelectorAll('#main [data-test]')].map((e) => e.dataset.test).join(' '));
    assert.deepEqual(errors, []);
    const files = [...fetched].sort();
    let size = 0;
    for (const f of files) size += (await stat(path.join(root, decodeURIComponent(f)))).size;
    return { parts, files, size };
  } finally {
    await context.close();
  }
}

test('the deploy copy opens a new phone on the clinic queue at 390x844 with no errors, as the source does, with fewer bytes', { timeout: 240000 }, async () => {
  const a = await firstScreen(source, WEB);
  const b = await firstScreen(dist, path.join(tmp, 'dist'));
  console.log(`# first screen (clinic queue, 390x844): source ${a.files.length} JS/CSS files ${a.size} bytes; deploy copy ${b.files.length} files ${b.size} bytes; saved ${a.size - b.size} bytes`);
  assert.ok(a.files.length > 5, `files fetched: ${a.files.length}`);
  assert.deepEqual(b.files, a.files, 'the same files are fetched');
  assert.equal(b.parts, a.parts, 'the clinic queue has the same parts');
  assert.ok(a.parts.length > 0);
  assert.ok(b.size < a.size, 'the deploy copy is smaller');
});
