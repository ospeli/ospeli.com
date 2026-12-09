// Audit finding (#325): offline, a change gets the key of the last unanswered change when its
// input is the same (SiteLink.run reuses this.unsure.key by signature). Before #325 the person had
// been told "Not saved. Try again", so the same tap was a retry. Now they are told the change is
// kept ("Waiting to send"), so the same tap again is a second change, for example a second box of
// gloves used, yet the outbox keeps one: the second is silently dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { MirrorAdapter, SiteLink, QUEUED } = await import('../../web/app/core/site.js');
const { MemoryAdapter } = await import('../../web/app/core/db.js');

test('two equal changes made offline, each told "kept", are both kept', async () => {
  const link = new SiteLink({ mirror: new MirrorAdapter(new MemoryAdapter()), fetch: async () => { throw new TypeError('Failed to fetch'); } });
  const use = { placeId: 'ward-a1', lines: [{ itemId: 'item-00001', qty: 1 }] };
  for (let i = 0; i < 2; i += 1) {
    const err = await link.run('ospeli_stock_use', use, 'ward-nurse').then(() => null, (e) => e);
    assert.equal(err?.message, QUEUED, `tap ${i + 1}: the screen says it is kept to send`);
  }
  assert.equal(link.waiting, 2, 'two uses recorded, two waiting to send');
});
