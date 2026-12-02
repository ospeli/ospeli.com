# Patient feedback module notes

Written from the Expert panel list of 29 Nov 2026 (ospeli/ospeli#208 item 4). The panel looked up the paper below on 29 Nov 2026 from its PubMed abstract (ospeli/ospeli#223 item 9): abstract read, not the full paper.

## The eight themes and a published taxonomy

Ospeli's themes are an example list, set locally. They describe a service or a process, never a person:

- Waiting
- Information and communication
- Environment and cleanliness
- Access and booking
- Food and drink
- Billing and paperwork
- Staff attitude (the service as a whole, never a person)
- Other

A quality lead who uses a published taxonomy can map these themes to it by hand. One such taxonomy is the Healthcare Complaints Analysis Tool (Gillespie 2016, BMJ Quality and Safety, doi:10.1136/bmjqs-2015-004596). From its abstract, it has seven problem categories (quality, safety, environment, institutional processes, listening, communication, and respect and patient rights) and it adds a severity for each problem.

Ospeli's list is not that tool and is no match for it:

- It is shorter, and its words are Ospeli's own.
- It leaves quality and safety out on purpose. Ospeli does not judge clinical care, so it has no clinical theme. A complaint or concern about clinical care is filed under another theme or "Other" and marked as passed to clinical review. Ospeli tells no one: the site passes it on its own way.
- It records no severity.

So any mapping from Ospeli's themes to the tool's categories is the site's own, made by a person, and is not a claim that the two match.

## How much is about clinical care

Because there is no clinical theme, the themes board and `ospeli_experience_themes_get` give one count: of the complaints and concerns received in the period, how many were marked as passed to clinical review, now or earlier (`clinicalMarked`). It is a count only. It is not split by theme or service, and it names no record. It is worked out from the stored events; nothing new is stored.
