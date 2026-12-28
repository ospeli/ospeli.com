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

// The step command's own words (core/slot-commands.js, its built commands.json and README) and the
// close-out hint said "seen but not tapped through", with the call time and the waits always left out:
// not true of a patient closed from booked or of one already called in, whose call time stays.
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
test('#144 the step command and the close-out hint say "Seen, no times" is seen, not every step tapped', () => {
  const files = { 'slot-commands.js': read('../../web/app/core/slot-commands.js'), 'commands.json': spec, 'README.md': read('../../web/app/api/README.md'), 'clinics view.js': read('../../web/app/modules/clinics/view.js') };
  for (const [name, text] of Object.entries(files)) assert.doesNotMatch(text, /not tapped through/, name);
  for (const name of ['slot-commands.js', 'commands.json', 'README.md']) {
    assert.match(files[name], /seen-no-times\\?" closes a patient who was seen but not every step was tapped, from their booked time on/, name);
    assert.match(files[name], /A call time already tapped stays, so that wait still counts/, name);
    assert.doesNotMatch(files[name], /no call or finish time, left out of the waiting, start and overrun figures/, name);
  }
  assert.match(files['clinics view.js'], /Seen, not every step tapped\? "\$\{data\.picks\.noTimesName\}" closes the visit/);
});
