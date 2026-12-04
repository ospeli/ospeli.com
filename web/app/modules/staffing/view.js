// Staffing and rosters: the screens. Every read and write goes through ctx.run, the same commands an
// agent would use, so the page works the same on a site's own server.
//   #/staffing/today    Gaps today and tomorrow (nurse in charge; phone first): count who is there,
//                       raise a gap, mark a gap covered (staff pool, extra hours, agency, moved)
//   #/staffing/week     Roster for the week: each shift by staff role, filled, not covered, gaps open
//   #/staffing/summary  Fill rate by unit (coordinator, unit manager): the four measures with their
//                       definitions, by unit, the guide and its switch
// Counts by staff role only. No names, no staff numbers, no ranking of staff anywhere.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { SCREEN_TITLES, screensFor, shownOn } from './logic.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const UNIT_KEY = 'ospeli-staffing-unit'; // a convenience on this device only, never access control
const remembered = () => { try { return localStorage.getItem(UNIT_KEY); } catch { return null; } };
const remember = (v) => { try { localStorage.setItem(UNIT_KEY, v); } catch { /* private window: not remembered */ } };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const lower = (w) => w.toLowerCase();
const COVER_WORDS = { own: 'own staff', staffPool: 'staff pool', extraHours: 'extra hours', agency: 'agency', moved: 'moved from another area' };
const MANAGERS = ['staffing-coordinator', 'unit-manager', 'ops-manager', 'coo'];

