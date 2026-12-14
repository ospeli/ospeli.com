// "Your actions" on Now (pilot pack, ospeli/ospeli#385): the actions this role owns, told on its own
// Now and not only on a map's Result. An open action due today or before says so, with "Done" one tap
// away; once a walk action's walk-again date has passed, "Walk again: <map>" starts the next walk on
// that map in one tap. Roles only, never a person. Ospeli shows the dates; a person taps. No AI.
import { h, ymdDay } from './ui.js';
import { localDate, OPEN_STATES as OPEN } from '../core/actions.js';
import { stepIdOfSource } from '../core/walk-actions.js';

export const MAX_SHOWN = 5;
const dayWords = ymdDay; // #472 item 7: the app's own day form on every device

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
//   check: done, its walk-again date passed and the visit walked again since the change (#385 r4):
//          "Look at the walks and say whether it worked", to the owner and to the role that raised it.
// since(a, mapId): the walks since the change (result-action.js walksSinceChange's rule), or null.
export function myActionRows(actions, role, today, titles = {}, since = () => null) {
  const rows = [];
  for (const a of actions) {
    if (a.status === 'dropped') continue;
    const mapId = walkMapOf(a);
    const dueCheck = !!(mapId && a.status === 'done' && a.checkBy && a.checkBy <= today && !a.checkResult && since(a, mapId) > 0);
    if (a.ownerRole !== role && !(dueCheck && a.createdByRole === role)) continue;
    const open = OPEN.includes(a.status);
    if (dueCheck) {
      rows.push({ id: a.id, title: a.title, status: a.status, open: false, dueDate: null, checkBy: a.checkBy, what: 'Done', rank: 1,
        again: null, check: { mapId, title: titles[mapId] || 'this map' } });
      continue;
    }
    if (a.ownerRole !== role) continue;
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
  // Every action, not only this role's: the role that raised a walk action is told when to say whether it worked (#385).
  try { out = await ctx.run('ospeli_actions_list', { status: 'all', format: 'detailed', limit: 500 }); } catch { return null; }
  const sites = await ctx.core.listEntities('site').catch(() => []);
  const offset = sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = typeof ctx.core.now === 'function' ? ctx.core.now() : new Date().toISOString();
  const maps = ((await ctx.core.getMeta('process-maps', null))?.maps || []);
  const titles = Object.fromEntries(maps.map((m) => [m.id, m.title]));
  // Walks since the change, per action (#385 r4): after the map's change mark, or after Done with no mark.
  const byId = Object.fromEntries(maps.map((m) => [m.id, m]));
  const since = (a, mapId) => {
    const m = byId[mapId]; const walks = m?.walks || [];
    const mark = Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0 ? m.changeAfterWalk : null;
    const after = (t) => (w) => !t || (w?.startedAt && w.startedAt > t);
    // A mark from an earlier change: only its walks started after this action was raised count.
    if (mark) return walks.slice(mark).filter(after(a.createdAt)).length;
    return a.doneAt ? walks.filter(after(a.doneAt)).length : null;
  };
  const rows = myActionRows(out?.actions || [], ctx.role, localDate(now, offset), titles, since);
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
    const check = r.check ? h('a', { class: 'btn', href: `#/process/${r.check.mapId}`, 'data-test': 'my-action-check', 'data-action': r.id }, 'Look at the walks and say whether it worked') : null;
    const meta = [r.what, r.check ? `walked again since the change: ${r.check.title}` : r.checkBy ? `walk again by ${dayWords(r.checkBy)}` : null].filter(Boolean).join(' · ');
    return h('li', { class: `ma-item${r.rank === 0 && r.what.startsWith('Overdue') ? ' is-late' : ''}`, 'data-test': 'my-action', 'data-action': r.id },
      h('b', {}, r.title), h('span', { class: 'meta' }, meta),
      done || again || check ? h('div', { class: 'ma-btns' }, check, again, done) : null, msg);
  };
  return h('section', { class: 'section my-actions', 'aria-labelledby': 'my-actions-h', 'data-test': 'now-my-actions' },
    h('h2', { id: 'my-actions-h' }, 'Your actions'),
    h('ul', {}, rows.map(item)));
}
