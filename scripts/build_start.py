"""Build "Start today" (web/start/), its print sheets (web/start/sheets/) and the page for a wrong address (web/404.html).

Third round of reviews, 28 Dec 2026: the lowest score was "useful to me". These pages give the person who runs a
clinic something to do the same day: a practice visit, a message that asks for approval, and sheets to print.
Words only, no new function. Every button named here is in the app: tests/unit/start-page.test.mjs reads the app's
own source for each one. Header, footer and head come from build_areas.py. Run:  python3 scripts/build_start.py
"""
import pathlib, sys
from urllib.parse import quote

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_areas as b  # noqa: E402

ROOT = b.ROOT
MAIL = "hello@ospeli.com"

# The message is written once: the page shows it and the link opens it as an email.
ASK_SUBJECT = "Approval to time some clinic visits"
ASK = [
    "Dear [name],",
    "I would like to follow 8 to 10 patient visits in [clinic] between [date] and [date], and time each step, to find where patients wait longest. After we change one thing, I would follow 5 more to see if it helped. You would get one page: the longest wait, what patients were waiting for, and one change to try.",
    ["One member of staff follows one patient at a time, and only if the patient agrees. The patient or any staff member can stop it.",
     "Up to 15 visits, about [1½] hours each: one person, [name or role], about [22] hours in all. [Who] covers their usual work.",
     "We write down the step, the job role and the times. No names, no record numbers and nothing about anyone’s health.",
     "It times the visit, not the staff. It will not be used for appraisal, pay or cutting staff.",
     "The times stay on [a clinic phone and one saved copy, or a paper folder], kept at the clinic, and are deleted by [date].",
     "We would use a paper sheet, or Ospeli, an app that is free to try, still in development and not yet used at a real site."],
    "Please reply to say if you agree, and what you would like changed. I will not start before that.",
    "[Your name and job]",
]
PILOT_SUBJECT = "Asking about a pilot"
PILOT = ["Type of site:", "The clinic we would start with:", "Patients on a busy day:", "Where we think the longest wait is:", "Who would approve it:"]


def mailto(to, subject, lines):
    text = "\n\n".join("\n".join(f"- {x}" for x in p) if isinstance(p, list) else p for p in lines)
    return f"mailto:{to}?subject={quote(subject)}&amp;body={quote(text.replace(chr(10), chr(13) + chr(10)))}"


def message(lines):
    return "".join("<ul>" + "".join(f"<li>{b.e(x)}</li>" for x in p) + "</ul>" if isinstance(p, list) else f"<p>{b.e(p)}</p>" for p in lines)


WAITS = [
    ("The front desk", "Do many people arrive at the same time?", "Give each patient their own time, not one time for everyone."),
    ("The nurse", "Is a form being filled in first?", "Send the form out, or fill it in, before the visit."),
    ("The doctor", "Is the doctor waiting for notes, a result or a free room?", "Check the notes, results and rooms the day before."),
    ("Leaving", "Is there a second queue to book the next visit?", "Book it in the room, before the patient gets up."),
]

