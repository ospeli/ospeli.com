# Support services module notes (cleaning, transport, linen and meals)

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

## Linen and meals: mapping to FHIR (planned, not built)

Written for ospeli/ospeli#172 (Expert panel list of 23 Nov 2026, last point) on 3 Dec 2026. The FHIR pages were not opened when this was written. The resources named below are the candidates the panel put forward from general knowledge, and are named here from general knowledge too. So no line claims a mapping: each says "not yet mapped" until a person checks it against the published FHIR specification and changes it.

### Linen

Linen uses the shared stock record, the same one the stores module uses (see `docs/modules/stores.md`). Clean linen is kept in the site's store; a ward counts it and asks for a top-up, and the store issues the top-up. Ospeli keeps no brand, supplier or price on a linen item, and no patient.

| Ospeli record | Stored events | Candidate to check | Status |
|---|---|---|---|
| A linen top-up request (a ward asks the store) | `stock.requested`, `stock.request-cancelled` | FHIR `SupplyRequest` | not yet mapped |
| A linen top-up issued by the store to a ward | `stock.issued` | FHIR `SupplyDelivery` | not yet mapped |
| Clean linen received into the store from the laundry | `stock.received` | FHIR `SupplyDelivery` | not yet mapped |
| A linen count on a ward | `stock.counted` | none named yet | not yet mapped |
| A fill-to level for a linen item at a place | `stock.level-set` | none named yet | not yet mapped |
| A linen stock-out starting or ending | `stock.stock-out-started`, `stock.stock-out-ended` | none named yet | not yet mapped |

Checks for the person:
- whether `SupplyRequest` fits a top-up asked for by a ward, with the item, the quantity and the ward as the place it is for;
- whether `SupplyDelivery` describes the store handing the linen over, or only the ward taking it in. Ospeli counts a top-up as arrived when the store issues it (ospeli/ospeli#113), so the two may not match;
- whether a count, a fill-to level or a stock-out has any standard home at all;
- that no exported field can name a person: Ospeli records a role, never a name.

### Meals

Ospeli keeps a meal count for a ward, a day and a meal: how many were ordered, delivered and returned uneaten. It holds no patient, no diet and no allergy; those stay with the site's own catering and clinical process.

| Ospeli record | Stored events | Candidate to check | Status |
|---|---|---|---|
| A meal count for one ward, day and meal | `support.meals-recorded` | **none.** No clean operational resource was found and none is forced. | no mapping planned |

There is no clean operational resource for a ward's meal count. `NutritionOrder` is an order for one patient's diet, so it is per patient and must not be used for these counts: it would turn an operations count into something that looks like a clinical record. If a site needs to send meal counts elsewhere, it is a plain export of the counts, not a FHIR resource.

Check for the person: whether any FHIR resource now fits a count of meals for a place, with no patient in it. If none does, this line stays as it is.
