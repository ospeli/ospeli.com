#!/usr/bin/env node
// Which tests to run first for a change: given changed files, print the unit and browser
// test files that import them or exercise them. A helper for a quick local run before
// pushing. It never replaces the full run: CI still runs every test.
//
// Usage (from the repository root):
//   node scripts/affected-tests.mjs web/app/modules/walk.js web/app/core/walk.js
//   node scripts/affected-tests.mjs --base origin/main        # files changed on this branch
//   git diff --name-only origin/main... | node scripts/affected-tests.mjs -
// Options: --unit (unit tests only), --e2e (browser tests only), --json, --why (reasons on stderr).
// Run them: node --test $(node scripts/affected-tests.mjs --unit --base origin/main)
//
// How a test is picked (over-including is fine; missing one is not):
//  1. A changed test file is always listed.
//  2. Unit tests: any test that imports the changed file, directly or through other files
//     (static imports, dynamic imports, and any quoted .js/.mjs path that resolves to a file,
//     such as new URL('../../web/app/x.js', import.meta.url)).
//  3. Any test (unit or browser) whose text names the changed file by path (readFile checks
//     on source, docs or public pages), or names a non-code file by its file name.
//  4. Browser tests are matched by page. A changed app file belongs to a page when it is in
//     that page's own import tree (from its registry load(), stopping at the shell files and
//     core/commands.js) or sits in modules/<page>/. A browser test exercises a page when it
//     opens its route (#/<page>), or its file name names the page; the Now page (home) also
//     counts every test that opens the app with no path.
//  5. Shell files (app.js, boot.js, app.css, index.html, sw.js, the registry, ui.js, core.js,
//     db.js, commands.js), e2e helpers, the test server, and any app file that belongs to no
//     page list every browser test: when unsure, run everything.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, relative, resolve, basename, sep } from 'node:path';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const APP = 'web/app';
const posix = (p) => p.split(sep).join('/');

function walkDir(dir, out = []) {
  if (!existsSync(join(ROOT, dir))) return out;
  for (const name of readdirSync(join(ROOT, dir))) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) walkDir(rel, out);
    else out.push(rel);
  }
  return out;
}

const isCode = (f) => /\.m?js$/.test(f);
const codeFiles = [...walkDir(APP), ...walkDir('tests'), ...walkDir('scripts')].filter(isCode);
const unitTests = walkDir('tests/unit').filter((f) => f.endsWith('.test.mjs')).sort();
const e2eTests = walkDir('tests/e2e').filter((f) => f.endsWith('.test.mjs')).sort();
const text = new Map();
const read = (f) => { if (!text.has(f)) { try { text.set(f, readFileSync(join(ROOT, f), 'utf8')); } catch { text.set(f, ''); } } return text.get(f); };

// Import graph over every code file: file -> files it loads.
const deps = new Map();
const SPEC = /['"`]([^'"`\s${}]+\.m?js)['"`]/g;
// Two files name modules without loading them: the registry's load() runs only when a page is
// opened (page trees below use it), and sw.js lists every file for the offline cache.
const LISTS_ONLY = new Set([`${APP}/modules/registry.js`, `${APP}/sw.js`]);
for (const f of codeFiles) {
  const set = new Set();
  const src = LISTS_ONLY.has(f) ? read(f).replace(/load:\s*\(\)\s*=>\s*import\([^)]*\)/g, '') : read(f);
  if (f === `${APP}/sw.js`) { deps.set(f, set); continue; }
  for (const m of src.matchAll(SPEC)) {
    const spec = m[1];
    if (/^(node:|https?:)/.test(spec)) continue;
    for (const cand of [posix(relative(ROOT, resolve(ROOT, dirname(f), spec))), spec.replace(/^\/+/, ''), `${APP}/${spec.replace(/^\.?\/+/, '')}`]) {
      if (cand !== f && !cand.startsWith('..') && codeFiles.includes(cand)) { set.add(cand); break; }
    }
  }
  deps.set(f, set);
}
const rdeps = new Map(codeFiles.map((f) => [f, new Set()]));
for (const [f, set] of deps) for (const d of set) rdeps.get(d)?.add(f);

const SHELL = new Set(['app.js', 'boot.js', 'app.css', 'index.html', 'sw.js', 'manifest.webmanifest', 'modules/registry.js', 'modules/ui.js', 'core/core.js', 'core/db.js', 'core/commands.js'].map((f) => `${APP}/${f}`));
const STOP = new Set([`${APP}/app.js`, `${APP}/modules/registry.js`, `${APP}/core/commands.js`]);
const E2E_ALL = new Set(['tests/e2e/helpers.mjs', 'scripts/serve.mjs', 'package.json', 'package-lock.json']);

// Each page's own import tree, from the registry's load().
const pages = new Map();
const registry = read(`${APP}/modules/registry.js`);
for (const m of registry.matchAll(/\{\s*id:\s*'([^']+)'[^\n]*?load:\s*\(\)\s*=>\s*import\('([^']+)'\)/g)) {
  const root = posix(relative(ROOT, resolve(ROOT, `${APP}/modules`, m[2])));
  const tree = new Set([root]);
  const todo = [root];
  while (todo.length) for (const d of deps.get(todo.pop()) || []) if (!tree.has(d) && !STOP.has(d)) { tree.add(d); todo.push(d); }
  pages.set(m[1], tree);
}

function pagesOf(file) {
  const out = new Set();
  for (const [id, tree] of pages) if (tree.has(file)) out.add(id);
  const dir = file.match(new RegExp(`^${APP}/modules/([^/]+)/`));
  if (dir && pages.has(dir[1])) out.add(dir[1]);
  return out;
}

function e2eForPage(id) {
  const route = new RegExp(`#/${id.replace(/[-]/g, '\\-')}(?![a-z-])`);
  const name = new RegExp(`(^|[-/])${id}([-.]|$)`);
  return e2eTests.filter((t) => {
    const src = read(t);
    if (route.test(src) || name.test(basename(t, '.test.mjs'))) return true;
    if (id !== 'home') return false;
    // Now is the landing page: a test that opens the app with no path, or at "#/", sees it.
    return /#\/['"`?]/.test(src) || src.split('openPage(').slice(1).some((call) => !/^[^)]*\bpath\s*:/.test(call.split('\n')[0] + call.split('\n')[1]));
  });
}

