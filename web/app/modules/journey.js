// Journey (navigation v2): every page of the app, laid out along the patient's journey. It replaces
// the long menu. Search at the top; a spine of stages with the modules that serve each; then what
// keeps the place running and what helps people see and improve. Planned modules appear only
// under "Coming later", closed until a person opens it. Pages the example site does not use
// (registry.js NOT_AT_EXAMPLE) are not offered as live chips: they sit in one closed group,
// "Not used at <site> (n)", so no ordinary chip opens a dead end (ospeli/ospeli#431).
import { h } from './ui.js';
import { MODULES, moduleById, NOT_AT_EXAMPLE, PILOT_MODULES } from './registry.js';
import { siteShape } from '../core/example-site.js';
import { departmentById, JOURNEY, KEEPS_RUNNING, SEE_AND_IMPROVE, CHIP_NAMES, notUsedLine } from './departments.js';
import { readRoleHome } from './role-home.js';
import { roleById } from '../core/model.js';

export async function render(el, ctx) {
  const dept = departmentById(ctx.department);
  const notHere = NOT_AT_EXAMPLE[await siteShape(ctx.core)] || {};
  // The pilot release (registry.js PILOT_MODULES): only its pages are listed; the others, planned ones
  // too, are not offered at all (their addresses say "Not in this version").
  const inBuild = (m) => !ctx.pilot || PILOT_MODULES.includes(m.id);
  const every = (ids) => ids.map(moduleById).filter((m) => m && m.load && inBuild(m));
  const built = (ids) => every(ids).filter((m) => !notHere[m.id]);
  const planned = MODULES.filter((m) => !m.load && inBuild(m));
  const chip = (m) => h('a', { class: `j-chip${dept?.module === m.id ? ' is-mine' : ''}`, href: `#/${m.id}`, 'data-module': m.id, 'data-words': `${m.name} ${CHIP_NAMES[m.id] || ''} ${m.summary}`.toLowerCase(),
    title: m.summary }, h('span', { class: 'j-chip-name' }, CHIP_NAMES[m.id] || m.name),
  dept?.module === m.id ? h('span', { class: 'j-mine' }, 'Your department') : null);

  const search = h('input', { type: 'search', id: 'journey-search', class: 'j-search', 'data-test': 'journey-search', placeholder: 'Search pages', 'aria-label': 'Search pages', autocomplete: 'off', enterkeyhint: 'search' });
  const none = h('p', { class: 'meta', 'data-test': 'journey-none', hidden: true, role: 'status' }, 'No page matches. Try another word.');
  const later = h('details', { class: 'j-later', 'data-test': 'coming-later' },
    h('summary', {}, `Coming later (${planned.length})`),
    h('p', { class: 'meta' }, 'Planned, not built yet. Each opens a short note on what it is planned to do.'),
    h('div', { class: 'j-chips' }, planned.map((m) => h('a', { class: 'j-chip is-planned', href: `#/${m.id}`, 'data-module': m.id, 'data-planned': 'true', 'data-words': `${m.name} ${m.summary}`.toLowerCase() },
      h('span', { class: 'j-chip-name' }, m.name), h('span', { class: 'soon-tag' }, 'Planned')))));

  const spine = h('ol', { class: 'j-spine', 'data-test': 'journey-spine' }, JOURNEY.map((s) => h('li', { class: `j-stage j-${s.id}` },
    h('span', { class: 'j-marker', 'aria-hidden': 'true' }, s.forward ? '→' : ''),
    h('h2', {}, s.name),
    h('div', { class: 'j-chips' }, built(s.modules).map(chip)))));
  const running = h('section', { class: 'card j-box', 'aria-labelledby': 'j-run-h' },
    h('h2', { id: 'j-run-h' }, 'Keeps it running'),
    h('div', { class: 'j-chips' }, built(KEEPS_RUNNING).map(chip)));
  const improve = h('section', { class: 'card j-box', 'aria-labelledby': 'j-imp-h' },
    h('h2', { id: 'j-imp-h' }, 'See and improve'),
    h('div', { class: 'j-chips' }, built(SEE_AND_IMPROVE).map(chip)),
    planned.length ? later : null);
  // #431: the pages this example site does not use, closed, after everything it does use. Each
  // still opens its short note (why, and how to see it with data), so Search finds it too.
  const away = [...new Set(every([...JOURNEY.flatMap((s) => s.modules), ...KEEPS_RUNNING, ...SEE_AND_IMPROVE]))].filter((m) => notHere[m.id]);
  const siteName = away.length ? ((await ctx.core.getMeta('generator', null))?.hospital || (await ctx.core.getMeta('own-site', null))?.name || 'this site') : '';
  const unused = away.length ? h('details', { class: 'j-later j-away', 'data-test': 'not-used' },
    h('summary', {}, `Not used at ${siteName} (${away.length})`),
    h('p', { class: 'meta' }, `${siteName} does not use these pages. Each opens a short note on why, and how to see it with example data.`),
    h('div', { class: 'j-chips' }, away.map((m) => h('a', { class: 'j-chip is-away', href: `#/${m.id}`, 'data-module': m.id, 'data-away': 'true', 'data-words': `${m.name} ${CHIP_NAMES[m.id] || ''} ${m.summary}`.toLowerCase() },
      h('span', { class: 'j-chip-name' }, CHIP_NAMES[m.id] || m.name), h('span', { class: 'soon-tag' }, 'Not used'))))) : null;
  const unusedBox = unused ? h('section', { class: 'card j-box', 'aria-label': `Not used at ${siteName}` }, unused) : null;
  // #463: the chosen department's own page is not used at this site. One line says what it can do
  // here and where its equipment faults go, so the department is not left without a place on Journey.
  const deptLine = notUsedLine(dept, siteName, (id) => !!moduleById(id)?.load && inBuild(moduleById(id)) && !notHere[id]);
  const deptNote = deptLine ? h('p', { class: 'card j-dept-note', 'data-test': 'journey-dept-note' }, deptLine.lead,
    deptLine.to ? [' ', deptLine.faults, ' ', h('a', { href: `#/${deptLine.to}` }, moduleById(deptLine.to).name), '.'] : null) : null;

  // Pilot pack P15: a job with a short menu at this example site (role-home.js) sees its own pages
  // first, then every page under one row, "All pages (n)", closed (open for a manager). Search finds
  // every page, those under the row too. "Show all pages" under Me gives this page as before.
  const { home } = await readRoleHome(ctx);
  const allCount = new Set([...JOURNEY.flatMap((s) => s.modules), ...KEEPS_RUNNING, ...SEE_AND_IMPROVE].filter((id) => moduleById(id)?.load && inBuild(moduleById(id)))).size;
  const mine = home ? h('section', { class: 'card j-box j-yours', 'aria-labelledby': 'j-yours-h', 'data-test': 'journey-mine' },
    h('h2', { id: 'j-yours-h' }, 'Your pages'),
    h('p', { class: 'meta' }, `For your job: ${roleById(ctx.role).name}. Every other page is under All pages. Change this under Me.`),
    h('div', { class: 'j-chips' }, built(home.menu).map(chip))) : null;
  const all = home ? h('details', { class: 'j-all', 'data-test': 'all-pages', open: home.allOpen },
    h('summary', {}, `All pages (${allCount})`), spine, running, improve, unusedBox) : null;

  // The page's own box: `el` is emptied into the screen by the shell, so it cannot be searched later.
  const wrap = home ? h('div', { class: 'journey', 'data-test': 'journey' }, search, none, deptNote, mine, all)
    : h('div', { class: 'journey', 'data-test': 'journey' }, search, none, deptNote, spine, running, improve, unusedBox);
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const a of wrap.querySelectorAll('.j-chip')) { const hit = !q || a.dataset.words.includes(q); a.hidden = !hit; if (hit) shown += 1; }
    // A search opens "Coming later" when a planned page matches, and closes it again when the box is cleared.
    later.open = !!q && [...later.querySelectorAll('.j-chip')].some((a) => !a.hidden);
    if (unused) unused.open = !!q && [...unused.querySelectorAll('.j-chip')].some((a) => !a.hidden);
    // The same for "All pages": open while a page under it matches; as it was set for the job when cleared.
    if (all) all.open = q ? [...all.querySelectorAll('.j-chip')].some((a) => !a.hidden) : home.allOpen;
    for (const st of wrap.querySelectorAll('.j-stage, .j-box, .j-all')) st.classList.toggle('is-empty', !!q && ![...st.querySelectorAll('.j-chip')].some((a) => !a.hidden));
    none.hidden = shown > 0;
  };
  search.addEventListener('input', filter);

  el.append(
    h('div', { class: 'page-head' }, h('div', {},
      h('p', { class: 'eyebrow' }, 'Journey'),
      h('h1', {}, 'Every page, along the patient\'s journey'),
      h('p', {}, dept ? `Your department: ${dept.name}. Change it at the top of the screen.` : 'Choose your department at the top of the screen.'),
      // #464: the job, in words, whatever way it was set (the chip or Me); a job with its own pages says it there.
      ctx.site || home ? null : h('p', { class: 'meta', 'data-test': 'journey-role' }, `Your job: ${roleById(ctx.role).name}. Change it under Me.`))),
    wrap);
  // Opened from Search in the top bar: the box is ready to type in.
  if (ctx.rest[0] === 'search') setTimeout(() => search.focus(), 0);
}
