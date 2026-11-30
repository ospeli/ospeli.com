// Audit 30 Nov: ospeli_walks_start says that where the first tap is an arrival moment "the time before
// it is in no figure". ospeli_walks_get still reports it as start to finish while the walk is Ready.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';

test('audit-1130: a Ready walk reports no start-to-finish time to the API before the first tap', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Walk-in visit', guidanceSeen: true });
  x.tick(48);
  const w = (await x.tap('ospeli_walks_get')).walk;
  assert.equal(w.ready, true);
  assert.equal(w.totals.elapsedSec, 0, 'the 48 s of getting ready is in no figure');
});
