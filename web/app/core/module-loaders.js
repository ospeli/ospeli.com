// Each module's pack, read in only when first needed (pilot-1 cold-start gate, panel 16 Dec item 3):
// the same packs, in the same order, as core/modules.js, which reads them all in at once.
// tests/unit/module-loaders.test.mjs checks the two lists match. Plain dynamic imports, so the
// service worker's saved release answers them offline as before.
const LOADERS = {
  feedback: () => import('../modules/feedback/commands.js'),
  support: () => import('../modules/support/commands.js'),
  stores: () => import('../modules/stores/commands.js'),
  facilities: () => import('../modules/facilities/commands.js'),
  transfers: () => import('../modules/transfers/commands.js'),
  clinics: () => import('../modules/clinics/commands.js'),
  diagnostics: () => import('../modules/diagnostics/commands.js'),
  pharmacy: () => import('../modules/pharmacy/commands.js'),
  maternity: () => import('../modules/maternity/commands.js'),
  'critical-care': () => import('../modules/critical-care/commands.js'),
  community: () => import('../modules/community/commands.js'),
  'public-health': () => import('../modules/public-health/commands.js'),
  reporting: () => import('../modules/reporting/commands.js'),
};
export const PACK_IDS = Object.keys(LOADERS);
export const loadPack = (id) => (Object.hasOwn(LOADERS, id) ? LOADERS[id]() : Promise.reject(new Error(`no module ${id}`)));
