// ospeli/ospeli#192, point 1 and its siblings: a rounded percent never reads "100%" while some are
// missing, and never "0%" while some are there. The stores fill rate was fixed on 26 Nov; these are
// the other places that rounded a share the same way (audit sweep, swarm 4 Dec).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('../../web/app/', import.meta.url));

test('#192 shared rule: 249 of 250 is not 100, 1 of 400 is not 0; all and none stay 100 and 0', async () => {
  const { percentOf, roundPercent } = await import('../../web/app/core/percent.js');
  assert.equal(percentOf(249, 250), 99);
  assert.equal(percentOf(399, 400), 99);
  assert.equal(percentOf(1, 400), 1);
  assert.equal(percentOf(250, 250), 100);
  assert.equal(percentOf(0, 250), 0);
  assert.equal(percentOf(3, 4), 75);
  assert.equal(percentOf(1, 0), null);
  assert.equal(percentOf(9999, 10000, 1), 99.9);
  assert.equal(percentOf(1, 10000, 1), 0.1);
  assert.equal(percentOf(1, 3, 1), 33.3);
  // A value without its counts: the unrounded value decides.
  assert.equal(roundPercent(99.6), 99);
  assert.equal(roundPercent(0.3), 1);
  assert.equal(roundPercent(100), 100);
  assert.equal(roundPercent(0), 0);
  assert.equal(roundPercent(null), null);
  // A value already rounded by someone else: the counts decide.
  assert.equal(roundPercent(100, 249, 250), 99);
  assert.equal(roundPercent(0, 1, 400), 1);
});

test('#192 walks and process maps: the waiting and hands-on shares stay true at the ends', async () => {
  const { waitShareOf } = await import('../../web/app/core/walk.js');
  assert.equal(waitShareOf(1, 399), 1, '1 s waiting of 400 s is not 0% waiting');
  assert.equal(waitShareOf(399, 1), 99, '399 s waiting of 400 s is not 100% waiting');
  assert.equal(waitShareOf(0, 400), 0);
  const { analyse } = await import('../../web/app/core/processmap.js');
  const a = analyse([{ id: 's1', name: 'Step', role: 'Porter', wait: 1, work: 199 }]);
  assert.equal(a.workShare, 99, `1 min waiting of 200 is not "100% of the time is work" (got ${a.workShare})`);
});

test('#192 measure tiles: a percent KPI just under 100 does not read "100%"', async () => {
  const { formatKpi } = await import('../../web/app/core/kpi.js');
  assert.equal(formatKpi({ unit: '%', decimals: 0 }, 99.6), '99%');
  assert.equal(formatKpi({ unit: '%', decimals: 0 }, 0.2), '1%');
  assert.equal(formatKpi({ unit: '%', decimals: 0 }, 100), '100%');
  assert.equal(formatKpi({ unit: '%', decimals: 0 }, 42.4), '42%');
});

test('#192 pharmacy: 399 of 400 urgent does not read "100%"', async () => {
  const { urgentText } = await import('../../web/app/modules/pharmacy/logic.js');
  assert.equal(urgentText({ urgent: 399, n: 400 }), '399 of 400 urgent (99%)');
  assert.equal(urgentText({ urgent: 1, n: 400 }), '1 of 400 urgent (1%)');
  assert.equal(urgentText({ urgent: 400, n: 400 }), '400 of 400 urgent (100%)');
});

// The screens: no share is printed straight from Math.round(...) followed by "%". Bar widths
// (style) and fixed example settings written in capitals are not counts, so they are left out.
const KNOWN = new Set([
  'modules/stores/logic.js: value', // percentText's last line, after its own guards at both ends
  'modules/stores/view.js: sh.share * 100', // a ward's example setting ("Below 50% of its fill-to level"), not a count
]);
test('#192 screens: no percent shown by plain rounding of a count', () => {
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.js') && n !== 'sw.js') files.push(p); } };
  walk(APP);
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\$\{Math\.round\(([^`]*?)\)\}\s?%/g)) {
      const before = src.slice(Math.max(0, m.index - 12), m.index);
      if (/width:\s*$/.test(before)) continue; // a bar's width
      if (/^[A-Z_]+ \* 100$/.test(m[1].trim())) continue; // an example setting, e.g. MISSED_ABOVE * 100
      if (KNOWN.has(`${f.slice(APP.length)}: ${m[1]}`)) continue;
      bad.push(`${f.slice(APP.length)}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, [], 'use percentOf / roundPercent from core/percent.js');
});
