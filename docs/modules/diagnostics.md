# Diagnostics module notes

**To be checked by a person before publishing.** Written from the Expert panel list of 29 Nov 2026 (ospeli/ospeli#207 items 3 and 4). The FHIR pages were not opened when this was written; a person checks each line against the FHIR specification before it is published. These notes stay outside `web/` until a person has checked them, so they do not go out with the site (ospeli/ospeli#207, security run of 30 Nov).

## Who the manual taps are for

A laboratory with its own system already holds these times. The taps in this module are not meant to copy that system, so they are not double entry. They are for:

- a site with no laboratory system, where the times are recorded nowhere else; and
- a ward that cannot see the laboratory system, so it phones to ask where a specimen is.

Where a site's laboratory system holds the times, the plan is to read them from it rather than ask anyone to tap twice. Reading them from another system is planned, not built.

## One word: "released"

The screen says "Result released", and these notes use the same word. Whether a site calls the step validated or authorised, it is the time the lab released the result. The stored event is still named `diagnostics.result-validated`. It is not renamed, because renaming it would change stored data (every event already recorded carries that name); the word people read is "released".

## Mapping to FHIR (planned, not built)

FHIR export is planned, not built. When it is built, each step is meant to map as below.

| Step in Ospeli | Stored event | FHIR |
|---|---|---|
| Request made | `diagnostics.request-made` | `ServiceRequest` (the time as `ServiceRequest.authoredOn`) |
| Specimen collected | `diagnostics.specimen-collected` | `Specimen.collection.collected[x]` |
| Received at lab | `diagnostics.specimen-received` | `Specimen.receivedTime` |
| Rejected, with a picked reason | `diagnostics.specimen-rejected` | `Specimen.status = unsatisfactory`, with the reason in `Specimen.condition` |
| Result released | `diagnostics.result-validated` | `DiagnosticReport.issued` (the time only; Ospeli never holds the result) |

To check: some rejection reasons ("No request with it", "Duplicate") describe the request, not the specimen's condition, so they may need another place than `Specimen.condition`.
