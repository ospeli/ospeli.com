// Issue #244 (from #209 item 1, the count only): beside the cleaning audit tile, how many audits had
// items left out (not marked pass or fail). Computed from the audits already stored; nothing new is stored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditScore, auditsLeftOutWords, AUDIT_ELEMENTS } from '../../web/app/modules/support/logic.js';

const PERIOD = { since: '2026-11-06T08:00:00.000Z', until: '2026-11-06T18:00:00.000Z' };
const aud = (id, place, at, passed, failed) => ({ type: 'support.audit-recorded', subject: place, actorRole: 'support-supervisor',
  at: `2026-11-06T${at}:00.000Z`, data: { auditId: id, riskCategory: 'high', passed, failed } });
const ids = AUDIT_ELEMENTS.map((e) => e.id);

test('#244, hand-checked: three audits, 10, 7 and 9 of 10 items checked: 2 of 3 audits had items left out', () => {
  assert.equal(ids.length, 10);
  const events = [
    aud('aud-00001', 'ward-a1', '09:00', ids.slice(0, 9), ids.slice(9)), // 10 of 10
    aud('aud-00002', 'ward-a2', '10:00', ids.slice(0, 5), ids.slice(5, 7)), // 7 of 10
    aud('aud-00003', 'ward-b1', '11:00', ids.slice(0, 9), []), // 9 of 10
    aud('aud-00004', 'ward-b2', '07:00', ['floor'], []), // before the period: not counted
  ];
  const k = auditScore(events, PERIOD);
  assert.deepEqual(k.itemsLeftOut, { audits: 2, of: 3 });
  assert.equal(auditsLeftOutWords(k.itemsLeftOut), '2 of 3 audits had items left out');
  // The score itself is unchanged: items passed / items checked.
  assert.deepEqual([k.numerator, k.denominator, k.n], [23, 26, 3]);
});

test('#244: one audit, every item checked, and no audit at all', () => {
  assert.equal(auditsLeftOutWords({ audits: 1, of: 1 }), '1 of 1 audit had items left out');
  assert.equal(auditsLeftOutWords({ audits: 0, of: 4 }), '0 of 4 audits had items left out');
  assert.equal(auditsLeftOutWords({ audits: 0, of: 0 }), null);
  assert.deepEqual(auditScore([], PERIOD).itemsLeftOut, { audits: 0, of: 0 });
});
