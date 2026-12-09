// ospeli/ospeli#429: the words a person reads where no role was given. The stored word ("Not set") is
// the map's own mark and is never what is shown; a given role is shown as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_NOT_SET, NO_ROLE_YET, roleGiven, roleWords, roleInText } from '../../web/app/core/walk.js';

test('a role that was given is shown as it is; none given reads "No role yet", never the stored word', () => {
  assert.equal(ROLE_NOT_SET, 'Not set', 'the stored word is unchanged (maps already on phones)');
  for (const none of [ROLE_NOT_SET, null, undefined, '']) {
    assert.equal(roleGiven(none), false);
    assert.equal(roleWords(none), 'No role yet');
    assert.equal(roleInText(none), 'no role yet');
  }
  assert.equal(NO_ROLE_YET, 'No role yet');
  assert.equal(roleGiven('Recovery nurse'), true);
  assert.equal(roleWords('Recovery nurse'), 'Recovery nurse');
  assert.equal(roleInText('Recovery nurse'), 'Recovery nurse');
});
