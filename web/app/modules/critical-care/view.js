import { h, moduleStyle } from '../ui.js';
export async function render(el) {
  await moduleStyle('critical-care');
  el.append(h('div', { class: 'mod-critical-care' }, h('h1', {}, 'Critical care capacity')));
  return null;
}