START = f"""<div class="page-top"><h1>Start today</h1>
<p class="lead">For the person who runs the clinic. In under an hour, with no real patients and no sign-up, you can time a practice visit, ask for approval, and print what your team needs. Timing real visits comes later: ten take one person about 15 hours, if a visit lasts an hour and a half.</p>
<p class="near"><a href="#practise">1. Practise</a><a href="#approval">2. Ask for approval</a><a href="#team">3. Tell the team</a><a href="#after">4. Once approved</a></p></div>

<section class="do" id="practise" aria-labelledby="practise-h"><h2 id="practise-h">1. Practise with a colleague</h2>
<p class="time">About 20 minutes, before or after clinic</p>
<ol class="how">
<li>Ask a colleague to play the patient. Use the real route: door, front desk, nurse’s room, doctor’s room, out. Stand still for a minute or two wherever a patient would wait.</li>
<li>Open the timer on your phone with the button below (reading this on a computer? On the phone, go to <span class="nw">ospeli.com/start</span>) and tap <b>Start the walk</b>. The app calls a visit you follow “a walk”.</li>
<li>Tap <b>Patient arrived</b>. Then tap the big button each time a step starts and each time it is done. To skip a step, tap the next one in the list.</li>
<li>When your colleague leaves, tap <b>Left</b>, then <b>Finish walk</b>, then <b>Yes, all correct</b>. The longest wait is at the top. Stop there, and come back to this page for step 2.</li>
</ol>
<p class="go"><a class="btn" href="../app/#/process/walk">Open the timer</a></p>
<p class="meta">The practice visit stays on that phone, with the made-up example. To keep nothing at all, first tap <b>Not now</b>, then <b>Me</b>, then <b>Start practice</b>, and tap <b>Walk</b>.</p></section>

<section class="do" id="approval" aria-labelledby="approval-h"><h2 id="approval-h">2. Ask for approval</h2>
<p class="time">About 10 minutes</p>
<p><b>If you own the clinic,</b> fill this in and keep it as your own record. Otherwise a real patient’s visit needs your organisation’s approval in writing: change the message and send it.</p>
<ul class="before"><li><b>More than one service?</b> Start with one: the one that gets the most complaints about waiting.</li><li><b>Hours:</b> 10 visits, then 5 more after a change, times how long a usual visit lasts.</li><li><b>Whose phone?</b> Best is one that belongs to the clinic and stays there.</li></ul>
<blockquote class="msg"><p><b>Subject:</b> {b.e(ASK_SUBJECT)}</p>{message(ASK)}</blockquote>
<p class="go"><a class="act" href="{mailto("", ASK_SUBJECT, ASK)}">Open it as an email</a></p>
<p class="meta">Your own rules on privacy and consent come first. This is a starting point, not legal advice. For IT questions, send <a href="../privacy/#it">the table for data protection and IT</a>.</p></section>

<section class="do" id="team" aria-labelledby="team-h"><h2 id="team-h">3. Tell the team</h2>
<p class="time">About 10 minutes</p>
<p>Four pages to print and talk through. Leave them on the table until approval comes.</p>
<ul class="links four">
<li><a href="sheets/#staff">Staff notice</a></li>
<li><a href="sheets/#patient">What to say to a patient</a></li>
<li><a href="sheets/#room">Notice for the waiting room</a></li>
<li><a href="sheets/#paper">Timing sheet on paper</a></li>
</ul>
<p class="meta">The timing sheet works with a watch and a pen. You do not need the app to find your longest wait.</p></section>

<section class="do" id="after" aria-labelledby="after-h"><h2 id="after-h">4. Once it is approved</h2>
<p class="time">Over the next two or three weeks</p>
<ol class="how">
<li><a href="../app/#/welcome/own">Set up the phone with your clinic’s name and hours</a>. Do this before the first real visit: it replaces what is on that phone.</li>
<li>Follow 8 to 10 visits, at different times of day. Before each one, ask the patient. After each one, tap <b>Walk the next patient</b> so they join the same map.</li>
<li><b>At the end of each day, save a copy.</b> A phone that runs short of space may clear what it saved. Tap <b>Me</b>, then <b>Data and audit</b>, then <b>Save weekly file</b>. That one file holds every finished visit on the phone, and another phone with Ospeli can add it. Keep it where your approval says.</li>
<li>Show the team the longest wait, and ask what the patients were waiting for.</li>
<li>Change one small thing. Tap <b>Mark a change</b>, then follow 5 more visits and compare.</li>
</ol>
<p><b>Asked for progress after a month?</b> You can say how many visits you timed, where the longest wait was and what you are trying. Whether it helped is only known after the 5 visits that follow the change.</p></section>

<section aria-labelledby="ideas-h" id="ideas"><h2 id="ideas-h">When you know the longest wait</h2>
<p class="lead">Ideas to talk over with the team, not rules. You know your clinic. Never change care just to shorten a wait.</p>
<div class="facts ideas"><table><thead><tr><th scope="col">The wait is before</th><th scope="col">Ask</th><th scope="col">One small thing to try</th></tr></thead><tbody>
{"".join(f'<tr><th scope="row">{b.e(x)}</th><td data-l="Ask">{b.e(y)}</td><td data-l="Try">{b.e(z)}</td></tr>' for x, y, z in WAITS)}
</tbody></table></div></section>

<section class="prose" aria-labelledby="pilot-h" id="pilot"><h2 id="pilot-h">Ask about a pilot</h2>
<p>Write to <a href="mailto:{MAIL}">{MAIL}</a> with your type of site, the clinic you would start with, how many patients you see on a busy day, where you think the longest wait is, and who would approve it. Leave out anything about a patient. No price or start date is set, and writing commits you to nothing.</p>
<p><a class="act" href="{mailto(MAIL, PILOT_SUBJECT, PILOT)}">Open an email with those questions</a></p>
<p class="meta">Today Ospeli runs on one phone at a time, with no sign-in and no link to your records system. No real site has used it yet. <a href="../privacy/#it">All limits today</a></p></section>"""

