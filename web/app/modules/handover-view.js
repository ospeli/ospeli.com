// Shift handover (pilot pack P12, ospeli/ospeli#342), on Now at #/home/handover: one screen with
// what changed since the last handover, the long waits, the actions due and every open item, then
// one button. People decide: nothing is handed over until a person taps "Hand over now", and that
// tap records only the moment, the role and the open items' ids (core/handover.js).
// The long waits are Now's own (flowCounts, the strip's waits), so the two screens never differ.
import { h, setKids } from './ui.js';
import { departmentById } from './departments.js';
import { moduleById, NOT_AT_EXAMPLE } from './registry.js';
import { flowCounts, fmtWait, plural, backupLine, aiSwitchLine } from './home.js';
import { LONG_WAIT_MINUTES, kindByName } from '../core/handover.js';
import { siteShape } from '../core/example-site.js';

const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

// Waits of people and vehicles from the strip's reads, LONG_WAIT_MINUTES or more, longest first.
// Requests are never ranked with people's waits (Now's rule), so they are not listed here.
export function longWaits(flow, min = LONG_WAIT_MINUTES) {
  return (flow?.waits || []).filter((w) => w.unit !== 'request' && w.minutes >= min).sort((a, b) => b.minutes - a.minutes);
}

function itemRow(it) {
  return h('li', { class: 'ho-item', 'data-key': it.key },
    h('span', { class: 'ho-words' }, it.words),
    it.where ? h('span', { class: 'ho-where' }, it.where) : null,
    h('span', { class: 'ho-meta' }, it.id, it.flag ? [' · ', h('b', { class: 'ho-flag' }, it.flag)] : null));
}

