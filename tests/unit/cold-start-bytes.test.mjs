// Byte guard for the cold start (panel 28 Dec 2026, decision 1: start-up speed left as it is, plus a
// byte guard; docs/decisions/2026-12-28-panel-remaining-picks.md in the docs repo). A new phone's
// first screen, as shipped, must not grow by more than 3% over the figure stored below without
// someone choosing to let it.
// What is measured: the deploy copy (scripts/build-dist.mjs, the same build the package job in
// .github/workflows/nightly.yml publishes and the gate job in batch-test.yml times), each file gzipped
// on its own as the static host sends it (zlib's default level, as speed-report's gzip front does):
//   - app/index.html;
//   - the files it asks for itself: its scripts (boot.js, app.js), its style sheet and every
//     modulepreload and preload link in its head (not the icons or the manifest);
//   - the first-screen list boot.js asks for on a new phone (no saved release, a plain address; run
//     here with a fake page, as tests/unit/cold-start-boot-preload.test.mjs does), taken at the hour
//     of the week whose walks file makes the total largest.
// The fonts are not counted: a new phone asks for them after its first screen (boot.js).
// Synthetic data only (the example files shipped in web/app/data are made up).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildDist } from '../../scripts/build-dist.mjs';

// Today's figure, 28 Dec 2026 (main b904902b): gzip bytes of the files above in the deploy copy.
// To change it on purpose (a first-screen file has to grow, or has shrunk and the guard should
// follow it down): run this test, read the "measured" line it prints, put that number here and say
// why in the commit message. Do not raise it only to make a red run green.
const TODAY_GZIP_BYTES = 285980;
const ALLOWED = 1.03; // today's figure plus 3%

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The local files index.html asks for in its head and with its scripts: src of every <script>, href
// of the style sheet and of every modulepreload or preload link.
function indexFiles(html) {
  const files = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) files.push(m[1]);
  for (const m of html.matchAll(/<link\b[^>]*>/g)) {
    const rel = m[0].match(/\brel="([^"]+)"/)?.[1];
    const href = m[0].match(/\bhref="([^"]+)"/)?.[1];
    if (href && ['stylesheet', 'modulepreload', 'preload'].includes(rel)) files.push(href);
  }
  return files.filter((f) => !/^(?:[a-z]+:|\/\/|#)/i.test(f));
}

// boot.js run as a new phone's page would run it (no service worker in charge, a plain address, the
// example's file loaded); the files it puts in the head, fonts aside.
function bootFiles(src, now) {
  const head = [];
  const el = () => ({ setAttribute() {}, removeAttribute() {}, appendChild() {} });
  const document = {
    documentElement: { removeAttribute() {}, setAttribute() {}, dataset: {} },
    head: { appendChild: (l) => head.push(l) },
    createElement: () => el(),
    querySelector: () => null,
  };
  const window = { addEventListener() {} };
  window.top = window; window.self = window;
  vm.runInNewContext(src, { window, document, navigator: { serviceWorker: { controller: null } }, location: { hash: '', hostname: 'example.invalid' }, setTimeout() {}, Date: class extends Date { static now() { return now; } } });
  head.find((l) => l.href?.endsWith('.json') && l.onload)?.onload();
  return head.filter((l) => l.as !== 'font').map((l) => l.href);
}

test(`a new phone's first-screen files, as shipped and gzipped, stay within today's figure plus 3%`, { timeout: 5 * 60e3 }, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-cold-bytes-'));
  try {
    const out = path.join(dir, 'dist');
    const report = await buildDist({ src: path.join(ROOT, 'web'), out });
    assert.deepEqual(report.keptAsIs, [], 'every file stripped as the deploy copy ships it');
    const app = path.join(out, 'app');
    const gz = new Map();
    const size = async (f) => {
      if (!gz.has(f)) gz.set(f, zlib.gzipSync(await readFile(path.join(app, f))).length);
      return gz.get(f);
    };
    const html = await readFile(path.join(app, 'index.html'), 'utf8');
    const fromIndex = indexFiles(html);
    assert.ok(fromIndex.includes('boot.js') && fromIndex.includes('app.js') && fromIndex.includes('app.css'), 'index.html\'s own scripts and style sheet are read');
    assert.ok(fromIndex.length > 10, 'and its preloads');
    const boot = await readFile(path.join(app, 'boot.js'), 'utf8');
    // Every hour of one week: the walks file boot.js asks for changes with the hour.
    const start = Date.parse('2026-12-14T00:17:00.000Z');
    let worst = null;
    for (let h = 0; h < 7 * 24; h += 1) {
      const fromBoot = bootFiles(boot, start + h * 3600e3);
      assert.ok(fromBoot.length > 10 && fromBoot.some((f) => f.endsWith('.json')), 'boot.js asks for the first screen\'s files');
      const files = [...new Set(['index.html', ...fromIndex, ...fromBoot])];
      let total = 0;
      for (const f of files) total += await size(f);
      if (!worst || total > worst.total) worst = { total, files, hour: h };
    }
    const limit = Math.floor(TODAY_GZIP_BYTES * ALLOWED);
    t.diagnostic(`measured ${worst.total} gzip bytes in ${worst.files.length} files (today's figure ${TODAY_GZIP_BYTES}, limit ${limit})`);
    assert.ok(TODAY_GZIP_BYTES > 0, `today's figure is stored (measured ${worst.total})`);
    const largest = worst.files.map((f) => `${f} ${gz.get(f)}`).sort((a, b) => Number(b.split(' ')[1]) - Number(a.split(' ')[1])).slice(0, 5).join(', ');
    assert.ok(worst.total <= limit, `the first screen ships ${worst.total} gzip bytes, over today's ${TODAY_GZIP_BYTES} plus 3% (${limit}); largest: ${largest}. If the growth is meant, update TODAY_GZIP_BYTES as its comment says`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
