// ospeli/ospeli#500 item 2 (#481 item 12): a month on a public page is never one that has ended. The
// dated roadmap is gone (25 Dec 2026), so scripts/roadmap_month.py now reads the text of every public
// page: an ended month fails, a pilot with a date fails, and a Modules page with any month fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts');
const py = process.platform === 'win32' ? 'python' : 'python3';
const problems = (where, text, today) => JSON.parse(execFileSync(py, ['-I', '-c', `import sys, json, datetime; sys.path.insert(0, ${JSON.stringify(scripts)}); import roadmap_month as r
print(json.dumps(r.month_problems(${JSON.stringify(where)}, sys.stdin.read(), datetime.date.fromisoformat(${JSON.stringify(today)}))))`], { input: text, encoding: 'utf8' }));
const LICENCE = 'An open-source licence, planned for March 2027.';

test('a month that ended more than 7 days ago fails; the current one and the first week after it pass', () => {
  assert.deepEqual(problems('privacy/index.html', LICENCE, '2026-12-25'), []);
  assert.deepEqual(problems('privacy/index.html', LICENCE, '2027-04-08'), []);
  assert.match(problems('privacy/index.html', LICENCE, '2027-04-09')[0], /March 2027; that month has ended/);
  assert.equal(problems('index.html', 'Coming Feb 2026.', '2026-12-25').length, 1, 'short month names too');
});

test('a sentence about a pilot with a month or a year fails', () => {
  assert.match(problems('index.html', 'First pilots: planned for March 2027.', '2026-12-25')[0], /gives a pilot a date/);
  assert.equal(problems('index.html', 'Pilots 2027.', '2026-12-25').length, 1);
  assert.equal(problems('index.html', 'The pilot starts in March.', '2026-12-25').length, 1, 'a month with no year');
  assert.equal(problems('index.html', 'Playbooks are planned for Q1 2027.', '2026-12-25').length, 1, 'a quarter, anywhere');
  assert.deepEqual(problems('index.html', 'Each preview is built in the order pilots ask for.', '2026-12-25'), []);
});

test('a Modules page names no month at all', () => {
  assert.match(problems('areas/index.html', 'First version planned Feb 2027.', '2026-12-25')[0], /has no month/);
});
