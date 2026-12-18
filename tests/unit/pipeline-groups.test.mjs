// Pipeline speed (panel plan 15 Dec, step 2; ospeli/ospeli#492): main's "Test and deploy" workflow
// runs the browser files on 6 machines at once, every 6th file each, and publishes only once the
// unit check and all 6 groups have passed. A browser file that fails is run once more; it blocks
// only if it fails again, unless tests/e2e/QUARANTINE.txt lists it (with its issue number), and then
// it is reported in the summary but does not block. The group's own shell script is taken from the
// workflow and run here against a stand-in for node, so the rerun and quarantine rules are checked
// as written. Synthetic data only (made-up file names; no app code runs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, chmod, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const read = (p) => readFile(new URL(`../../${p}`, import.meta.url), 'utf8');
const WORKFLOW = '.github/workflows/nightly.yml';

// The lines of one job, from "  <name>:" to the next job at the same depth.
function job(yml, name) {
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^  [A-Za-z_-]+:\s*$/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start, end).join('\n');
}

// The block under the "run: |" of the step whose name starts with stepName.
function runBlock(yml, stepName) {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l.includes(`- name: ${stepName}`));
  assert.ok(at >= 0, `a step named "${stepName}..."`);
  const run = lines.findIndex((l, i) => i > at && /^\s+run: \|\s*$/.test(l));
  assert.ok(run > at, 'the step has a run block');
  const indent = lines[run + 1].match(/^\s*/)[0].length;
  const out = [];
  for (let i = run + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() && l.match(/^\s*/)[0].length < indent) break;
    out.push(l.slice(indent));
  }
  return out.join('\n');
}

test('main runs the browser files on 6 machines, every 6th file, and publishes only after the unit check and all 6 groups pass', async () => {
  const yml = await read(WORKFLOW);
  assert.match(yml, /^name: Test and deploy$/m);
  const check = job(yml, 'check');
  assert.match(check, /python scripts\/check\.py/, 'check.py still runs');
  assert.match(check, /npm test/, 'the unit tests still run');
  const browser = job(yml, 'browser');
  assert.ok(browser, 'a browser job');
  assert.match(browser, /fail-fast: false/, 'every group runs to the end, so every red file is named');
  assert.match(browser, /part: \[0, 1, 2, 3, 4, 5\]/, '6 groups');
  assert.match(browser, /awk -v part="\$PART" 'NR % 6 == part'/, 'every 6th file from the group number');
  assert.doesNotMatch(yml, /npm run test:e2e/, 'no one-machine run of the whole browser suite is left');
  assert.ok(job(yml, 'speed'), 'the speed job is kept');
  assert.match(job(yml, 'package'), /needs: \[prior, check, browser\]/, 'the site is packed only after the unit check and every browser group pass');
  const deploy = job(yml, 'deploy');
  assert.match(deploy, /needs: package/, 'publishing still waits for the package');
  assert.match(deploy, /name: github-pages/, 'the deploy environment is unchanged');
  assert.doesNotMatch(deploy, /if: false/, 'main publishes');
});

