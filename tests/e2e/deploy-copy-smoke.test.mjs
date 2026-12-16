// The deploy copy (scripts/build-dist.mjs: comments and extra spaces taken out of the shipped
// JavaScript and CSS, cold-start gate, panel call 16 Dec 2026) opens a new phone on the clinic queue
// at 390x844 with no page or console errors, as the source does, and its first screen fetches fewer
// bytes of JavaScript and CSS. Prints both totals for the run's log. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { startApp, openPage } from './helpers.mjs';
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

// A new phone (the app's own first example), first screen: the clinic queue. Returns the bytes of
// JavaScript and CSS the page fetched to draw it.
async function firstScreen(env) {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    if (!/^#\/clinics/.test(await page.evaluate(() => document.documentElement.dataset.route || ''))) {
      await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    }
    await onQueue(page);
    // What the queue holds, as its parts (not its words, which name minutes that run on).
    const parts = await page.evaluate(() => [...document.querySelectorAll('#main [data-test]')].map((e) => e.dataset.test).join(' '));
    const bytes = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter((e) => /\.(m?js|css)(\?|$)/.test(e.name))
      .reduce((n, e) => ({ files: n.files + 1, size: n.size + e.decodedBodySize }), { files: 0, size: 0 }));
    assert.deepEqual(errors, []);
    return { parts, ...bytes };
  } finally {
    await context.close();
  }
}

test('the deploy copy opens a new phone on the clinic queue at 390x844 with no errors, as the source does, with fewer bytes', { timeout: 240000 }, async () => {
  const a = await firstScreen(source);
  const b = await firstScreen(dist);
  console.log(`# first screen (clinic queue, 390x844): source ${a.files} JS/CSS files ${a.size} bytes; deploy copy ${b.files} files ${b.size} bytes; saved ${a.size - b.size} bytes`);
  assert.equal(b.files, a.files, 'the same files are fetched');
  assert.equal(b.parts, a.parts, 'the clinic queue has the same parts');
  assert.ok(a.parts.length > 0);
  assert.ok(b.size < a.size, 'the deploy copy is smaller');
});
