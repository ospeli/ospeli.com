# Patient transport and transfers module notes

**To be checked by a person before publishing.** Written from the Expert panel review of 20 Nov 2026 (ospeli/ospeli#152 transfers points 5 and 6). The review below was checked on PubMed on 3 Dec 2026 (abstract read, not the full paper). The FHIR pages were not opened when this was written; a person checks each line of the mapping against the FHIR specification before it is published. These notes stay outside `web/` until a person has checked them.

## How strong the basis is

Evidence for the module's shape: **weak to moderate.** A systematic review of non-emergency patient transport (Hains 2011, Int J Qual Health Care, PMID 21123188, doi:10.1093/intqhc/mzq076; 12 studies from seven countries) found communication, efficiency and appropriateness to be the factors put forward as bearing on quality and safety. Patient outcomes were measured in one study only. The app says the same line beside its measures.

What this supports: recording who asked, what the journey needs, and the time of each step, so a site can see where journeys wait. What it does not support: any claim that the module makes transport safer or faster. Ospeli makes no such claim.

The measures (transfer wait, on-time pickup, handover time at destination, time on the vehicle, fleet availability) are local definitions with no target. The handover time source names the one review found for ambulance offload at emergency departments, and says it is not about planned transfers.

## Mapping to FHIR (planned, not built)

FHIR export is planned, not built. When it is built, a journey is meant to map as below.

| Ospeli record | Stored events | FHIR | Status |
|---|---|---|---|
| A journey asked for (type, from, to, when needed, mobility, escort, equipment) | `transfers.requested` | `ServiceRequest` (what is asked for), with a `Task` that tracks it | not yet mapped |
| The journey's progress (assigned, arrived at pickup, departed, arrived at destination, handed over, delayed, cancelled) | `transfers.assigned`, `transfers.arrived-pickup`, `transfers.departed`, `transfers.arrived-destination`, `transfers.handed-over`, `transfers.delayed`, `transfers.cancelled` | `Task` (status and its history). FHIR R5 also has a `Transport` resource; whether it fits better is to check. | not yet mapped |
| Places (wards, departments, sites) | site entities | `Location` | not yet mapped |
| A place outside the organisation (another hospital, residential or nursing care, hospice, home) | the pick on the request; no address is kept | `Location` by type only | not yet mapped |
| A vehicle, its daily check, out of service and back | asset entity; `transfers.vehicle-*` events | `Device`, or the site's own asset register | not yet mapped |
| Who did a step | the role on each event | the role only, never a person | not yet mapped |

Fields with no standard home that was found: the reason for a delay and which side it belongs to (transport or requester), the crewed hours of a vehicle, and the scheduled hours used for fleet availability.

Checks for the person:
- which `Task.status` values match "arrived at pickup", "departed", "arrived at destination" and "handed over";
- whether R5 `Transport` should replace `Task` for the journey's progress;
- that no exported field can name a person or hold an address: Ospeli records a role and a type of place, never a name.
