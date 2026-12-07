// "Your actions" on Now (pilot pack, ospeli/ospeli#385): the actions this role owns, told on its own
// Now and not only on a map's Result. An open action due today or before says so, with "Done" one tap
// away; once a walk action's walk-again date has passed, "Walk again: <map>" starts the next walk on
// that map in one tap. Roles only, never a person. Ospeli shows the dates; a person taps. No AI.
import { h } from './ui.js';
import { localDate, OPEN_STATES as OPEN } from '../core/actions.js';
import { stepIdOfSource } from '../core/walk-actions.js';

export const MAX_SHOWN = 5;
const dayWords = (ymd) => (ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

// The map a walk action came from: map-001-s3 → map-001. null for any other source.
export function walkMapOf(a) {
  for (const s of a.sources || []) {
    const step = s.kind === 'walk' ? stepIdOfSource(s.id) : null;
    if (step) return step.replace(/-s[0-9]+$/, '');
  }
  return null;
}

// The rows for this role, most pressing first. Pure: the list answer, the role, the site's today and
// the map titles ({ mapId: title }).
//   due:   open, due today or before (overdue or due today)
//   again: a walk action, not yet checked, whose walk-again date has passed (open or done)
//   open:  open, due later or with no date
export function myActionRows(actions, role, today, titles = {}) {
  const rows = [];
  for (const a of actions) {
    if (a.ownerRole !== role || a.status === 'dropped') continue;
    const open = OPEN.includes(a.status);
    const mapId = walkMapOf(a);
    const again = !!(mapId && a.checkBy && a.checkBy <= today && !a.checkResult && (open || a.status === 'done'));
    if (!open && !again) continue;
    const due = open && a.dueDate && a.dueDate <= today;
    rows.push({ id: a.id, title: a.title, status: a.status, open, dueDate: a.dueDate || null, checkBy: a.checkBy || null,
      what: due ? (a.dueDate < today ? `Overdue, was due ${dayWords(a.dueDate)}` : 'Due today') : open ? (a.dueDate ? `Due ${dayWords(a.dueDate)}` : 'No due date') : 'Done',
      rank: due ? 0 : again ? 1 : 2,
      again: again ? { mapId, title: titles[mapId] || 'this map' } : null });
  }
  return rows.sort((x, y) => x.rank - y.rank || String(x.dueDate || '9').localeCompare(String(y.dueDate || '9'))).slice(0, MAX_SHOWN);
}

const STYLE = `
.my-actions { display: grid; gap: 10px; }
.my-actions ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.my-actions .ma-item { border-left: 4px solid var(--sea); padding: 4px 0 4px 12px; display: grid; gap: 6px; overflow-wrap: anywhere; }
.my-actions .ma-item.is-late { border-left-color: var(--coral, #E0583E); }
.my-actions .ma-btns { display: flex; flex-wrap: wrap; gap: 8px; }
.my-actions .btn { min-height: 44px; min-width: 44px; }
`;
function ensureStyle() {
  if (document.getElementById('my-actions-style')) return;
  document.head.append(h('style', { id: 'my-actions-style' }, STYLE));
}

// The section, or null when this role owns nothing to show (or the build has no actions).
export async function myActionsSection(ctx, redraw) {
  let out;
  try { out = await ctx.run('ospeli_actions_list', { status: 'all', ownerRole: ctx.role, format: 'detailed', limit: 500 }); } catch { return null; }
  const sites = await ctx.core.listEntities('site').catch(() => []);
  const offset = sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = typeof ctx.core.now === 'function' ? ctx.core.now() : new Date().toISOString();
  const maps = ((await ctx.core.getMeta('process-maps', null))?.maps || []);
  const titles = Object.fromEntries(maps.map((m) => [m.id, m.title]));
  const rows = myActionRows(out?.actions || [], ctx.role, localDate(now, offset), titles);
  if (!rows.length) return null;
  ensureStyle();
  const item = (r) => {
    const msg = h('span', { class: 'meta', role: 'status' });
    const done = r.open ? h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'my-action-done', 'data-cmd': 'ospeli_actions_status', 'aria-label': `Done: ${r.title}`,
      onclick: async () => {
        done.disabled = true;
        try { await ctx.run('ospeli_actions_status', { actionId: r.id, status: 'done', expectedState: r.status }); ctx.toast?.('Marked done. Walk again by the date, then say whether it worked.'); await redraw(); } catch (err) { msg.textContent = `Not saved. ${err?.message || ''}`; done.disabled = false; }
      } }, 'Done') : null;
    const again = r.again ? h('a', { class: 'btn', href: `#/process/walk/${r.again.mapId}`, 'data-test': 'my-action-walk-again', 'data-action': r.id }, `Walk again: ${r.again.title}`) : null;
    const meta = [r.what, r.checkBy ? `walk again by ${dayWords(r.checkBy)}` : null].filter(Boolean).join(' · ');
    return h('li', { class: `ma-item${r.rank === 0 && r.what.startsWith('Overdue') ? ' is-late' : ''}`, 'data-test': 'my-action', 'data-action': r.id },
      h('b', {}, r.title), h('span', { class: 'meta' }, meta),
      done || again ? h('div', { class: 'ma-btns' }, again, done) : null, msg);
  };
  return h('section', { class: 'section my-actions', 'aria-labelledby': 'my-actions-h', 'data-test': 'now-my-actions' },
    h('h2', { id: 'my-actions-h' }, 'Your actions'),
    h('ul', {}, rows.map(item)));
}
