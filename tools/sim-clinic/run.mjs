// SIM-1 layer 1, stage 1: run simulated clinic weeks and write one results file per week.
//   node tools/sim-clinic/run.mjs --seed 1 --weeks 0-4 --out <dir> [--plain] [--tap-model <name>] [--busy]
//   node tools/sim-clinic/run.mjs --seeds 1-5 --weeks 0-4 --out <dir>   (one folder per seed and a summary.md, #488)
// --tap-model (late-in-rush, at-call-in; stream.mjs TAP_MODELS) and --busy apply to every week run (#488).
// Each week runs its SIM-1 plan (clinic.mjs planFor: the lost phone in week 2, the late combine in
// week 3 ...); --plain runs every week with none of it, as stage 1 did.
// Week 0 is the week before week 1 (FIRST_MONDAY). Same seed, same files. Synthetic data only.
process.env.TZ = 'UTC';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runWeek, weekWords, planFor, seedsSummary } from './clinic.mjs';
import { TAP_MODELS } from './stream.mjs';

const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? d : process.argv[i + 1]; };
const seedsArg = arg('seeds', null);
const [s0, s1 = s0] = String(seedsArg ?? arg('seed', '1')).split('-').map(Number);
const [w0, w1 = w0] = String(arg('weeks', '1')).split('-').map(Number);
const out = arg('out', 'sim-out');
const tapModel = arg('tap-model', null);
if (tapModel && !TAP_MODELS[tapModel]) { console.error(`Unknown tap model: ${tapModel} (${Object.keys(TAP_MODELS).join(', ')})`); process.exit(2); }
if (!Number.isInteger(s0) || !Number.isInteger(s1) || s1 < s0 || s1 - s0 > 49 || !Number.isInteger(w0) || !Number.isInteger(w1) || w0 < 0 || w1 < w0 || w1 > 52) {
  console.error('Usage: node tools/sim-clinic/run.mjs --seed <whole number> | --seeds <n-m, at most 50> --weeks <n or n-m, 0 to 52> --out <dir>');
  process.exit(2);
}
const all = [];
for (let seed = s0; seed <= s1; seed += 1) {
  const dir = seedsArg ? path.join(out, `seed-${seed}`) : out;
  await mkdir(dir, { recursive: true });
  for (let w = w0; w <= w1; w += 1) {
    const plan = { ...(process.argv.includes('--plain') ? {} : planFor(w)) };
    if (tapModel) plan.tapModel = tapModel;
    if (process.argv.includes('--busy')) plan.busy = true;
    const r = await runWeek({ seed, week: w, plan });
    all.push(r);
    const f = path.join(dir, `sim-week-${w}.md`);
    await writeFile(f, weekWords(r));
    await writeFile(path.join(dir, `sim-week-${w}.json`), `${JSON.stringify(r, null, 2)}\n`);
    const same = ['seen', 'missed', 'left', 'openAtClose', 'medianWaitMin'].every((k) => r.tapped[k] === r.app[k]);
    console.log(`seed ${seed} week ${w}: ${f} (the lead's phone ${same ? 'shows what was tapped' : 'DIFFERS from what was tapped'}; middle wait ${r.gap.medianWaitMin ?? 'none'} min from what happened; ${r.stuck.length} stuck)`);
  }
}
if (seedsArg) { await writeFile(path.join(out, 'summary.md'), seedsSummary(all)); console.log(`summary: ${path.join(out, 'summary.md')}`); }
