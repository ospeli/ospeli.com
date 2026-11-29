// Expert panel, 29 Nov (ospeli/ospeli#207 item 1): rule 3 ("the same rejection reason from one area,
// 3 or more times in 7 days") gave a count with no denominator, so a busy area always trips it. The
// reason line now says how many specimens from that area reached the lab in the same 7 days.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ruleRejectionReview, reachedLab } from '../../web/app/modules/diagnostics/logic.js';

const NOW = '2026-11-20T12:00:00.000Z';
const H = 3600e3;
const at = (h) => new Date(Date.parse(NOW) - h * H).toISOString();
function reqs() {
  const m = new Map(); let n = 0;
  const add = (r) => { n += 1; m.set(`dx-${n}`, { id: `dx-${n}`, sourceId: 'ward-a3', ...r }); };
  for (const h of [2, 20, 50]) add({ state: 'rejected', rejectReason: 'haemolysed', rejectedAt: at(h), receivedAt: null });
  for (const h of [1, 5, 30, 60, 100]) add({ state: 'released', receivedAt: at(h) });
  add({ state: 'released', receivedAt: at(24 * 9) }); // outside the 7 days: not counted
  add({ state: 'released', sourceId: 'ward-b1', receivedAt: at(3) }); // another area: not counted
  return m;
}

test('#207.1: the rule 3 reason line says "of N specimens" from that area in the same 7 days', () => {
  const all = reqs();
  const seen = [...all.values()].filter((r) => r.sourceId === 'ward-a3' && reachedLab(r) && Date.parse(NOW) - Date.parse(reachedLab(r)) <= 7 * 24 * H).length;
  assert.equal(seen, 8, 'control: 3 rejected and 5 received from ward-a3 in 7 days');
  const [s] = ruleRejectionReview(all, { now: NOW, nameOf: (x) => (x === 'ward-a3' ? 'Ward A3' : x) });
  assert.ok(s, 'the rule trips at 3');
  assert.match(s.why, /^3 specimens from Ward A3 rejected as "[^"]+" in the last 7 days, of 8 specimens from Ward A3 that reached the lab/);
});
