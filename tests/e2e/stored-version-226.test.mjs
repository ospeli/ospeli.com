// ospeli/ospeli#226: data saved on a phone carries a version mark (meta 'data-version'). A phone whose
// data was saved by a newer version of Ospeli (an older app opened after a newer one) is not changed:
// the app says to update and writes nothing. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// Every record of the phone's own store, read straight from IndexedDB.
const stored = (page) => page.evaluate(() => new Promise((done, fail) => {
  const r = indexedDB.open('ospeli');
  r.onerror = fail;
  r.onsuccess = () => {
    const out = {}; const tx = r.result.transaction(['entities', 'events', 'audit', 'meta'], 'readonly');
    for (const s of ['entities', 'events', 'audit', 'meta']) tx.objectStore(s).getAll().onsuccess = (e) => { out[s] = e.target.result; };
    tx.oncomplete = () => { r.result.close(); done(out); };
  };
}));
const setMark = (page, value) => page.evaluate((v) => new Promise((done, fail) => {
  const r = indexedDB.open('ospeli');
  r.onerror = fail;
  r.onsuccess = () => { const tx = r.result.transaction('meta', 'readwrite'); tx.objectStore('meta').put({ id: 'data-version', value: v }); tx.oncomplete = () => { r.result.close(); done(); }; };
}), value);
const mark = (data) => data.meta.find((m) => m.id === 'data-version')?.value;

test('390x844: a phone gains the mark on first open; data from a newer Ospeli is left alone and the app says to update', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true });
  await page.waitForTimeout(1000); // the first open's own settings and trail entries are written
  assert.equal(mark(await stored(page)), 1, 'marked with the version this app saves');
  await setMark(page, 99); // as a newer app would leave it
  const before = await stored(page);
  await page.reload();
  const card = page.locator('#main [data-test="stored-data"]');
  await card.waitFor({ timeout: 40000 });
  assert.match(await card.innerText(), /Update Ospeli/);
  assert.match(await card.innerText(), /This phone's data was saved by a newer version of Ospeli/);
  assert.match(await card.innerText(), /Nothing was changed/);
  assert.notEqual(await page.evaluate(() => document.documentElement.dataset.ready), 'true', 'the app does not open over the data');
  await page.waitForTimeout(1000);
  assert.deepEqual(await stored(page), before, 'nothing written');
  assert.ok(errors.every((e) => /newer version of Ospeli/.test(e)), `no other error: ${errors.join(' | ')}`);
  await context.close();
});
