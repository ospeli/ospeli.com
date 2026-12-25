// Our way now (ospeli/ospeli#389): where a kept change lands. A person agrees one version of a map
// as the way the team works now, picks the ROLE that owns it (from the role list, never a person)
// and taps; ospeli_maps_agree keeps a copy of the steps with that role and the date, and writes one
// log entry. Ospeli never agrees a way itself: nothing is chosen until a person picks a role and taps.
// On Edit map the button agrees the version in view; on the Result it is offered only after the
// dated chart reads "A signal worth a closer look" (result-run.js, #446), as "Make Proposed our agreed way". The agreed
// way prints on one A4 page of its own. Needs no guide and no agent: it works with AI off.
import { h } from './ui.js';
import { siteDate } from '../core/site-clock.js';
import { siteRoles, PILOT_ROLES } from '../core/model.js';

const STYLE = `
.our-way { display: grid; gap: 10px; }
.our-way h3, .our-way p { margin: 0; }
.our-way .meta { font-size: 1rem; }
.our-way label { display: grid; gap: 4px; font-weight: 700; }
.our-way select { font: inherit; min-height: 44px; padding: 6px 10px; border: 1.5px solid var(--line-strong); border-radius: 10px; background: var(--surface); color: var(--ink); width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; }
.our-way .ow-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
.our-way .ow-row label { flex: 1 1 200px; }
.our-way .btn { min-height: 44px; }
.our-way .ow-now { border-left: 4px solid var(--sea); padding: 4px 0 4px 12px; font-weight: 700; overflow-wrap: anywhere; }
.our-way-sheet { display: none; }
@media print {
  .our-way .ow-row, .our-way .ow-print, .our-way [role="status"] { display: none; }
  html[data-print="our-way"] body > :not(.our-way-sheet) { display: none !important; }
  html[data-print="our-way"] .our-way-sheet { display: block; color: #000; font-size: 11pt; }
  .our-way-sheet h1 { font-size: 18pt; margin: 0 0 4pt; }
  .our-way-sheet .ows-meta { font-size: 12pt; font-weight: 700; margin: 0 0 10pt; }
  .our-way-sheet table { width: 100%; border-collapse: collapse; }
  .our-way-sheet th, .our-way-sheet td { text-align: left; border-bottom: 1px solid #999; padding: 4pt 6pt; vertical-align: top; }
  .our-way-sheet .ows-foot { font-size: 8.5pt; color: #333; margin-top: 10pt; }
}
`;
function ensureStyle() {
  if (document.getElementById('our-way-style')) return;
  document.head.append(h('style', { id: 'our-way-style' }, STYLE));
}

const dayWords = (iso) => siteDate(iso, { day: 'numeric', month: 'short', year: 'numeric' });
const stepsN = (n) => `${n} ${n === 1 ? 'step' : 'steps'}`;

// The one-page sheet, built when Print is tapped and removed after the print.
function printSheet({ m, agreed, label, synthetic }) {
  document.querySelector('.our-way-sheet')?.remove();
  const sheet = h('section', { class: 'our-way-sheet', 'data-test': 'our-way-sheet' },
    h('h1', {}, m.title),
    h('p', { class: 'ows-meta' }, `Our way now · Agreed ${dayWords(agreed.at)} · Owner: ${agreed.ownerRoleName || agreed.ownerRole} · from ${label(agreed.version)}`),
    m.start ? h('p', {}, `Starts when: ${m.start}`) : null,
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'What happens'), h('th', {}, 'Who (role)'))),
      h('tbody', {}, (agreed.steps || []).map((s, i) => h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, s.name), h('td', {}, s.role))))),
    h('p', { class: 'ows-foot' }, `${synthetic ? 'Made-up data · no real patients or sites · ' : ''}The team agreed this way; Ospeli keeps it. Times are on the map. Printed ${dayWords(new Date().toISOString())}`));
  document.body.append(sheet);
  document.documentElement.dataset.print = 'our-way';
  const done = () => { delete document.documentElement.dataset.print; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

// The card. version: the version a tap agrees ('today' or 'proposed'); button: its words.
// label(v): what a version is called on this map ("Today", "The walks", "Proposed").
// offer: false shows the agreed way only (and Print), with no button to agree.
// testId: 'our-way-agree' (Edit map) or 'our-way-offer' (the Result, after the chart reads a signal).
export async function ourWayCard({ ctx, m, version, button, label, offer = true, testId = 'our-way-agree', redraw }) {
  ensureStyle();
  const agreed = m.agreed || null;
  if (!agreed && !offer) return null;
  let roleEnts = [];
  try { roleEnts = await ctx.core.listEntities('role'); } catch { roleEnts = []; }
  const synthetic = (await ctx.core.getMeta('synthetic', null)) === true;
  const card = h('section', { class: 'card our-way', 'aria-labelledby': 'our-way-h', 'data-test': 'our-way' },
    h('h3', { id: 'our-way-h' }, 'Our way now'));
  if (agreed) {
    card.append(h('p', { class: 'ow-now', 'data-test': 'our-way-now' }, `Our way since ${dayWords(agreed.at)} · Owner: ${agreed.ownerRoleName || agreed.ownerRole} · ${stepsN(agreed.stepCount)}, from ${label(agreed.version)}`),
      h('div', { class: 'ow-print' }, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'our-way-print', onclick: () => printSheet({ m, agreed, label, synthetic }) }, 'Print our way')));
  } else {
    card.append(h('p', { class: 'meta', 'data-test': 'our-way-none' }, 'Not agreed yet. When the team keeps a change, agree it here as the way you work now, with the role that owns it.'));
  }
  if (!offer) return card;
  const owner = h('select', { id: 'our-way-owner', 'data-test': 'our-way-owner' },
    h('option', { value: '' }, 'Choose a role'),
    siteRoles(roleEnts, ctx.role, ctx.pilot ? PILOT_ROLES : null).map((r) => h('option', { value: r.id }, r.name)));
  const msg = h('p', { class: 'meta', role: 'status', 'data-test': 'our-way-msg' });
  const go = h('button', { type: 'button', class: 'btn', 'data-test': testId, 'data-cmd': 'ospeli_maps_agree', onclick: async () => {
    if (!owner.value) { msg.textContent = 'Choose the role that owns it first. A role, not a person.'; owner.focus(); return; }
    go.disabled = true;
    try {
      await ctx.run('ospeli_maps_agree', { mapId: m.id, version, ownerRole: owner.value, expectedRevision: m.revision });
      ctx.toast?.('Agreed as our way now.');
      await redraw();
    } catch (err) { msg.textContent = `Not saved. ${err?.message || ''}`; go.disabled = false; }
  } }, button);
  card.append(h('div', { class: 'ow-row' }, h('label', { for: 'our-way-owner' }, 'Owner (a role, not a person)', owner), go), msg,
    h('p', { class: 'meta' }, agreed ? 'Agreeing again replaces the way above. People decide; Ospeli never agrees a way itself.' : 'People decide; Ospeli never agrees a way itself.'));
  return card;
}
