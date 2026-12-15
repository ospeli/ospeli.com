// ospeli/ospeli#352 item 1 (from #221): the Clinical review list is for the Patient relations lead
// and the Quality lead. A ward or department lead, an operations manager or the COO is refused it;
// an owner role still sees its own marked record in the open list. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { buildModel } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';
import { CLINICAL_VIEW_ROLES } from '../../web/app/modules/feedback/logic.js';

const Q = 'ospeli_experience_queue_list';
const run = (core, name, input, role = 'patient-liaison') => runCommand(core, name, input, { type: 'human', role });

async function site() {
  const t = Date.parse('2026-11-02T14:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await core.putEntities(buildModel(), 'system');
  const id = (await run(core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' })).recordId;
  await run(core, 'ospeli_experience_record_update', { recordId: id, step: 'clinical-review' });
  return { core, id };
}

test('the list is for the two leads only', () => {
  assert.deepEqual(CLINICAL_VIEW_ROLES, ['patient-liaison', 'quality-lead']);
});

test('a ward nurse, an operations manager and the COO are refused the Clinical review list', async () => {
  const { core } = await site();
  for (const role of ['ward-nurse', 'ops-manager', 'coo', 'outpatient-manager']) {
    await assert.rejects(run(core, Q, { view: 'clinical' }, role), (e) => e.code === 'forbidden' && /Clinical review list/.test(e.message), role);
  }
});

test('the leads open it and see the marked record', async () => {
  const { core, id } = await site();
  for (const role of CLINICAL_VIEW_ROLES) {
    const out = await run(core, Q, { view: 'clinical' }, role);
    assert.ok(out.records.some((r) => r.id === id && r.clinical), role);
  }
});

test('other views still work for the roles refused the clinical one', async () => {
  const { core } = await site();
  const out = await run(core, Q, { view: 'open' }, 'ops-manager');
  assert.ok(Array.isArray(out.records));
});
