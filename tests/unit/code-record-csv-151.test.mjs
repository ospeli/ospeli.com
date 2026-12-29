// #151 point 8, export only (panel night list 2, 29 Dec 2026, item 6): "Download this code's record"
// for the outpatient manager. A CSV built from ospeli_codes_get's timeline: ids, steps, times and
// roles only. No typed text (no reason, no place name) and no name. Cells get the app's formula guard
// (core/owner-export.js csvCell). Erase is not part of this. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';
import { codeRecordCsv, CODE_RECORD_HEAD, CODE_RECORD_ROLES, CODE_RECORD_ACTION } from '../../web/app/core/code-commands.js';
import { csvCell } from '../../web/app/core/owner-export.js';
import { SITE_LIST_WORDS } from '../../web/app/core/codes.js';
import { roleById } from '../../web/app/core/model.js';

const NOW = '2026-11-10T14:00:00.000Z';
const manager = { type: 'human', role: 'outpatient-manager' };
const rowsOf = (text) => text.replace(/^\uFEFF/, '').split('\r\n');

async function codeWithVisits() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await loadSyntheticHospital(core, { end: NOW });
  const list = await runCommand(core, 'ospeli_codes_list', { kind: 'outpatient-referral', limit: 500 }, manager);
  const c = list.codes.find((x) => x.appointments >= 1);
  assert.ok(c, 'the example has a referral with an appointment');
  return { core, answer: await runCommand(core, 'ospeli_codes_get', { code: c.code }, manager) };
}

test('only the outpatient manager may download a code\'s record, and the audit entry has its own action', async () => {
  assert.deepEqual(CODE_RECORD_ROLES, ['outpatient-manager']);
  assert.equal(CODE_RECORD_ACTION, 'code.record-downloaded');
  const { answer } = await codeWithVisits();
  for (const role of ['booking-clerk', 'clinic-receptionist', 'clinic-nurse', 'coo', undefined]) {
    await assert.rejects(codeRecordCsv(answer, role), (e) => e.code === 'forbidden' && /Outpatient manager/.test(e.message), String(role));
  }
});

test('the file: a header, one row per timeline entry (ids, steps, times, roles), and the site-list line', async () => {
  const { answer } = await codeWithVisits();
  const out = await codeRecordCsv(answer, 'outpatient-manager');
  assert.ok(out.text.startsWith('\uFEFF'), 'UTF-8 with a byte order mark, as the owner\'s CSV');
  assert.match(out.fileName, /^ospeli-code-pc-\d{5}-2026-11-10\.csv$/);
  assert.equal(out.rows, answer.timeline.length);
  const lines = rowsOf(out.text);
  assert.equal(lines[0], CODE_RECORD_HEAD.join(','));
  assert.deepEqual(CODE_RECORD_HEAD, ['Code', 'Time (UTC)', 'Record', 'Step', 'Stage', 'Appointment', 'Place', 'By (role)', 'Due by', 'Linked code']);
  const body = lines.slice(1, 1 + answer.timeline.length);
  for (const [i, x] of answer.timeline.entries()) {
    const cells = body[i].split(',');
    assert.equal(cells[0], answer.code.code);
    assert.equal(cells[1], x.at);
    if (!/[",]/.test(x.word)) assert.equal(cells[3], x.word);
  }
  assert.ok(answer.timeline.some((x) => x.source === 'appointment'), 'appointment steps are in the file');
  assert.equal(lines.at(-1), '', 'ends with a line end');
  assert.equal(lines.at(-2), csvCell(SITE_LIST_WORDS));
});

test('no typed text and no place name leave the phone, even when the record has them', async () => {
  const { answer } = await codeWithVisits();
  const extra = {
    ...answer,
    code: { ...answer.code, placeName: 'Placeholder room', closeReason: 'Other' },
    timeline: [...answer.timeline,
      { at: '2026-11-10T13:00:00.000Z', source: 'appointment', what: 'cancelled', word: 'Cancelled', appointmentId: 'apt-00099', reason: 'typed reason placeholder', placeId: 'dept-eye', placeName: 'Placeholder room', byRole: 'booking-clerk' }],
  };
  const out = await codeRecordCsv(extra, 'outpatient-manager');
  assert.equal(out.text.includes('typed reason placeholder'), false);
  assert.equal(out.text.includes('Placeholder room'), false);
  const last = rowsOf(out.text)[extra.timeline.length];
  assert.equal(last, [extra.code.code, '2026-11-10T13:00:00.000Z', 'Appointment', 'Cancelled', '', 'apt-00099', 'dept-eye', roleById('booking-clerk').name, '', ''].join(','));
});

test('a cell a spreadsheet would run as a formula is kept as text (the owner\'s CSV guard)', async () => {
  const { answer } = await codeWithVisits();
  const bad = { ...answer, timeline: [{ at: '2026-11-10T13:00:00.000Z', source: 'code', what: 'stage', stage: '=1+1', word: '=HYPERLINK("x")', placeId: '+dept', byRole: '@role', otherCode: '-pc-1' }] };
  const out = await codeRecordCsv(bad, 'outpatient-manager');
  const row = rowsOf(out.text)[1];
  for (const v of ['=1+1', '=HYPERLINK("x")', '+dept', '-pc-1']) assert.ok(row.includes(csvCell(v)), `${v} guarded: ${row}`);
  assert.doesNotMatch(row, /(^|,)[=+\-@]/);
});

test('the audit trail says the download in plain words; the code is the entry\'s target', async () => {
  const { actionLabel } = await import('../../web/app/modules/data.js');
  assert.equal(actionLabel({ action: CODE_RECORD_ACTION, target: 'pc-00012', actorRole: 'outpatient-manager', detail: { rows: 5 } }), 'Patient code\'s record downloaded (CSV)');
});