// Panels and picks a person opened stay as they were when the page is drawn again.
const openPanels = new Set();
const detailsBox = (label, test, key, ...kids) => h('details', { class: 'sf-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);

export async function render(el, ctx) {
  await moduleStyle('staffing');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Staffing and rosters'), h('h1', {}, SCREEN_TITLES[screen])));
  const tabs = screens.length > 1 ? h('nav', { class: 'sf-tabs', 'aria-label': 'Staffing and rosters' },
    screens.map((s) => h('a', { href: `#/staffing/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, SCREEN_TITLES[s]))) : null;
  const view = { today: todayScreen, week: weekScreen, summary: summaryScreen }[screen](ctx);
  const root = h('div', { class: 'mod-staffing sf', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
  el.append(root);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3);
  return () => { off(); clearInterval(tick); };
}

// One command for a person: a second tap while the first saves does nothing; after it, one full reload.
function runner(ctx, reload) {
  let busy = false;
  return async function act(cmd, input, words) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      if (words) ctx.toast(out?.status === 'proposed' ? `Suggested: ${words}. It waits for a person.` : out?.events && !out.events.length ? `Already saved: ${words}.` : `Saved: ${words}.`);
      return out;
    } catch (err) {
      ctx.toast(err.code === 'conflict' ? err.message : `Not saved. ${err.message}`);
      return null;
    } finally {
      busy = false;
      await reload();
    }
  };
}
const proposalWords = (p) => {
  const i = p.input || {};
  if (p.command === 'ospeli_staffing_gap_raise') return `Raise a gap on ${i.shiftId}: ${i.count} ${(i.grade || '').replace(/-/g, ' ')}`;
  if (p.command === 'ospeli_staffing_gap_cover') return `Mark gap ${i.gapId} covered: ${COVER_WORDS[i.cover] || i.cover}`;
  if (p.command === 'ospeli_staffing_gap_close') return `Close gap ${i.gapId}: ${i.reason}`;
  return null;
};
const proposals = (ctx, screen) => proposalsCard(ctx, { describe: proposalWords, match: (p) => /^ospeli_(staffing|rosters)_/.test(p.command) && shownOn(p).includes(screen) });
const notFor = (text) => h('p', { class: 'card meta notice sf-note', 'data-test': 'not-for' }, text);
const offlineNote = () => (offline() ? h('p', { class: 'card notice sf-offline', role: 'status', 'data-test': 'offline' }, 'Not connected: the roster is as last seen, and nothing can be saved until the connection is back.') : null);
const shiftTitle = (s, withPlace) => `${cap(s.day)} · ${cap(s.shift)} shift ${s.start} to ${s.end}${withPlace ? ` · ${s.placeName}` : ''}`;

// A unit picker: a <select>, one row on a phone whatever the number of units.
function unitPicker(units, value, { all = false, onPick }) {
  const id = 'sf-unit';
  return h('div', { class: 'sf-unit' },
    h('label', { for: id }, 'Unit'),
    h('select', { id, 'data-test': 'unit', onchange: (e) => onPick(e.currentTarget.value) },
      all ? h('option', { value: 'all', selected: value === 'all' }, 'All units') : null,
      units.map((u) => h('option', { value: u.id, selected: u.id === value }, u.name))));
}
function pickUnit(ctx, units, { all }) {
  const r = remembered();
  if (r && (units.some((u) => u.id === r) || (all && r === 'all'))) return r;
  if (ctx.role === 'ae-nic') return units.find((u) => u.type === 'department')?.id || units[0]?.id;
  if (all) return 'all';
  return units.find((u) => u.type === 'ward')?.id || units[0]?.id;
}
function suggestionsCard(guide, test = 'suggestions') {
  if (!guide?.on || !guide.suggestions.length) return null;
  return h('section', { class: 'card sf-guide', 'data-test': test, 'aria-label': 'Guide suggestions' },
    h('p', { class: 'sf-label' }, 'The guide suggests (a person decides)'),
    h('ul', { class: 'sf-sugs' }, guide.suggestions.map((s) => h('li', { 'data-rule': s.rule, 'data-shift': s.shiftId },
      h('p', {}, s.text),
      detailsBox('Why', 'why', `why-${s.rule}-${s.id}`, h('p', { class: 'meta' }, s.why), h('p', { class: 'meta' }, `Basis: ${s.basis}`))))));
}

// ---------------------------------------------------------------- Gaps today and tomorrow (phone first)
function todayScreen(ctx) {
  const box = h('div', { class: 'sf-today' });
  const ui = { unit: null, cover: new Map(), raise: new Map(), count: new Map() };
  const all = MANAGERS.includes(ctx.role);
  const mayRaise = can(ctx.role, 'ospeli_staffing_gap_raise');
  const mayCover = can(ctx.role, 'ospeli_staffing_gap_cover');
  const mayLate = can(ctx.role, 'ospeli_rosters_late_change');
  const mayCount = can(ctx.role, 'ospeli_rosters_record');
  const props = mayRaise ? proposals(ctx, 'today') : null;
  let data = null;
  const load = async () => {
    const first = await ctx.run('ospeli_staffing_gaps', { limit: 1 });
    if (!ui.unit) ui.unit = pickUnit(ctx, first.units, { all });
    if (ui.unit !== 'all' && !first.units.some((u) => u.id === ui.unit)) ui.unit = all ? 'all' : first.units[0]?.id;
    data = await ctx.run('ospeli_staffing_gaps', { ...(ui.unit && ui.unit !== 'all' ? { placeId: ui.unit } : {}), limit: 120 });
    data.units = first.units;
    draw();
    if (props) await props.load();
  };
  const act = runner(ctx, load);

  // Pick the way it was covered, then confirm with words that name it: nothing is chosen in advance.
  function coverChooser(key, what, run) {
    const picked = ui.cover.get(key) || null;
    const ways = data.coverTypes;
    return h('div', { class: 'sf-choose', 'data-test': 'cover-choose' },
      h('p', { class: 'sf-label' }, 'How was it covered?'),
      h('div', { class: 'sf-chips' }, ways.map((w) => h('button', { class: `btn btn-ghost sf-chip${picked === w.id ? ' is-on' : ''}`, type: 'button', 'data-cover': w.id, 'aria-pressed': String(picked === w.id),
        onclick: () => { ui.cover.set(key, w.id); draw(); } }, w.word))),
      h('button', { class: 'btn sf-go', type: 'button', 'data-test': 'cover-confirm', 'data-cmd': run.cmd, disabled: !picked || offline(),
        onclick: () => { const way = picked; ui.cover.delete(key); openPanels.delete(key); act(run.cmd, run.input(way), `${what} covered: ${COVER_WORDS[way]}`); } },
      picked ? `Yes, ${what} covered: ${COVER_WORDS[picked]}` : 'Pick how it was covered'));
  }
  function roleLine(s, r) {
    const bits = [];
    if (s.state === 'recorded') {
      bits.push(`${r.filled} here of ${r.needed}`);
      const came = ['staffPool', 'extraHours', 'agency', 'moved'].filter((k) => r[k]).map((k) => `${r[k]} ${COVER_WORDS[k]}`);
      if (came.length) bits.push(came.join(', '));
    } else bits.push(`${r.needed} needed`);
    return bits.join(' · ');
  }
  function roleRow(s, r) {
    const kids = [h('p', { class: 'sf-role-name' }, h('b', {}, r.gradeWord), ` ${roleLine(s, r)}`)];
    if (s.state === 'recorded' && r.notCovered) {
      const key = `late-${s.shiftId}-${r.grade}`;
      kids.push(h('p', { class: 'sf-short', 'data-test': 'short' }, `${r.notCovered} not covered`));
      if (mayLate && !s.ended) {
        kids.push(detailsBox(`Mark 1 ${lower(r.gradeWord)} covered`, 'mark-covered', key,
          coverChooser(key, `1 ${lower(r.gradeWord)}`, { cmd: 'ospeli_rosters_late_change',
            input: (way) => ({ shiftId: s.shiftId, staffRole: r.grade, cover: way, change: 1, reason: way === 'moved' ? 'Moved in from another area' : 'Extra cover arranged' }) })));
      }
    }
    if (s.state !== 'recorded') {
      for (const g of r.gaps) {
        if (g.state === 'closed') continue;
        const key = `cover-${g.gapId}`;
        const line = g.state === 'open'
          ? h('p', { class: 'sf-gap-open' }, `${plural(g.left, 'gap', 'gaps')} open${g.covered ? ` (${g.covered} covered)` : ''}`)
          : h('p', { class: 'sf-gap-done' }, `${plural(g.count, 'gap', 'gaps')} covered: ${g.covers.map((x) => lower(x.coverWord)).join(', ')}`);
        kids.push(h('div', { class: `sf-gap st-${g.state}`, 'data-gap': g.gapId, 'data-state': g.state }, line,
          g.state === 'open' && mayCover ? detailsBox(`Mark covered (${lower(r.gradeWord)})`, 'mark-covered', key,
            coverChooser(key, `1 ${lower(r.gradeWord)}`, { cmd: 'ospeli_staffing_gap_cover', input: (way) => ({ gapId: g.gapId, cover: way }) })) : null));
      }
    }
    return h('li', { class: `sf-role${(s.state === 'recorded' ? r.notCovered : r.openGaps) ? ' is-short' : ''}`, 'data-grade': r.grade }, kids);
  }
  function raiseForm(s) {
    const key = `raise-${s.shiftId}`;
    const pick = ui.raise.get(s.shiftId) || {};
    const role = s.roles.find((r) => r.grade === pick.grade);
    const max = role ? role.needed - role.openGaps : 0;
    const words = role && pick.count ? `${pick.count} ${lower(role.gradeWord)}${pick.count > 1 ? ' places' : ''}, ${s.day} ${s.shift}` : null;
    return detailsBox('Raise a gap', 'raise', key,
      h('p', { class: 'sf-label' }, 'Which staff role?'),
      h('div', { class: 'sf-chips' }, s.roles.map((r) => h('button', { class: `btn btn-ghost sf-chip${pick.grade === r.grade ? ' is-on' : ''}`, type: 'button', 'data-grade': r.grade, 'aria-pressed': String(pick.grade === r.grade),
        disabled: r.needed - r.openGaps < 1, onclick: () => { ui.raise.set(s.shiftId, { grade: r.grade }); draw(); } }, r.gradeWord))),
      role ? h('p', { class: 'sf-label' }, 'How many places not covered?') : null,
      role ? h('div', { class: 'sf-chips' }, Array.from({ length: Math.min(max, 6) }, (_, i) => i + 1).map((n) => h('button', { class: `btn btn-ghost sf-num${pick.count === n ? ' is-on' : ''}`, type: 'button', 'data-count': n,
        'aria-pressed': String(pick.count === n), onclick: () => { ui.raise.set(s.shiftId, { grade: pick.grade, count: n }); draw(); } }, String(n)))) : null,
      h('button', { class: 'btn sf-go', type: 'button', 'data-test': 'raise-confirm', 'data-cmd': 'ospeli_staffing_gap_raise', disabled: !words || offline(),
        onclick: () => { ui.raise.delete(s.shiftId); openPanels.delete(key); act('ospeli_staffing_gap_raise', { shiftId: s.shiftId, grade: pick.grade, count: pick.count }, `gap raised, ${words}`); } },
      words ? `Raise: ${words}` : !role ? 'Pick a staff role' : 'Pick how many'));
  }
  function countForm(s) {
    const key = `count-${s.shiftId}`;
    const pick = ui.count.get(s.shiftId) || {};
    const missing = s.roles.filter((r) => pick[r.grade] == null);
    return detailsBox('Count who is here', 'count', key,
      h('p', { class: 'meta' }, 'How many of each staff role are on the shift now. Counts only, no names.'),
      s.roles.map((r) => h('div', { class: 'sf-count-row', 'data-grade': r.grade },
        h('p', { class: 'sf-label' }, `${r.gradeWord} (${r.needed} needed)`),
        h('div', { class: 'sf-chips' }, Array.from({ length: r.needed + 2 }, (_, n) => n).map((n) => h('button', { class: `btn btn-ghost sf-num${pick[r.grade] === n ? ' is-on' : ''}`, type: 'button', 'data-count': n,
          'aria-pressed': String(pick[r.grade] === n), onclick: () => { ui.count.set(s.shiftId, { ...pick, [r.grade]: n }); draw(); } }, String(n)))))),
      h('button', { class: 'btn sf-go', type: 'button', 'data-test': 'count-confirm', 'data-cmd': 'ospeli_rosters_record', disabled: missing.length > 0 || offline(),
        onclick: () => { ui.count.delete(s.shiftId); openPanels.delete(key); act('ospeli_rosters_record', { shiftId: s.shiftId, roles: s.roles.map((r) => ({ staffRole: r.grade, own: pick[r.grade] })) }, `${s.shift} shift counted`); } },
      missing.length ? `Pick a number for: ${missing.map((r) => lower(r.gradeWord)).join(', ')}` : 'Save the count'));
  }
  function shiftCard(s) {
    const short = s.state === 'recorded' ? s.notCovered : s.openGaps;
    const status = s.state === 'recorded' ? (s.notCovered ? `Counted: ${s.filled} here, ${s.notCovered} not covered` : `Counted: all ${s.needed} places filled`)
      : s.started ? 'Started, not counted yet' : s.openGaps ? `${plural(s.openGaps, 'gap', 'gaps')} open` : 'No gaps raised';
    return h('section', { class: `card sf-shift${short ? ' is-short' : ''}`, 'data-shift': s.shiftId, 'data-state': s.state, 'aria-label': shiftTitle(s, ui.unit === 'all') },
      h('h2', {}, shiftTitle(s, ui.unit === 'all')),
      h('p', { class: `sf-status${short ? ' is-short' : ''}`, 'data-test': 'shift-status' }, status),
      h('ul', { class: 'sf-roles' }, s.roles.map((r) => roleRow(s, r))),
      s.mayCount && mayCount ? countForm(s) : null,
      s.mayRaise && mayRaise ? raiseForm(s) : null);
  }
  function draw() {
    const shifts = data.shifts;
    const open = (s) => (s.state === 'recorded' ? s.notCovered > 0 && !s.ended : s.openGaps > 0 || s.started || (s.mayCount && mayCount));
    const todo = shifts.filter(open); const rest = shifts.filter((s) => !open(s));
    const line = [`${plural(data.counts.openGaps, 'gap', 'gaps')} open`, `${plural(data.counts.shortNow, 'place', 'places')} not covered on counted shifts`];
    if (data.counts.notCounted) line.push(`${plural(data.counts.notCounted, 'shift', 'shifts')} started, not counted`);
    setKids(box,
      offlineNote(),
      unitPicker(data.units, ui.unit, { all, onPick: (v) => { ui.unit = v; remember(v); load(); } }),
      h('p', { class: 'sf-day-line', 'data-test': 'day-line', role: 'status' }, line.join(' · ')),
      !data.units.length ? h('p', { class: 'card notice', 'data-test': 'empty' }, 'No roster on this device yet. A unit manager plans shifts for a ward or department first (ospeli_rosters_pattern_set and ospeli_rosters_plan).') : null,
      data.units.length && !shifts.length ? h('p', { class: 'card notice', 'data-test': 'empty' }, 'No shifts planned for today or tomorrow on this unit.') : null,
      // Shifts with something to do come first, so the first gap is on the first screen of a phone.
      todo.map(shiftCard),
      data.units.length && shifts.length && !todo.length ? h('p', { class: 'card notice', 'data-test': 'all-clear' }, 'Nothing open today or tomorrow: no gaps, and every started shift is counted.') : null,
      suggestionsCard(data.guide),
      rest.length ? detailsBox(`Other shifts today and tomorrow (${rest.length}): nothing open`, 'other-shifts', `other-${ui.unit}`, rest.map(shiftCard)) : null,
      !mayRaise ? h('p', { class: 'card meta notice', 'data-test': 'who-can' }, `Raising a gap and marking it covered is for: ${roleNames('ospeli_staffing_gap_raise')}.`) : null,
      props ? props.el : null,
      notFor(data.note));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Roster for the week
function weekScreen(ctx) {
  const box = h('div', { class: 'sf-week' });
  const ui = { unit: null };
  const props = can(ctx.role, 'ospeli_rosters_plan') ? proposals(ctx, 'week') : null;
  let data = null;
  const load = async () => {
    const first = await ctx.run('ospeli_staffing_week', { days: 1, limit: 1, format: 'short' });
    if (!ui.unit || !first.units.some((u) => u.id === ui.unit)) { const r = pickUnit(ctx, first.units, { all: false }); ui.unit = r === 'all' ? first.units[0]?.id : r; }
    data = ui.unit ? await ctx.run('ospeli_staffing_week', { placeId: ui.unit, format: 'short' }) : { ...first, shifts: [] };
    data.units = first.units;
    draw();
    if (props) await props.load();
  };
  function cell(s) {
    const recorded = s.state === 'recorded';
    const short = recorded ? s.notCovered : s.openGaps;
    const chip = recorded ? (s.notCovered ? `${s.notCovered} not covered` : 'All filled') : s.openGaps ? `${plural(s.openGaps, 'gap', 'gaps')} open` : 'Planned, no gaps';
    return h('div', { class: `sf-cell${short ? ' is-short' : ''}`, 'data-shift': s.shiftId, 'data-state': s.state },
      h('p', { class: 'sf-cell-head' }, h('b', {}, `${cap(s.shift)} ${s.start} to ${s.end}`), ' ', h('span', { class: `pill sf-pill${short ? ' is-short' : ''}` }, chip)),
      h('ul', { class: 'sf-cell-roles' }, s.roles.map((r) => h('li', { 'data-grade': r.grade },
        `${r.gradeWord}: ${recorded ? `${r.filled} of ${r.needed}` : `${r.needed} needed`}`,
        recorded && (r.staffPool || r.extraHours || r.agency || r.moved) ? ` (${['staffPool', 'extraHours', 'agency', 'moved'].filter((k) => r[k]).map((k) => `${r[k]} ${COVER_WORDS[k]}`).join(', ')})` : '',
        !recorded && r.openGaps ? ` · ${r.openGaps} open` : ''))));
  }
  function draw() {
    const days = [...new Set(data.shifts.map((s) => s.date))];
    const c = data.counts || {};
    setKids(box,
      offlineNote(),
      data.units.length ? unitPicker(data.units, ui.unit, { onPick: (v) => { ui.unit = v; remember(v); load(); } }) : null,
      data.units.length ? h('p', { class: 'sf-day-line', 'data-test': 'week-line', role: 'status' },
        `${data.from} to ${data.to}: ${plural(c.shifts || 0, 'shift', 'shifts')}, ${c.counted || 0} counted, ${c.withShortRole || 0} with a place not covered, ${plural(c.openGaps || 0, 'gap', 'gaps')} open`) : null,
      !data.units.length ? h('p', { class: 'card notice', 'data-test': 'empty' }, 'No roster on this device yet. A unit manager plans shifts for a ward or department first.') : null,
      days.map((d) => {
        const list = data.shifts.filter((s) => s.date === d);
        return h('section', { class: 'card sf-day', 'data-date': d, 'aria-label': d },
          h('h2', {}, `${cap(list[0].day)}${list[0].day === d ? '' : ` · ${d}`}`), h('div', { class: 'sf-cells' }, list.map(cell)));
      }),
      h('p', { class: 'card meta notice', 'data-test': 'how-planned' }, `The numbers needed are set locally by the unit manager for each shift pattern; Ospeli does not work them out from patients. Planning is for: ${roleNames('ospeli_rosters_plan')}.`),
      props ? props.el : null,
      notFor(data.note || ''));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Fill rate by unit (manager)
function summaryScreen(ctx) {
  const box = h('div', { class: 'sf-summary' });
  const ui = { days: 28 };
  const mayGuide = can(ctx.role, 'ospeli_staffing_guide_set');
  const props = mayGuide ? proposals(ctx, 'summary') : null;
  let data = null;
  const load = async () => {
    data = await ctx.run('ospeli_staffing_overview', { days: ui.days });
    draw();
    if (props) await props.load();
  };
  const act = runner(ctx, load);
  const fmt = (k) => (k.value == null ? 'None yet' : k.unit === '%' ? `${k.value}%` : `${k.value} h`);
  function kpi(k) {
    return h('div', { class: 'card sf-kpi', 'data-kpi': k.id },
      h('p', { class: 'sf-kpi-name' }, k.name), h('p', { class: 'sf-kpi-value' }, fmt(k)), h('p', { class: 'meta' }, k.beside),
      detailsBox('How it is worked out', `def-${k.id}`, `def-${k.id}`,
        h('p', { class: 'meta' }, k.definition), h('p', { class: 'meta' }, `Counts: ${k.counts} Out of: ${k.outOf}`), h('p', { class: 'meta' }, `Leaves out: ${k.leavesOut}`),
        h('p', { class: 'meta' }, `Source: ${k.source}. ${k.targetText}`)));
  }
  function draw() {
    const rows = data.byUnit;
    setKids(box,
      offlineNote(),
      h('div', { class: 'sf-chips', role: 'group', 'aria-label': 'Period' }, [7, 28].map((d) => h('button', { class: `btn btn-ghost sf-chip${ui.days === d ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(ui.days === d), 'data-days': d,
        onclick: () => { ui.days = d; load(); } }, `Last ${d} days`))),
      h('p', { class: 'sf-day-line', 'data-test': 'period' }, `${data.from} to ${data.to}, shifts that have started`),
      h('div', { class: 'sf-kpis' }, data.kpis.map(kpi)),
      h('h2', { class: 'sf-h2' }, 'By unit'),
      rows.length ? h('div', { class: 'sf-table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Measures by unit' },
        h('table', { class: 'sf-table', 'data-test': 'by-unit' },
          h('thead', {}, h('tr', {}, ['Unit', 'Fill rate', 'Places filled', 'Unfilled hours', 'Shifts counted', 'Not counted', 'Gaps raised', 'Covered before the shift'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, rows.map((r) => h('tr', { 'data-unit': r.placeId },
            h('th', { scope: 'row' }, r.placeName), h('td', {}, r.fillRate == null ? 'None yet' : `${r.fillRate}%`), h('td', {}, `${r.filled} of ${r.needed}`),
            h('td', {}, `${r.unfilledHours} h`), h('td', {}, String(r.recorded)), h('td', {}, String(r.notRecorded ?? 0)), h('td', {}, String(r.gapsRaised)), h('td', {}, String(r.coveredBeforeStart)))))))
        : h('p', { class: 'card notice', 'data-test': 'empty' }, 'No counted shifts in this period yet.'),
      h('section', { class: 'card sf-guide-box', 'data-test': 'guide' },
        h('h2', { class: 'sf-h2' }, `Guide: ${data.guide.on ? 'on' : 'off'}`),
        h('p', { class: 'meta' }, 'Two fixed rules that suggest; people decide. With the guide off every list and measure works the same.'),
        mayGuide ? h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'guide-switch', 'data-cmd': 'ospeli_staffing_guide_set', disabled: offline(),
          onclick: () => act('ospeli_staffing_guide_set', { on: !data.guide.on }, `guide ${data.guide.on ? 'off' : 'on'}`) }, data.guide.on ? 'Turn the guide off' : 'Turn the guide on')
          : h('p', { class: 'meta' }, `Switching the guide is for: ${roleNames('ospeli_staffing_guide_set')}.`),
        detailsBox('The rules and their basis', 'rules', 'rules', h('ul', {}, data.guide.rules.map((r) => h('li', { class: 'meta' }, h('b', {}, r.name), `: ${r.basis}`))))),
      suggestionsCard(data.guide),
      detailsBox(`Coming later (${data.planned.length})`, 'coming-later', 'coming-later', h('ul', {}, data.planned.map((p) => h('li', { class: 'meta' }, p.text)))),
      props ? props.el : null,
      notFor(data.note));
  }
  return { el: box, load };
}
