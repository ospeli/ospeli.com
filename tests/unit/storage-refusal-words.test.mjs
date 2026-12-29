// Night list 2 item 3: a browser's storage error is never shown raw. storageRefusal tells a full phone
// (QuotaExceededError, or Firefox's older name for it) from anything else, and gives the error's name
// only when that name is a plain word; the whole error goes to console.error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storageRefusal } from '../../web/app/core/core.js';

test('night list 2 item 3: a full phone is told apart; other errors give their name only', (t) => {
  const logged = [];
  t.mock.method(console, 'error', (...a) => { logged.push(a); });
  const quota = Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
  assert.deepEqual(storageRefusal(quota), { full: true, name: 'QuotaExceededError' });
  assert.deepEqual(storageRefusal(Object.assign(new Error(''), { name: 'NS_ERROR_DOM_QUOTA_REACHED' })), { full: true, name: 'NS_ERROR_DOM_QUOTA_REACHED' });
  assert.deepEqual(storageRefusal(Object.assign(new Error('Internal error opening backing store.'), { name: 'UnknownError' })), { full: false, name: 'UnknownError' });
  assert.deepEqual(storageRefusal(new Error('invalid event: x')), { full: false, name: 'Error' });
  // A name that is not a plain word (or none at all) is not shown either.
  assert.deepEqual(storageRefusal(Object.assign(new Error('x'), { name: 'Bad <b>name</b> with words' })), { full: false, name: 'Error' });
  assert.deepEqual(storageRefusal('a string thrown'), { full: false, name: 'Error' });
  assert.deepEqual(storageRefusal(undefined), { full: false, name: 'Error' });
  assert.ok(logged.some((a) => a.includes(quota)), 'the whole error goes to console.error');
});
