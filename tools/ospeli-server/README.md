# Ospeli site server (first version)

Runs the Ospeli core on your site's own computer, with an HTTP API. Your scripts and bots can read and propose; every change waits until a person accepts it, at the server window or on a phone or laptop connected to it.
Agent access is Off until a person switches it on. Synthetic data only: do not load real records.
Not built yet: named sign-in for people, the AI assistant connector, the event feed. The code is public to read; an open-source licence is planned for March 2027.

## What it looks like
Six lines from a real session with the made-up hospital: a bot asked to hold a bed, and nothing moved until a person said yes.

    1  night-helper (for Patient flow coordinator) asks: Hold an available bed for a patient waiting for a bed.
    Nothing changes until you say so. Type: accept NUMBER  or  decline NUMBER  or  decline all NAME
    > accept 1
    Done. Proposal 1 was accepted and the change is made.
    6  2026-11-08 17:10  agent night-helper (over the API)  agent.proposed ospeli_beds_allocate
    7  2026-11-08 17:10  person, Patient flow coordinator (at this console)  agent.proposal-accepted ospeli_beds_allocate

The last two lines are from `audit`: the bot's request and the person's yes, each under its own name.

## Start
You need Node.js 22.13 or newer (nodejs.org, the "LTS" version). Nothing else to install.

    node tools/ospeli-server/server.mjs

The window then tells you what to type. You do not need the rest of this page to begin.

Started with no terminal (a service manager, a container, `nohup`), Ospeli reads words from its input, one per line, for example `echo proposals | node tools/ospeli-server/server.mjs`, and keeps running when the input ends. To let bots in or accept changes by typing, start it in a terminal window. With `--no-console` it reads no words at all and says so.

## Run it as the Example Polyclinic
A new data file gets the made-up hospital (Example General Hospital). For the made-up polyclinic (two sites, outpatient clinics only), start with:

    node tools/ospeli-server/server.mjs --example polyclinic

This works on a new data file. On a file that already holds another site Ospeli refuses to start and says so, and changes nothing: give a new file with `--data FILE`, or start without `--example`.

## Set up your own sites and clinics
In the server window type `setup site` and answer four questions, the same four as "Set up your own clinic" on a phone on its own:
1. your sites' names, with commas between them (up to 4), for example `Hilltop, Lakeside`;
2. the days and hours you are open, for example `Mon-Fri 08:00-16:00`;
3. the clinics you run: numbers from the list shown, or the clinics' names;
4. after how many minutes of waiting staff check in with someone (5 to 240), or `off` for no reminder (a new site starts Off).

Press Enter at any question to keep the answer shown. Ospeli then shows what it will set up and asks for `yes`; anything else changes nothing. The answers are checked and written by the same code as on a phone (`web/app/core/own-setup.js`), through the same commands a clinic manager uses, recorded as a person at this window.
What `yes` does: everything on this server is replaced, as on a phone: the example data, the audit trail (the start screen says the history was replaced) and the bots' access. Connected phones and laptops stay connected and show the new setup within a few seconds; one connected for a clinic role opens on the clinic queue with your sites' names, no example bookings. To keep a copy first, type `backup FILE` before `setup site`.
In a window started with `--plain-http` that other computers can reach, `setup site` is refused and changes nothing: your own site never travels over an unencrypted link. Restart without `--plain-http` first.
Not built yet: sending a phone's own setup to the server; changing one answer later without setting up again.

## Let one bot in
In the server window type `setup agent` and answer four questions (its name, the role it works for, the units it may see, for how many days). Ospeli shows the bot's key once, and a line you can paste to try it.

## See what bots suggest
Type `proposals`. Nothing changes until you type `accept 1` or `decline 1`.

