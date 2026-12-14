// ospeli/ospeli#500 item 2 (#481 item 12): check.py's roadmap month check read the "now" entry,
// whose label "In the app now" has no month, so it could never fail. It now reads the first
// roadmap entry that names a month and a year.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const scripts = join(here, '..', '..', 'scripts');
const page = readFileSync(join(here, '..', '..', 'web', 'overview.html'), 'utf8');
const py = process.platform === 'win32' ? 'python' : 'python3';
const problems = (html, today) => JSON.parse(execFileSync(py, ['-I', '-c', `import sys, json, datetime; sys.path.insert(0, ${JSON.stringify(scripts)}); import roadmap_month as r
html = sys.stdin.read(); print(json.dumps(r.month_problems(html, datetime.date.fromisoformat(${JSON.stringify(today)}))))`], { input: html, encoding: 'utf8' }));

test('a page whose first dated entry names a month that ended more than 7 days ago fails', () => {
  const old = page.replace('<span class="wk">December 2026</span>', '<span class="wk">June 2026</span>');
  assert.notEqual(old, page, 'the page has a "December 2026" entry to change');
  const got = problems(old, '2026-12-14');
  assert.equal(got.length, 1);
  assert.match(got[0], /June 2026/);
});

test('this month, and the first 7 days of the next, pass', () => {
  assert.deepEqual(problems(page, '2026-12-14'), []);
  assert.deepEqual(problems(page, '2027-01-08'), []);
  assert.equal(problems(page, '2027-01-09').length, 1, 'eighth day of January: December has ended');
});

test('the "now" entry with no month is passed over, and a roadmap with no dated entry is a problem', () => {
  const none = page.replace(/<span class="wk">[A-Za-z]+ \d{4}<\/span>/g, '<span class="wk">Later</span>');
  assert.match(problems(none, '2026-12-14')[0], /no entry that names a month/);
});
