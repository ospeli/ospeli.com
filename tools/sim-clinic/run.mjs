// SIM-1 layer 1, stage 1: run simulated clinic weeks and write one results file per week.
//   node tools/sim-clinic/run.mjs --seed 1 --weeks 0-3 --out <dir> [--plain]
// Each week runs its SIM-1 plan (clinic.mjs planFor: the lost phone in week 2, the late combine in
// week 3 ...); --plain runs every week with none of it, as stage 1 did.
// Week 0 is the week before week 1 (FIRST_MONDAY). Same seed, same files. Synthetic data only.
process.env.TZ = 'UTC';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runWeek, weekWords, planFor } from './clinic.mjs';

const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? d : process.argv[i + 1]; };
const seed = Number(arg('seed', '1'));
const [w0, w1 = w0] = String(arg('weeks', '1')).split('-').map(Number);
const out = arg('out', 'sim-out');
if (!Number.isInteger(seed) || !Number.isInteger(w0) || !Number.isInteger(w1) || w0 < 0 || w1 < w0 || w1 > 52) {
  console.error('Usage: node tools/sim-clinic/run.mjs --seed <whole number> --weeks <n or n-m, 0 to 52> --out <dir>');
  process.exit(2);
}
await mkdir(out, { recursive: true });
for (let w = w0; w <= w1; w += 1) {
  const r = await runWeek({ seed, week: w, plan: process.argv.includes('--plain') ? {} : planFor(w) });
  const f = path.join(out, `sim-week-${w}.md`);
  await writeFile(f, weekWords(r));
  await writeFile(path.join(out, `sim-week-${w}.json`), `${JSON.stringify(r, null, 2)}\n`);
  const same = ['seen', 'missed', 'left', 'openAtClose', 'medianWaitMin'].every((k) => r.tapped[k] === r.app[k]);
  console.log(`week ${w}: ${f} (the lead's phone ${same ? 'shows what was tapped' : 'DIFFERS from what was tapped'}; middle wait ${r.gap.medianWaitMin ?? 'none'} min from what happened; ${r.stuck.length} stuck)`);
}
