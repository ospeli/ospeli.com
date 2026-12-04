// Issue ospeli/ospeli#283 (found by the lane C tests for #226): an export whose event contents were
// edited after export still imported, because the audit check covered the audit trail only, not the
// event log. Now the "Data exported" entry the export writes into its own audit trail carries a check
// code for the event log, so an event edited in the file no longer matches it and the import is
// refused with nothing changed. A genuine export still imports, and so does the frozen version 1
// sample (an older genuine export, made before the check code existed). The edited files start from
// that small sample, so the imports stay quick. All data is synthetic.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';

const V1_TEXT = readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8');

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function exportThrough(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Export JSON')]);
  const chunks = [];
  for await (const c of await download.createReadStream()) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function importThrough(page, body, name = 'ospeli-export.json') {
  await page.evaluate(() => { document.querySelector('[data-test="import-status"]').textContent = ''; });
  await page.setInputFiles('#import-file', { name, mimeType: 'application/json', buffer: Buffer.from(body) });
  await page.waitForFunction(() => /^(Imported|Import refused)/.test(document.querySelector('[data-test="import-status"]')?.textContent || ''));
  return page.textContent('[data-test="import-status"]');
}

const stored = (page) => page.evaluate(async () => {
  const db = window.ospeli.core.db;
  return { entities: await db.getAll('entities'), events: await db.getAll('events'), audit: await db.getAll('audit') };
});

for (const width of [390, 1280]) {
  test(`#283: an export with one event's contents edited is refused and nothing changes (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/data', width, height: 800, clock: '2026-12-04T10:00:00Z' });
    page.on('dialog', (d) => d.accept());
    await page.waitForSelector('[data-test="audit-status"]');
    // Start from the small synthetic sample so each import is quick; the export is this build's own.
    assert.equal(await importThrough(page, V1_TEXT), 'Imported 60 records and 65 events.');
    const file = await exportThrough(page);
    assert.ok(file.events.length > 5, 'the export has events to edit');

    // Something happens after the export, so a wrongly accepted file would show in the store.
    await page.evaluate(() => window.ospeli.core.appendEvent({ type: 'bed.cleaned', subject: 'bed-x', actorRole: 'ward-nurse' }));
    const start = await stored(page);

    const edit = (fn) => { const f = structuredClone(file); fn(f); return JSON.stringify(f); };
    const i = file.events.findIndex((e) => e.data && typeof e.data === 'object' && Object.keys(e.data).length);
    assert.ok(i >= 0, 'an event with data to change');
    const cases = [
      ['one event\'s subject changed', edit((f) => { f.events[3].subject = `${f.events[3].subject}-other`; })],
      ['one event\'s type changed', edit((f) => { f.events[2].type = f.events[2].type === 'bed.cleaned' ? 'bed.occupied' : 'bed.cleaned'; })],
      ['one event\'s time moved', edit((f) => { f.events[4].at = new Date(Date.parse(f.events[4].at) - 60000).toISOString(); })],
      ['one event\'s data changed', edit((f) => { const k = Object.keys(f.events[i].data)[0]; f.events[i].data[k] = typeof f.events[i].data[k] === 'number' ? f.events[i].data[k] + 1 : 'changed'; })],
      ['the newest event taken off', edit((f) => { f.events.pop(); })],
    ];
    for (const [why, body] of cases) {
      const said = await importThrough(page, body, `${why.replace(/\W+/g, '-')}.json`);
      assert.match(said, /^Import refused\. Nothing was changed\./, `${why}: ${said}`);
      assert.deepEqual(await stored(page), start, `${why}: nothing on the device changed`);
    }
    // The edited-content cases are refused because of the event check, in plain words.
    assert.match(await importThrough(page, cases[0][1]), /events .*do not match/i);

    // The genuine export, unedited, still imports.
    const said = await importThrough(page, JSON.stringify(file));
    assert.match(said, /^Imported \d+ records and \d+ events\./, said);
    assert.deepEqual((await stored(page)).events, file.events, 'the events are stored exactly as in the file');
    assert.equal((await page.evaluate(() => window.ospeli.core.verifyAudit())).ok, true);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#283: the frozen version 1 sample (an older genuine export, no event check code) still imports (390px)', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/data', width: 390, height: 800, clock: '2026-12-04T09:00:00Z' });
  page.on('dialog', (d) => d.accept());
  await page.waitForSelector('[data-test="audit-status"]');
  assert.equal(await importThrough(page, V1_TEXT), 'Imported 60 records and 65 events.');
  assert.deepEqual((await stored(page)).events, JSON.parse(V1_TEXT).events);
  // A file exported again from it carries the check, and an edit to it is then caught.
  const again = await exportThrough(page);
  again.events[0].subject = `${again.events[0].subject}-other`;
  assert.match(await importThrough(page, JSON.stringify(again)), /^Import refused\. Nothing was changed\./);
  assert.deepEqual(errors, []);
  await context.close();
});
