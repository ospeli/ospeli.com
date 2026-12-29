// Me (navigation v2): what is about the person and this device, not about the patient's journey.
// Role (job title), appearance (text size, #160), AI helpers with their off switches, data and audit, and what is
// coming later. A planned feature (the dark theme too) is said only in the Coming later row
// (design audit 4 Dec, template rule). The role is set here once; it is no longer asked on first open.
import { practiceListFor } from './practice.js';
import { h } from './ui.js';
import { MODULES, moduleById } from './registry.js';
import { roleById, siteRoles, PILOT_ROLES } from '../core/model.js';
import { departmentById, roleGroups, CHIP_NAMES } from './departments.js';
import { readRoleHome, SHOW_ALL_KEY } from './role-home.js';
import { TEXT_SIZES, saveTextSize, applyTextSize } from './appearance.js';

const row = (href, title, text, test) => h('a', { class: 'card me-row', href, 'data-test': test }, h('h2', {}, title), h('p', { class: 'meta' }, text));

// Appearance (#160): light, and the text size, Normal or Large, kept on this device only. The two
// sizes sit side by side, so going back is the same one tap. In practice nothing is kept: the size
// changes for this visit only.
function appearanceCard(ctx) {
  const group = h('div', { class: 'seg seg-2', role: 'group', 'aria-labelledby': 'me-text-h', 'data-test': 'text-size' });
  const draw = () => {
    // What the page shows now (a visit whose choice was not kept still shows it).
    const now = document.documentElement.getAttribute('data-text') === 'large' ? 'large' : 'normal';
    for (const b of group.children) b.setAttribute('aria-pressed', String(b.dataset.size === now));
  };
  const pick = (id) => {
    const practising = ctx.core.practice === true;
    const { saved } = practising ? { saved: false } : saveTextSize(id);
    applyTextSize(id);
    draw();
    const name = TEXT_SIZES.find((t) => t.id === id).name;
    // In practice the toast adds "Not saved." itself (app.js practiceWords).
    ctx.toast?.(saved ? `Text size: ${name}. Kept on this device.`
      : `Text size: ${name} for this visit.${practising ? '' : ' This browser does not keep settings.'}`);
  };
  group.append(...TEXT_SIZES.map((t) => h('button', { type: 'button', class: 'seg-btn', 'data-size': t.id, 'data-test': `text-size-${t.id}`, onclick: () => pick(t.id) }, t.name)));
  draw();
  return h('section', { class: 'card', 'aria-labelledby': 'me-look-h', 'data-test': 'me-appearance' },
    h('h2', { id: 'me-look-h' }, 'Appearance'),
    h('p', {}, 'Light. Ospeli stays light when a phone is set to dark.'),
    h('p', { class: 'me-look-label', id: 'me-text-h' }, 'Text size'),
    group,
    h('p', { class: 'meta' }, 'Large makes the words on every page bigger. Kept on this device only.'));
}

