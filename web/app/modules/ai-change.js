// The last time AI helpers were turned on or off on this site, in words (ospeli/ospeli#415), the same
// on the AI helpers page, on Now and on the shift handover: "AI helpers turned on by Outpatient
// manager at 09:14". A role and a time, never a person. The date is added when it was not today.
import { roleById } from '../core/model.js';

const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export function aiChangeWords(c, now = Date.now()) {
  if (!c) return '';
  const sameDay = new Date(c.at).toDateString() === new Date(now).toDateString();
  return `AI helpers turned ${c.on ? 'on' : 'off'} by ${c.byRoleName} at ${hhmm(c.at)}${sameDay ? '' : `, ${day(c.at)}`}.`;
}

// Now reads it straight from the site's setting (no commands loaded on Now's first open), the same
// record ospeli_agents_list and ospeli_handover_now give (core/commands.js agentsChanged).
export async function readAiChange(core) {
  let c = null;
  try { c = (await core.getMeta('agents', null))?.changed; } catch { return null; }
  const role = c && roleById(c.byRole);
  return role && typeof c.on === 'boolean' && c.at ? { on: c.on, at: c.at, byRole: c.byRole, byRoleName: role.name } : null;
}
