# Cleaning and transport module notes

**To be checked by a person before publishing.** Written from the Expert panel list of 29 Nov 2026 (ospeli/ospeli#210 item 8). The FHIR pages were not opened when this was written; a person checks each line against the FHIR specification before it is published. These notes stay outside `web/` until a person has checked them, so they do not go out with the site (ospeli/ospeli#207, security run of 30 Nov).

## Mapping to FHIR (planned, not built)

FHIR export is planned, not built. When it is built, a cleaning or transport job is meant to map to FHIR `Task`, as the shared task object already does in the evidence register (`docs/EVIDENCE.md` in the private repository, "Tasks (shared object)").

| Ospeli record | Stored events | FHIR | Status |
|---|---|---|---|
| A transport job (patient move, specimen or item run, equipment move) | `task.requested`, `task.started` ("On my way"), `task.completed` ("Delivered"), `task.released` (handed back), `task.prioritised`, `task.cancelled` | `Task` (status, priority, location; the role in `Task.owner` only as a role, never a person) | not yet mapped |
| A room or area clean | the same `task.*` events | `Task` | not yet mapped |
| A bed clean (read from the bed's own events) | `bed.vacated`, `bed.clean-started`, `bed.clean-stopped`, `bed.cleaned` | `Task`, with the bed as `Task.focus` or `Task.location` (to check which) | not yet mapped |
| A cleaning audit by eye | `support.audit-recorded` | **none.** No good fit was found and none is forced. | no mapping planned |

Checks for the person:
- whether a bed clean that is read from the bed's events, not asked for as a job, should be exported as a `Task` at all;
- which `Task.status` values match "handed back" and "stopped";
- that no exported field can name a person: Ospeli records a role, never a name.

## Why the audit has no mapping

A cleaning audit in Ospeli is a check by eye: items passed out of items checked. It does not show that a surface is free of germs, and the app says so. Forcing it into a clinical or observation resource would make it look like more than it is. If a site needs to send audits elsewhere, it is a plain export of the counts, not a FHIR resource.
