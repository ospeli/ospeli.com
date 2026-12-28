// ospeli/ospeli#144 (panel decision 28 Dec 2026, item 4 (a)): "Seen, no times" can close a patient straight
// from booked, so "the call and finish were not tapped" is not true of every such patient (nor of one
// called in, whose call was tapped). The clinic commands' descriptions, and the built commands.json an
// agent reads, say what the queue label says: "seen, not every step tapped".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../web/app/modules/clinics/commands.js', import.meta.url), 'utf8');
const spec = readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8');

test('#144 the clinic commands say "Seen, no times" is seen, not every step tapped', () => {
  for (const [name, text] of [['commands.js', src], ['commands.json', spec]]) {
    assert.doesNotMatch(text, /call and finish were not tapped/, name);
    assert.match(text, /\\?"Seen, no times\\?": seen, not every step tapped/, `${name}: the visit's noTimes`);
    assert.match(text, /\\?"Seen, no times\\?" \(seen, not every step tapped\)/, `${name}: the day summary's noTimes`);
  }
});