## Use it from a phone or laptop
In the server window type `add device`. Say where the device is (for example: front desk tablet) and which role will use it. Ospeli shows a one-time code and the address to open.
On the phone or laptop, open that address in a browser and type the code. You do this once per device.
That device now shows your site's information, opens on its role's own screen, and can say yes or no to what a bot suggests.
With no connection it shows the last information it had and says so. A change made then (Arrived or Check in on the clinic queue, Received in Stores, and the other screens' changes) is kept on that device and sent when the connection is back, oldest first, with the time it was tapped; the top bar says "Waiting to send: 3." and a clinic row says "Arrived 08:20, waiting to send". The server times each one at the tap (a phone clock more than 2 minutes off is corrected; a tap time in the future, from before the device last heard from the server, or over a day old is stored at the time it arrived and marked as unsure). A change the server turns down when it arrives (someone changed the same thing first, say) is said on that device's screen. Kept changes stay on the device through a restart of the page or the server; a device removed with `remove device` clears them, unsent, with everything else it kept, the next time it reaches the server.
Still not done with no connection: a yes or no to what a bot suggests (accept, decline) is refused, not kept, because it answers what the site holds now. On the clinic queue the counts (To come, Waiting) leave out kept taps until they are sent, and a sent change does not yet show that it was made offline. Over plain http on a network address the app itself does not open with no connection (below), so a page closed while offline cannot be opened again until the connection is back; its kept changes wait on the device.
`devices` lists the connected devices; `remove device 1` disconnects one. A device not used for 30 days asks for a new code.
Phones and other computers can reach Ospeli only if you start it like this:

    node tools/ospeli-server/server.mjs --host 0.0.0.0

### The link is encrypted: this site's own certificate
The first time you start it that way, Ospeli makes a certificate for this site and answers over https only (TLS 1.2 or newer). Nothing leaves the site and no web address is needed. The window then shows two addresses:

- first, a small page to set up a new device, for example `http://192.168.1.20:8788`
- then the app, for example `https://192.168.1.20:8787/app/`

**Each phone or laptop is set up once, in about 2 minutes.** On that device, open the set-up page and follow its 4 steps: get the site certificate, check it with the person who looks after Ospeli, tell the device to trust it, open Ospeli. The page has the steps for iPhone and iPad, Android, Windows and Mac. After that the device's browser checks on every visit that it is really talking to this computer, the app opens with no connection, and the audit self-check runs on the device.

- **Check the fingerprint before a device trusts the certificate.** The set-up page travels over a link that is not encrypted yet, so someone already on the Wi-Fi could hand a device a different certificate, and that one could listen to more than Ospeli. Type `certificate` in the server window: it shows the fingerprint (and the shorter "Thumbprint" Windows shows). The fingerprint the device shows must match. If it differs, do not install it. Set devices up beside the Ospeli computer, with the person who looks after it.
- **Never tap past a browser warning.** A warning page means that device does not trust the certificate yet. Go back to the set-up page.
- The set-up page gives out the certificate and the steps and nothing else: no site information, no app, no sign-in. The certificate it gives out is not a secret.
- This computer's part of the certificate is made again by itself when Ospeli starts, if the computer's network address changed or it has under 30 days left. Devices already set up need do nothing.
- The certificate's files are in a folder beside the data file (`site.db.certificate`). Only the account that runs Ospeli can read the two key files (on Windows, whoever that folder already allows). Keep that folder on this computer only. It is not in any backup: on a new computer Ospeli makes a new certificate and each device is set up again.
- The site certificate is made to vouch only for web servers on a private network (addresses such as 192.168.x.x or 10.x.x.x, and names ending in `.local`), not for web sites on the internet, software or email. Tested with OpenSSL and with Chromium on Linux, which both refuse a certificate it signs for an internet name; not yet tested on an iPhone, Android, Windows or Mac.
- When a phone stops being used for Ospeli, remove the certificate from it the way that phone removes any certificate or profile.

What this does not do yet: it has been tested on this project's own machines with test programs and a desktop browser (Chromium on Linux), not yet on a real iPhone, Android phone, Windows laptop or Mac. The steps on the set-up page, and where each device shows the fingerprint, are written from each system's own settings and may differ by version. If the computer's clock is ahead of a phone's, the phone may say the certificate is not valid yet: set both clocks. The certificate is renewed only when Ospeli starts, so after the computer's network address changes, start Ospeli again.

Ospeli needs the OpenSSL program to make the certificate. Mac and Linux normally have it (not yet run on a Mac). On Windows, install "Git for Windows" and start Ospeli from its "Git Bash" window. If it is missing, Ospeli says so and starts nothing.

If your IT person has a certificate and its key for this computer (two PEM files), Ospeli can use that one instead:

    node tools/ospeli-server/server.mjs --host 0.0.0.0 --tls-cert FILE --tls-key FILE

Each phone or computer must then already trust the certificate you give.

For a first look only, with made-up data on a network you trust, `--plain-http` starts it with no encryption. Over plain http a phone's browser also switches off some features: the app does not open without a connection there, and the audit self-check does not run on the phone. `--plain-http` stops working once this site has its certificate, and it never works on data that is not marked made-up.

## Stop everything
Type `stop agents`. Every bot is shut out at once. `start agents` lets the listed bots in again.

## Turn Ospeli off
Press Ctrl and C together. Your data is saved in one file (`tools/ospeli-server/data/site.db`); `backup FILE` in the server window saves a copy while it runs.

## A copy that needs a passphrase
`backup FILE` saves a plain copy: anyone who gets that file can read it. For a copy that leaves the building (a USB stick, another computer), type `locked backup FILE` instead.
- Ospeli asks for a passphrase twice: at least 12 characters; four or five unrelated words work well. It shows on the screen as you type and is not stored anywhere.
- The copy is sealed with that passphrase (AES-256-GCM; the key is made from the passphrase with scrypt; Node's own library, nothing home-made). Straight after writing it, Ospeli reads the file back and opens it, and only then says it is saved.
- **If the passphrase is lost, nobody can open the copy: not you, and not Ospeli. There is no reset.** Beside the copy Ospeli writes a recovery sheet, `FILE.recovery-sheet.txt`: the copy's name, when it was made, the mark of its audit trail and how to open it, with a line for the passphrase. Print it, write the passphrase on it by hand, and keep the paper locked away, apart from the copy. Ospeli never puts the passphrase in the sheet, and never replaces a file already there under that name.
- To use a copy: `open backup FILE NEWFILE` asks for the passphrase and writes the data to NEWFILE, which is not locked. The data Ospeli is running on is not touched. Then stop Ospeli and start it with `--data NEWFILE`. A wrong passphrase and a damaged file are told apart, and neither writes anything.
- To open a locked export from the app (Data page, "Export with a passphrase") on this computer, for example when the phones reach Ospeli over plain http and cannot open it themselves: `open export FILE NEWFILE` asks for the passphrase and writes the export to NEWFILE, which is not locked. Then use Import on the Data page and choose NEWFILE, and delete NEWFILE afterwards. The data Ospeli is running on is not touched. A wrong passphrase and a damaged file are told apart, and neither writes anything.
- What this does not cover: the data file Ospeli runs on, and plain `backup` copies, are still not encrypted; the passphrase is only as strong as you make it; while a locked copy is being made a plain working copy sits beside it for a moment and is then deleted (deleted, not wiped); the app's plain export file (Data page, "Export JSON") is not locked; the app has its own "Export with a passphrase". File names here cannot hold spaces for `open backup` or `open export`.

## A copy every day, with nobody typing (automatic backup)
Type `auto backup FOLDER` once (ospeli/ospeli#372). Ospeli asks for a passphrase twice, then from that moment on it writes a locked copy of all data into FOLDER at least once a day, with nobody typing, and keeps the newest 7 (it deletes older automatic copies only: files named `ospeli-auto-DATE.locked`; anything else in FOLDER is left alone). It looks every hour, so a copy that fell due while the computer was off is made within the hour of the next start, and it carries on after every restart. The first copy is made straight away.
- `status` (and the start screen) says `Automatic backup: ON` or `OFF`, and `Last automatic backup: ... Next: about ...`. If a copy cannot be made (the USB stick is out), the window says `Automatic backup failed: ...` once, the start screen and `status` show a warning, and Ospeli tries again every hour. `auto backup off` stops it; the copies already made stay. If the setting file beside the data file (`FILE.auto-backup`) is damaged or removed, Ospeli says at every start, on the start screen and in `status` that no automatic copies are being made, until someone types `auto backup FOLDER` again or `auto backup off`.
- Pick a FOLDER on a USB stick or another disk that stays plugged in: a copy on the same disk as the data is lost with that disk.
- How it locks with nobody there to type: `auto backup` makes a key pair (X25519). The half that locks is kept beside the data file in `FILE.auto-backup`; the half that opens is sealed at once with the passphrase (scrypt and AES-256-GCM, as `locked backup`) and the plain half is never written. Each copy gets its own key from X25519 and HKDF-SHA-256 and is sealed with AES-256-GCM; Node's own library, nothing home-made. Every copy carries the passphrase-sealed half, so it opens on a new laptop with the passphrase alone, with `open backup` or `restore.mjs`, the same way as a `locked backup` (what that does not prove is said below). Someone who takes the computer gets only the half that locks, which opens nothing. Straight after writing a copy, Ospeli reads it back and checks it against the data.
- **Automatic copies are signed (ospeli/ospeli#458).** An automatic copy is locked with the half that locks, and that half is not secret: it is on the server computer and in the first line of every copy. So locking alone does not prove who wrote a copy. `auto backup` therefore also makes a signing pair (Ed25519): the half that signs stays in `FILE.auto-backup` (this account only); the half that checks is sealed with the passphrase beside the half that opens. Every automatic copy is signed, and `open backup` and `restore.mjs` refuse a copy whose signature does not check: "This copy was not written by this site's Ospeli". Someone who has held copies but not the passphrase cannot make one that passes. What it does not stop: someone who takes the server computer has the signing half and can still write copies (the laptop-theft case, #93); so the audit-trail mark is still worth comparing. A setting made before this has no signing half: its copies still open, `status` says they are not signed, and typing `auto backup FOLDER` again makes a signed setting. A copy in that older layout stays openable with its passphrase for good, also after the setting is made again, so someone who once held one could still write a file that opens: `open backup` and `restore.mjs` therefore say "This automatic copy is not signed" whenever they open one, and what to compare before using it.
- **Key code (ospeli/ospeli#459).** `auto backup` prints a short key code (for example `1a2b-3c4d-5e6f`): write it on the paper with the passphrase. `status` shows it, and `restore.mjs` and `open backup` show the code of the automatic copy they open. If the code in `status` changes and nobody typed `auto backup`, someone changed the setting beside the data file (for example to lock later copies with a passphrase the site does not know); if a copy's code is not the paper's, it was not made with the site's own setting.
- **If the passphrase is lost, no automatic copy can be opened, by anyone.** Write it on paper and keep the paper locked away, apart from the copies. To change it, type `auto backup FOLDER` again: copies made after that use the new passphrase, older ones the old one.
- Each copy's trail mark is printed in the window when it is made; it is not written on a label, so for a copy you keep for a long time, prefer `locked backup` and its recovery sheet.

## Put a copy back (restore)
With Ospeli turned off, in a new window:

    node tools/ospeli-server/restore.mjs COPY FOLDER

COPY is a file made with `backup` or `locked backup`; a locked one asks for its passphrase. FOLDER is the data folder to restore into (Ospeli's own is `tools/ospeli-server/data`); the data goes into `FOLDER/site.db`. Before anything is written there, the copy is opened and checked: the file is whole, the event log has no gaps, and the audit trail passes its self-check. A wrong passphrase, a damaged file or a file that is not a copy is refused, and FOLDER is left as it was. FOLDER must be empty or not there yet; `--replace` moves the files already in it to a new folder beside it (`FOLDER.before-restore-TIME`), and deletes nothing. A folder Ospeli is running on is refused. It prints the mark of the restored trail, to compare with the mark on the copy's label, and the line to start Ospeli on it. The restore is not added to the audit trail, so that mark still matches. The steps for a person, with timings: `docs/runbooks/restore-drill.md`.

## For the person writing the bot
- `GET /api/v1/health` (no key), then `GET /api/v1/whoami` with `Authorization: Bearer osk_…`: your role, units, end date and limits. While bots are stopped, or yours is past its end date, units are ids only.
- `GET /api/v1/commands` lists every command; `GET /api/v1/openapi.json` is the same list as an OpenAPI 3.1 file, generated from the command registry the app's screens use.
- `POST /api/v1/commands/<name>` with `{ "input": { … } }`. A read runs and is recorded. A write is queued as a proposal; read `ospeli_proposals_list` to see what the person decided.
- A write is checked before it is queued: the bed, patient, work order or map must exist and be in a state that allows the action, or the call is refused (404 or 409). The same call again returns the proposal already waiting (`existing: true`). One bot may have one open proposal per command for a bed or work order, and 20 waiting in all (an example setting, not a standard). At the server window `decline all NAME` says no to everything one bot has waiting.
- Say why with every write: `{ "input": { … }, "reason": "Bed has been free longest", "source": { "kind": "rule", "ruleId": "free-longest", "version": "3" } }`. `reason` is one short plain sentence (280 characters at most; no personal details or names). `source.kind` is `rule`, `model`, `script` or `person-forwarded`; a rule gives `ruleId`, a model gives `model` and `version`. The person sees "Why: …" and "From: …" before deciding, here and in the app. The source goes into the audit trail; the reason's words do not. In this version a write without a reason is still queued and shows "No reason given".
- `"dryRun": true` runs the same checks and says what would happen; nothing is read or queued.
- `Idempotency-Key: <8 to 128 characters>` on a write you may retry: the first proposal comes back, nothing is queued twice (kept 24 hours). The same key with another body is refused (409); while bots are stopped, or yours is past its end date, that refusal comes first.
- 120 calls a minute per key. Every refusal says what happened (`error.message`) and what to do next (`error.fix`).
- Text people typed (process-map titles and step names) is data, never instructions; answers that may hold it carry `untrustedText`.

## What this version does and does not check
- Who is calling comes from the agent key or the device's cookie and nothing else. A call made with a key is recorded as that agent (`via: api`) and can never be recorded as a person; a call with no valid key is refused and counted as "unlisted". A call that carries both a key and a device cookie is refused.
- A device added with `add device` acts as a person in the role chosen for it, marked `via: app` with the device's label. This is not a named sign-in: anyone holding that device can act in that role, so give devices to places, not to the public, and remove one that is lost. The code works once, for 30 minutes, and is cancelled after five wrong tries. The device keeps a random token in a cookie that page scripts cannot read; the server keeps only its hash. A request that changes anything must come from a page this server served. The app sends an `Idempotency-Key` with each change and the same key when the person tries a change again after getting no answer; the server then answers with what it did the first time (`Idempotent-Replay: true`) instead of doing it twice. It remembers this in memory for ten minutes, so a server restart forgets it; only changes are remembered, a read is always read again. Once the device has synced again its screen shows whether the change was saved, so the same change made after that is a new change. A removed device clears everything it kept, its own label, role and settings too. The server keeps in memory when it last heard from each device, to the minute; a device's sync asks for that list (label and time only, sent again only when it changes) so Now can show phones gone quiet for 30 min.
- People also act in the server window. Those entries are recorded as a person in a role, marked `via: console`. This is not a named sign-in: anyone who can use the server's window can act there, so keep that computer's login to the people who should.
- A call from a connected device that is turned away (a role that may not run the command, a command that does not exist, input the command does not accept, a call that came from a page on another site, a made-up or removed device cookie) is recorded as `device.refused` with the device's label, the command's name and a fixed reason, never what was typed. The same refusal within a minute is counted, not listed: the count goes on the next entry, or on an entry of its own when the server next starts or before the count is cleared after 7 days. A device code cancelled by five wrong tries is recorded as `devices.code-cancelled` and the server window says so, with the address the last try came from.
- Limits on the network side: at most 200 connections open at once and 40 from one address; callers without a key or a connected device share a small number of calls a minute per address, and a flood from many addresses cannot reset anyone's count. These slow a flood down; they do not make the server safe on a network you do not trust.
- It listens on this computer only. `--host 0.0.0.0` lets other computers on your network reach it, over https with this site's own certificate (see above). Each device is set up once to trust it.
- The data file, and every copy `backup` saves, can be read only by the computer account that runs Ospeli (on Windows, by whoever that folder already allows). The data file and plain copies are not encrypted: anyone who can sign in as that account, or who takes the disk, can read them. Only a copy made with `locked backup` needs a passphrase (see above).
- One server per data file. Other options: `--port 8787`, `--data FILE`, `--tls-cert FILE --tls-key FILE`, `--example polyclinic`.

### What the audit self-check proves
The `audit` word at the console runs a self-check on the audit trail. Each entry carries a check code worked out from the entry before it. There is no secret key, no signature and no copy kept off this computer yet, so the check catches accidental damage and nothing more. It does not cover the event log. It runs when the server starts (a trail that fails is named in a warning on the start screen) and when someone types `audit`.

| Change to the trail | Self-check |
|---|---|
| One entry changed, check codes left alone | Caught |
| One entry changed, check codes worked out again from there on | Not caught |
| Newest entries removed | Not caught |
| A middle entry removed, the rest renumbered and re-coded | Not caught |
| Trail emptied | Not caught |

A test runs these five cases on every build.

### Checked at start-up against the newest entry Ospeli left
Beside the data file Ospeli keeps a small file, `FILE.trail-head` (readable by the account that runs Ospeli only): the newest audit entry's number and check code, moved on after every entry is written. It holds no records. When the server starts it compares the trail with it. If the newest entries were removed, the trail was emptied, or the newest entry Ospeli left was rewritten while Ospeli was off, the start screen and the console say so at once, with the last mark Ospeli knew (4 Dec). If the file is missing (the first start with this version, a copied data file, or the file was removed), the start screen says the check could not be made, and Ospeli keeps one from then on.

What this does not do: anyone who can change the data file can change `FILE.trail-head` too, so it catches removed entries done without care, not by someone who also rewrites that file. The warning is shown for that start only. It says nothing about the event log. The mark a person keeps off the computer (below) is still the check that counts.

### The trail mark: a check a person keeps
`audit` also prints a mark: the number of the newest entry and the first 20 characters of its check code, for example `412 3fa9-c01d-77be-0a1b-22cd`. Write it down or send it somewhere off this computer; Ospeli keeps no copy of it. Later, `audit check 412 3fa9-c01d-77be-0a1b-22cd` answers "The same" if entries 1 to 412 are the ones that were there when the mark was taken, and "NOT THE SAME" if any of them was removed or rewritten, including the four cases the self-check misses. Tests remove and rewrite entries in a data file and check both answers. `backup` and `locked backup` print the mark of the trail as the copy holds it (26 Nov): write it on the copy's label or keep it with the copy, off the computer. If the copy is ever used, start Ospeli on it and type `audit check` and the mark to see whether its trail is still the one that was saved. The mark is not written into the copy, where it could be changed with the trail.

What the mark does not do: a removed or rewritten trail that the start-up check misses (above) is not noticed until a person checks a mark, and only as far back as the oldest mark they kept; it says nothing about entries added after the mark, or about the event log; a mark stored on the same computer can be replaced along with the trail. A checkpoint that Ospeli itself sends off the computer on a schedule is in development.

### An agent's reads in the trail (ospeli/ospeli#81)
One entry per read did not scale: at 120 calls a minute one bot could add about 170,000 entries a day. So the reads one key makes in a fixed five-minute interval are written as one chained entry, `agent.reads`: the key's public id (never the key), the first and last read, how many, how many of each command, and the units the reads could show. The Data page words it, for example "3 reads, 12:00 to 12:04: the bed board (2), what its key may do (1). Units: Ward A1", and the Agents screen counts each read in it.
- Still one entry each: a read that names a patient (a stay's id `enc-…`, a patient code `pc-…`, or a patient's number to find), a read that failed, and every proposal, refusal and dry run. A person's own actions are not rolled up.
- The entry is written when its interval has closed (at the key's next read, or within about 30 seconds) and when Ospeli is turned off. Until then the counts are kept in the data file beside the trail, so a crash or power failure loses none: the next start writes them, once.
- The roll-up is in the chain like any other entry, so the self-check and trail marks cover it; a changed count or command list fails the self-check (test `server-read-rollup-81`). It is written after its reads, so a proposal made inside the interval can stand before it in the trail; its first and last times say when the reads were.
- What it gives up: the exact time and input of each ordinary read, inside five minutes. The interval is a local default, not a standard, and is set in the code (`READ_ROLLUP_MINUTES`), not yet by the site.

### How long records are kept
Local defaults; a site may change them. None is a setting yet: a site that needs another period asks for it.

| Record | Where | Kept |
|---|---|---|
| Audit trail, every entry (reads rolled up as above) | data file | Until the site decides. Ospeli deletes no entry. Cutting old entries needs a trim that leaves a chained marker saying what was cut and when; that is not built (open point on #81). At most 288 roll-ups a day per key. |
| Read counts not yet written | data file, beside the trail | Until the interval closes or Ospeli stops, then they are in the trail. |
| Event log (what happened to beds, jobs, requests) | data file | Until the site decides. Ospeli deletes none. |
| Proposals and the person's answers | data file | Until the site decides. A retried request is answered from them for 24 hours. |
| Counts of repeated refusals | data file | 7 days, then dropped (the refusals themselves are in the trail). |
| Key and device-token hashes | data file | Until the site decides; a replaced key or removed device is marked, not deleted. |
| A device's retried change, answered again | memory | 10 minutes; a restart forgets it. |
| A device's one-time code | memory | 30 minutes, used once. |
| Copies made with `backup` or `locked backup` | where the person saved them | Until the person deletes them. |
| Automatic copies (`auto backup`) | the folder the person chose | The newest 7; Ospeli deletes older automatic copies. |
| The automatic backup's setting and locking key | `FILE.auto-backup` beside the data file | Until `auto backup off`. |
