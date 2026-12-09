// ospeli/ospeli#424: at the server window, `setup site` question 4 (the long-wait prompt) starts Off
// (#394: Off is held as null). The window must say "Off", never "null", at question 4 and in the
// summary; a typed `off` (any case) keeps it Off; a number from 5 to 240 still switches it on.
// The names typed here are made up ("Hilltop", "Lakeside"): synthetic data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { runCommand } = await import('../../web/app/core/commands.js');

const NOW = '2026-11-10T14:00:00.000Z'; // a Tuesday
const dir = mkdtempSync(join(tmpdir(), 'ospeli-setup-off-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
let n = 0;
async function start() {
  const t = { now: Date.parse(NOW) };
  const site = await startServer({ file: join(dir, `site-${++n}.db`), port: 0, end: NOW, clock: () => new Date(t.now += 100), notify: () => {} });
  sites.push(site);
  return site;
}
const say = async (site, ...lines) => { let out = ''; for (const l of lines) out = await site.consoleLine(l); return out; };
const toQ4 = ['setup site', 'Hilltop, Lakeside', 'Mon-Fri 08:00-16:00', '1'];
const queueLimit = async (site) => (await runCommand(site.core, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-receptionist' })).waitLimitMinutes;
const limitEvents = async (site) => (await site.core.events()).filter((e) => e.type === 'clinics.wait-limit-set').map((e) => e.data);

test('#424: with the default, question 4 and the summary say Off; the word null never appears', async () => {
  const site = await start();
  const seen = [];
  for (const l of toQ4) seen.push(await say(site, l));
  const ask4 = seen.at(-1);
  assert.match(ask4, /^4 of 4\./);
  assert.match(ask4, /\bOff\b/, 'question 4 names the default as Off');
  assert.match(ask4, /or off for no reminder/, 'question 4 says the word to type for Off');
  const confirm = await say(site, '');
  seen.push(confirm);
  assert.match(confirm, /Check in with someone waiting after: Off\b/, 'the summary says Off');
  for (const out of seen) assert.doesNotMatch(out, /null|undefined|NaN/, `no held value leaks into: ${out}`);
  // A refused answer at question 4 names the default as Off too.
  const again = await start();
  await say(again, ...toQ4);
  const refused = await say(again, '2');
  assert.match(refused, /from 5 to 240/);
  assert.doesNotMatch(refused, /null|undefined|NaN/);
  // And yes sets it up with the prompt Off.
  assert.match(await say(site, 'yes'), /is set up/);
  assert.equal(await queueLimit(site), null, 'the clinic queue has the prompt Off');
});

for (const word of ['off', 'OFF', 'Off', ' off ']) {
  test(`#424: typing "${word}" at question 4 keeps the prompt Off`, async () => {
    const site = await start();
    await say(site, ...toQ4);
    const confirm = await say(site, word);
    assert.doesNotMatch(confirm, /from 5 to 240/, 'off is not refused');
    assert.match(confirm, /Check in with someone waiting after: Off\b/);
    assert.doesNotMatch(confirm, /null|undefined|NaN/);
    assert.match(await say(site, 'yes'), /is set up/);
    assert.ok((await limitEvents(site)).every((d) => d.minutes == null), 'no minutes are set');
    assert.equal(await queueLimit(site), null, 'the clinic queue has the prompt Off');
  });
}

for (const [typed, minutes] of [['5', 5], ['45', 45], ['240 min', 240]]) {
  test(`#424: typing ${typed} at question 4 still switches the prompt on (${minutes} min)`, async () => {
    const site = await start();
    await say(site, ...toQ4);
    const confirm = await say(site, typed);
    assert.match(confirm, new RegExp(`Check in with someone waiting after: ${minutes} min`));
    assert.match(await say(site, 'yes'), /is set up/);
    assert.equal((await limitEvents(site)).map((d) => d.minutes).filter((m) => m != null).join(), String(minutes));
    assert.equal(await queueLimit(site), minutes, 'the clinic queue uses the minutes typed here');
  });
}
