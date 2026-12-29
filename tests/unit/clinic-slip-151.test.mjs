// Issue #151 point 4 (panel night list, 28 Dec, item 4): a slip the desk prints or copies for the patient,
// with the patient number in large type. Privacy (panel record, section 3): paper leaves the phone, so the
// slip carries the code, the clinic (the service, by its name) and the booked time only, never a name, a
// place or a site, or anything else about the person; nothing is stored (security read, 29 Dec). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slipOf, slipText } from '../../web/app/modules/clinics/logic.js';

const clinic = { sessionId: 'ses-00001', service: 'eye', serviceWord: 'Eye clinic', name: 'Eye clinic, Outpatients', siteName: 'North site', placeId: 'dept-outpatients', date: '2026-11-10', start: '09:00', state: 'planned' };
const patient = { appointmentId: 'apt-00004', code: 'pc-00012', label: 'Patient P12', slotTime: '09:20', slotType: 'new', state: 'arrived', arrivedAt: '2026-11-10T13:15:00.000Z', waitSec: 300, clocks: { arrived: '09:15' } };

test('#151 point 4: the slip holds the code, the clinic (the service, by its name) and the booked time, and nothing else', () => {
  const s = slipOf(patient, clinic);
  // Security read, 29 Dec: the clinic's name stays; its place and its site do not go on paper (panel record item 4).
  assert.deepEqual(s, { code: 'P12', label: 'Patient P12', clinic: 'Eye clinic', booked: 'Booked for 09:20' });
  assert.equal(slipText(s), 'Patient P12\nEye clinic\nBooked for 09:20');
  // A walk-in has no booked time: none is made up, and the row's "no booked-time words" for a walk-in hold (#402).
  assert.equal(slipOf({ ...patient, slotTime: null }, clinic).booked, 'Walk-in');
  // Neither the place nor the site, however the clinic is named; no clinic: the word Clinic.
  for (const c of [clinic, { ...clinic, name: 'Eye clinic, Outpatients (North site)' }, { ...clinic, siteName: null }, { ...clinic, name: 'Eye clinic', siteName: null }]) {
    const text = slipText(slipOf(patient, c));
    assert.equal(text, 'Patient P12\nEye clinic\nBooked for 09:20');
    for (const not of ['Outpatients', 'North site']) assert.ok(!text.includes(not), `not on the slip: ${not}`);
  }
  assert.equal(slipOf(patient, null).clinic, 'Clinic');
  // Whatever else a row or a clinic carries (times, states, ids) never reaches the slip.
  const text = slipText(slipOf({ ...patient, name: 'A name', note: 'x' }, { ...clinic, runByRole: 'clinic-nurse' }));
  for (const not of ['A name', 'apt-', 'ses-', 'pc-', '09:15', 'arrived']) assert.ok(!text.includes(not), `not on the slip: ${not}`);
});
