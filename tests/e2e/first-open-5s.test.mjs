// Pilot pack P22 (ospeli/ospeli#359): first open on a cheap phone in under 5 seconds, on Example
// Polyclinic, the new phone's own example site.
//
// "First open", exactly as measured here:
//   - a fresh install: a new browser profile (no storage, no service worker, nothing in the HTTP
//     cache), the address of the app with no page in it, so the app makes Example Polyclinic on the
//     phone and lands on Clinics as the clinic receptionist (pilot pack P1, #324);
//   - a 390 x 844 touch phone, with Chrome's own CPU throttle at 6 (a CDP session's
//     Emulation.setCPUThrottlingRate { rate: 6 }), set before the page is asked for;
//   - the clock pinned to a Saturday at 10:00 site time, when a clinic runs (time then runs on);
//   - timed in the page from the start of the navigation (performance timeline, time 0) until the
//     first screen's live clinic queue is visible AND usable: the clinic, its counts and a patient
//     row (waiting, in with the clinician or to come) are drawn, and the app says a tap acts at once
//     ('ospeli:usable': the commands are in and a change is no longer held back while the example
//     history is stored). Before P22 a change was held back until every example event was stored,
//     the moment the app called 'ospeli:ready', so that mark stands in when 'usable' is not there.
// Two histories: the polyclinic seed as the app makes it (30 days; P21's month will replace it),
// and a longer one, 84 days across both sites made by the app's own generator (asked for with a
// flag read on a local address only, modules/first-open.js seedDays), so the "last 7 days first"
// path is measured with a log three times the seed's size.
// A shared test machine can be busy: each budget is met by the median of 3 runs, every run printed.
// Synthetic data only; a local static server; nothing leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, median } from '../../scripts/first-open.mjs';
import { chromium, firstOpen, BUDGET_MS, CPU, BIG_DAYS } from './first-open-phone.mjs';

for (const [name, days] of [['the polyclinic seed as the app makes it', null], [`a longer history (${BIG_DAYS} days, both sites)`, BIG_DAYS]]) {
  test(`first open, ${name}: the live clinic queue is visible and usable in under ${BUDGET_MS / 1000} s at ${CPU}x CPU (median of 3)`, { timeout: 15 * 60e3 }, async () => {
    const srv = await startServer();
    const browser = await chromium.launch();
    try {
      const runs = [];
      for (let i = 0; i < 3; i++) {
        const r = await firstOpen(browser, srv.appUrl, { days });
        runs.push(r);
        console.log(`run ${i + 1} (${name}, ${r.events} events): queue visible ${r.queue} ms, taps act ${r.usable} ms, first open ${r.ms} ms, everything stored ${r.ready} ms`);
        assert.deepEqual(r.errors, [], 'no page errors');
        assert.equal(r.route, '#/clinics', 'a new phone opens on the clinic queue');
        assert.ok(r.ms != null, 'the queue was seen and the app said when taps act');
      }
      const mid = median(runs.map((r) => r.ms));
      console.log(`median first open (${name}): ${mid} ms of ${BUDGET_MS} ms; runs ${runs.map((r) => r.ms).join(', ')}`);
      assert.ok(mid < BUDGET_MS, `first open took ${mid} ms (median of 3: ${runs.map((r) => r.ms).join(', ')}); budget ${BUDGET_MS} ms`);
    } finally { await browser.close(); await srv.close(); }
  });
}
