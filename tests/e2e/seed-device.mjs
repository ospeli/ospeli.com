// Shared by the first-open speed test and the full-history check (swarm 4 Dec): a device that has
// used Ospeli for about 90 days of synthetic events across every module.
export const HISTORY_DAYS = 90;

// Fills this browser context's storage with the example hospital and `days` of its events, the
// department chosen (Wards), from a page of the same site that is not the app, so the app's own
// files are not fetched or saved by it. Returns how many events were stored.
// opened: the app has been opened on this device before (by this build), so it has kept the recent
// part of the log as one piece of text (Core.saveRecentPack), as it does after every open of a big log.
export async function seedDevice(context, baseUrl, { days = HISTORY_DAYS, opened = false } = {}) {
  const page = await context.newPage();
  await page.goto(`${baseUrl}/robots.txt`);
  const n = await page.evaluate(async ([d, o]) => {
    const { Core } = await import('/app/core/core.js');
    const { openStorage } = await import('/app/core/db.js');
    const { loadSyntheticHospital, currentHour } = await import('/app/core/generator.js');
    const core = await Core.open({ adapter: await openStorage('ospeli') });
    const out = await loadSyntheticHospital(core, { end: currentHour(), days: d });
    await core.setMeta('firstRunDone', true);
    await core.setMeta('role', 'ward-nurse');
    await core.setMeta('department', 'wards');
    if (o) await core.saveRecentPack();
    await core.db.close();
    return out.events;
  }, [days, opened]);
  await page.close();
  return n;
}

