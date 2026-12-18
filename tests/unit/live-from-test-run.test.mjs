// Go live from the batch's green test-branch run (panel plan 15 Dec, step 3; Lane A value order 3).
// The merger first pushes the batch's exact commit to a test/* branch, where "Batch test (no deploy)"
// runs the unit check and the same 6 browser groups. When that run of that exact commit is green, the
// push of the same commit to main skips its own browser groups and packs and publishes after the unit
// check alone (about 30 min saved per batch). Anything else (a nightly run, a manual run, a commit with
// no green test run, a lookup that fails) runs every browser group as before. The lookup's own shell
// script and its filter are taken from the workflow and run here against stand-ins, so the rules are
// checked as written. Synthetic data only (made-up commits and run lists; no app code runs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, chmod, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const read = (p) => readFile(new URL(`../../${p}`, import.meta.url), 'utf8');
const MAIN = '.github/workflows/nightly.yml';
const TEST = '.github/workflows/batch-test.yml';

function job(yml, name) {
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^  [A-Za-z_-]+:\s*$/.test(l));
  if (end < 0) end = lines.length;
  while (end > start && (!lines[end - 1].trim() || /^  #/.test(lines[end - 1]))) end--;
  return lines.slice(start, end).join('\n');
}

function runBlock(yml, stepName) {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l.includes(`- name: ${stepName}`));
  assert.ok(at >= 0, `a step named "${stepName}..."`);
  const run = lines.findIndex((l, i) => i > at && /^\s+run: \|\s*$/.test(l));
  const indent = lines[run + 1].match(/^\s*/)[0].length;
  const out = [];
  for (let i = run + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() && l.match(/^\s*/)[0].length < indent) break;
    out.push(l.slice(indent));
  }
  return out.join('\n');
}

// A job's steps without the two lines that only main has (when the job runs).
const steps = (j) => j.split('\n').filter((l) => !/^    (needs|if):/.test(l)).join('\n');

test('the test-branch workflow lives on main and runs the same unit check and browser groups as main, with no publishing', async () => {
  const yml = await read(TEST);
  const main = await read(MAIN);
  assert.match(yml, /^on:\n  push:\n    branches: \['test\/\*\*'\]$/m, 'runs on a push to a test/* branch only');
  assert.doesNotMatch(yml, /pages: write|deploy-pages|upload-pages-artifact|id-token/, 'cannot publish');
  assert.match(yml, /^permissions:\n  contents: read$/m);
  assert.equal(job(yml, 'check'), job(main, 'check'), 'the unit check is the same as main\'s, line for line');
  assert.equal(steps(job(yml, 'browser')), steps(job(main, 'browser')), 'the browser groups (rerun and quarantine rules too) are the same as main\'s, line for line');
});

test('main looks for that green run before its browser groups, and publishes after the unit check alone only when it finds one', async () => {
  const main = await read(MAIN);
  const prior = job(main, 'prior');
  assert.ok(prior, 'a lookup job');
  assert.match(prior, /permissions:\n      actions: read\n/, 'the lookup can only read run results');
  assert.doesNotMatch(prior, /actions\/checkout|write/, 'it reads no code and writes nothing');
  assert.match(prior, /green: \$\{\{ steps\.look\.outputs\.green \}\}/);
  const browser = job(main, 'browser');
  assert.match(browser, /needs: prior\n/);
  assert.match(browser, /if: \$\{\{ !cancelled\(\) && needs\.prior\.outputs\.green != 'true' \}\}/, 'the groups run unless the lookup said green, also when the lookup itself failed');
  const pkg = job(main, 'package');
  assert.match(pkg, /needs: \[prior, check, browser\]/);
  assert.match(pkg, /if: \$\{\{ !cancelled\(\) && needs\.check\.result == 'success' && \(needs\.browser\.result == 'success' \|\| \(needs\.browser\.result == 'skipped' && needs\.prior\.outputs\.green == 'true'\)\) \}\}/,
    'packed only after the unit check, and after every browser group or a green test-branch run of this commit');
  assert.match(job(main, 'deploy'), /needs: package\n    if: \$\{\{ !cancelled\(\) && needs\.package\.result == 'success' \}\}/, 'publishes only a packed site');
  assert.match(job(main, 'speed') ?? '', /speed-report/, 'the speed job still runs every time');
});

