// The offline cache name comes from the files themselves (Lane A, panel value order item 3, "cache
// number generated at deploy", 17 Dec 2026). Checked here: the deploy copy's VERSION is
// 'ospeli-app-' plus the digest of the precached files as shipped (the same digest
// scripts/cache_stamp.py gives); a change to a precached file moves it; a change to a file that is
// not precached, or a comment-only change the deploy copy strips, does not; and
// `check.py --stamp-cache` writes the same kind of VERSION into the source sw.js with no number for a
// person to pick, including on a merge whose only conflict is the VERSION line. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as dist from '../../scripts/build-dist.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPTS = path.join(ROOT, 'scripts');
const py = process.platform === 'win32' ? 'python' : 'python3';
const versionOf = (src) => src.match(/const VERSION = '([^']+)'/)[1];

// Python's digest (scripts/cache_stamp.py) of an app folder: the one check.py uses.
function pyDigest(app) {
  return execFileSync(py, ['-I', '-c', `import sys, pathlib; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import cache_stamp as c
print(c.current(pathlib.Path(${JSON.stringify(app)}))[0]["digest"])`], { encoding: 'utf8' }).trim();
}
function pyRun(app, code) {
  return JSON.parse(execFileSync(py, ['-I', '-c', `import sys, json, pathlib; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import cache_stamp as c
app = pathlib.Path(${JSON.stringify(app)}); legacy = app.parent / 'sw-cache-stamp.json'
${code}`], { encoding: 'utf8' }).trim());
}

const SW = (v) => `// worker\nconst VERSION = '${v}';\nconst PRECACHE = [\n  './',\n  'app.js', // the app\n  'app.css',\n];\nself.addEventListener('install', () => {});\n`;

// A small synthetic site: web/app with a worker, two precached files and one file the worker does not keep.
async function site(version = 'ospeli-app-v1') {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-cache-'));
  const app = path.join(dir, 'web', 'app');
  await mkdir(app, { recursive: true });
  await writeFile(path.join(app, 'sw.js'), SW(version));
  await writeFile(path.join(app, 'index.html'), '<!doctype html><title>t</title>\n');
  await writeFile(path.join(app, 'app.js'), '// the app\nexport const a = 1;\n');
  await writeFile(path.join(app, 'app.css'), '/* look */\nbody { color: navy; }\n');
  await writeFile(path.join(app, 'notes.txt'), 'not kept offline\n');
  await writeFile(path.join(dir, 'web', 'index.html'), '<!doctype html><title>site</title>\n');
  return { dir, web: path.join(dir, 'web'), app };
}
async function shipped(s) {
  const out = path.join(s.dir, 'dist');
  const report = await dist.buildDist({ src: s.web, out });
  return { report, out, version: versionOf(await readFile(path.join(out, 'app', 'sw.js'), 'utf8')) };
}

