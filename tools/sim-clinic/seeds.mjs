// SIM-1 layer 1, many seeds (#488 fix item 4): the stream only, no app. For seeds 1 to 30, both sites,
// Monday to Friday, a quiet and a busy clinic, and each tap model, how far the wait the taps give is
// from what happened. Made-up mornings under written-down assumptions (stream.mjs); not a measure of
// any real clinic, and no figure here is to be quoted as one (#489).
//   node tools/sim-clinic/seeds.mjs [--seeds 1-30] [--out <file.md>]
import { writeFile } from 'node:fs/promises';
import { dayStream, seedFor, tapTimes, happenedOf, tappedOf, median, BUSY, TAP_MODELS } from './stream.mjs';

export const MODELS = Object.freeze([null, ...Object.keys(TAP_MODELS)]);
export const CLINICS = Object.freeze({ quiet: {}, busy: BUSY });
const LONG = 30;

// One morning under one tap model: the two medians, and the long waits (over 30 min) that happened
// against those the taps still show as long.
export function morning(stream, model, seed) {
  const happened = happenedOf(stream);
  const taps = tapTimes(stream, model, seed);
  const tapped = tappedOf(stream, taps);
  const seen = stream.filter((p) => p.outcome === 'seen');
  const longHappened = stream.filter((p) => (p.outcome === 'seen' || p.outcome === 'open') && p.called - p.arrive > LONG).length;
  const longTapped = seen.filter((p) => p.called - taps.get(p.n) > LONG).length;
  const gap = happened.medianWaitMin == null || tapped.medianWaitMin == null ? 0 : tapped.medianWaitMin - happened.medianWaitMin;
  return { happened: happened.medianWaitMin, tapped: tapped.medianWaitMin, gap, longHappened, longTapped };
}

// Every morning of seeds `from` to `to` (5 days x 2 sites each), per clinic and tap model.
export function sweep({ from = 1, to = 30, streamOpts = {} } = {}) {
  const rows = [];
  for (const [clinic, opts] of Object.entries(CLINICS)) {
    for (const model of MODELS) {
      const ms = [];
      for (let seed = from; seed <= to; seed += 1) {
        for (let day = 0; day < 5; day += 1) {
          for (let site = 0; site < 2; site += 1) {
            const s = seedFor(seed, 0, day, site);
            ms.push(morning(dayStream(s, { ...opts, ...streamOpts }), model, s ^ 0x5bd1e995));
          }
        }
      }
      const gaps = ms.map((m) => m.gap);
      const longH = ms.reduce((a, m) => a + m.longHappened, 0);
      const longT = ms.reduce((a, m) => a + m.longTapped, 0);
      rows.push({
        clinic, model: model || 'on time', mornings: ms.length,
        happened: median(ms.map((m) => m.happened).filter((x) => x != null)),
        tapped: median(ms.map((m) => m.tapped).filter((x) => x != null)),
        medianGap: median(gaps), worstGap: gaps.reduce((a, g) => (Math.abs(g) > Math.abs(a) ? g : a), 0),
        offBy2: ms.filter((m) => Math.abs(m.gap) > 2).length,
        longHappened: longH, longTapped: longT,
      });
    }
  }
  return rows;
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '0%');
export function sweepWords(rows, from, to) {
  const out = [
    `# SIM-1 layer 1: seeds ${from} to ${to}, the stream only`,
    '',
    'Made-up mornings (stream.mjs assumptions), no app. "What happened" counts every patient called in, forgotten row or not; "what was tapped" counts the tapped rows, each wait from its Arrived tap. A gap is tapped minus happened, in minutes. Not a measure of any real clinic; no figure here is to be quoted (#489).',
    '',
    '| Clinic | Tap model | Mornings | Median wait, what happened | Median wait, what was tapped | Median gap | Largest gap | Mornings off by more than 2 min | Waits over 30 min: happened | Still over 30 min in the taps |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    out.push(`| ${r.clinic} | ${r.model} | ${r.mornings} | ${r.happened} | ${r.tapped} | ${r.medianGap} | ${r.worstGap} | ${r.offBy2} (${pct(r.offBy2, r.mornings)}) | ${r.longHappened} | ${r.longTapped} (${pct(r.longTapped, r.longHappened)}) |`);
  }
  out.push('', 'With taps on time the only gap is the rows the desk forgot (4% of patients seen). Tap models: ' + Object.entries(TAP_MODELS).map(([k, v]) => `**${k}**: ${v}`).join(' '));
  return out.join('\n') + '\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? d : process.argv[i + 1]; };
  const m = /^(\d+)(?:-(\d+))?$/.exec(arg('seeds', '1-30'));
  if (!m || Number(m[1]) < 1 || Number(m[2] ?? m[1]) < Number(m[1]) || Number(m[2] ?? m[1]) > 1000) {
    console.error('Usage: node tools/sim-clinic/seeds.mjs [--seeds <n or n-m, 1 to 1000>] [--out <file.md>]');
    process.exit(2);
  }
  const from = Number(m[1]); const to = Number(m[2] ?? m[1]);
  const words = sweepWords(sweep({ from, to }), from, to);
  const out = arg('out', null);
  if (out) await writeFile(out, words); else process.stdout.write(words);
}
