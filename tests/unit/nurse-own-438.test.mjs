// ospeli/ospeli#438 done_when 2: the #426 cross-phone browser test says in its header that no screen
// can make one visit on two phones on their own (a patient exists only on the phone that added
// them; the desk taps Arrived and Call in, #393), so it never implies a nurse phone can Call in a
// desk phone's patient. A comment only: no assertion of that test changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const header = async () => {
  const text = await readFile(new URL('../e2e/week-combine-426.test.mjs', import.meta.url), 'utf8');
  return text.slice(0, text.indexOf('\nimport ')).replace(/\n\/\/ ?/g, ' ').replace(/\s+/g, ' ');
};

test('#438 done_when 2: the #426 test header says no screen can make the visit on two phones on their own', async () => {
  const h = await header();
  assert.match(h, /no screen can make/i, h);
  assert.match(h, /built in code/i, h);
  assert.match(h, /front desk taps Arrived and Call in/i, h);
});
