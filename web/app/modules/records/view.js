import { h, moduleStyle } from '../ui.js';
export async function render(el) {
  await moduleStyle('records');
  el.append(h('div', { class: 'mod-records' }, h('h1', {}, 'Health records and information')));
  return null;
}