export async function renderHandover(el, ctx) {
  const dept = departmentById(ctx.department);
  const shape = await siteShape(ctx.core); // an example, or a clinic's own setup shaped like one (P23)
  const notHere = (shape && NOT_AT_EXAMPLE[shape]) || {};
  const body = h('div', { 'data-test': 'handover' }, h('p', { class: 'meta', role: 'status' }, 'Reading what is open…'));
  el.append(
    h('div', { class: 'page-head' }, h('div', {},
      h('p', { class: 'eyebrow' }, 'Now'),
      h('h1', {}, 'Shift handover'),
      h('p', { 'data-test': 'handover-dept' }, dept ? dept.name : 'Whole device'))),
    body);

  const draw = async () => {
    const input = dept ? { department: dept.id } : {};
    const [r, flow, backup, aiLine] = await Promise.all([ctx.run('ospeli_handover_now', input), dept ? flowCounts(ctx.run, dept).catch(() => null) : null,
      backupLine(ctx).catch(() => null), // #399: when this phone was last backed up
      aiSwitchLine(ctx).catch(() => null)]); // #415: who last switched AI helpers on or off
    const all = r.groups.flatMap((g) => g.items);
    const byKey = new Map(all.map((i) => [i.key, i]));
    const total = r.groups.reduce((n, g) => n + g.items.length, 0);
    const keyWords = (k) => { const it = byKey.get(k); if (it) return `${it.words}${it.where ? `, ${it.where}` : ''} (${it.id})`; const [kind, id] = k.split(':'); return `${kindByName(kind)?.name.replace(/s$/, '') || kind} ${id}`; };

    // 1. Since the last handover.
    const c = r.changed;
    const since = h('section', { class: 'section', 'aria-labelledby': 'ho-since-h', 'data-test': 'handover-since' },
      h('h2', { id: 'ho-since-h' }, 'Since the last handover'),
      !r.last ? h('p', { class: 'card', 'data-test': 'handover-none' }, 'No handover is recorded on this device yet. Everything below is as it stands now.')
        : h('div', { class: 'card' },
          h('p', { 'data-test': 'handover-last' }, `Last handover ${day(r.last.at)} at ${hhmm(r.last.at)}, by the ${r.last.byRoleName.toLowerCase()}. ${plural(c.events, 'event')} logged since.`),
          h('p', {}, h('b', {}, `${plural(c.opened.length, 'item')} opened`), c.opened.length ? ':' : '.'),
          c.opened.length ? h('ul', { class: 'ho-list', 'data-test': 'handover-opened' }, c.opened.map((k) => h('li', { 'data-key': k }, keyWords(k)))) : null,
          h('p', {}, h('b', {}, `${plural(c.closed.length, 'item')} closed or moved on`), c.closed.length ? ':' : '.'),
          c.closed.length ? h('ul', { class: 'ho-list', 'data-test': 'handover-closed' }, c.closed.map((k) => h('li', { 'data-key': k }, keyWords(k)))) : null));

    // 2. Long waits.
    const waits = longWaits(flow);
    const waitBox = h('section', { class: 'section', 'aria-labelledby': 'ho-waits-h', 'data-test': 'handover-waits' },
      h('h2', { id: 'ho-waits-h' }, 'Long waits now'),
      !dept ? h('p', { class: 'meta' }, 'Choose a department at the top to see its waits.')
        : waits.length ? h('ul', { class: 'ho-list card' }, waits.map((w) => h('li', {}, h('b', {}, fmtWait(w.minutes)), ` ${w.forWords} (1 ${w.unit})`)))
          : h('p', { class: 'card' }, `No wait of ${LONG_WAIT_MINUTES} min or more now.`),
      dept ? h('p', { class: 'meta' }, `Waits of ${LONG_WAIT_MINUTES} min or more, from the same reads as the flow strip on Now. ${LONG_WAIT_MINUTES} min is an example setting, not a standard.`) : null);

    // 3. Actions due.
    const due = h('section', { class: 'section', 'aria-labelledby': 'ho-due-h', 'data-test': 'handover-due' },
      h('h2', { id: 'ho-due-h' }, `Actions due (${r.actionsDue.length})`),
      r.actionsDue.length ? h('ul', { class: 'ho-list card' }, r.actionsDue.map((a) => h('li', { class: 'ho-item', 'data-key': `action:${a.id}` },
        h('span', { class: 'ho-words' }, a.title),
        h('span', { class: 'ho-meta' }, a.id, ' · ', h('b', { class: a.overdue ? 'ho-flag' : '' }, a.what), a.dueDate ? ` · ${a.dueDate}` : '', a.ownerRoleName ? ` · ${a.ownerRoleName}` : ''))))
        : h('p', { class: 'card' }, 'No action is due today or overdue.'));

    // 4. Every open item, by kind.
    const open = h('section', { class: 'section', 'aria-labelledby': 'ho-open-h', 'data-test': 'handover-open' },
      h('h2', { id: 'ho-open-h' }, `Open items (${total})`),
      h('p', { class: 'meta' }, 'Patients and requests moving through the department are on the flow strip on Now.'),
      r.groups.map((g) => {
        const pageId = kindByName(g.kind)?.page;
        const page = pageId ? moduleById(pageId) : null;
        const link = page?.load && !notHere[pageId] ? h('a', { class: 'ho-open-page', href: `#/${pageId}` }, `Open ${page.name}`) : null;
        return h('div', { class: 'card ho-group', 'data-kind': g.kind },
          h('h3', {}, `${g.name} (${g.hidden ? '–' : g.total})`),
          g.hidden ? h('p', { class: 'meta' }, g.why)
            : g.items.length ? h('ul', { class: 'ho-list' }, g.items.map(itemRow)) : h('p', { class: 'meta' }, 'None open.'),
          g.truncated ? h('p', { class: 'meta' }, `${g.total - g.items.length} more not listed here.`) : null,
          g.items.length ? link : null);
      }));

    // 5. The tap.
    const give = h('button', { type: 'button', class: 'btn', 'data-test': 'handover-give', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try {
        const out = await ctx.run('ospeli_handover_give', input);
        ctx.toast?.(out.again ? 'Already handed over just now' : `Handover recorded at ${hhmm(out.at)}`);
        await draw();
      } catch (err) { ctx.toast?.(err.message || 'The handover could not be recorded.'); e.currentTarget.disabled = false; }
    } }, 'Hand over now');
    const foot = h('section', { class: 'section ho-give', 'data-test': 'handover-foot' },
      h('p', {}, 'When you have talked it through, tap to record the handover. It keeps the time, your role and the list above, so the next handover can say what changed. Nothing else changes.'),
      give,
      h('p', { class: 'meta', 'data-test': 'handover-asof' }, `As of ${hhmm(r.asOf)}`));

    const backupBox = backup ? h('section', { class: 'section ho-backup', 'aria-label': 'Backup of this phone', 'data-test': 'handover-backup' }, backup) : null;
    const aiBox = aiLine ? h('section', { class: 'section ho-ai', 'aria-label': 'AI helpers', 'data-test': 'handover-ai' }, aiLine) : null;
    setKids(body, [backupBox, aiBox, since, waitBox, due, open, foot].filter(Boolean));
    document.documentElement.dataset.handover = String(Number(document.documentElement.dataset.handover || 0) + 1);
  };
  // The handover reads the whole log: on a first open it waits for the log to be in.
  if (!ctx.core.historyComplete) {
    await new Promise((resolve) => { const off = ctx.core.onChange(({ kind }) => { if (kind === 'history') { off?.(); resolve(); } }); if (ctx.core.historyComplete) resolve(); });
  }
  try { await draw(); } catch (err) {
    setKids(body, h('div', { class: 'card notice' }, h('p', {}, 'The handover could not be read just now. Your data is safe.'), h('p', {}, err.message || '')));
  }
}