export function affected(changed) {
  const unit = new Map(); const e2e = new Map();
  const add = (map, t, why) => { if (!map.has(t)) map.set(t, why); };
  for (const raw of changed) {
    const f = posix(raw.trim()).replace(/^\.\//, '');
    if (!f) continue;
    if (unitTests.includes(f)) add(unit, f, 'changed');
    if (e2eTests.includes(f)) add(e2e, f, 'changed');
    // 2. Unit tests that load the file through imports.
    if (codeFiles.includes(f)) {
      const seen = new Set([f]); const todo = [f];
      while (todo.length) for (const r of rdeps.get(todo.pop()) || []) if (!seen.has(r)) { seen.add(r); todo.push(r); }
      for (const t of unitTests) if (seen.has(t) && t !== f) add(unit, t, `imports ${f}`);
      for (const t of e2eTests) if ((deps.get(t) || new Set()).has(f)) add(e2e, t, `imports ${f}`);
      // A shared helper under tests/ (other than the e2e helpers) reaches the tests that load it.
      if (f.startsWith('tests/e2e/') && !E2E_ALL.has(f)) for (const t of e2eTests) if (seen.has(t) && t !== f) add(e2e, t, `imports ${f}`);
    }
    // 3. Tests that name the file.
    const inApp = f.startsWith(`${APP}/`) ? f.slice(APP.length + 1) : null;
    const inWeb = f.startsWith('web/') ? f.slice(4) : null;
    const needles = [f, inApp, inWeb].filter(Boolean).filter((n) => n.includes('/') || !isCode(n));
    if (!isCode(f)) needles.push(basename(f));
    for (const t of [...unitTests, ...e2eTests]) {
      const src = read(t);
      if (needles.some((n) => src.includes(n))) add(t.startsWith('tests/unit/') ? unit : e2e, t, `names ${f}`);
    }
    // 4 and 5. Browser tests by page.
    if (E2E_ALL.has(f) || SHELL.has(f)) { for (const t of e2eTests) add(e2e, t, `shell or test harness: ${f}`); continue; }
    if (!f.startsWith(`${APP}/`)) continue;
    const ids = pagesOf(f);
    if (!ids.size) { for (const t of e2eTests) add(e2e, t, `${f} belongs to no single page`); continue; }
    for (const id of ids) for (const t of e2eForPage(id)) add(e2e, t, `page ${id} (${f})`);
  }
  const sort = (m) => new Map([...m].sort(([a], [b]) => a.localeCompare(b)));
  return { unit: sort(unit), e2e: sort(e2e) };
}

function main(argv) {
  const opts = { unit: true, e2e: true, json: false, why: false, base: null };
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--unit') opts.e2e = false;
    else if (a === '--e2e') opts.unit = false;
    else if (a === '--json') opts.json = true;
    else if (a === '--why') opts.why = true;
    else if (a === '--base') opts.base = argv[++i];
    else if (a === '-') files.push(...readFileSync(0, 'utf8').split('\n'));
    else if (a === '-h' || a === '--help') { console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 13).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return 0; }
    else files.push(a);
  }
  if (opts.base) files.push(...execFileSync('git', ['diff', '--name-only', `${opts.base}...HEAD`], { cwd: ROOT, encoding: 'utf8' }).split('\n'));
  if (!files.some((f) => f.trim())) { console.error('affected-tests: no changed files given (pass paths, --base <ref>, or - for stdin)'); return 2; }
  const { unit, e2e } = affected(files);
  const out = [...(opts.unit ? unit : []), ...(opts.e2e ? e2e : [])];
  if (opts.json) console.log(JSON.stringify({ unit: opts.unit ? [...unit.keys()] : [], e2e: opts.e2e ? [...e2e.keys()] : [] }, null, 2));
  else for (const [t] of out) console.log(t);
  if (opts.why) for (const [t, why] of out) console.error(`${t}: ${why}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) process.exitCode = main(process.argv.slice(2));
