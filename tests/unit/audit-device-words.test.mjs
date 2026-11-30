// The Data page says the site server's device and key entries in words (hardening plan item 9;
// docs/SECURITY.md rows D1, K1, K3): a cancelled connection code and a refused device used to
// show as raw names ("devices.code-cancelled"), which a manager reading the trail would pass over.
// Attack: an entry in an imported file carries a sentence or a person's name where a device label,
// an address or a reason belongs; none of it is shown. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionLabel } from '../../web/app/modules/data.js';

const e = (action, detail) => ({ action, detail });

test('device and key entries read in words', () => {
  assert.equal(actionLabel(e('devices.code-issued', { device: 'front desk tablet', role: 'ward-nurse' })), 'Connection code made for a device: front desk tablet (Ward nurse)');
  assert.equal(actionLabel(e('devices.connected', { device: 'front desk tablet', deviceId: 'dev-1' })), 'Device connected: front desk tablet');
  assert.equal(actionLabel(e('devices.removed', { device: 'front desk tablet', deviceId: 'dev-1' })), 'Device removed: front desk tablet');
  assert.equal(actionLabel(e('devices.code-cancelled', { device: 'front desk tablet', wrongTries: 5, from: '192.168.1.44' })), 'Connection code cancelled after 5 wrong tries: front desk tablet. Last try from 192.168.1.44');
  assert.equal(actionLabel(e('agents.key-issued', { agent: 'bed-helper', keyId: 'abcd1234' })), 'New key made for an agent: bed-helper');
});

test('a refused device says what was refused and why, from fixed words', () => {
  assert.equal(actionLabel(e('device.refused', { reason: 'device-unknown' })), 'Turned away: a device pass this site never gave out, or a made-up one');
  assert.equal(actionLabel(e('device.refused', { reason: 'device-removed', device: 'ward 3 phone', deviceId: 'dev-2', repeats: { count: 4 } })), 'Turned away: a device that was removed: ward 3 phone (and 4 more like it just before)');
  assert.equal(actionLabel(e('device.refused', { reason: 'device-idle', device: 'ward 3 phone' })), 'Turned away: a device not used for too long: ward 3 phone');
  assert.match(actionLabel(e('device.refused', { command: 'ospeli_agents_set_access', code: 'forbidden', reason: 'other-site' })), /^Refused from a device: Switch agent access .+\. It came from a page on another site$/);
  assert.match(actionLabel(e('device.refused', { command: 'ospeli_agents_set_access', code: 'forbidden', reason: 'role-cannot' })), /^Refused from a device: .+\. Why: the device’s role cannot do it$/);
  assert.equal(actionLabel(e('device.refused', { command: 'ospeli_beds_board', code: 'made-up', reason: 'made-up' })), 'Refused from a device: the bed board');
});

test('attack: text smuggled into an imported entry is not shown', () => {
  const sentence = 'Mr John Smith born 1 Jan 1950 was here';
  for (const action of ['devices.code-issued', 'devices.connected', 'devices.removed', 'devices.code-cancelled', 'device.refused', 'agents.key-issued']) {
    const said = actionLabel(e(action, { device: sentence, agent: sentence, from: sentence, role: sentence, reason: sentence, code: sentence, command: sentence, wrongTries: sentence, repeats: { count: sentence } }));
    assert.ok(!/Smith|1950|John/.test(said), `${action}: "${said}"`);
    assert.notEqual(said, action, `${action} still reads in words`);
  }
  assert.equal(actionLabel(e('devices.connected', { device: 'Dr Patel phone' })), 'Device connected', 'a label that names a person is left out');
  assert.equal(actionLabel(e('devices.connected', { device: '<img src=x onerror=alert(1)>' })), 'Device connected');
  assert.equal(actionLabel(e('devices.code-cancelled', { device: 'front desk tablet', wrongTries: 5, from: 'call 555 0100 now' })), 'Connection code cancelled after 5 wrong tries: front desk tablet');
  assert.equal(actionLabel(e('devices.connected', null)), 'Device connected');
});

test('an action with no words of its own still shows its name', () => {
  assert.equal(actionLabel(e('role.changed', { to: 'coo' })), 'role.changed');
});