// Runs the lookup's script with a stand-in for gh that prints what it is told (or fails).
async function look({ event = 'push', ref = 'refs/heads/main', gh = '1', ghFails = false } = {}) {
  const script = runBlock(await read(MAIN), 'Look for a green test-branch run');
  const dir = await mkdtemp(join(tmpdir(), 'ospeli-prior-'));
  try {
    await mkdir(join(dir, 'bin'));
    await writeFile(join(dir, 'bin/gh'), `#!/bin/bash\necho called >> "${dir}/called"\n${ghFails ? 'echo "HTTP 403" >&2; exit 1' : `echo '${gh}'`}\n`);
    await chmod(join(dir, 'bin/gh'), 0o755);
    await writeFile(join(dir, 'out'), '');
    await writeFile(join(dir, 'summary'), '');
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, EVENT: event, REF: ref, SHA: 'a'.repeat(40), REPO: 'example/site', GITHUB_OUTPUT: join(dir, 'out'), GITHUB_STEP_SUMMARY: join(dir, 'summary') },
    });
    return { status: r.status, out: r.stdout + r.stderr, output: await readFile(join(dir, 'out'), 'utf8'), summary: await readFile(join(dir, 'summary'), 'utf8'), called: existsSync(join(dir, 'called')) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('lookup: a green test-branch run of this commit lets main skip its browser groups', async () => {
  const r = await look({ gh: '1' });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.output.trim(), 'green=true');
  assert.match(r.summary, /green test-branch run/);
});

test('lookup: no green run, a failed lookup or an odd answer means every browser group runs', async () => {
  for (const opts of [{ gh: '0' }, { ghFails: true }, { gh: '' }, { gh: 'oops' }]) {
    const r = await look(opts);
    assert.equal(r.status, 0, `the lookup never fails the run: ${r.out}`);
    assert.equal(r.output.trim(), 'green=false', JSON.stringify(opts));
    assert.match(r.summary, /every browser group runs/);
  }
});

test('lookup: a nightly run, a manual run or another branch always runs every browser group, without asking', async () => {
  for (const opts of [{ event: 'schedule' }, { event: 'workflow_dispatch' }, { ref: 'refs/heads/other' }]) {
    const r = await look(opts);
    assert.equal(r.output.trim(), 'green=false', JSON.stringify(opts));
    assert.equal(r.called, false, 'no lookup made');
  }
});

test('lookup filter: only a successful push run of the test-branch workflow, on a test/* branch, of this exact commit, counts', { skip: spawnSync('jq', ['--version']).status !== 0 && 'jq not installed' }, async () => {
  const script = runBlock(await read(MAIN), 'Look for a green test-branch run');
  const line = script.split('\n').find((l) => /^filter='/.test(l));
  assert.ok(line, 'the filter is on its own line');
  const filter = line.slice("filter='".length, -1);
  const sha = 'a'.repeat(40);
  const run = (o) => ({ head_sha: sha, head_branch: 'test/batch-x', event: 'push', status: 'completed', conclusion: 'success', path: '.github/workflows/batch-test.yml', ...o });
  const count = (runs) => {
    const r = spawnSync('jq', [filter], { input: JSON.stringify({ workflow_runs: runs }), encoding: 'utf8', env: { ...process.env, SHA: sha } });
    assert.equal(r.status, 0, r.stderr);
    return Number(r.stdout.trim());
  };
  assert.equal(count([run({})]), 1);
  assert.equal(count([run({ head_sha: 'b'.repeat(40) })]), 0, 'another commit');
  assert.equal(count([run({ head_branch: 'lanea/x' })]), 0, 'not a test/* branch');
  assert.equal(count([run({ conclusion: 'failure' })]), 0, 'red');
  assert.equal(count([run({ status: 'in_progress', conclusion: null })]), 0, 'still running');
  assert.equal(count([run({ path: '.github/workflows/nightly.yml' })]), 0, 'another workflow');
  assert.equal(count([run({ event: 'workflow_dispatch' })]), 0, 'not a push');
  assert.equal(count([]), 0);
});
