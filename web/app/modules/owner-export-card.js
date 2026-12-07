// Data page: the month for the owner (pilot pack P24, ospeli/ospeli#361). One tap saves the chosen
// month (clinic measures per site and for both sites, walks, actions) as a CSV file on this device,
// for a spreadsheet. Made here from this device's record (core/owner-export.js); nothing is sent, so
// it works offline, and it uses no AI. The figures are the Clinic day's own (P18).
import { h } from './ui.js';
import { ownerExportCsv, monthsToOffer, ownerExportFileName, monthWords } from '../core/owner-export.js';
import { slotCatalogue } from '../core/slots.js';
import { packById } from '../core/modules.js';

// The one-page monthly report (P19) is printed from its own page. Until that page is built this
// stays null and the step is not shown; then it is the report's address, for example '#/report/month'.
export const MONTHLY_REPORT_HREF = null;

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let catalogueCache = null;
const clinicsCatalogue = () => {
  if (catalogueCache) return catalogueCache;
  const p = packById('clinics');
  return (catalogueCache = p ? slotCatalogue([{ id: p.id, SESSION_TYPES: p.SESSION_TYPES, SLOT_TYPES: p.SLOT_TYPES, NO_SHOW_GRACE_MINUTES: p.NO_SHOW_GRACE_MINUTES }], null) : null);
};

export async function ownerExportCard(ctx) {
  const { core } = ctx;
  const entities = await core.listEntities();
  const offset = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const months = monthsToOffer(core.now(), offset);
  const pick = h('select', { id: 'owner-month', 'data-test': 'owner-month' }, ...months.map((m) => h('option', { value: m.month }, m.words)));
  const status = h('p', { class: 'meta', role: 'status', 'data-test': 'owner-status' });
  const btn = h('button', { class: 'btn', type: 'button', 'data-test': 'owner-export', onclick: async () => {
    btn.disabled = true;
    try {
      const month = pick.value;
      const [events, ents, mapsStore] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null)]);
      const text = ownerExportCsv({ events, entities: ents, maps: mapsStore?.maps || [], month, catalogue: clinicsCatalogue(), madeAt: core.now() });
      download(ownerExportFileName(month), text);
      await core.record(ctx.role, 'month.exported', null, { month });
      status.textContent = `Saved ${ownerExportFileName(month)} on this device: ${monthWords(month)}, clinic measures for each site and both sites, walks and actions. It opens in any spreadsheet.`;
      ctx.toast('Month saved');
    } catch (err) {
      status.textContent = `The month could not be saved. Nothing was changed. ${err.message}`;
    } finally { btn.disabled = false; }
  } }, 'Save the month as a spreadsheet');
  return h('div', { class: 'card', 'data-test': 'owner-export-card' },
    h('h2', {}, 'The month for the owner'),
    h('p', {}, 'One file for a spreadsheet: clinic measures for each site and both sites, the walks and the actions of the month. Times in seconds and in whole minutes. Patients only as counts; roles, never names.'),
    h('div', { class: 'field' }, h('label', { for: 'owner-month' }, 'Month'), pick),
    h('div', { class: 'actions' }, btn,
      MONTHLY_REPORT_HREF ? h('a', { class: 'btn btn-ghost', href: MONTHLY_REPORT_HREF, 'data-test': 'owner-report' }, 'Print the monthly report') : null),
    status);
}
