// Shift handover (pilot pack P12, ospeli/ospeli#342), on Now at #/home/handover: one screen with,
// first, people and safety (long waits, urgent safety jobs by name, complaints, concerns sorted on the
// spot; #380), then the actions due, what changed since the last handover and every open item, then
// one button. A list of more than 3 is folded to its count, with a link to its page, so the whole
// handover is about two phone screens (#380). People decide: nothing is handed over until a person taps "Hand over now", and that
// tap records only the moment, the role and the open items' ids (core/handover.js).
// The long waits are Now's own (flowCounts, the strip's waits), so the two screens never differ.
import { h, setKids } from './ui.js';
import { departmentById } from './departments.js';
import { moduleById, notHereAt } from './registry.js';
import { flowCounts, fmtWait, plural, backupLine, counterHere, stillOpen, neverWords } from './home.js';
import { LONG_WAIT_MINUTES, kindByName, groupWaits } from '../core/handover.js';
import { siteShape } from '../core/example-site.js';
import { siteHHMM, siteDate } from '../core/site-clock.js';
import { SITE_DEVICES } from '../core/site.js';
import { quietDevices, QUIET_MINUTES } from './sites-now.js';
import { aiChangeWords } from './ai-change.js';

// The site's clock and calendar, not the phone's zone (#370).
const hhmm = (iso) => siteHHMM(iso);
const day = (iso) => siteDate(iso, { weekday: 'short', day: 'numeric', month: 'short' });

// Waits of people and vehicles from the strip's reads, LONG_WAIT_MINUTES or more, longest first.
// Requests are never ranked with people's waits (Now's rule), so they are not listed here.
export function longWaits(flow, min = LONG_WAIT_MINUTES) {
  return (flow?.waits || []).filter((w) => w.unit !== 'request' && w.minutes >= min).sort((a, b) => b.minutes - a.minutes);
}

function itemRow(it) {
  return h('li', { class: 'ho-item', 'data-key': it.key },
    h('span', { class: 'ho-words' }, it.words),
    it.where ? [' ', h('span', { class: 'ho-where' }, it.where)] : null,
    ' ', h('span', { class: 'ho-meta' }, it.id, it.flag ? [' · ', h('b', { class: 'ho-flag' }, it.flag)] : null));
}

// The same row without its id, for the first part (the id is on the row in "All open items").
function shortRow(it) {
  return h('li', { class: 'ho-item', 'data-key': it.key },
    h('span', { class: 'ho-words' }, it.words),
    it.where ? [' ', h('span', { class: 'ho-where' }, it.where)] : null,
    it.flag ? [' · ', h('b', { class: 'ho-flag' }, it.flag)] : null);
}

// More than FOLD_AT rows fold (#380): the first FOLD_AT show, the rest fold to their count (one tap
// shows them in place), and the link opens their page.
export const FOLD_AT = 3;
// The link to the page sits beside the part's heading (sub, below), so a fold is the rows and a count.
// extra: a short note that shares the count's row.
function foldList(rows, { page = null, extra = null } = {}) {
  if (rows.length <= FOLD_AT) return rows.length ? [h('ul', { class: 'ho-list' }, rows), extra] : extra;
  return h('div', { class: 'ho-fold', 'data-fold': String(rows.length), ...(page ? { 'data-page': page } : {}) },
    h('ul', { class: 'ho-list ho-top' }, rows.slice(0, FOLD_AT)),
    h('details', {}, h('summary', {}, `${rows.length - FOLD_AT} more`), h('ul', { class: 'ho-list' }, rows.slice(FOLD_AT))), extra);
}