BLANK = '<span class="fill" role="img" aria-label="blank to fill in"></span>'
ROWS = [("Arrived", None), ("Checked in at reception", "Front desk"), ("Seen by a nurse", "Nurse"), ("Seen by a doctor", "Doctor"), ("", ""), ("", ""), ("", ""), ("Next visit booked", "Front desk"), ("Left", None)]
OFF = '<td class="off">–</td>'
SHEETS = f"""<div class="page-top noprint"><a class="crumb" href="../">Start today</a>
<h1>Sheets to print</h1>
<p class="lead">Four pages, for A4 or Letter paper. Fill in the blanks by hand. Your own rules on privacy and consent come first, so change anything that does not fit.</p>
<p class="go"><button class="btn" type="button" onclick="print()">Print all four</button></p>
<p class="meta">To print one page, choose its page number in the print window. No printer? Share this page’s link with someone who has one.</p></div>

<section class="sheet" id="staff" aria-labelledby="staff-h"><p class="pg">Page 1: staff notice</p><h2 id="staff-h">We are timing visits, not people</h2>
<p>From {BLANK} to {BLANK} we will follow some patient visits in {BLANK} and time each step. We want to find where patients wait longest, so we can fix it.</p>
<h3>What is written down</h3>
<ul><li>Each step, such as “Seen by a nurse”, and when it starts and ends</li><li>The job role at that step, never your name</li><li>No patient names, no record numbers, nothing about anyone’s health</li></ul>
<h3>What it is not</h3>
<ul><li>It is not used for appraisal, discipline, pay or cutting staff.</li><li>There are no photos, no sound and no video.</li></ul>
<h3>In a small team, a role can point to one person</h3>
<p>We know that. Results are about what the patient was waiting for, never about who. We talk about them together before we share them.</p>
<h3>You can say no</h3>
<p>You can ask not to be followed, or ask us to stop, at any time. Nobody will hold it against you. If you are worried, speak to {BLANK}.</p>
<p>The times stay {BLANK} and are deleted by {BLANK}.</p></section>

<section class="sheet" id="patient" aria-labelledby="patient-h"><p class="pg">Page 2: what to say to a patient</p><h2 id="patient-h">What to say to a patient</h2>
<blockquote><p>“Hello. I work here as {BLANK}. Today we are timing how a visit goes, so we can cut the waiting. May I follow your visit and note the time at each step?</p>
<p>I time the steps, not you. I will not write down your name or anything about your health.</p>
<p>If you would rather not, that is fine. Your care stays exactly the same. You can tell me to stop at any time, and I will step out for anything private.”</p></blockquote>
<ul><li>Follow the visit only if the answer is a clear yes.</li><li>If someone cannot agree for themselves, ask the person who speaks for them, or choose another visit.</li><li>If the patient looks unwell, stop and tell the person in charge.</li><li>You give no care and no advice while you are timing.</li></ul>
</section>

<section class="sheet poster" id="room" aria-labelledby="room-h"><p class="pg">Page 3: notice for the waiting room</p><h2 id="room-h">We are working to cut your wait</h2>
<p>This month a member of our team may follow some visits and note the time at each step.</p>
<p>We write down no names and nothing about your health.</p>
<p><b>We always ask you first. Saying no changes nothing about your care.</b></p>
<p>Questions? Ask at the front desk.</p></section>

<section class="sheet" id="paper" aria-labelledby="paper-h"><p class="pg">Page 4: timing sheet</p><h2 id="paper-h">Timing sheet: one visit</h2>
<p>Date {BLANK} Clinic {BLANK} Visit number {BLANK}</p>
<p>One patient, one sheet, after they have said yes. Write the clock time, such as 9:05. No names and no record numbers.</p>
<p class="swipe">On a phone, swipe the table sideways to see every column.</p>
<div class="wide-table" role="region" aria-label="Timing sheet table" tabindex="0"><table class="paper"><thead><tr><th scope="col">Step</th><th scope="col">Role</th><th scope="col">Started</th><th scope="col">Ended</th><th scope="col">Waited before it, in minutes</th><th scope="col">What was it waiting for?</th></tr></thead><tbody>
{"".join(f'<tr><th scope="row">{r or "<span class=vh>Your own step</span>"}</th>{OFF if role is None else f"<td>{role}</td>"}<td></td>{OFF if role is None else "<td></td>"}{OFF if r == "Arrived" else "<td></td>"}{OFF if r == "Arrived" else "<td></td>"}</tr>' for r, role in ROWS)}
</tbody></table></div>
<p><b>To work out a wait:</b> take the time a step started and subtract the time the step before it ended. Reception ended 9:08, the nurse started 9:28: the wait was 20 minutes.</p>
<p>Start to finish {BLANK} minutes. Longest wait {BLANK} minutes, before {BLANK}</p>
<p>One visit is one example. Follow 8 to 10, at different times of day, before you rely on it.</p></section>"""

