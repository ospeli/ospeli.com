// The app's trail mark (issue #73, hardening plan item 3; docs/SECURITY.md row A2). Attack tests:
// each one changes a trail in a way the self-check alone does NOT catch, and the mark a person
// kept beforehand shows it. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEntry, verifyChain, trailMark, checkTrailMark, SELF_CHECK_CASES } from '../../web/app/core/audit.js';

async function trail(n = 6) {
  const out = []; let prev = null;
  for (let i = 0; i < n; i += 1) {
    prev = await makeEntry(prev, { at: `2026-11-08T12:00:0${i}.000Z`, actorRole: 'coo', actorType: 'human', action: 'role.changed', target: null, detail: { n: i } });
    out.push(prev);
  }
  return out;
}
const copy = (t) => JSON.parse(JSON.stringify(t));

test('the mark is the newest entry\'s number and 80 bits of its check code, in the shape the site server prints', async () => {
  const t = await trail();
  const mark = trailMark(t);
  assert.match(mark, /^6 [0-9a-f]{4}(-[0-9a-f]{4}){4}$/);
  assert.equal(mark, `6 ${t[5].hash.slice(0, 20).match(/.{4}/g).join('-')}`);
  assert.equal(trailMark([]), null, 'an empty trail has no mark');
});

test('an untouched trail: the same; entries added later are counted, and the mark still holds', async () => {
  const t = await trail(4);
  const mark = trailMark(t);
  assert.deepEqual(await checkTrailMark(t, mark), { result: 'same', seq: 4, since: 0 });
  const longer = await trail(6);
  assert.deepEqual(await checkTrailMark(longer, mark), { result: 'same', seq: 4, since: 2 });
  // As a person types it: capitals, spaces for dashes, the server's words in front.
  assert.equal((await checkTrailMark(longer, `  audit check ${mark.toUpperCase().replace(/-/g, ' ')} `)).result, 'same');
});

test('attack: every change the self-check does not catch is shown by a mark kept beforehand', async () => {
  for (const c of SELF_CHECK_CASES.filter((x) => !x.caught)) {
    const t = await trail();
    const mark = trailMark(t);
    const after = await c.apply(copy(t));
    assert.equal((await verifyChain(after)).ok, true, `${c.id}: the self-check alone passes`);
    const res = await checkTrailMark(after, mark);
    assert.ok(res.result === 'removed' || res.result === 'changed', `${c.id}: the mark shows it (got ${res.result})`);
  }
});

test('attack: a history rewritten and re-coded, then grown back to the same length, is "changed"', async () => {
  const t = await trail();
  const mark = trailMark(t);
  const forged = copy(t);
  forged[1].detail = { n: 'rewritten' };
  let prev = forged[0];
  for (let i = 1; i < forged.length; i += 1) { forged[i] = await makeEntry(prev, forged[i]); prev = forged[i]; }
  assert.equal((await verifyChain(forged)).ok, true);
  assert.deepEqual(await checkTrailMark(forged, mark), { result: 'changed', seq: 6 });
});

test('a trail that fails its own check says broken and nothing more; one wrong character is "changed"', async () => {
  const t = await trail();
  const mark = trailMark(t);
  const edited = copy(t); edited[2].detail = { changed: true };
  assert.deepEqual(await checkTrailMark(edited, mark), { result: 'broken', at: 3 });
  const last = mark.slice(-1) === '0' ? '1' : '0';
  assert.equal((await checkTrailMark(t, mark.slice(0, -1) + last)).result, 'changed');
});

test('what is typed is read as a mark or not at all', async () => {
  const t = await trail();
  for (const typed of ['', 'hello', '6', '0 0000-0000-0000-0000-0000', '6 zzzz-0000-0000-0000-0000', `${trailMark(t)} and more`, `${'9'.repeat(12)} 0000-0000-0000-0000-0000`, null, 42, 'x'.repeat(5000)]) {
    assert.deepEqual(await checkTrailMark(t, typed), { result: 'unreadable' }, String(typed).slice(0, 30));
  }
});
