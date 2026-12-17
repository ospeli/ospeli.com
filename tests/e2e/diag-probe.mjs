// Diagnostic only (not for main): where a cold open's time goes on the cheap-phone profile. Synthetic data only.
import { startApp } from '../../tests/e2e/helpers.mjs';
import { compressing } from '../../scripts/speed-report.mjs';
const NET = { offline: false, latency: 150, downloadThroughput: (1600 * 1000) / 8, uploadThroughput: (750 * 1000) / 8 };
const env = await startApp();
const port = Number(new URL(env.base).port);
const zipped = compressing({ address: () => ({ port }) });
await new Promise((r) => zipped.listen(0, '127.0.0.1', r));
const appUrl = `http://127.0.0.1:${zipped.address().port}/app/`;
for (let i = 0; i < 2; i++) {
  const context = await env.browser.newContext({ ospeliExample: null, ospeliGenerate: false, viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', NET);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const trace = i === 1;
  if (!trace) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
  if (trace) await env.browser.startTracing(page, { categories: ['devtools.timeline', 'v8', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'loading', 'v8.execute'] });
  await page.goto(appUrl);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
  const out = await page.evaluate(() => {
    const marks = performance.getEntriesByType('mark').map((m) => `${m.name.replace('ospeli:', '')}@${Math.round(m.startTime)}`).join(' ');
    const nav = performance.getEntriesByType('navigation')[0];
    const res = performance.getEntriesByType('resource').map((r) => [Math.round(r.startTime), Math.round(r.requestStart), Math.round(r.responseStart), Math.round(r.responseEnd), Math.round(r.transferSize / 100) / 10, r.initiatorType, r.name.replace(location.origin + '/app/', '')]);
    return { marks, nav: [Math.round(nav.responseStart), Math.round(nav.responseEnd), Math.round(nav.domInteractive), Math.round(nav.domContentLoadedEventEnd)], res };
  });
  if (!trace) {
    const { profile } = await cdp.send('Profiler.stop');
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const dt = profile.timeDeltas; const self = new Map(); const total = new Map();
    const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
    profile.samples.forEach((id, k) => {
      const ms = (dt[k + 1] ?? 0) / 1000; const n = byId.get(id); const cf = n.callFrame;
      const key = `${cf.functionName || '(anon)'} ${String(cf.url).split('/app/')[1] || cf.url}:${cf.lineNumber + 1}`;
      self.set(key, (self.get(key) || 0) + ms);
      const seen = new Set(); for (let x = id; x; x = parent.get(x)) { const f = byId.get(x).callFrame; const kk = `${f.functionName || '(anon)'} ${String(f.url).split('/app/')[1] || f.url}:${f.lineNumber + 1}`; if (!seen.has(kk)) { seen.add(kk); total.set(kk, (total.get(kk) || 0) + ms); } }
    });
    console.log(`PROBE self: ${[...self].sort((a, b) => b[1] - a[1]).slice(0, 35).map(([k, v]) => `${k}=${Math.round(v)}`).join(' | ')}`);
    console.log(`PROBE total: ${[...total].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => `${k}=${Math.round(v)}`).join(' | ')}`);
  }
  console.log(`PROBE ${i} marks: ${out.marks}`);
  console.log(`PROBE ${i} nav respStart,respEnd,domInteractive,DCL: ${out.nav.join(',')}`);
  for (const r of out.res.sort((a, b) => a[0] - b[0])) console.log(`PROBE ${i} res ${r.join(' ')}`);
  if (trace) {
    const buf = await env.browser.stopTracing();
    const ev = JSON.parse(buf.toString()).traceEvents;
    const main = ev.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
    const nav0 = ev.find((e) => e.name === 'navigationStart' || e.name === 'TracingStartedInBrowser')?.ts || 0;
    const onMain = ev.filter((e) => main && e.pid === main.pid && e.tid === main.tid && e.ph === 'X');
    const t0 = Math.min(...onMain.filter((e) => e.name === 'RunTask').map((e) => e.ts));
    const buckets = {};
    for (const e of onMain.filter((x) => x.name === 'RunTask')) { const b = Math.floor((e.ts - t0) / 250000); buckets[b] = (buckets[b] || 0) + e.dur / 1000; }
    console.log(`PROBE busy per 250ms from first task: ${Object.entries(buckets).map(([b, v]) => `${b * 250}:${Math.round(v)}`).join(' ')}`);
    const sums = {};
    for (const e of onMain) { sums[e.name] = (sums[e.name] || 0) + e.dur / 1000; }
    console.log(`PROBE main sums: ${Object.entries(sums).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => `${k}=${Math.round(v)}`).join(' ')}`);
    // the longest tasks, with what they ran
    const long = onMain.filter((e) => e.name === 'RunTask' && e.dur > 40000).sort((a, b) => a.ts - b.ts);
    for (const t of long) {
      const inner = onMain.filter((e) => e.ts >= t.ts && e.ts + e.dur <= t.ts + t.dur && e !== t && e.dur > 5000);
      console.log(`PROBE long @${Math.round((t.ts - t0) / 1000)} ${Math.round(t.dur / 1000)}ms: ${inner.slice(0, 8).map((e) => `${e.name}${e.args?.data?.url ? '(' + String(e.args.data.url).split('/app/')[1] + ')' : e.args?.data?.functionName ? '(' + e.args.data.functionName + ')' : ''}=${Math.round(e.dur / 1000)}`).join(' ')}`);
    }
  }
  await context.close();
}
await new Promise((r) => zipped.close(r)); await env.close();
