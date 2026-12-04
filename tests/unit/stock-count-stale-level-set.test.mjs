// #128 point 2, the note left on 19 Nov: an agent's count was refused as "stock moved" when the only
// thing saved in between was a new fill-to level. A level moves no stock, so the count stands; a
// delivery saved in between is still refused (stock-stale-agent-count.test.mjs). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, agentsOnA2 } from './review-helper.mjs';

test('a fill-to level set after an agent\'s count does not make the count out of date', async () => {
  const { run } = await site();
  await run('ospeli_stock_receive', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 5 }], source: 'Purchase' }, 'storekeeper');
  const bot = await agentsOnA2(run);
  const p = await run('ospeli_stock_count', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 3 }], raiseRequest: false }, bot['ward-nurse']);
  assert.equal(p.status, 'proposed');
  await run('ospeli_stock_level_set', { placeId: 'ward-a2', itemId: 'gloves-m', level: 10 }, 'supply-manager');
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse');
  assert.equal(res.status, 'accepted', `only a level was set, no stock moved; the acceptance said: ${res.message ?? res.status}`);
  const lv = (await run('ospeli_stock_levels', { placeId: 'ward-a2', itemId: 'gloves-m' }, 'ward-nurse')).levels[0];
  assert.equal(lv.usable, 3);
});

test('a person\'s count from a screen opened before a level was set is not refused either', async () => {
  const { run } = await site();
  await run('ospeli_stock_receive', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 5 }], source: 'Purchase' }, 'storekeeper');
  const seenSeq = (await run('ospeli_stock_levels', { placeId: 'ward-a2' }, 'ward-nurse')).asOfSeq;
  await run('ospeli_stock_level_set', { placeId: 'ward-a2', itemId: 'gloves-m', level: 10 }, 'supply-manager');
  const res = await run('ospeli_stock_count', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 3 }], seenSeq, raiseRequest: false }, 'ward-nurse');
  assert.equal(res.status, 'done');
});
