// ospeli/ospeli#304: the shared typed-text check refused only personal details. A note or an action
// title could hold clinical detail ("Wrong dose of insulin given to patient") or blame aimed at a role
// ("Discipline the night porter for the delay"). kit.checkOperationalText refuses both. The words that
// operations need must still pass: the second half of this file. Everything here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOperationalText, clinicalDetailIn, blameIn, NOT_CLINICAL } from '../../web/app/core/kit.js';

const refused = (text) => { try { checkOperationalText({ note: text, notAName: true }, ['note']); return null; } catch (e) { return e; } };

const CLINICAL = [
  'Wrong dose of insulin given to patient, blood sugar dropped',
  'Patient in bed 12 fell and hit head, sent for CT scan',
  'Pressure ulcer found on admission',
  'Patient given 10 mg too much',
  'Missed medication on the evening round',
  'Visitor injured on the stairs',
  'Diagnosis delayed by the late result',
  'Treatment started late because of the queue',
  'Patient sent for x-ray after the slip',
];
const BLAME = [
  'The new porter is useless and slow',
  'Discipline the night porter for the delay',
  'It was the fault of the cleaner',
  "The driver's fault, he was late",
  'The agency nurse is to blame',
  'Give the cleaner a written warning',
  'Sack the porter',
  'Lazy staff on the night shift',
];

test('notes that read as a clinical record are refused, and the refusal says where clinical incidents go', () => {
  for (const t of CLINICAL) {
    assert.ok(clinicalDetailIn(t), `clinicalDetailIn misses: ${t}`);
    const e = refused(t);
    assert.equal(e?.code, 'invalid-input', `accepted: ${t}`);
    assert.equal(e.detail?.clinical, true, t);
    assert.ok(e.message.includes(NOT_CLINICAL), t);
    assert.match(e.message, /clinical incident system/);
  }
});

test('blame or discipline aimed at a role is refused in notes and in action titles', () => {
  for (const t of BLAME) {
    assert.ok(blameIn(t), `blameIn misses: ${t}`);
    const e = refused(t);
    assert.equal(e?.code, 'invalid-input', `accepted: ${t}`);
    assert.equal(e.detail?.blame, true, t);
  }
  let err = null;
  try { checkOperationalText({ title: 'Discipline the night porter for the delay', notAName: true }, ['title']); } catch (e) { err = e; }
  assert.equal(err?.code, 'invalid-input', 'an action title with blame is refused');
  assert.equal(err.detail?.field, 'title');
});

test('personal details are still refused first (the checkTypedText rules are kept)', () => {
  const e = refused('Call 07700 900123 about the lift');
  assert.equal(e?.code, 'invalid-input');
  assert.match(e.message, /phone|ID number/);
});

// Operational words that look close to the refused ones. Each must pass the whole check.
const PASS = [
  'Lift out of order on level 2, people sent to the stairs',
  'CT scanner down since 14:00, booked patients moved to the afternoon list',
  'Diagnostics reception queue past the door',
  'Treatment room door does not close',
  'Water treatment plant alarm went off twice',
  'Medicines fridge temperature alarm, engineer called',
  'Drug trolley lock broken on the ward',
  'Resuscitation trolley check missed on the night shift',
  'Wet floor by the lifts, no one was injured',
  'Near miss: box fell off the top shelf, nobody injured',
  'Porter to check the fire doors on the east corridor',
  'Porter to empty the linen sacks before noon',
  'Lift fault reported by the porter at 09:10',
  'No-blame review of the delay with the whole team',
  'Each discipline names one lead nurse for the huddle',
  'Multidisciplinary huddle moved to 08:30',
  'Bleed the radiators on the east corridor',
  'Order more dressing packs and gloves',
  'Bed brakes on the ward need checking',
  'Bay 3 hoist battery flat, spare from the store',
  'The new booking system is useless at peak times',
  'Clock wound back an hour, check the screens',
  'Night shift short of one porter, jobs waiting over 30 minutes',
  'Blood samples waited 40 minutes for collection',
  'Cleaning of side room delayed by linen shortage',
];

test('operational words still pass (no wrong refusals)', () => {
  for (const t of PASS) {
    assert.equal(clinicalDetailIn(t), false, `wrongly clinical: ${t}`);
    assert.equal(blameIn(t), false, `wrongly blame: ${t}`);
    assert.equal(refused(t), null, `wrongly refused: ${t}`);
  }
});

test('a field that is absent is skipped, an empty one is still refused', () => {
  assert.doesNotThrow(() => checkOperationalText({}, ['note']));
  assert.throws(() => checkOperationalText({ note: '  ' }, ['note']), /cannot be empty/);
});
