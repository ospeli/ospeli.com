// ospeli/ospeli#223 item 2 (Expert panel, 2 Dec 2026), on "Note the time" (#219):
// item 2: a note is a time-only tap. It is never added up across steps or walks and never called an
// interruption or a cause. Agents are told so in every read that returns a note count, as #205 item 3
// does for reasons. No records here: the words only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listCommands } from '../../web/app/core/commands.js';

// Every schema property named notedInWait or waitNotes, wherever it sits in a command's output.
function noteProps(node, path = '', out = []) {
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) {
    if ((k === 'notedInWait' || k === 'waitNotes') && v && typeof v === 'object' && typeof v.type === 'string') out.push([`${path}.${k}`, v]);
    noteProps(v, `${path}.${k}`, out);
  }
  return out;
}

test('#223 item 2: every read that returns a note count tells agents not to add notes up or read one as an interruption or a cause', () => {
  const found = listCommands().flatMap((c) => noteProps(c.output, c.name));
  assert.ok(found.some(([p]) => /^ospeli_maps_get\..*notedInWait$/.test(p)), 'the map read returns notedInWait');
  assert.ok(found.some(([p]) => /^ospeli_walks_wait_note\..*waitNotes$/.test(p)), 'the walk a note returns says waitNotes');
  for (const [p, v] of found) {
    assert.match(v.description, /Never add notes up across steps or walks/, p);
    assert.match(v.description, /never read a note as an interruption or a cause/, p);
  }
});
