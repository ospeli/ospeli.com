// Placeholder page for a module that is planned but not built yet.
import { h } from './ui.js';

// A page with nothing to show on this example site (registry.js NOT_AT_EXAMPLE).
export function renderNotHere(el, mod, siteName, why) {
  el.append(
    h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, siteName), h('h1', {}, mod.name))),
    h('div', { class: 'card notice', 'data-test': 'not-at-site' },
      h('p', {}, `${siteName} does not use this page. ${why}`),
      h('p', { class: 'meta' }, 'To see it with data, load Example General Hospital on the Data and audit page.'),
      // A 44 px target, not a line of small link text (#431; as "Back to Journey", #187 item 4).
      h('p', { class: 'not-here-go' }, h('a', { class: 'btn btn-ghost', href: '#/data', 'data-test': 'not-at-site-data' }, 'Open Data and audit'))),
    h('p', { class: 'section' }, h('a', { class: 'btn btn-ghost', href: '#/journey', 'data-test': 'soon-back' }, 'Back to Journey')),
  );
}

export function renderSoon(el, mod) {
  el.append(
    h('div', { class: 'page-head' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Planned, not built yet'),
        h('h1', {}, mod.name),
        h('p', {}, mod.summary))),
    h('div', { class: 'card' },
      h('h2', {}, 'What this module is planned to do'),
      h('p', {}, mod.soon),
      h('p', { class: 'meta' }, 'Ospeli is built in the open. Each module runs on the same core: one hospital model, one event log and one audit trail.')),
    // A 44 px target, not a line of small link text (#187 item 4).
    h('p', { class: 'section' }, h('a', { class: 'btn btn-ghost', href: '#/journey', 'data-test': 'soon-back' }, 'Back to Journey')),
  );
}