LOST = """<div class="page-top"><h1>This page is not here</h1>
<p class="lead">The address may be old or have a letter wrong. Nothing on your phone has changed. Try one of these.</p></div>
<section aria-label="Where to go"><ul class="links">
<li><a href="/">Home</a></li>
<li><a href="/app/#/process/map-002">See an example</a></li>
<li><a href="/start/">Start today</a></li>
<li><a href="/areas/">All modules</a></li>
<li><a href="/privacy/">Data and privacy</a></li>
<li><a href="/app/">Open the app</a></li>
</ul></section>"""


def on(html, up):
    """Mark "Start today", not Modules, as this page's place in the header."""
    html = html.replace(f'href="{up}areas/" aria-current="page"', f'href="{up}areas/"').replace(f'href="{up}areas/" aria-current="true"', f'href="{up}areas/"')
    return html.replace(f'href="{up}start/"', f'href="{up}start/" aria-current="{"page" if up == "../" else "true"}"', 1) if up != "/" else html


def main():
    out = {
        "start/index.html": b.page("Start today: time a practice visit in your clinic · Ospeli", "For the person who runs a clinic: time a practice visit, ask for approval with a ready message, and print the sheets your team needs. Free, no sign-up.", "start/", "../", START, " start"),
        "start/sheets/index.html": b.page("Sheets to print: staff notice, words for patients, timing sheet · Ospeli", "Three pages to print before you time a clinic visit: a notice for staff, what to say to a patient, and a timing sheet that works with a watch and a pen.", "start/sheets/", "../../", SHEETS, " sheets"),
        "404.html": b.page("Page not found · Ospeli", "This address is not on ospeli.com.", "", "/", LOST).replace('<link rel="canonical" href="https://ospeli.com/">', '<meta name="robots" content="noindex">'),
    }
    for p, up in (("start/index.html", "../"), ("start/sheets/index.html", "../../"), ("404.html", "/")):
        out[p] = on(out[p], up)
    for p, html in out.items():
        (ROOT / p).parent.mkdir(parents=True, exist_ok=True)
        (ROOT / p).write_text(html, encoding="utf-8")
    print(f"built {', '.join(out)}")


if __name__ == "__main__":
    main()
