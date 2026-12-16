// Writes web/app/data/example-polyclinic.json: Example Polyclinic's month, made once by the generator
// at a fixed reference hour (core/example-premade.js PREMADE_REF, 37 days), so a new phone reads one
// file instead of making it with every module's pack (pilot-1 gate, cold start under 3 s).
// `node scripts/build-example.mjs --check` fails when the file is not the generator's output at that
// hour (run by scripts/check.py): a change to the generator or to a module's seed needs the file made
// again with `node scripts/build-example.mjs`, and the service worker's cache number moved.
// Synthetic data only: the generator's fictional example.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateHospital } from '../web/app/core/generator.js';
import { premadeFile, packPremade, walkCounts, walksUrl, PREMADE_REF, PREMADE_DAYS, PREMADE_URL } from '../web/app/core/example-premade.js';
import { exampleWalks } from '../web/app/core/example-month.js';

export const FILE = fileURLToPath(new URL(`../web/app/${PREMADE_URL}`, import.meta.url));
export function buildExample() {
  // Packed (core/example-premade.js packPremade): the shapes one a line, then the order, then each
  // shape's columns one a line, so a change shows as a short diff.
  const { shapes, seq, dt, cols, ...head } = packPremade(premadeFile(generateHospital({ end: PREMADE_REF, days: PREMADE_DAYS, example: 'polyclinic' })));
  const lines = (list) => `[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]`;
  return `${JSON.stringify(head).slice(0, -1)},"shapes":${lines(shapes)},\n"seq":${JSON.stringify(seq)},\n"dt":${JSON.stringify(dt)},\n"cols":${lines(cols)}}\n`;
}

// The pre-made walks (core/example-premade.js premadeWalks): one file for each pair of walk counts a
// phone can have, now being any hour of the week before the story's end. Made with the walk commands
// at the reference hour.
export async function buildWalks() {
  const files = new Map();
  for (let h = 0; h < 7 * 24; h++) {
    const cut = new Date(Date.parse(PREMADE_REF) - h * 3600e3).toISOString();
    const url = walksUrl(walkCounts({ end: PREMADE_REF, cut }));
    if (!files.has(url)) files.set(url, `${JSON.stringify(await exampleWalks({ end: PREMADE_REF, cut }))}\n`);
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const walks = await buildWalks();
  for (const [url, text] of walks) {
    const path = fileURLToPath(new URL(`../web/app/${url}`, import.meta.url));
    if (process.argv.includes('--check')) {
      let have = '';
      try { have = readFileSync(path, 'utf8'); } catch { /* missing */ }
      if (have !== text) { console.log(`FAIL web/app/${url} is not the walk commands' output at ${PREMADE_REF}: run node scripts/build-example.mjs and move the cache number`); process.exit(1); }
    } else writeFileSync(path, text);
  }
  console.log(`${process.argv.includes('--check') ? 'ok' : 'wrote'} ${walks.size} walk files: ${[...walks.keys()].join(', ')}`);
  const text = buildExample();
  if (process.argv.includes('--check')) {
    let have = '';
    try { have = readFileSync(FILE, 'utf8'); } catch { /* missing */ }
    if (have !== text) { console.log(`FAIL web/app/${PREMADE_URL} is not the generator's output at ${PREMADE_REF}: run node scripts/build-example.mjs and move the cache number`); process.exit(1); }
    console.log(`ok web/app/${PREMADE_URL}`);
  } else {
    mkdirSync(fileURLToPath(new URL('../web/app/data/', import.meta.url)), { recursive: true });
    writeFileSync(FILE, text);
    console.log(`wrote web/app/${PREMADE_URL} (${Math.round(text.length / 1000)} kB)`);
  }
}