test('every 6th file: the 6 groups together run each browser file exactly once', async () => {
  const yml = await read(WORKFLOW);
  const pick = runBlock(yml, 'End-to-end tests, group').split('\n')[0];
  assert.match(pick, /^ls tests\/e2e\/\*\.test\.mjs \| awk/);
  const root = new URL('../../', import.meta.url).pathname;
  const seen = [];
  for (let part = 0; part < 6; part++) {
    const r = spawnSync('bash', ['-eo', 'pipefail', '-c', pick.replace('> files.txt', '')], { cwd: root, env: { ...process.env, PART: String(part) }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const files = r.stdout.split('\n').filter(Boolean);
    assert.ok(files.length > 0, `group ${part} has files`);
    seen.push(...files);
  }
  const all = spawnSync('bash', ['-c', 'ls tests/e2e/*.test.mjs'], { cwd: root, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.deepEqual([...seen].sort(), [...all].sort());
});

test('tests/e2e/QUARANTINE.txt: each listed file exists and names its issue', async () => {
  const lines = (await read('tests/e2e/QUARANTINE.txt')).split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  for (const line of lines) {
    const [file, issue] = line.trim().split(/\s+/);
    assert.match(file, /^tests\/e2e\/[\w.-]+\.test\.mjs$/, `"${line}" starts with a browser test file`);
    assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), `${file} exists`);
    assert.match(issue ?? '', /^#\d+$/, `${file} names its issue number`);
  }
});

// Runs the group's script in a made-up folder. The stand-in for node fails each file as told:
// "red" always, "flaky" only the first time, "pass" never. Returns the exit status, the summary
// and how many times each file ran.
async function runGroup(script, files, quarantine) {
  const dir = await mkdtemp(join(tmpdir(), 'ospeli-groups-'));
  try {
    await mkdir(join(dir, 'tests/e2e'), { recursive: true });
    await mkdir(join(dir, 'bin'));
    for (const name of Object.keys(files)) await writeFile(join(dir, 'tests/e2e', `${name}.test.mjs`), '');
    if (quarantine !== null) await writeFile(join(dir, 'tests/e2e/QUARANTINE.txt'), quarantine);
    await writeFile(join(dir, 'kinds'), Object.entries(files).map(([n, k]) => `tests/e2e/${n}.test.mjs ${k}`).join('\n') + '\n');
    await writeFile(join(dir, 'bin/node'), [
      '#!/bin/bash',
      'f="${@: -1}"',
      'echo "$f" >> "$STUB_DIR/ran"',
      'kind=$(awk -v f="$f" \'$1 == f { print $2 }\' "$STUB_DIR/kinds")',
      'n=$(grep -cxF "$f" "$STUB_DIR/ran")',
      'case "$kind" in red) exit 1 ;; flaky) [ "$n" -gt 1 ] ;; *) exit 0 ;; esac',
    ].join('\n'));
    await chmod(join(dir, 'bin/node'), 0o755);
    await writeFile(join(dir, 'summary'), '');
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, PART: '0', STUB_DIR: dir, GITHUB_STEP_SUMMARY: join(dir, 'summary') },
    });
    const ran = existsSync(join(dir, 'ran')) ? (await readFile(join(dir, 'ran'), 'utf8')).split('\n').filter(Boolean) : [];
    const times = (n) => ran.filter((f) => f === `tests/e2e/${n}.test.mjs`).length;
    return { status: r.status, out: r.stdout + r.stderr, summary: await readFile(join(dir, 'summary'), 'utf8'), times };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// 18 made-up files a..r; group 0 (every 6th file) holds f, l and r, the 6th, 12th and 18th by name.
const names = 'abcdefghijklmnopqr'.split('');
const group0 = (kinds) => Object.fromEntries(names.map((n) => [n, kinds[n] ?? 'pass']));

test('a failed browser file runs once more; passing then does not block, and the flake is reported', async () => {
  const script = runBlock(await read(WORKFLOW), 'End-to-end tests, group');
  const r = await runGroup(script, group0({ f: 'flaky', l: 'pass', r: 'pass' }), null);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.times('f'), 2, 'the failed file ran a second time');
  assert.equal(r.times('l'), 1, 'a passing file runs once');
  assert.equal(r.times('a'), 0, 'a file of another group does not run here');
  assert.match(r.summary, /passed on the second try \(flaky\): `tests\/e2e\/f\.test\.mjs`/);
  assert.match(r.out, /::warning file=tests\/e2e\/f\.test\.mjs::/);
});

test('a browser file that fails twice blocks the group, and the group still runs every other file', async () => {
  const script = runBlock(await read(WORKFLOW), 'End-to-end tests, group');
  const r = await runGroup(script, group0({ f: 'red', l: 'pass', r: 'pass' }), '# nothing listed\n');
  assert.notEqual(r.status, 0, 'the group fails');
  assert.equal(r.times('f'), 2, 'one rerun, no more');
  assert.equal(r.times('r'), 1, 'files after the red one still ran');
  assert.match(r.summary, /failed twice, blocks publishing:\*\* `tests\/e2e\/f\.test\.mjs`/);
});

test('a quarantined file that fails twice is reported but does not block; an unlisted red file still blocks', async () => {
  const script = runBlock(await read(WORKFLOW), 'End-to-end tests, group');
  const list = '# comment line\ntests/e2e/l.test.mjs #999 made-up issue for this check\n';
  const quiet = await runGroup(script, group0({ l: 'red' }), list);
  assert.equal(quiet.status, 0, quiet.out);
  assert.equal(quiet.times('l'), 2);
  assert.match(quiet.summary, /failed twice, quarantined, not blocking: `tests\/e2e\/l\.test\.mjs`/);
  const both = await runGroup(script, group0({ l: 'red', r: 'red' }), list);
  assert.notEqual(both.status, 0, 'r is not on the list, so the group fails');
  assert.match(both.summary, /blocks publishing:\*\* `tests\/e2e\/r\.test\.mjs`/);
  assert.doesNotMatch(both.summary, /blocks publishing:\*\* `tests\/e2e\/l\.test\.mjs`/);
});
