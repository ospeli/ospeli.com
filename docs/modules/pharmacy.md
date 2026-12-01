# Pharmacy module notes

**To be checked by a person before publishing.** Written from the Expert panel list of 29 Nov 2026 (ospeli/ospeli#207 item 5). The FHIR pages were not opened when this was written; a person checks each line against the FHIR specification before it is published. These notes stay outside `web/` until a person has checked them, so they do not go out with the site (ospeli/ospeli#207, security run of 30 Nov).

## Mapping to FHIR (planned, not built)

FHIR export is planned, not built. When it is built, a dispensing request is meant to map to `Task`, not to `MedicationRequest`. Ospeli holds no medicine: no names, strengths or doses, only a ward, a kind, a count of items and times. A `MedicationRequest` is the prescription itself, which stays in the pharmacy or prescribing system.

The stage is the Task's status:

| Stage in Ospeli | Stored event | FHIR `Task` |
|---|---|---|
| Raised | `pharmacy.request-raised` | `Task.status = requested` |
| Started, Checked | `pharmacy.request-started`, `pharmacy.request-checked` | `Task.status = in-progress`, the stage word in `Task.businessStatus` |
| Ready | `pharmacy.request-ready` | `Task.status = in-progress`, `Task.businessStatus` "Ready" |
| Collected | `pharmacy.request-collected` | `Task.status = completed` |
| On hold | `pharmacy.request-on-hold` | `Task.status = on-hold` |
| Cancelled | `pharmacy.request-cancelled` | `Task.status = cancelled` |

The nearest standard times are `MedicationDispense.whenPrepared` for Ready and `MedicationDispense.whenHandedOver` for Collected. They belong to the pharmacy system's dispense record, which Ospeli does not hold.

To check: the `Task.status` code `ready` means ready to be performed, not ready for collection, so it is not used for Ready above.