export async function renderHandover(el, ctx) {
  const dept = departmentById(ctx.department);
  const shape = await siteShape(ctx.core); // an example, or a clinic's own setup shaped like one (P23)
  const notHere = notHereAt(shape, ctx.pilot === true); // and the pages outside the pilot release
  const body = h('div', { 'data-test': 'handover' }, h('p', { class: 'meta', role: 'status' }, 'Reading what is open…'));
  el.append(
    h('div', { class: 'page-head' }, h('div', {},
      h('p', { class: 'eyebrow' }, h('span', {}, 'Now · ', h('span', { 'data-test': 'handover-dept', title: dept ? dept.name : null }, dept ? dept.short || dept.name : 'Whole device'))),
      h('h1', {}, 'Shift handover'))),
    body);

  const draw = async () => {
    const input = dept ? { department: dept.id } : {};
    const [r, flow, backup, waitingSend, devices, still] = await Promise.all([ctx.run('ospeli_handover_now', input), dept ? flowCounts(ctx.run, dept, { counter: !notHere.pharmacy && await counterHere(ctx.core) }).catch(() => null) : null,
      backupLine(ctx).catch(() => null), // #399: when this phone was last backed up
      // #368: on a phone linked to its site, the changes kept here to send and the site's list of devices.
      ctx.site ? ctx.site.countWaiting().catch(() => ctx.site.waiting || 0) : 0,
      ctx.site ? ctx.core.getMeta(SITE_DEVICES, null).catch(() => null) : null,
      // #451: visits still open in today's clinics that have ended; the desk closes them on Clinic day.
      notHere.clinics ? null : stillOpen(ctx).catch(() => null)]);
    const all = r.groups.flatMap((g) => g.items);
    const byKey = new Map(all.map((i) => [i.key, i]));
    const total = r.groups.reduce((n, g) => n + g.items.length, 0);
    const keyWords = (k) => { const it = byKey.get(k); if (it) return `${it.words}${it.where ? `, ${it.where}` : ''} (${it.id})`; const [kind, id] = k.split(':'); return `${kindByName(kind)?.name.replace(/s$/, '') || kind} ${id}`; };
    const group = (kind) => r.groups.find((g) => g.kind === kind) || null;
    const pageLink = (kind, short = false) => {
      const pageId = kindByName(kind)?.page;
      const page = pageId ? moduleById(pageId) : null;
      return page?.load && !notHere[pageId] ? h('a', { class: 'ho-open-page', href: `#/${pageId}`, 'aria-label': `Open ${page.name}` }, short ? 'Open' : `Open ${page.name}`) : null;
    };
    const sub = (test, title, link, ...kids) => h('div', { class: 'ho-sub', 'data-test': test }, h('div', { class: 'ho-head' }, h('h3', {}, title), link), ...kids);

    // 0. Risk lines (#368), one short line each, only where they apply: changes this phone still has to
    // send, the devices the site server has not heard from for QUIET_MINUTES (the same list as Now's
    // "Phones gone quiet"), and supplies issued but not received after the set time.
    const arrivals = group('stock-arrival');
    const notReceived = arrivals && !arrivals.hidden ? arrivals.items.filter((i) => /^Not received after /.test(i.flag || '')) : [];
    const quiet = ctx.site ? quietDevices(devices?.list, typeof ctx.core.now === 'function' ? ctx.core.now() : new Date().toISOString()) : [];
    const risk = (test, lead, n, rest = '') => h('p', { class: 'ho-risk', 'data-test': test, title: `${lead}: ${n}${rest}` }, h('b', {}, `${lead}: `), h('b', { class: n ? 'ho-flag' : '' }, String(n || 'none')), rest);
    const risks = [
      waitingSend ? risk('handover-waiting-send', 'Waiting to send', waitingSend, ' · kept on this phone') : null,
      ctx.site ? risk('handover-quiet', `Phones quiet ${QUIET_MINUTES} min`, quiet.length, quiet.length ? ` · ${quiet.map((d) => d.label).join(', ')}` : '') : null,
      notReceived.length ? risk('handover-not-received', notReceived[0].flag, notReceived.length) : null,
      still ? h('p', { class: 'ho-risk ho-risk-wrap', 'data-test': 'handover-still-open' }, h('b', {}, 'Still open: '), h('b', { class: 'ho-flag' }, String(still.n)),
        // #455: the walk-out count (never called in) beside the whole count, the report's "Never closed" rule.
        h('span', { 'data-test': 'handover-never-called', 'data-never': String(still.never || 0) }, ` (${neverWords(still)})`),
        ' · ', h('a', { href: still.href, 'data-test': 'handover-still-open-link' }, 'close them on Clinic day')) : null,
    ].filter(Boolean);
    const riskBox = risks.length ? h('div', { class: 'ho-risks', 'data-test': 'handover-risks' }, risks) : null;

    // 1. First, people and safety (#380): who is waiting, what is unsafe, who is unhappy.
    const waits = groupWaits(longWaits(flow));
    // Waits of the same length at one place are one line with a count (#380), with the patients' queue
    // codes (#365) and the clinic and site.
    const waitRows = waits.map((w) => h('li', { class: 'ho-item', 'data-test': 'handover-wait' }, h('b', {}, fmtWait(w.minutes)),
      ` ${w.forWords}${!w.who.length ? ` (${plural(w.n, w.unit)})` : `: ${w.n === 1 ? w.who[0] : `${plural(w.n, w.unit)} (${w.who.join(', ')})`}`}${w.where ? `, ${w.where}` : ''}`));
    const clinicsLink = dept?.id === 'outpatients' && moduleById('clinics')?.load && !notHere.clinics ? h('a', { class: 'ho-open-page', href: '#/clinics', 'aria-label': `Open ${moduleById('clinics').name}` }, 'Open') : null;
    const waitBox = sub('handover-waits', `Waits of ${LONG_WAIT_MINUTES} min or more`, waits.length ? clinicsLink : null,
      !dept ? h('p', { class: 'meta' }, 'Choose a department at the top to see its waits.')
        : foldList(waitRows, { page: clinicsLink ? 'clinics' : null, extra: [waits.length ? null : h('p', {}, 'None now.'),
          h('p', { class: 'meta ho-note' }, `${LONG_WAIT_MINUTES} min is an example setting.`)] }));
    const tasks = group('task');
    const safe = tasks && !tasks.hidden ? tasks.items.filter((i) => i.safety) : [];
    const safetyBox = sub('handover-safety', `Urgent safety jobs (${tasks?.hidden ? '–' : safe.length})`, safe.length ? pageLink('task', true) : null,
      tasks?.hidden ? h('p', { class: 'meta' }, tasks.why)
        : safe.length ? foldList(safe.map(shortRow), { page: 'support' })
          : h('p', {}, 'No spill or safety hazard waiting.'));
    const fb = group('feedback');
    const late = fb && !fb.hidden ? fb.items.filter((i) => i.flag === 'Overdue') : [];
    // #368, desk side: a role that may log feedback but not read the queue (the receptionist) still sees
    // the concerns its role logged today, by record number and reply-due date, never the note.
    const mine = fb?.hidden ? await ctx.run('ospeli_experience_logged_today', {}).catch(() => null) : null;
    const mineBox = mine ? [
      h('p', { 'data-test': 'handover-logged-today' }, h('b', {}, `Concerns logged ${ctx.site ? 'by your role' : 'on this phone'} today: `), String(mine.total || 'none')),
      mine.records.length ? h('ul', { class: 'ho-list', 'data-test': 'handover-logged-list' }, mine.records.map((x) => h('li', { class: 'ho-item', 'data-test': 'handover-logged-item' },
        h('b', {}, x.id.toUpperCase()), ` ${x.kindName.toLowerCase()}, ${x.serviceName}${x.replyDueAt ? `, reply due ${day(x.replyDueAt)}` : ''}`))) : null,
      h('p', { class: 'meta', 'data-test': 'handover-logged-note' }, ctx.site ? 'The site lead\'s phone has them and replies.' : 'This phone only: concerns logged on other phones are not shown. The site lead\'s phone does not get these.'),
    ] : null;
    const complaintsBox = fb ? sub('handover-complaints', fb.hidden ? 'Complaints and concerns' : `Complaints: ${fb.total} open, ${late.length} overdue`, !fb.hidden && fb.total ? pageLink('feedback', true) : null,
      fb.hidden ? (mineBox || h('p', { class: 'meta' }, fb.why))
        : late.length ? foldList(late.map(shortRow), { page: 'feedback' }) : null) : null;
    const sp = r.spot;
    const spotBox = sp ? sub('handover-spot', `Sorted on the spot ${r.last ? 'since the last handover' : 'today'}${sp.hidden ? '' : `: ${sp.items.length || 'none'}`}`, sp.items.length > FOLD_AT ? pageLink('feedback', true) : null,
      sp.hidden ? h('p', { class: 'meta' }, sp.why)
        : sp.items.length ? foldList(sp.items.map(shortRow), { page: 'feedback' })
          : null) : null;
    const first = h('section', { class: 'section card ho-first', 'aria-labelledby': 'ho-first-h', 'data-test': 'handover-first' },
      h('h2', { id: 'ho-first-h' }, 'First: people and safety'), riskBox, waitBox, safetyBox, complaintsBox, spotBox);

    // 2. Actions due.
    const dueRows = r.actionsDue.map((a) => h('li', { class: 'ho-item', 'data-key': `action:${a.id}` },
      h('span', { class: 'ho-words' }, a.title), ' ',
      h('span', { class: 'ho-meta' }, a.id, ' · ', h('b', { class: a.overdue ? 'ho-flag' : '' }, a.what), a.dueDate ? ` · ${a.dueDate}` : '', a.ownerRoleName ? ` · ${a.ownerRoleName}` : '')));
    const due = h('section', { class: 'section ho-compact', 'aria-labelledby': 'ho-due-h', 'data-test': 'handover-due' },
      h('div', { class: 'ho-head' }, h('h2', { id: 'ho-due-h' }, `Actions due: ${r.actionsDue.length || 'none today or overdue'}`), r.actionsDue.length ? pageLink('action', true) : null),
      r.actionsDue.length ? h('div', { class: 'card' }, foldList(dueRows, { page: 'process' })) : null);

    // 3. Since the last handover.
    const c = r.changed;
    // #415: the last turn on or off of AI helpers, by role and time, whichever phone did it.
    const aiLine = r.ai ? h('p', { class: 'card', 'data-test': 'handover-ai' }, aiChangeWords(r.ai)) : null;
    const keyList = (keys, test) => { const rows = keys.map((k) => h('li', { 'data-key': k }, keyWords(k))); return keys.length <= FOLD_AT ? h('ul', { class: 'ho-list', 'data-test': test }, rows) : h('div', { class: 'ho-fold', 'data-fold': String(keys.length) }, h('details', {}, h('summary', {}, `Show the ${keys.length}`), h('ul', { class: 'ho-list', 'data-test': test }, rows))); };
    // With no handover yet there is nothing since it: one line, no heading (#380: about two screens).
    // #368: a handover is shared through the site's log, so the line does not say "on this device".
    const since = !r.last ? h('section', { class: 'section ho-compact', 'aria-label': 'Since the last handover', 'data-test': 'handover-since' },
      aiLine, h('p', { class: 'ho-none', 'data-test': 'handover-none' }, 'No handover is recorded yet.'))
      : h('section', { class: 'section ho-compact', 'aria-labelledby': 'ho-since-h', 'data-test': 'handover-since' },
        h('h2', { id: 'ho-since-h' }, 'Since the last handover'),
        h('div', { class: 'card' },
          h('p', { 'data-test': 'handover-last' }, `Last handover ${day(r.last.at)} at ${hhmm(r.last.at)}, by the ${r.last.byRoleName.toLowerCase()}. ${plural(c.events, 'event')} logged since.`),
          h('p', {}, h('b', {}, `${plural(c.opened.length, 'item')} opened`), c.opened.length ? ':' : '.'),
          c.opened.length ? keyList(c.opened, 'handover-opened') : null,
          h('p', {}, h('b', {}, `${plural(c.closed.length, 'item')} closed or moved on`), c.closed.length ? ':' : '.'),
          c.closed.length ? keyList(c.closed, 'handover-closed') : null));

    // 4. Every open item, by kind (complaints first, purchase orders last: core/handover.js OPEN_KINDS).
    const open = h('section', { class: 'section ho-compact', 'aria-labelledby': 'ho-open-h', 'data-test': 'handover-open' },
      h('h2', { id: 'ho-open-h' }, `All open items (${total})`, h('span', { class: 'meta' }, ' · patients are on Now')),
      // One line per kind: its count, which shows the rows in place, and its page (#380).
      h('div', { class: 'card' }, r.groups.map((g) => h('div', { class: 'ho-group', 'data-kind': g.kind },
        g.hidden ? [h('h3', {}, `${g.name} (–)`), h('p', { class: 'meta' }, g.kind === 'feedback' && mine ? 'Not shown for your role. The concerns your role logged today are under First.' : g.why)]
          : !g.items.length ? h('h3', {}, `${g.name}: none open`)
            : h('div', { class: 'ho-fold', 'data-fold': String(g.items.length), 'data-page': kindByName(g.kind)?.page || '' },
              h('details', {}, h('summary', {}, h('h3', {}, `${g.name} (${g.total})`)), h('ul', { class: 'ho-list' }, g.items.map(itemRow))), pageLink(g.kind, true)),
        g.truncated ? h('p', { class: 'meta' }, `${g.total - g.items.length} more not listed here.`) : null))));

    // 5. The tap.
    const give = h('button', { type: 'button', class: 'btn', 'data-test': 'handover-give', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try {
        const out = await ctx.run('ospeli_handover_give', input);
        ctx.toast?.(out.again ? 'Already handed over just now' : `Handover recorded at ${hhmm(out.at)}`);
        await draw();
      } catch (err) { ctx.toast?.(err.message || 'The handover could not be recorded.'); e.currentTarget.disabled = false; }
    } }, 'Hand over now');
    // The time the handover was read sits beside the button, so the foot is two lines and the tap (#380).
    const foot = h('section', { class: 'section ho-give', 'data-test': 'handover-foot' },
      h('p', {}, 'Talked it through? Tap to record it. Only the time, your role and the open items are kept.'),
      h('div', { class: 'ho-give-row' }, give, h('span', { class: 'meta', 'data-test': 'handover-asof' }, `As of ${hhmm(r.asOf)}.`)));

    const backupBox = backup ? h('section', { class: 'section ho-backup', 'aria-label': 'Backup of this phone', 'data-test': 'handover-backup' }, backup) : null;
    setKids(body, [first, due, since, open, backupBox, foot].filter(Boolean));
    document.documentElement.dataset.handover = String(Number(document.documentElement.dataset.handover || 0) + 1);
  };
  // The handover reads the whole log: on a first open it waits for the log to be in. It starts that
  // read itself (once; start-up's own call then waits for the same read): when the handover is the
  // first page after a reload, start-up reads the log only after this page is drawn, so waiting for
  // start-up to begin it would wait for ever (ospeli/ospeli#460).
  if (!ctx.core.historyComplete) await ctx.core.historyReady();
  try { await draw(); } catch (err) {
    setKids(body, h('div', { class: 'card notice' }, h('p', {}, 'The handover could not be read just now. Your data is safe.'), h('p', {}, err.message || '')));
  }
}
