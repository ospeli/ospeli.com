// ospeli/ospeli#192, point 1, on the clinic pilot's screens (Clinics, Feedback, Actions, walks and
// process maps): a rounded percent never reads "100%" while some are missing, and never "0%" while
// some are there. The rule is roundPercent and percentOf in core/durations.js. From fix/192-rest;
// the modules outside the pilot scope keep their own rounding until the pilot focus ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as durations from '../../web/app/core/durations.js';
import { waitShareOf } from '../../web/app/core/walk.js';
import { analyse } from '../../web/app/core/processmap.js';
import { followUpText } from '../../web/app/modules/feedback/logic.js';

test('#192 the rule: 249 of 250 is not 100, 1 of 400 is not 0; all and none stay 100 and 0', () => {
  const { roundPercent, percentOf } = durations;
  assert.deepEqual([[249, 250], [399, 400], [1, 400], [250, 250], [0, 250], [3, 4], [1, 0]].map(([n, d]) => percentOf(n, d)), [99, 99, 1, 100, 0, 75, null]);
  assert.deepEqual([99.6, 0.3, 100, 0, 42.4, null].map((v) => roundPercent(v)), [99, 1, 100, 0, 42, null]);
});

test('#192 walks and process maps: the waiting and hands-on shares stay true at the ends', () => {
  assert.equal(waitShareOf(1, 399), 1, '1 s waiting of 400 s is not 0% waiting');
  assert.equal(waitShareOf(399, 1), 99, '399 s waiting of 400 s is not 100% waiting');
  assert.equal(waitShareOf(0, 400), 0);
  assert.equal(waitShareOf(0, 0), null);
  assert.equal(analyse([{ id: 's1', name: 'Step', role: 'Porter', wait: 1, work: 199 }]).workShare, 99);
});

test('#192 feedback: 399 of 400 follow-ups on time does not read "100%"', () => {
  assert.equal(followUpText({ onTime: 399, due: 400 }), '399 of 400 follow-ups done by their date (99%)');
  assert.equal(followUpText({ onTime: 400, due: 400 }), '400 of 400 follow-ups done by their date (100%)');
});

// No count on these screens becomes a percent by plain rounding. Bar widths (style) and example
// settings written in capitals (MISSED_ABOVE * 100) are not counts, so they are left out.
test('#192 the pilot screens round no count to a percent on their own', () => {
  const files = ['core/walk.js', 'core/processmap.js', 'core/core-process.js', 'core/actions.js', 'modules/clinics/logic.js', 'modules/clinics/view.js', 'modules/feedback/logic.js', 'modules/feedback/view.js'];
  const bad = [];
  for (const f of files) {
    const src = readFileSync(new URL(`../../web/app/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/Math\.round\((?:\(100 \*|[^`\n)]*\* 100\))[^\n]{0,40}/g)) {
      if (/width:\$\{$/.test(src.slice(0, m.index)) || /^Math\.round\([A-Z_]+ \* 100\)/.test(m[0])) continue;
      bad.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});
