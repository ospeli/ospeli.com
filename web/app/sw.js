// Ospeli app service worker: precache the shell so the app opens offline.
// Strategy: serve from cache at once. The cache named VERSION is filled once, at install, and never
// changed after, so a device runs one whole release and moves to the next only with a new VERSION.
// Bump VERSION when the precache list or any precached file changes. scripts/check.py checks both.
const VERSION = 'ospeli-app-v471';
const PRECACHE = [
  'core/decision-line.js',
  './',
  'index.html',
  'app.css',
  'app.js',
  'boot.js',
  'manifest.webmanifest',
  'core/visit-words.js',
  'core/clinic-measures.js',
  'core/owner-export.js',
  'core/month-feedback.js',
  'core/audit.js',
  'core/backup-age.js',
  'core/locked-file.js',
  'core/core.js',
  'core/db.js',
  'core/generator.js',
  'core/example-site.js',
  'core/example-month.js',
  'core/kpi.js',
  'core/model.js',
  'core/beds.js',
  'core/schema.js',
  'core/migrate.js',
  'core/commands.js',
  'core/kit.js',
  'core/modules.js',
  'core/tasks.js',
  'core/task-commands.js',
  'core/stock.js',
  'core/stock-commands.js',
  'core/slots.js',
  'core/slot-commands.js',
  'core/codes.js',
  'core/code-commands.js',
  'core/actions.js',
  'core/action-commands.js',
  'core/handover.js',
  'core/handover-commands.js',
  'core/documents.js',
  'core/document-commands.js',
  'core/rosters.js',
  'core/roster-commands.js',
  'core/budgets.js',
  'core/budget-commands.js',
  'core/workorders.js',
  'core/processmap.js',
  'core/walk.js',
  'core/walk-hands-on.js',
  'core/walk-actions.js',
  'core/month-report-actions.js',
  'core/setup.js',
  'core/own-setup.js',
  'core/setup-file.js',
  'core/own-backup.js',
  'core/site-clock.js',
  'core/site.js',
  'modules/registry.js',
  'modules/ui.js',
  'modules/soon.js',
  'modules/home.js',
  'modules/my-actions.js',
  'modules/handover-view.js',
  'modules/ribbon.js',
  'modules/departments.js',
  'modules/journey.js',
  'modules/me.js',
  'modules/practice.js',
  'modules/data.js',
  'modules/kpi-tiles.js',
  'modules/proposals.js',
  'modules/screens.js',
  'modules/engineering.js',
  'modules/beds.js',
  'modules/process.js',
  'modules/result-words.js',
  'modules/result-hands-on.js',
  'modules/result-data.js',
  'modules/result-view.js',
  'modules/result-run.js',
  'modules/monthly-report.js',
  'modules/result-chart.js',
  'modules/result-pace.js',
  'modules/result-action.js',
  'modules/our-way.js',
  'modules/walk.js',
  'modules/walk-hands-on.js',
  'modules/welcome.js',
  'modules/agents.js',
  'modules/ai-change.js',
  'modules/connect.js',
  'modules/feedback/commands.js',
  'modules/feedback/logic.js',
  'modules/feedback/view.js',
  'modules/feedback/style.css',
  'modules/support/commands.js',
  'modules/support/logic.js',
  'modules/support/view.js',
  'modules/support/screens.js',
  'modules/support/style.css',
  'modules/stores/commands.js',
  'modules/stores/logic.js',
  'modules/stores/view.js',
  'modules/stores/screens.js',
  'modules/stores/style.css',
  'modules/facilities/commands.js',
  'modules/facilities/logic.js',
  'modules/facilities/view.js',
  'modules/facilities/style.css',
  'modules/transfers/commands.js',
  'modules/transfers/logic.js',
  'modules/transfers/view.js',
  'modules/transfers/screens.js',
  'modules/transfers/style.css',
  'modules/clinics/commands.js',
  'modules/clinics/logic.js',
  'modules/clinics/view.js',
  'modules/clinics/screens.js',
  'modules/clinics/still-open.js',
  'modules/clinics/style.css',
  'modules/diagnostics/commands.js',
  'modules/diagnostics/logic.js',
  'modules/diagnostics/view.js',
  'modules/diagnostics/style.css',
  'modules/pharmacy/commands.js',
  'modules/pharmacy/logic.js',
  'modules/pharmacy/view.js',
  'modules/pharmacy/style.css',
  'modules/maternity/commands.js',
  'modules/maternity/logic.js',
  'modules/maternity/view.js',
  'modules/maternity/style.css',
  'modules/critical-care/commands.js',
  'modules/critical-care/logic.js',
  'modules/critical-care/view.js',
  'modules/critical-care/style.css',
  'fonts/nunito-latin-400-normal.woff2',
  'fonts/nunito-latin-600-normal.woff2',
  'fonts/nunito-latin-700-normal.woff2',
  'fonts/nunito-latin-800-normal.woff2',
  '../brand/ospeli_horizontal_color.svg',
  '../brand/ospeli_symbol_dark.svg',
  '../favicon.svg',
  '../brand/icons/ospeli_app_180.png',
  '../brand/icons/ospeli_app_192.png',
  'modules/community/commands.js',
  'modules/community/logic.js',
  'modules/community/view.js',
  'modules/community/style.css',
  'modules/public-health/commands.js',
  'modules/public-health/logic.js',
  'modules/public-health/view.js',
  'modules/public-health/style.css',
  'modules/reporting/commands.js',
  'modules/reporting/logic.js',
  'modules/reporting/view.js',
  'modules/reporting/style.css',
  'core/durations.js',
  'core/walk-pool.js',
  'core/walk-order.js',
  'core/clinic-pool.js',
  'core/week-pool.js',
  'modules/first-open.js',
  'modules/walk-pool-card.js',
  'modules/clinic-pool-card.js',
  'modules/week-pool-card.js',
  'modules/sites-now.js',
  'modules/role-home.js',
];

const APP_PAGE = new URL('./', self.location).pathname;
const APP_PAGES = [APP_PAGE, `${APP_PAGE}index.html`];

self.addEventListener('install', (event) => {
  // 'reload': each file straight from the host, never a copy the browser kept from the release
  // before (a static host may let browsers keep files for ten minutes; issue #108 part 3).
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ospeli-app-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // A site server's live answers (/api/v1/…) are never served from the cache.
  if (new URL(req.url).pathname.startsWith('/api/')) return;
  // Only the app's own page is kept as "the app page". Any other address typed or linked to
  // under /app/ (one of the app's files, or a page that does not exist) is answered by the
  // network, so it can never be saved in the app page's place.
  if (req.mode === 'navigate' && !APP_PAGES.includes(new URL(req.url).pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const key = req.mode === 'navigate' ? new URL('./', self.location).href : req;
    const cached = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
    if (cached) return cached;
    // Not in the saved release: answer from the network and keep nothing (issue #108 part 2).
    return fetch(req).catch(() => new Response('Offline and not cached yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } }));
  })());
});
