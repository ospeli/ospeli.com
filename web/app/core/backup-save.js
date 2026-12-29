// Saving this phone's backup: the Data page's "Export JSON" and the clinic day's "Save today's backup"
// (the backup reminder, panel call 16 Dec 2026) save the same file, made here once: one JSON file with
// the site's set-up, the event log and the audit trail (core exportData), marked `actorsVerified: false`
// with one sentence saying the browser cannot prove who tapped (#64 fix 4). Nothing is sent anywhere: the
// browser saves the file on the phone, and only after a person's tap. Works the same with AI off.
// In the core so a module's screen (the clinic day) may use it (module packs: a module imports the core).
import { PRACTICE_REFUSED } from './core.js';

export function download(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Record the export first, so the file carries its own audit entry; then hand the file over.
// Refused in practice mode (#343), as the Data page refuses it. Returns the file's name, or null.
export async function saveBackupFile(ctx) {
  if (ctx.core.practice) { ctx.toast?.(PRACTICE_REFUSED); return null; }
  await ctx.core.recordExport(ctx.role);
  const data = await ctx.core.exportData();
  const name = `ospeli-export-${data.exportedAt.slice(0, 10)}.json`;
  download(name, JSON.stringify(data, null, 2));
  return name;
}
