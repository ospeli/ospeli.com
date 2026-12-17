// Cold-start gate (pilot-1, docs/decisions/2026-12-15-panel-first-real-test.md): a new phone's first
// screen files are asked for by boot.js, in the page's head, before the app's own files have arrived,
// and not once the storage has opened (about 1.1 s later on the cheap-phone profile). What is checked:
//   - boot.js is the first script in the head, before the style sheet, so it runs at once;
//   - on a phone with no saved release (no service worker in charge) and a plain address, it asks for
//     exactly the app's own FIRST_FILES (modules/first-open.js), in the same order, with the walks file
//     for this hour (firstWalksFile) right after the example's file, each as app.js would ask: first
//     what storing the example needs (FIRST_STORE), the rest only once the example's file is in, so
//     that file does not share the slow line with them;
//   - nothing more on a phone with a saved release, for a page asked for in the address, or for a test
//     that chose Example General Hospital; no example file when the generator is asked for;
//   - every file it names is precached (web/app/sw.js).
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const APP = fileURLToPath(new URL('../../web/app/', import.meta.url));
const BOOT = readFileSync(resolve(APP, 'boot.js'), 'utf8');

// Runs boot.js as the page would, with a fake page; returns the links it put in the head.
// `loaded`: the example file's preload has finished (its load event), so the rest are asked for too.
function runBoot({ controller = false, hash = '', flags = {}, now = Date.now(), loaded = true } = {}) {
  const head = [];
  const el = () => ({ setAttribute() {}, removeAttribute() {}, appendChild() {} });
  const document = {
    documentElement: { removeAttribute() {}, dataset: {} },
    head: { appendChild: (l) => head.push(l) },
    createElement: () => el(),
    querySelector: () => null,
  };
  const window = { addEventListener() {}, ...flags };
  const sandbox = { window, document, navigator: { serviceWorker: { controller: controller ? {} : null } }, location: { hash, hostname: '127.0.0.1' }, setTimeout() {}, Date: class extends Date { static now() { return now; } } };
  vm.runInNewContext(BOOT, sandbox);
  if (loaded) head.find((l) => l.href?.endsWith('.json') && l.onload)?.onload();
  return head;
}
const linkOf = (l) => ({ href: l.href, rel: l.rel, as: l.as ?? null, crossOrigin: l.crossOrigin ?? null });

test('boot.js runs first in the head, before the style sheet and the module files', () => {
  const html = readFileSync(resolve(APP, 'index.html'), 'utf8');
  const boot = html.indexOf('<script src="boot.js"></script>');
  assert.ok(boot > 0 && boot < html.indexOf('</head>'), 'in the head');
  assert.ok(boot < html.indexOf('<link rel="stylesheet"') && boot < html.indexOf('<link rel="modulepreload"'), 'before the style sheet and the module files');
  assert.equal(html.split('boot.js').length, 2, 'once');
});

test('a new phone asks for its first screen\'s files from boot.js, the same files in the same order as app.js', async () => {
  const { FIRST_FILES, FIRST_STORE, firstWalksFile } = await import('../../web/app/modules/first-open.js');
  const { currentHour } = await import('../../web/app/core/example-site.js');
  const sw = readFileSync(resolve(APP, 'sw.js'), 'utf8');
  // Every hour of a week, a few weeks on: the walks file is the one app.js would ask for.
  const start = Date.parse('2026-12-14T00:00:00.000Z');
  for (let h = 0; h < 7 * 24; h += 1) {
    const now = start + h * 3600e3 + 17 * 60e3;
    for (const hash of ['', '#', '#/', '#/home']) {
      const got = runBoot({ hash, now }).filter((l) => l.rel !== 'preload' || l.as !== 'font').map(linkOf);
      const want = [...FIRST_FILES.polyclinic];
      want.splice(1, 0, firstWalksFile('polyclinic', currentHour(now)));
      assert.deepEqual(got.map((l) => l.href), want, `${h} h, ${hash || 'no hash'}`);
      for (const l of got) {
        if (l.href.endsWith('.json')) assert.deepEqual(l, { href: l.href, rel: 'preload', as: 'fetch', crossOrigin: 'anonymous' }, l.href);
        else if (l.href.endsWith('.css')) assert.deepEqual(l, { href: l.href, rel: 'preload', as: 'style', crossOrigin: null }, l.href);
        else assert.deepEqual(l, { href: l.href, rel: 'modulepreload', as: null, crossOrigin: null }, l.href);
      }
      if (h === 0 && hash === '') for (const l of got) assert.ok(sw.includes(`'${l.href}'`), `${l.href} is precached`);
      const early = runBoot({ hash, now, loaded: false }).map((l) => l.href);
      assert.deepEqual(early, want.slice(0, FIRST_STORE.polyclinic + 1), 'before the example file is in: what storing it needs, nothing else');
    }
  }
});

test('what storing the example needs comes first in FIRST_FILES, and is all it needs', async () => {
  const { FIRST_FILES, FIRST_STORE } = await import('../../web/app/modules/first-open.js');
  const { PREMADE_URL } = await import('../../web/app/core/example-premade.js');
  const store = FIRST_FILES.polyclinic.slice(0, FIRST_STORE.polyclinic);
  assert.deepEqual(store, [PREMADE_URL, 'core/example-premade.js', 'core/example-month.js', 'core/rng.js', 'core/budgets.js']);
  const src = (f) => readFileSync(resolve(APP, f), 'utf8');
  // Their own imports beyond these are app.js's (already in the head).
  for (const f of store.slice(1)) {
    for (const m of src(f).matchAll(/^import [^'"]*from '\.\/([^']+)'/gm)) assert.ok(['rng.js', 'example-site.js', 'example-month.js', 'model.js'].includes(m[1]), `${f} imports ${m[1]}`);
  }
});

test('boot.js asks for nothing more on a phone with a saved release, a page asked for, or Example General Hospital chosen', () => {
  const fonts = (links) => links.filter((l) => l.as === 'font');
  assert.equal(runBoot({ controller: true }).length, fonts(runBoot({ controller: true })).length, 'a saved release: the fonts only');
  assert.equal(fonts(runBoot({ controller: true })).length, 2, 'the two brand font files');
  assert.deepEqual(runBoot({ hash: '#/clinics' }), [], 'a page asked for');
  assert.deepEqual(runBoot({ hash: '#/process/walk' }), [], 'the walk asked for');
  assert.deepEqual(runBoot({ flags: { __OSPELI_FIRST_EXAMPLE__: 'hospital' } }), [], 'a test that chose Example General Hospital');
  const generated = runBoot({ flags: { __OSPELI_GENERATE__: true } }).map((l) => l.href);
  assert.ok(generated.length > 10 && !generated.some((f) => f.endsWith('.json')), 'the generator asked for: the code, no example file');
});

test('app.js does not ask again for a file boot.js already asked for', () => {
  const app = readFileSync(resolve(APP, 'app.js'), 'utf8');
  assert.match(app, /for \(const href of firstFiles\) \{\s*if \(!href \|\| askedEarly\(href\)\) continue;/, 'a file already in the head is skipped');
});
