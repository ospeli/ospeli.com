// ospeli/ospeli#373: the site server README said changes made with no connection were "not kept
// for later" and listed them under "Not built yet", after the outbox (#325) and the clinic queue and
// Stores using it (#362) were built. Whoever installs the pilot laptop reads it. check.py now fails
// if the README says so again (scripts/server_readme.py), and this test checks the rule and the
// README as it stands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const scripts = join(here, '..', '..', 'scripts');
const readmePath = join(here, '..', '..', 'tools', 'ospeli-server', 'README.md');
const py = process.platform === 'win32' ? 'python' : 'python3';
const problems = (text) => JSON.parse(execFileSync(py, ['-I', '-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(scripts)}); import server_readme as s
print(json.dumps(s.problems(sys.stdin.read())))`], { encoding: 'utf8', input: text }));

test('#373: "not kept for later" in the README is a problem, in any case and across a line break', () => {
  assert.equal(problems('With no connection it refuses changes. They are not kept for later yet.\n').length, 1);
  assert.equal(problems('Changes are Not kept\nfor later.\n').length, 1);
});

test('#373: offline changes listed under "Not built yet" are a problem', () => {
  for (const line of [
    'Not built yet: named sign-in for people, changes made on a device with no connection, the event feed.',
    'Not built yet: changes made offline.',
    'Not built yet: keeping a tap made with no signal.',
  ]) assert.equal(problems(`# Title\n${line}\n`).length, 1, line);
});

test('#373: other "Not built yet" lines, and the outbox said as built, are not problems', () => {
  assert.deepEqual(problems('Not built yet: named sign-in for people, the event feed.\nWith no connection a change is kept on the device and sent when the connection is back.\n'), []);
});

test('#373: the site server README as it stands passes the rule', () => {
  assert.deepEqual(problems(readFileSync(readmePath, 'utf8')), []);
});

test('#373: the README says the outbox is built, and what it still does not do', () => {
  const readme = readFileSync(readmePath, 'utf8');
  assert.match(readme, /kept on (the|that) (phone|device)[^.]*sent when the connection is back/i, 'a change made with no connection is kept and sent later');
  assert.match(readme, /Waiting to send/, 'the words the device shows');
  assert.match(readme, /accept[^.]*decline[^.]*(refused|not kept)/i, 'a yes or no to a bot is still refused with no connection');
  assert.match(readme, /To come[^.]*Waiting[^.]*until/i, 'the clinic queue counts leave out kept taps until they are sent');
});
