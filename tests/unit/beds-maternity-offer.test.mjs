// Site faults, 28 Dec 2026: "Find a bed" offered a maternity ward's bed to a patient asked for
// another ward without saying it was maternity (the board shortens "Ward C1 (maternity)" to
// "Ward C1"). Ospeli lists; a person decides, so the offer says what the ward is, it does not hide it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wardOfferNote } from '../../web/app/core/beds.js';
import { isMaternityUnit } from '../../web/app/modules/maternity/logic.js';
import { WARDS } from '../../web/app/core/example-site.js';

const ward = (id) => ({ type: 'ward', ...WARDS.find((w) => w.id === id) });

test('a maternity ward offered to a patient asked for another ward, or for any ward, says it is a maternity ward', () => {
  assert.equal(wardOfferNote(ward('ward-c1'), ward('ward-a2')), 'Maternity ward');
  assert.equal(wardOfferNote(ward('ward-c1'), null), 'Maternity ward');
});

test('no note for the ward the patient was asked for, or for an ordinary ward', () => {
  assert.equal(wardOfferNote(ward('ward-c1'), ward('ward-c1')), '');
  for (const id of ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2']) {
    assert.equal(wardOfferNote(ward(id), ward('ward-a2')), '', id);
    assert.equal(wardOfferNote(ward(id), ward('ward-c1')), '', id);
  }
});

test('a ward marked as a maternity unit is the same set the maternity module reads, including unitType', () => {
  const marked = { id: 'w9', type: 'ward', name: 'Ward 9', specialty: 'Women', unitType: 'maternity' };
  const notMarked = { id: 'w8', type: 'ward', name: 'Ward 8', specialty: 'Maternity overflow', unitType: 'general' };
  for (const w of [...WARDS.map((x) => ({ type: 'ward', ...x })), marked, notMarked]) {
    assert.equal(wardOfferNote(w, null) === 'Maternity ward', isMaternityUnit(w), w.id);
  }
});