export async function render(el, ctx) {
  const role = roleById(ctx.role);
  const dept = departmentById(ctx.department);
  const planned = ctx.pilot ? 0 : MODULES.filter((m) => !m.load).length; // the pilot lists no planned page
  const home = moduleById(role.home);
  const practising = ctx.core.practice === true;
  // The AI helpers' setting now, in words, beside the way to it (#166 item 6). Ospeli works with it off.
  // null: the setting could not be read for this role, so the row does not claim one.
  let aiOn = null;
  try { aiOn = (await ctx.run('ospeli_agents_list', {})).dial === 'advise'; } catch { aiOn = null; }
  let roleBox;
  if (ctx.site) {
    // On a site's own server the role was chosen for this device there; nothing to pick here.
    roleBox = h('p', { class: 'me-role-fixed' }, role.name, h('span', { class: 'meta' }, ' · set for this device at your site\'s server'));
  } else {
    // The site's own roles (a clinic's own setup: the polyclinic's, #405 item 4), all roles otherwise.
    let roleEnts = [];
    try { roleEnts = await ctx.core.listEntities('role'); } catch { roleEnts = []; }
    // Grouped by department, the chosen one first, each group with its heading (#166 item 3).
    const sel = h('select', { id: 'role-select', 'aria-label': 'Your role' }, roleGroups(siteRoles(roleEnts, ctx.role, ctx.pilot ? PILOT_ROLES : null).map((r) => r.id), ctx.department)
      .map((g) => h('optgroup', { label: g.label }, g.ids.map((id) => h('option', { value: id }, roleById(id).name)))));
    sel.value = ctx.role;
    sel.addEventListener('change', () => ctx.setRole(sel.value));
    roleBox = h('div', { class: 'field' }, h('label', { for: 'role-select' }, 'Your role (job title)'), sel);
  }
  // Pilot pack P15: a job with its own first screen and short menu at this example site says so in
  // words under the role, with a switch for this phone to show every page instead (role-home.js).
  const rh = await readRoleHome(ctx);
  let roleHomeBox = null;
  if (rh.role) {
    const names = rh.role.menu.map((id) => CHIP_NAMES[id] || moduleById(id).name);
    const state = h('span', { class: 'meta', 'data-test': 'me-show-all-state' });
    const btn = h('button', { type: 'button', class: 'ag-switch', 'data-test': 'me-show-all' }, 'Show all pages');
    let on = rh.showAll;
    const show = () => {
      btn.setAttribute('aria-pressed', String(on));
      state.textContent = on ? 'On: Journey and Now show every page on this phone.' : 'Off: Journey shows your pages first, the rest under All pages.';
    };
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await ctx.core.setMeta(SHOW_ALL_KEY, !on); on = !on; show(); ctx.toast(on ? 'Showing all pages' : 'Showing your pages first'); } finally { btn.disabled = false; }
    });
    show();
    roleHomeBox = h('div', { class: 'me-role-home', 'data-test': 'me-role-home-box' },
      h('p', { 'data-test': 'me-role-home-words' }, `First screen: ${rh.role.firstName}. Your pages: ${names.join(', ')}.`),
      h('p', { class: 'me-show-all' }, btn, state));
  }
  const first = rh.role ? (rh.role.first === 'home' ? { id: 'home', name: 'Now', load: true } : moduleById(rh.role.first)) : home;
  el.append(
    h('div', { class: 'page-head' }, h('div', {},
      h('p', { class: 'eyebrow' }, 'Me'),
      h('h1', {}, role.name),
      h('p', {}, dept ? `Department: ${dept.name}. Change it at the top of the screen.` : 'No department chosen yet. Choose it at the top of the screen.'))),
    h('section', { class: 'card me-role', 'aria-labelledby': 'me-role-h', 'data-test': 'me-role' },
      h('h2', { id: 'me-role-h' }, 'Role'),
      h('p', { class: 'meta' }, 'Your role decides what you may record and approve. Set it once; change it here when your job changes.'),
      roleBox,
      roleHomeBox,
      first?.load ? h('p', { class: 'me-home' }, h('a', { href: `#/${first.id}`, 'data-test': 'me-role-home' }, `Open ${first.name}`)) : null,
      // Welcome setup: the three questions again (place, where you work, job), with nothing typed.
      // Pilot pack P23 (#360): a clinic's own setup (its sites, hours, clinics and long-wait limit), in place of the example.
      ctx.site ? null : h('p', { class: 'me-home' }, h('a', { href: '#/welcome/own', 'data-test': 'me-own-setup' }, 'Set up your own clinic (4 steps)')),
      ctx.site ? null : h('p', { class: 'me-home' }, h('a', { href: '#/welcome', 'data-test': 'me-setup' }, 'Set up this phone again (3 questions)'))),
    // Practice mode (ospeli/ospeli#343): try the app without changing anything.
    h('section', { class: 'card me-practice', 'aria-labelledby': 'me-practice-h', 'data-test': 'me-practice' },
      h('h2', { id: 'me-practice-h' }, 'Practice'),
      h('p', {}, practising
        ? 'Practice is on. Nothing you tap is saved or sent. Leave practice to throw the practice taps away.'
        : `Try the app without changing anything. In practice, nothing you tap is saved${ctx.site ? ' or sent to your site' : ''}. Leaving practice, or closing the app, throws the practice taps away.${practiceListFor(ctx.role) ? ' You get three practice patients (P901 style codes) and a short list to try.' : ''}`),
      // #381: practice ends by itself.
      h('p', { class: 'meta', 'data-test': 'me-practice-ends' }, 'After 15 minutes with no tap, the phone asks if you are still practising. With no answer in 2 minutes, practice ends by itself.'),
      h('p', { class: 'actions' }, h('button', { class: practising ? 'btn btn-ghost' : 'btn', type: 'button', 'data-test': practising ? 'me-practice-leave' : 'me-practice-start',
        onclick: (e) => { e.currentTarget.disabled = true; ctx.setPractice(!practising); } }, practising ? 'Leave practice' : 'Start practice'))),
    appearanceCard(ctx),
    row('#/agents', 'AI helpers', `${aiOn == null ? '' : `Now: ${aiOn ? 'on, suggest only' : 'off'}. `}AI helpers (agents) can read and suggest; a person decides each time. Off until you turn it on. Open it: the off switch is first on the page.`, 'me-agents'),
    row('#/data', 'Data and audit', 'Export, import, reset and the audit trail.', 'me-data'),
    planned === 0 ? null : row('#/journey', `Coming later (${planned})`, 'Pages that are planned and not built yet. They are listed at the end of the Journey page. A dark theme is planned too.', 'me-later'),
    h('section', { class: 'card', 'aria-labelledby': 'me-dev-h' },
      h('h2', { id: 'me-dev-h' }, 'On this device'),
      h('p', { id: 'storage-status', 'data-test': 'storage-status' }, practising ? 'Practice is on: nothing is saved.' : ctx.storageText())),
    // The way back to the public site. A phone on a site's own server has no public site beside the app.
    ctx.site ? null : h('p', { class: 'me-home me-about', 'data-test': 'me-about' }, 'About Ospeli: ', h('a', { href: '../', 'data-test': 'me-public-home' }, 'ospeli.com home'), ', ', h('a', { href: '../privacy/', 'data-test': 'me-public-privacy' }, 'data and privacy')));
}