test('the deploy copy names its offline cache after the precached files it ships', async () => {
  const s = await site();
  try {
    const { report, out, version } = await shipped(s);
    assert.deepEqual(report.keptAsIs, []);
    assert.equal(version, `ospeli-app-${pyDigest(path.join(out, 'app'))}`, 'VERSION is the digest check.py would give the shipped files');
    assert.equal(report.version, version, 'the build reports the VERSION it wrote');
    assert.equal(versionOf(await readFile(path.join(s.app, 'sw.js'), 'utf8')), 'ospeli-app-v1', 'the source is not changed');
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('a changed precached file moves the deployed VERSION; a file that is not precached, or a comment the copy strips, does not', async () => {
  const s = await site();
  try {
    const first = (await shipped(s)).version;
    await writeFile(path.join(s.app, 'notes.txt'), 'changed, still not kept offline\n');
    await writeFile(path.join(s.web, 'index.html'), '<!doctype html><title>site, changed</title>\n');
    assert.equal((await shipped(s)).version, first, 'files outside the precache list leave devices where they are');
    await writeFile(path.join(s.app, 'app.js'), '// the app, with another comment\nexport const a = 1;\n');
    assert.equal((await shipped(s)).version, first, 'a comment-only change ships the same bytes, so devices stay');
    await writeFile(path.join(s.app, 'app.js'), '// the app\nexport const a = 2;\n');
    const second = (await shipped(s)).version;
    assert.notEqual(second, first, 'a changed precached file moves every device to the new release');
    await writeFile(path.join(s.app, 'sw.js'), SW('ospeli-app-v1').replace("'app.css',\n", "'app.css',\n  'notes.txt',\n"));
    assert.notEqual((await shipped(s)).version, second, 'a longer precache list moves the release too');
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('the build stops when it cannot read the precache list, rather than ship a cache name it cannot vouch for', async () => {
  const s = await site();
  try {
    await writeFile(path.join(s.app, 'sw.js'), "const VERSION = 'ospeli-app-v1';\nconst PRECACHE = [...SHELL];\n");
    await assert.rejects(dist.buildDist({ src: s.web, out: path.join(s.dir, 'dist') }), /PRECACHE/);
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('the build and check.py compute the same digest for the repo app', async () => {
  const app = path.join(ROOT, 'web', 'app');
  const files = dist.precacheList(await readFile(path.join(app, 'sw.js'), 'utf8'));
  assert.equal(await dist.cacheDigest(app, files), pyDigest(app));
});

test('check.py --stamp-cache writes the VERSION from the files, with no number to pick, and the check then passes', async () => {
  const s = await site('ospeli-app-v1');
  try {
    assert.match(pyRun(s.app, 'print(json.dumps(c.stamp_errors(app, legacy)))')[0], /--stamp-cache/);
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.write_stamp(app, legacy)))'), []);
    const v = versionOf(await readFile(path.join(s.app, 'sw.js'), 'utf8'));
    assert.equal(v, `ospeli-app-${pyDigest(s.app)}`);
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.stamp_errors(app, legacy)))'), []);
    // Stamping again changes nothing; a changed precached file fails the check until stamped.
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.write_stamp(app, legacy)))'), []);
    assert.equal(versionOf(await readFile(path.join(s.app, 'sw.js'), 'utf8')), v);
    await writeFile(path.join(s.app, 'app.css'), 'body { color: teal; }\n');
    const e = pyRun(s.app, 'print(json.dumps(c.stamp_errors(app, legacy)))');
    assert.equal(e.length, 1);
    assert.match(e[0], /--stamp-cache/);
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.write_stamp(app, legacy)))'), []);
    assert.notEqual(versionOf(await readFile(path.join(s.app, 'sw.js'), 'utf8')), v);
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('a merge whose only conflict is the VERSION line is settled by --stamp-cache; any other conflict is left for a person', async () => {
  const s = await site();
  try {
    const conflicted = SW('X').replace("const VERSION = 'X';\n",
      "<<<<<<< HEAD\nconst VERSION = 'ospeli-app-v510';\n||||||| base\nconst VERSION = 'ospeli-app-v509';\n=======\nconst VERSION = 'ospeli-app-0123456789abcdef';\n>>>>>>> lanea/other\n");
    await writeFile(path.join(s.app, 'sw.js'), conflicted);
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.write_stamp(app, legacy)))'), []);
    const after = await readFile(path.join(s.app, 'sw.js'), 'utf8');
    assert.equal(after, SW(`ospeli-app-${pyDigest(s.app)}`), 'one VERSION line, from the files');
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.conflict_markers(app)))'), []);

    const other = SW('ospeli-app-v1').replace("  'app.css',\n", "<<<<<<< HEAD\n  'app.css',\n=======\n  'notes.txt',\n>>>>>>> lanea/other\n");
    await writeFile(path.join(s.app, 'sw.js'), other);
    assert.ok(pyRun(s.app, 'print(json.dumps(c.write_stamp(app, legacy)))').length > 0, 'a conflict in the precache list is refused');
    assert.equal(await readFile(path.join(s.app, 'sw.js'), 'utf8'), other, 'and the file is left as it was');
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('the old stamp file is no longer used: the check names it and --stamp-cache removes it', async () => {
  const s = await site();
  try {
    pyRun(s.app, 'print(json.dumps(c.write_stamp(app, legacy)))');
    const legacy = path.join(s.dir, 'web', 'sw-cache-stamp.json');
    await writeFile(legacy, '{"version": "ospeli-app-v509", "digest": "a0f3f3a80e2a5cad"}\n');
    assert.match(pyRun(s.app, 'print(json.dumps(c.stamp_errors(app, legacy)))')[0], /sw-cache-stamp\.json is no longer used/);
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.write_stamp(app, legacy)))'), []);
    assert.equal(existsSync(legacy), false);
    assert.deepEqual(pyRun(s.app, 'print(json.dumps(c.stamp_errors(app, legacy)))'), []);
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('the repo app: VERSION in web/app/sw.js is the one its precached files give, and no stamp file is left', async () => {
  const v = versionOf(await readFile(path.join(ROOT, 'web', 'app', 'sw.js'), 'utf8'));
  assert.equal(v, `ospeli-app-${pyDigest(path.join(ROOT, 'web', 'app'))}`, 'run python3 scripts/check.py --stamp-cache');
  assert.equal(existsSync(path.join(SCRIPTS, 'sw-cache-stamp.json')), false);
});
