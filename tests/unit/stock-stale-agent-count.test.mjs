// A proposal is "checked again when the person accepts", but a count proposed without seenSeq carries
// no snapshot (the stock commands have no cmd.snapshot), so accepting it later sets the balance back
// to what the agent saw and a delivery saved in between vanishes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, agentsOnA2 } from './review-helper.mjs';

// Since #227 a count is people only (a person who was there counts): an agent's count is refused, and
// one queued before the rule is out of date at Accept.
test('accepting an agent\'s count after a delivery does not wipe the delivery out', async () => {
  const { core, run } = await site();
  await run('ospeli_stock_receive', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 3 }], source: 'Purchase' }, 'storekeeper');
  const bot = await agentsOnA2(run);
  const input = { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 3 }], raiseRequest: false };
  await assert.rejects(run('ospeli_stock_count', input, bot['ward-nurse']), (e) => e.code === 'forbidden' && e.detail?.peopleOnly === true);
  const p = { proposal: await core.propose(bot['ward-nurse'], 'ospeli_stock_count', input, {}) };
  await run('ospeli_stock_receive', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 20 }], source: 'Purchase' }, 'storekeeper');
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse');
  assert.equal(res.status, 'expired');
  const usable = (await run('ospeli_stock_levels', { placeId: 'ward-a2', itemId: 'gloves-m' }, 'ward-nurse')).levels[0].usable;
  assert.equal(usable, 23, `3 counted, then 20 delivered; the acceptance answered "${res.status}" and usable is now`);
});
