// check.py rule (lane A, 6 Dec 2026): a merge left "<<<<<<< HEAD" in web/app/sw.js, check.py said
// 0 problems, and the app would not install offline. A file under app/ holding a merge-conflict
// marker line now fails the check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts');
const py = process.platform === 'win32' ? 'python' : 'python3';
const marks = (dir) => JSON.parse(execFileSync(py, ['-I', '-c', `import sys, pathlib, json; sys.path.insert(0, ${JSON.stringify(scripts)}); import cache_stamp as c
print(json.dumps(c.conflict_markers(pathlib.Path(${JSON.stringify(dir)}))))`], { encoding: 'utf8' }));

function app(files) {
  const dir = mkdtempSync(join(tmpdir(), 'conflict-'));
  mkdirSync(join(dir, 'core'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

test('a conflict marker in sw.js or any app file is a problem, named by file and line', () => {
  const dir = app({ 'sw.js': "// x\n<<<<<<< HEAD\nconst VERSION = 'v2';\n=======\nconst VERSION = 'v1';\n>>>>>>> origin/b\n", 'core/a.js': 'ok\n', 'app.css': 'a{}\n>>>>>>> theirs\n' });
  const got = marks(dir);
  assert.equal(got.length, 2, 'one problem per file');
  assert.ok(got.some((e) => e.includes('sw.js') && e.includes('line 2')));
  assert.ok(got.some((e) => e.includes('app.css') && e.includes('line 2')));
});

test('a clean app, and "=======" or arrows inside a line, are not problems', () => {
  assert.deepEqual(marks(app({ 'sw.js': "const a = '<<<<<<< not at the start';\n// ======= a rule\n", 'core/b.js': 'x >>>>>>> y\n' })), []);
});
