// Role-based home (pilot pack P15): a job's own first screen and short menu at an example site.
// The settings are plain data in departments.js (ROLE_HOME); this file holds the rules only.
// No role home (another role, Example General Hospital, a site's own server): everything as before.
// People decide: "Show all pages" under Me puts the full Journey and Now's pages back on this phone.
import { ROLE_HOME } from './departments.js';
import { moduleById, notHereAt } from './registry.js';
import { siteShape, sitePilot } from '../core/example-site.js';

// At most this many pages for the front desk and the nurse (done_when of P15).
export const SHORT_MENU_MAX = 4;
// The phone's own setting under Me, kept like the role and department (core meta, on this device).
export const SHOW_ALL_KEY = 'show-all-pages';

const usedAt = (example, id, pilot) => { const m = moduleById(id); return !!(m && m.load && !m.shell && !notHereAt(example, pilot)[id]); };

// { first, firstName, menu } for this role at this example site, or null (behave as before).
// pilot: the pilot release (registry.js PILOT_MODULES); pages outside it leave the menu.
export function roleHome(example, roleId, pilot = false) {
  const x = Object.hasOwn(ROLE_HOME, String(example)) && Object.hasOwn(ROLE_HOME[example], String(roleId)) ? ROLE_HOME[example][roleId] : null;
  if (!x) return null;
  const menu = x.menu.filter((id) => usedAt(example, id, pilot));
  if (!menu.length) return null;
  return { first: x.first === 'home' || usedAt(example, x.first, pilot) ? x.first : 'home', firstName: x.firstName, menu, allOpen: x.allOpen === true };
}

// A cold open (no page in the address): the role's first screen, or null to keep the address.
// An address that names a page (Now included) is never changed.
export function coldOpenHash(example, roleId, hash, pilot = false) {
  if (!(hash == null || hash === '' || hash === '#' || hash === '#/')) return null;
  const r = roleHome(example, roleId, pilot);
  return r && r.first !== 'home' ? `#/${r.first}` : null;
}

// What a page needs to draw the role's home: the example site, the role home, whether this phone
// shows all pages. `home` is null when the full lists apply (no role home, or Show all pages on).
export async function readRoleHome(ctx) {
  if (ctx.site) return { example: null, role: null, home: null, showAll: false };
  // The example site, or a clinic's own setup shaped like one (pilot pack P23, #360).
  const [shape, showAll, pilot] = await Promise.all([
    siteShape(ctx.core),
    Promise.resolve(ctx.core.getMeta?.(SHOW_ALL_KEY, false)).catch(() => false),
    sitePilot(ctx.core),
  ]);
  const role = roleHome(shape, ctx.role, pilot);
  return { example: shape, role, home: role && showAll !== true ? role : null, showAll: showAll === true };
}
