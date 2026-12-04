// Issue #209 item 1, the method: the auditor picks how the audit was done, once per audit: By eye
// (the default), Marker gel or ATP swab. The method is stored with the audit; scores by method are
// shown apart and never pooled. An audit stored before this change, with no method, was by eye.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { auditScore, deriveAudits, ruleAuditFailedTwice, AUDIT_ELEMENTS, AUDIT_METHODS } from '../../web/app/modules/support/logic.js';
import { KPIS } from '../../web/app/modules/support/commands.js';

const PERIOD = { since: '2026-11-06T08:00:00.000Z', until: '2026-11-06T18:00:00.000Z' };
const ids = AUDIT_ELEMENTS.map((e) => e.id);
const aud = (id, place, at, nPassed, nFailed, method, riskCategory = 'high') => ({
  type: 'support.audit-recorded', subject: place, actorRole: 'support-supervisor', at: `2026-11-06T${at}:00.000Z`,
  data: { auditId: id, riskCategory, passed: ids.slice(0, nPassed), failed: ids.slice(nPassed, nPassed + nFailed), ...(method === undefined ? {} : { method }) } });

test('#209 item 1: three methods, By eye first; an audit with no method was by eye; an unknown method is not read as by eye', () => {
  assert.deepEqual(AUDIT_METHODS.map((m) => [m.id, m.name]), [['eye', 'By eye'], ['marker-gel', 'Marker gel'], ['atp', 'ATP swab']]);
  const list = deriveAudits([
    aud('aud-00001', 'ward-a1', '09:00', 9, 1), aud('aud-00002', 'ward-a1', '10:00', 4, 6, 'marker-gel'),
    aud('aud-00003', 'ward-a1', '11:00', 10, 0, 'atp'), aud('aud-00004', 'ward-a1', '12:00', 10, 0, 'uv-lamp'),
  ]);
  assert.deepEqual(list.map((a) => [a.id, a.method]), [['aud-00001', 'eye'], ['aud-00002', 'marker-gel'], ['aud-00003', 'atp']]);
});

test('#209 item 1, hand-checked: the tile is by eye only; marker gel and ATP swab are scored apart, never pooled', () => {
  const events = [
    aud('aud-00001', 'ward-a1', '09:00', 9, 1), // by eye, 9 of 10
    aud('aud-00002', 'ward-a2', '10:00', 5, 5, 'eye', 'moderate'), // by eye, 5 of 10
    aud('aud-00003', 'ward-a1', '11:00', 4, 6, 'marker-gel'), // 4 of 10
    aud('aud-00004', 'ward-b1', '12:00', 6, 2, 'atp'), // 6 of 8
  ];
  const k = auditScore(events, PERIOD);
  // By eye: (9 + 5) / (10 + 10) = 70%. Pooled with the others it would be 24 / 38.
  assert.deepEqual([k.value, k.numerator, k.denominator, k.n], [70, 14, 20, 2]);
  assert.deepEqual(k.byMethod.map((m) => [m.id, m.name, m.value, m.numerator, m.denominator, m.n]),
    [['eye', 'By eye', 70, 14, 20, 2], ['marker-gel', 'Marker gel', 40, 4, 10, 1], ['atp', 'ATP swab', 75, 6, 8, 1]]);
  // The types of area are by eye too: the ATP audit (8 of 10 checked) is not in "High risk" or in the left-out count.
  assert.deepEqual(k.breakdown.filter((b) => b.n).map((b) => [b.id, b.value, b.n]), [['high', 90, 1], ['moderate', 50, 1]]);
  assert.deepEqual(k.itemsLeftOut, { audits: 0, of: 2 });
  const def = KPIS.find((x) => x.id === 'cleanliness-audit-score').definition;
  assert.match(def, /Audits by marker gel or ATP swab are scored apart, each on its own line, and never added to this figure\./);
});

test('#209 item 1: "under the pass mark twice" compares two audits done the same way', () => {
  const name = () => 'Ward A1';
  // By eye 50%, then marker gel 50%: not the same method, no suggestion yet.
  assert.deepEqual(ruleAuditFailedTwice(deriveAudits([aud('aud-00001', 'ward-a1', '09:00', 5, 5), aud('aud-00002', 'ward-a1', '10:00', 5, 5, 'marker-gel')]), name), []);
  // By eye 50%, marker gel 90%, by eye 50%: the last two by eye are both under.
  const s = ruleAuditFailedTwice(deriveAudits([aud('aud-00001', 'ward-a1', '09:00', 5, 5), aud('aud-00002', 'ward-a1', '10:00', 9, 1, 'marker-gel'), aud('aud-00003', 'ward-a1', '11:00', 5, 5)]), name);
  assert.deepEqual(s.map((x) => x.id), ['audit-failed-twice:ward-a1:aud-00003']);
  assert.match(s[0].why, /^The last two audits scored 50% and 50%/);
  // Two by marker gel under the pass mark say so.
  const g = ruleAuditFailedTwice(deriveAudits([aud('aud-00001', 'ward-a1', '09:00', 5, 5, 'marker-gel'), aud('aud-00002', 'ward-a1', '10:00', 9, 1), aud('aud-00003', 'ward-a1', '11:00', 6, 4, 'marker-gel')]), name);
  assert.match(g[0].why, /^The last two audits by marker gel scored 50% and 60%/);
});

const END = '2026-11-06T18:00:00.000Z';
const code = (c) => (err) => err instanceof CommandError && err.code === c;
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  return { core, run: (name, input, role) => runCommand(core, name, input, { type: 'human', role }) };
}

test('#209 item 1: the audit command stores the method picked, by eye when none is sent, and lists it back', async () => {
  const { core, run } = await site();
  const res = await run('ospeli_support_audit_record', { locationId: 'ward-a1', riskCategory: 'high', method: 'atp', passed: ['floor', 'bins'], failed: ['toilet'] }, 'support-supervisor');
  assert.equal(res.method, 'atp');
  const ev = (await core.events({ type: 'support.audit-recorded' })).at(-1);
  assert.equal(ev.data.method, 'atp');
  assert.equal((await core.auditLog()).at(-1).detail.method, 'atp');
  const eye = await run('ospeli_support_audit_record', { locationId: 'ward-a2', riskCategory: 'high', passed: ['floor'] }, 'support-supervisor');
  assert.equal(eye.method, 'eye');
  await assert.rejects(run('ospeli_support_audit_record', { locationId: 'ward-a1', riskCategory: 'high', method: 'uv-lamp', passed: ['floor'] }, 'support-supervisor'), code('invalid-input'));
  const list = await run('ospeli_support_audits_list', { limit: 200 }, 'cleaner');
  assert.deepEqual(validate(commandByName('ospeli_support_audits_list').output, list), []);
  const mine = list.audits.find((a) => a.id === res.auditId);
  assert.deepEqual([mine.method, mine.methodName], ['atp', 'ATP swab']);
  assert.deepEqual(list.checklist.methods.map((m) => m.id), ['eye', 'marker-gel', 'atp']);
  const ov = await run('ospeli_support_overview', { days: 7 }, 'support-supervisor');
  const tile = ov.kpis.find((k) => k.id === 'cleanliness-audit-score');
  assert.deepEqual(tile.byMethod.find((m) => m.id === 'atp'), { id: 'atp', name: 'ATP swab', value: 200 / 3, numerator: 2, denominator: 3, n: 1 });
});
