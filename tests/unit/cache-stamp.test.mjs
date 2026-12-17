// check.py rule: the service worker cache VERSION is the one the precached files give (17 Dec 2026:
// worked out by --stamp-cache, never picked by hand), and an empty or unreadable PRECACHE never passes.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts');
const py = process.platform === 'win32' ? 'python' : 'python3';

function run(dir, code) {
  const prog = `import sys, pathlib, json; sys.path.insert(0, ${JSON.stringify(scripts)}); import cache_stamp as c
app = pathlib.Path(${JSON.stringify(dir)}) / 'app'; stamp = pathlib.Path(${JSON.stringify(dir)}) / 'stamp.json'
${code}`;
  return execFileSync(py, ['-I', '-c', prog], { encoding: 'utf8' }).trim();
}

const swSrc = (v, list = `[\n  './',\n  'app.js',\n]`) => `const VERSION = '${v}';\nconst PRECACHE = ${list};\n`;
const setSw = (dir, v, list) => writeFileSync(join(dir, 'app', 'sw.js'), swSrc(v, list));

function site(version, appJs, list) {
  const dir = mkdtempSync(join(tmpdir(), 'cache-stamp-'));
  mkdirSync(join(dir, 'app'));
  setSw(dir, version, list);
  writeFileSync(join(dir, 'app', 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(dir, 'app', 'app.js'), appJs);
  return dir;
}

const errs = (dir) => JSON.parse(run(dir, 'print(json.dumps(c.stamp_errors(app, stamp)))'));
const stampIt = (dir) => JSON.parse(run(dir, 'print(json.dumps(c.write_stamp(app, stamp)))'));
const swFile = (dir) => readFileSync(join(dir, 'app', 'sw.js'), 'utf8');
const digestOf = (dir) => run(dir, 'print(c.current(app)[0]["digest"])');

// Since 17 Dec 2026 VERSION is worked out from the files (cache-at-deploy.test.mjs has the rest).
test('a VERSION that is not the files\' own fails, and --stamp-cache fixes it', () => {
  const dir = site('v1', 'a');
  assert.match(errs(dir)[0], /VERSION is v1 but the precached files give ospeli-app-/);
  assert.deepEqual(stampIt(dir), []);
  assert.match(swFile(dir), new RegExp(`const VERSION = 'ospeli-app-${digestOf(dir)}'`));
  assert.deepEqual(errs(dir), []);
});

test('a cached file changed after stamping fails until stamped again', () => {
  const dir = site('v1', 'a');
  stampIt(dir);
  writeFileSync(join(dir, 'app', 'app.js'), 'b');
  assert.equal(errs(dir).length, 1);
  assert.deepEqual(stampIt(dir), []);
  assert.deepEqual(errs(dir), []);
});

test('--stamp-cache with nothing changed changes nothing', () => {
  const dir = site('v1', 'a');
  stampIt(dir);
  const before = swFile(dir);
  assert.deepEqual(stampIt(dir), []);
  assert.equal(swFile(dir), before);
});

// Review gap 2: an empty or unreadable PRECACHE must fail, not pass for ever.
for (const [name, list, pattern] of [
  ['empty', '[]', /PRECACHE list is empty/],
  ['empty with only a comment', '[\n  // nothing yet\n]', /PRECACHE list is empty/],
  ['built from a variable', '[\n  SHELL,\n]', /entry not understood: SHELL/],
  ['a template string', '[\n  `app.js`,\n]', /entry not understood/],
  ['a spread', '[...SHELL]', /entry not understood/],
  ['not an array literal', 'SHELL.concat([])', /PRECACHE list not found/],
]) {
  test(`PRECACHE ${name} fails the check and blocks --stamp-cache`, () => {
    const dir = site('v1', 'a', list);
    const e = errs(dir);
    assert.ok(e.some((m) => pattern.test(m)), JSON.stringify(e));
    const refused = stampIt(dir);
    assert.ok(refused.some((m) => pattern.test(m)), JSON.stringify(refused));
    assert.ok(refused.some((m) => /not written/.test(m)));
    assert.match(swFile(dir), /const VERSION = 'v1'/, 'sw.js is left as it was');
  });
}

test('a renamed PRECACHE fails', () => {
  const dir = site('v1', 'a');
  writeFileSync(join(dir, 'app', 'sw.js'), "const VERSION = 'v1';\nconst SHELL = [\n  'app.js',\n];\n");
  assert.match(errs(dir)[0], /PRECACHE list not found/);
});

test('double-quoted entries are read, so a change to them is still caught', () => {
  const dir = site('v1', 'a', '[\n  "./",\n  "app.js", // the app\n]');
  assert.deepEqual(stampIt(dir), []);
  writeFileSync(join(dir, 'app', 'app.js'), 'b');
  assert.match(errs(dir)[0], /--stamp-cache/);
});

test('a missing VERSION fails and blocks --stamp-cache', () => {
  const dir = site('v1', 'a');
  writeFileSync(join(dir, 'app', 'sw.js'), "const PRECACHE = [\n  'app.js',\n];\n");
  assert.match(errs(dir)[0], /VERSION not found/);
  assert.ok(stampIt(dir).length > 0);
});

test('CRLF line endings give the same digest as LF', () => {
  const lf = site('v1', 'a\nb\n');
  const crlf = site('v1', 'a\r\nb\r\n');
  const d = (dir) => run(dir, 'print(c.current(app)[0]["digest"])');
  assert.equal(d(lf), d(crlf));
});

test('the repo VERSION matches the shipped app', () => {
  const out = execFileSync(py, ['-I', '-c', `import sys, pathlib; sys.path.insert(0, ${JSON.stringify(scripts)}); import cache_stamp as c
r = pathlib.Path(${JSON.stringify(scripts)}).parent
print(len(c.stamp_errors(r / 'web' / 'app', r / 'scripts' / 'sw-cache-stamp.json')))`], { encoding: 'utf8' }).trim();
  assert.equal(out, '0');
});
