// ospeli/ospeli#144 (panel decision 28 Dec 2026, item 4 (a)): "Seen, no times" now closes a patient
// straight from booked, never marked Arrived, as well as one who arrived or was called in. The queue's
// label for such a patient was "(seen, call and finish not tapped)", which is not true when Arrived was
// not tapped either (nor when the call was). It now says what is true in every case, in a few words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const view = readFileSync(new URL('../../web/app/modules/clinics/view.js', import.meta.url), 'utf8');

test('#144 the queue\'s "Seen, no times" label is true from booked, arrived and called', () => {
  assert.doesNotMatch(view, /call and finish not tapped/);
  assert.match(view, /`\$\{data\.picks\.noTimesName\} \(seen, not every step tapped\)`/);
});
