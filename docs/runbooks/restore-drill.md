# Restore drill: putting a backup back on the Ospeli laptop

For the clinic manager, or the one person who looks after the Ospeli laptop. You do not need to be a developer. Read it once before you need it, and practise it (see "How often to practise").

Pilot pack item P16. The command it uses is `tools/ospeli-server/restore.mjs`; a test (`tests/unit/server-restore-drill-p16.test.mjs`) restores a sample backup on every build, and `scripts/restore-drill.mjs` times the whole drill.

---

## When to use it

- The laptop's Ospeli data is lost or damaged (the laptop broke, the disk was replaced, the data file was deleted).
- Ospeli's start screen says the audit trail is BROKEN or was changed while Ospeli was off, and the person who decides (below) wants to go back to the last good copy.
- Ospeli moves to a new laptop.
- A practice drill. For a drill, always restore into a **new, practice folder**, never over the live data (step 4, "Practice").

What a restore gives back: the site's data exactly as it was **when the copy was made**. Anything done after that (walks, jobs, changes) is not in the copy and is not brought back. Phones or bots connected after the copy was made must be connected again (`add device`, `setup agent`), because the list of connected devices and bot keys is kept in the same data file (`tools/ospeli-server/README.md`, "How long records are kept").

## Who decides

**The site lead** (the one named lead from the pilot onboarding guide, usually the clinic manager) decides whether to restore over the live data, and which copy to use. The person who looks after the laptop does the steps. The passphrase holder types the passphrase, if the copy is locked.

A practice drill into a new folder does not change the live data and needs no decision beyond agreeing a time.

## What you need

| What | Why |
|---|---|
| The Ospeli laptop (or the new one), with Node.js 22.13 or newer and the Ospeli folder on it | The restore runs there. |
| The copy: a file made at the Ospeli window with `backup FILE` or `locked backup FILE`, usually on the USB stick | This is what is put back. |
| For a locked copy: **the passphrase holder**, and the printed recovery sheet | A locked copy cannot be opened without its passphrase, by anyone. There is no reset. |
| The **mark** written on the copy's label or on the recovery sheet (it looks like `412 3fa9-c01d-77be-0a1b-22cd`) | To check that the restored audit trail is the one that was saved. |
| About 15 minutes, at a quiet time | Ospeli is off for part of it; phones work alone meanwhile. |

Tip: keep copy names without spaces (for example `ospeli-copy-2026-12-01.locked`). It makes the commands easier to type.

---

## The steps

Each step says what to type and what you should see. Type the commands in a terminal window opened in the Ospeli folder (the folder that holds `tools` and `web`). In the examples the copy is at `E:/ospeli-copy.locked`; use the real place of your copy.

### 1. Turn Ospeli off
In the window where Ospeli runs, press **Ctrl and C** together.

You should see: `Ospeli is off. Your data is saved.`

If Ospeli is not running (the laptop was just started, or it is a new laptop), go to step 2. For a practice drill into a new folder, Ospeli may stay on: the practice restore does not touch its folder.

### 2. Plug in the USB stick and find the copy
Note the full name of the copy file, and find its mark on the label or recovery sheet.

### 3. Open a terminal in the Ospeli folder
On Windows: open the Ospeli folder in File Explorer, click the address bar, type `cmd` and press Enter. On a Mac or Linux: open Terminal and go to the Ospeli folder.

### 4. Run the restore

**Practice (a drill): restore into a new folder.** This never touches the live data:

    node tools/ospeli-server/restore.mjs E:/ospeli-copy.locked drill-restore

**For real: restore over the live data** (only when the site lead has decided):

    node tools/ospeli-server/restore.mjs E:/ospeli-copy.locked tools/ospeli-server/data --replace

`--replace` moves the files that are in the data folder now to a new folder beside it, named `data.before-restore-` and the date and time. Nothing is deleted. Without `--replace`, a folder that already holds files is refused and left as it was.

