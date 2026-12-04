import { h, moduleStyle } from '../ui.js';
export async function render(el) {
  await moduleStyle('ed');
  el.append(h('div', { class: 'mod-ed' }, h('h1', {}, 'Emergency department flow')));
  return null;
}
