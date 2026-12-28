// The deploy copy's cold-start gate reading is logged, not rerun (panel 28 Dec 2026, decision 1;
// docs/decisions/2026-12-28-panel-remaining-picks.md in the docs repo). The gate step in
// .github/workflows/batch-test.yml runs the gate once, writes its best cold start and the budget into
// the run's summary every time, and leaves a warning on the run when the reading is over the budget
// or missing. The step's result is the gate's own (the job stays continue-on-error), so nothing about
// what the gate measures or its 3 s budget changes. The step's own script is taken from the workflow
// and run here with a stand-in for node, so it is checked as written. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const read = (p) => readFile(new URL(`../../${p}`, import.meta.url), 'utf8');
const TEST = '.github/workflows/batch-test.yml';
const STEP = 'Cold-start gate on the deploy copy';

function runBlock(yml, stepName) {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l.includes(`- name: ${stepName}`));
  assert.ok(at >= 0, `a step named "${stepName}"`);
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

// Runs the step with a stand-in node: the build prints a line; the gate prints its best line (when
// `best` is given) and exits with `code`. Each gate run is counted.
async function gate({ best = 2676, code = 0 } = {}) {
  const script = runBlock(await read(TEST), STEP);
  const dir = await mkdtemp(join(tmpdir(), 'ospeli-gate-'));
  try {
    await mkdir(join(dir, 'bin'));
    const said = best === null ? '' : `echo "# cold-start gate best: cold ${best} ms, warm 526 ms (budget 3000 ms cold)"`;
    await writeFile(join(dir, 'bin/node'), `#!/bin/bash\nif [ "$1" = scripts/build-dist.mjs ]; then echo "build-dist: done"; exit 0; fi\necho run >> "${dir}/runs"\necho "# cold-start gate try 1: cold 1 ms"\n${said}\nexit ${code}\n`);
    await chmod(join(dir, 'bin/node'), 0o755);
    await writeFile(join(dir, 'summary'), '');
    await writeFile(join(dir, 'runs'), '');
    // As GitHub runs a step with no shell named: bash -e.
    const r = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', script], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, GITHUB_STEP_SUMMARY: join(dir, 'summary'), GITHUB_SHA: 'a'.repeat(40) },
    });
    const runs = (await readFile(join(dir, 'runs'), 'utf8')).split('\n').filter(Boolean).length;
    return { status: r.status, out: r.stdout + r.stderr, summary: await readFile(join(dir, 'summary'), 'utf8'), runs };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('the gate step still runs the same gate on the deploy copy, in a job that never turns the run red', async () => {
  const yml = await read(TEST);
  const script = runBlock(yml, STEP);
  assert.match(script, /^node scripts\/build-dist\.mjs$/m, 'the deploy copy is built first');
  assert.match(script, /OSPELI_WEB_ROOT=dist OSPELI_PILOT_GATE=1 node --test tests\/e2e\/cold-start-gate\.test\.mjs/, 'the same gate, with its budget as a plain test');
  assert.match(yml, /\n  gate:\n    runs-on: ubuntu-latest\n    continue-on-error: true\n/, 'the gate job is continue-on-error');
  assert.doesNotMatch(yml, /issues: write|pull-requests: write|secrets\./, 'no new access');
});

test('a reading under 3 s goes in the summary; the step passes; the gate ran once', async () => {
  const r = await gate({ best: 2676, code: 0 });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.runs, 1);
  assert.match(r.summary, /Cold-start gate, deploy copy: best cold start 2676 ms \(budget 3000 ms\)/);
  assert.doesNotMatch(r.out, /::warning::/);
});

test('a reading over 3 s is logged with a warning, not rerun; the step keeps the gate\'s own result', async () => {
  const r = await gate({ best: 3185, code: 1 });
  assert.equal(r.status, 1, 'the gate\'s result, as before');
  assert.equal(r.runs, 1, 'not rerun');
  assert.match(r.summary, /best cold start 3185 ms \(budget 3000 ms\), over the budget: logged, not rerun/);
  assert.match(r.out, /^::warning::Cold-start gate, deploy copy: cold 3185 ms, over the 3000 ms budget\. Logged, not rerun/m);
});

test('a gate that gives no reading says so in the summary and a warning', async () => {
  const r = await gate({ best: null, code: 1 });
  assert.equal(r.status, 1);
  assert.equal(r.runs, 1);
  assert.match(r.summary, /no reading/);
  assert.match(r.out, /^::warning::Cold-start gate, deploy copy: no reading/m);
});