If the copy is locked you see:

    This copy is locked. Type its passphrase and press Enter.
    It shows on the screen as you type, so check nobody is watching:

The passphrase holder types it and presses Enter. (A plain `backup` copy asks for nothing.)

You should then see, after a second or so:

    Restored. The data is in .../site.db.
    Checked before it was written: the file is whole; ... events (the newest is number ..., ... UTC, ...); ... audit entries, and the self-check passed.
    Mark for the audit trail in the restored data: 412 3fa9-c01d-77be-0a1b-22cd
    ...
    To run Ospeli on it: node tools/ospeli-server/server.mjs ...

Before writing anything, the restore opens the copy and checks it: the file is whole, the event log has no gaps, and the audit trail passes its self-check. If any check fails, nothing is written (see "If a step fails").

### 5. Compare the mark
Compare the `Mark for the audit trail in the restored data` with the mark on the copy's label, character by character.

- **The same:** go on.
- **Not the same:** stop. Do not use this data. Tell the site lead. (The copy's trail is not the one that was saved, or the mark was copied down wrongly.)

### 6. Start Ospeli on the restored data
Type the line the restore printed at the end. For a real restore into Ospeli's own folder it is:

    node tools/ospeli-server/server.mjs

For a practice folder it ends with `--data` and the practice file, for example:

    node tools/ospeli-server/server.mjs --data drill-restore/site.db

You should see the usual start screen, with `Ospeli is running on this computer.` and this note, which is **expected after a restore**:

    Note: no record of the audit trail's newest entry was found beside the data file, so removed entries could not be checked at this start. Ospeli keeps one from now.

For a practice drill, start it on another port so it cannot be mixed up with the live one: add `--port 8788`.

### 7. Check the audit trail at the Ospeli window
Type `audit check` and the mark, for example:

    audit check 412 3fa9-c01d-77be-0a1b-22cd

You should see: `The same. Entries 1 to 412 are the ones that were there when this mark was taken.`

### 8. Check the data a person would check
Open Ospeli on the laptop's browser (the address on the start screen, then `/app/`) and look at a few things you know: the sites and rooms, a recent walk or job. The newest event time printed in step 4 shows how recent the copy is.

### 9. Finish
- **Real restore:** tell the site lead it is done, and the time of the newest event (what was lost after it). Reconnect any phones that were added after the copy was made. Make a new `locked backup` once things are running again.
- **Practice drill:** stop the practice Ospeli (Ctrl and C), then **delete the practice folder** (`drill-restore`). It holds the site's data unlocked. Fill in a row of the table below.

---

## How to check it worked (in one place)

1. Step 4 said `Restored.` and gave the number of events and the newest event.
2. The mark in step 4 matches the copy's label (step 5).
3. `audit check` with that mark said `The same.` (step 7).
4. A person recognised the data in the app (step 8).

All four, or it did not work.

## If a step fails

The restore never writes half a restore: when it refuses, the folder is left as it was.

| You see | What it means | What to do |
|---|---|---|
| `Wrong passphrase. The copy itself is whole. Nothing was written.` | The passphrase typed is not this copy's. | Check the recovery sheet; check the keyboard layout and Caps Lock; try again. If the passphrase is lost, this copy cannot be opened: use another copy. |
| `This copy is damaged ... Nothing was written.` | The file changed since Ospeli wrote it, or part of it is missing. | Use another copy (an older one). Tell the site lead. |
| `... is not a copy made by Ospeli ...` | The wrong file was chosen. | Find the right file. An app export (from the Data page) is not a server copy. |
| `... already holds files ... Nothing was changed.` | The folder is not empty. | For practice, give a new folder name. For a real restore, the site lead decides, then add `--replace`. |
| `Ospeli is running on ... Nothing was changed.` | Ospeli was not turned off. | Step 1, then try again. |
| `The audit trail in this copy did not pass its self-check ...` | The copy's trail was changed or damaged. | Do not use it. Try another copy; tell the site lead. |
| `This copy was made before the site was set up ...` | A copy of a half-set-up site. | Use another copy. |
| `There is no file ...` | The copy's name or place is mistyped. | Check the name and the USB stick's letter. |
| `Ospeli needs Node.js 22.13 or newer.` | Node.js is missing or old on this laptop. | Install the current "LTS" version from nodejs.org. |
| Step 5 or 7 says not the same | The restored trail is not the one saved with that mark. | Stop. Do not use the data. Tell the site lead. |
| Anything else | | Stop. Leave the folders as they are. Write down exactly what the screen says and contact the Ospeli contact. |

## How to go back

After a real restore with `--replace`, the data from before is in the folder beside it, `tools/ospeli-server/data.before-restore-` and a date and time. To go back to it:

1. Turn Ospeli off (Ctrl and C).
2. Rename `tools/ospeli-server/data` to `tools/ospeli-server/data.restored-not-used`.
3. Rename the `data.before-restore-...` folder to `tools/ospeli-server/data`.
4. Start Ospeli: `node tools/ospeli-server/server.mjs`.

Keep the set-aside folder until the site lead agrees it is no longer needed; it is not locked, so keep the laptop locked away. A practice drill changes nothing to go back from: delete the practice folder.

## How often to practise

Example setting, not a standard: practise once every three months, and whenever the person who looks after the laptop or the passphrase holder changes. Practise into a new folder (step 4, "Practice"), with the real copy from the USB stick and the real passphrase holder, so the drill also proves the copy opens and the passphrase is known.

---

## Recorded restore time

**Be careful with these numbers.** The rows below were measured on a **cloud build machine with the synthetic Example Polyclinic data** (made up, 30 days), by `node scripts/restore-drill.mjs`. They are **not** from the clinic's laptop and say nothing certain about it. Steps 1 to 4 are the machine's work only; a person reading, typing the passphrase and comparing the mark takes longer, and that is not in these numbers.

The drill's steps: 1 make a locked copy (`locked backup`, including its read-back check); 2 restore into an empty folder (open, check, write); 3 check the restored data (event count and last event, audit self-check, mark); 4 start a server on it and run `audit check`.

| Date (UTC) | Machine | Data size | 1 Copy | 2 Restore | 3 Check | 4 Start and audit check | Total |
|---|---|---|---|---|---|---|---|
| 6 Dec 2026, 01:00 | Cloud build machine, Linux x64, 2 CPUs (Xeon 2.30 GHz), 8 GB, Node 22.23.5. **Not the site laptop.** | Synthetic: 5,748 events, 2 audit entries; data file 1.63 MB, locked copy 1.54 MB | 0.60 s | 0.32 s | 0.04 s | 0.02 s | 0.98 s |
| 6 Dec 2026, 01:00 | Same machine, second run | Same | 0.66 s | 0.30 s | 0.02 s | 0.01 s | 1.00 s |
| 6 Dec 2026, 01:00 | Same machine, third run | Same | 0.63 s | 0.31 s | 0.02 s | 0.01 s | 0.97 s |
| **First drill on the site laptop: ____ (to be filled in by the site)** | | | | | | | |

For the site's own drill, write the time from step 1 to the end of step 8 by the clock, as well as what the screens show, and the size of the copy file. A real site's data grows over months, so the time will too.

## Where this comes from

- The restore command and its checks: `tools/ospeli-server/restore.mjs`; its section in `tools/ospeli-server/README.md` ("Put a copy back").
- Making copies, locked copies, recovery sheets and marks: `tools/ospeli-server/README.md` ("Turn Ospeli off", "A copy that needs a passphrase", "The trail mark").
- The test that restores the sample backup and tries each refusal: `tests/unit/server-restore-drill-p16.test.mjs`.
- The timings: `scripts/restore-drill.mjs`.
