// Issue ospeli/ospeli#71: after an import, the Data page must not read as if the event log were
// checked when it was not. Built on fix/283 (an export's own audit entry carries a check code for its
// events, and an edited file is refused). What that check cannot cover still imports: an older export
// with no check code, or a file whose export entry was taken off the end of its trail (that still
// passes the trail's self-check, #79). The note beside the pill now says how many of the file's events
// were checked, and it stays after a reload. All data is synthetic.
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
const note = (page) => page.textContent('[data-test="audit-note"]');
const pill = (page) => page.textContent('[data-test="audit-status"]');

for (const width of [390, 1280]) {
  test(`#71: the note after an import says whether the file's events were checked, and it lasts (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/data', width, height: 800, clock: '2026-12-04T10:00:00Z' });
    page.on('dialog', (d) => d.accept());
    await page.waitForSelector('[data-test="audit-status"]');

    // An older export, made before the check code: imports, and says none of its events was checked.
    assert.equal(await importThrough(page, V1_TEXT), 'Imported 60 records and 65 events.');
    assert.match(await pill(page), /^History replaced on /);
    assert.match(await note(page), /None of the 65 events in the file could be checked/);

    // This build's own export, unedited: every event matched its check code.
    const file = await exportThrough(page);
    assert.match(await importThrough(page, JSON.stringify(file)), /^Imported /);
    assert.match(await note(page), new RegExp(`All ${file.events.length} events in the file matched`));
    assert.doesNotMatch(await note(page), /could be checked|not checked/);

    // The #71 edits, with the export entry taken off the end of the trail so the check has nothing to
    // compare with: it imports, and the page says the events were not checked.
    const edited = structuredClone(file);
    assert.equal(edited.audit.at(-1).action, 'data.exported');
    edited.audit.pop();
    edited.events[edited.events.findLastIndex((e) => e.type === 'bed.vacated')].actorRole = 'coo';
    edited.events = edited.events.filter((e) => e.type !== 'patient.discharged');
    edited.events.forEach((e, i) => { e.seq = i + 1; });
    assert.match(await importThrough(page, JSON.stringify(edited)), /^Imported /);
    const n = edited.events.length;
    assert.match(await note(page), new RegExp(`None of the ${n} events in the file could be checked`));
    assert.doesNotMatch(await pill(page), /Self-check passed/);

    // Still said after a reload.
    await page.reload();
    await page.waitForFunction(() => /^History replaced on /.test(document.querySelector('[data-test="audit-status"]')?.textContent || ''));
    assert.match(await note(page), new RegExp(`None of the ${n} events in the file could be checked`));
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#71: events added after the export are counted as not checked (390px)', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/data', width: 390, height: 800, clock: '2026-12-04T10:00:00Z' });
  page.on('dialog', (d) => d.accept());
  await page.waitForSelector('[data-test="audit-status"]');
  await importThrough(page, V1_TEXT);
  await page.evaluate(() => window.ospeli.core.recordExport('ops-manager'));
  await page.evaluate(() => window.ospeli.core.appendEvent({ type: 'bed.cleaned', subject: 'bed-x', actorRole: 'ward-nurse' }));
  const file = await page.evaluate(() => window.ospeli.core.exportData());
  assert.match(await importThrough(page, JSON.stringify(file)), /^Imported 60 records and 66 events\./);
  assert.match(await note(page), /The first 65 of the 66 events in the file matched .*1 event after .* not checked/);
  assert.deepEqual(errors, []);
  await context.close();
});
