// Who changed the AI helpers switch last, and when (ospeli/ospeli#415). The agents commands keep it in
// the 'agents' setting ({ changed: { on, byRole, at } }), which a site server sends to every linked
// phone, so Now and the shift handover can say "AI helpers turned on by <role> at <time>" whichever
// phone changed it. Read here without loading the commands (Now's first open stays light).
// Nothing is said while nobody has changed it: off is the default. A reset or an import clears it
// with the rest of the agents' settings (core.js _clearAgentAccess).
import { roleById } from './model.js';

export async function aiSwitchChange(core) {
  const c = (await core.getMeta('agents', null))?.changed;
  if (!c || typeof c.on !== 'boolean' || typeof c.at !== 'string' || typeof c.byRole !== 'string') return null;
  return { on: c.on, byRole: c.byRole, at: c.at };
}

// fmt: { time(iso) -> "10:20", day(iso) -> "Tue 12 Jan" }, the screen's own formats.
export function aiSwitchWords(c, fmt) {
  if (!c) return null;
  const role = roleById(c.byRole)?.name || 'a person';
  return `AI helpers turned ${c.on ? 'on' : 'off'} by ${role} at ${fmt.time(c.at)} on ${fmt.day(c.at)}.`;
}
