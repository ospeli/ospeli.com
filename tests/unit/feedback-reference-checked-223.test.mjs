// Expert panel, 2 Dec 2026 (ospeli/ospeli#223 item 9): the panel looked up the Gillespie 2016
// reference (Healthcare Complaints Analysis Tool, doi:10.1136/bmjqs-2015-004596) on 29 Nov from its
// PubMed abstract. The feedback notes drop the "to be checked by a person" caveat for it and say the
// note rests on the abstract only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('#223 item 9: feedback notes say the reference rests on the abstract, with no stale to-be-checked wording', () => {
  const notes = readFileSync(new URL('../../docs/modules/feedback.md', import.meta.url), 'utf8');
  assert.match(notes, /10\.1136\/bmjqs-2015-004596/, 'the reference is still there');
  assert.doesNotMatch(notes, /to be checked by a person/i, 'no "to be checked by a person" caveat');
  assert.doesNotMatch(notes, /as the panel described it/i, 'no "as the panel described it"');
  assert.doesNotMatch(notes, /paper below was not opened/i, 'no "the paper was not opened" caveat');
  assert.match(notes, /abstract read, not the full paper/, 'says the note rests on the abstract');
});
