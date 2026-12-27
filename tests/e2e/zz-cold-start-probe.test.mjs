// Diagnostic only (cold-start-headroom): cold start of several deploy-copy variants on one runner.
import { test, after } from 'node:test';
import { startApp } from './helpers.mjs';
import { compressing } from '../../scripts/speed-report.mjs';
const PHONE = { width: 360, height: 640 };
const NET = { offline: false, latency: 150, downloadThroughput: (1600 * 1000) / 8, uploadThroughput: (750 * 1000) / 8 };
const ROLE = 'clinic-receptionist';
const ROOTS = (process.env.OSPELI_PROBE_ROOTS || 'dist').split(',');
const TRIES = Number(process.env.OSPELI_PROBE_TRIES || 5);
const envs = {};
after(async () => { for (const e of Object.values(envs)) { await new Promise((r) => e.zipped.close(r)); await e.env.close(); } });
async function envFor(root) {
  if (envs[root]) return envs[root];
  const env = await startApp({ root });
  const port = Number(new URL(env.base).port);
  const zipped = compressing({ address: () => ({ port }) });
  await new Promise((r) => zipped.listen(0, '127.0.0.1', r));
  return (envs[root] = { env, zipped, url: `http://127.0.0.1:${zipped.address().port}/app/` });
}
function watchUsable(role) {
  window.__OSPELI_TEST__ = true; window.__usableAt = null;
  const look = () => {
    if (window.__usableAt !== null || document.documentElement.dataset.ready !== 'true') return;
    const screen = document.querySelector(`#main .cl[data-screen="queue"][data-role="${role}"]`);
    const b = screen && [...screen.querySelectorAll('button:not([disabled])')].find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    if (!b) return;
    window.__usableAt = Math.round(performance.now());
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ready'] });
}
async function once(root) {
  const { env, url } = await envFor(root);
  const context = await env.browser.newContext({ ospeliExample: null, ospeliGenerate: false, viewport: PHONE, hasTouch: true, isMobile: true, serviceWorkers: 'allow' });
  await context.addInitScript(watchUsable, ROLE);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', NET);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(url);
  await page.waitForFunction(() => window.__usableAt !== null, null, { timeout: 180000 });
  const r = await page.evaluate(() => {
    const files = performance.getEntriesByType('resource');
    const end = (n) => Math.round(files.find((f) => f.name.endsWith(n))?.responseEnd ?? -1);
    return {
      at: window.__usableAt, role: document.documentElement.dataset.role, route: document.documentElement.dataset.route,
      marks: performance.getEntriesByType('mark').map((m) => `${m.name.replace('ospeli:', '')}@${Math.round(m.startTime)}`).join(' '),
      ends: `app.js@${end('/app/app.js')} json@${end('example-polyclinic.json')} last@${Math.round(Math.max(...files.map((f) => f.responseEnd)))}`,
      kb: Math.round(files.reduce((s, f) => s + (f.transferSize || 0), 0) / 1000), n: files.length + 1,
    };
  });
  await context.close();
  return { ...r, errors };
}
test('probe variants', { timeout: 60 * 60e3 }, async () => {
  const got = Object.fromEntries(ROOTS.map((r) => [r, []]));
  for (let i = 0; i < TRIES; i++) for (const root of ROOTS) {
    const r = await once(root); got[root].push(r);
    console.log(`PROBE ${root} try ${i + 1}: ${r.at} ms (${r.role} ${r.route}; ${r.kb} kB/${r.n}; ${r.ends}; errors ${r.errors.length}) ${r.marks}`);
  }
  for (const root of ROOTS) {
    const t = got[root].map((x) => x.at).sort((a, b) => a - b);
    console.log(`SUMMARY ${root.padEnd(28)} best ${t[0]} median ${t[Math.floor(t.length / 2)]} all ${t.join(' ')}`);
  }
});
