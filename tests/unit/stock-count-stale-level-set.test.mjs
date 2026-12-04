// #128 point 2, the note left on 19 Nov: a count was refused as "stock moved" when the only
// thing saved in between was a new fill-to level. A level moves no stock, so the count stands; a
// delivery saved in between is still refused (stock-stale-agent-count.test.mjs). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, agentsOnA2 } from './review-helper.mjs';

// Since #227 a count is people only, so the agent path this case first used no longer exists (an
// agent's count is refused). The nearest real path is a person's count made against levels read
// before a supply manager set, then changed, the fill-to level: it stands, while a delivery saved in
// between still makes a count out of date, so the check is live and not just skipped.
test('a fill-to level set after the levels were read does not make a person\'s count out of date', async () => {
  const { run } = await site();
  await run('ospeli_stock_receive', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 5 }], source: 'Purchase' }, 'storekeeper');
  const bot = await agentsOnA2(run);
  const input = { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 3 }], raiseRequest: false };
  await assert.rejects(run('ospeli_stock_count', input, bot['ward-nurse']), (e) => e.code === 'forbidden' && e.detail?.peopleOnly === true);
  const seenSeq = (await run('ospeli_stock_levels', { placeId: 'ward-a2' }, 'ward-nurse')).asOfSeq;
  await run('ospeli_stock_level_set', { placeId: 'ward-a2', itemId: 'gloves-m', level: 10 }, 'supply-manager');
  await run('ospeli_stock_level_set', { placeId: 'ward-a2', itemId: 'gloves-m', level: 12 }, 'supply-manager');
  const res = await run('ospeli_stock_count', { ...input, seenSeq }, 'ward-nurse');
  assert.equal(res.status, 'done', `only a level was set, no stock moved; the count said: ${res.message ?? res.status}`);
  const lv = (await run('ospeli_stock_levels', { placeId: 'ward-a2', itemId: 'gloves-m' }, 'ward-nurse')).levels[0];
  assert.equal(lv.usable, 3);
  assert.equal(lv.level, 12);
  // A delivery in between is still stock that moved: that count is refused.
  const seen2 = (await run('ospeli_stock_levels', { placeId: 'ward-a2' }, 'ward-nurse')).asOfSeq;
  await run('ospeli_stock_receive', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 4 }], source: 'Purchase' }, 'storekeeper');
  await run('ospeli_stock_level_set', { placeId: 'ward-a2', itemId: 'gloves-m', level: 8 }, 'supply-manager');
  await assert.rejects(run('ospeli_stock_count', { ...input, seenSeq: seen2 }, 'ward-nurse'), (e) => e.code === 'conflict');
});

test('a person\'s count from a screen opened before a level was set is not refused either', async () => {
  const { run } = await site();
  await run('ospeli_stock_receive', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 5 }], source: 'Purchase' }, 'storekeeper');
  const seenSeq = (await run('ospeli_stock_levels', { placeId: 'ward-a2' }, 'ward-nurse')).asOfSeq;
  await run('ospeli_stock_level_set', { placeId: 'ward-a2', itemId: 'gloves-m', level: 10 }, 'supply-manager');
  const res = await run('ospeli_stock_count', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 3 }], seenSeq, raiseRequest: false }, 'ward-nurse');
  assert.equal(res.status, 'done');
});
