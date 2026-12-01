# Stores module notes

**To be checked by a person before publishing.** Written for ospeli/ospeli#125 (items 1 and 4) on 30 Nov 2026. These notes stay outside `web/` until a person has checked them, so they do not go out with the site (see ospeli/ospeli#207, security run of 30 Nov).

The HL7 FHIR and GS1 pages could not be opened when these notes were written. So no line below claims a mapping. Each line says "not yet mapped" and names only the candidate the expert panel put forward from general knowledge (ospeli/ospeli#125). A person, or a run that can open the standard, checks each line and then changes it to "designed to map to".

## Stock records

FHIR export is planned, not built. Ospeli keeps no price, brand or supplier on an item.

| Ospeli record | Stored events | Candidate to check | Status |
|---|---|---|---|
| `stock item` (core shared stock item) | `stock.item-added` | FHIR R5 `InventoryItem` | not yet mapped |
| `stock request` (a ward asks the store for stock) | `stock.requested`, `stock.request-cancelled` | FHIR `SupplyRequest` | not yet mapped |
| `stock issue or receipt` (stock moves out of the store or into it) | `stock.issued`, `stock.received`, `stock.transferred` | FHIR `SupplyDelivery` | not yet mapped |
| `gs1` field on an item | part of `stock.item-added` | GS1 trade item number (8 to 14 digits, as the app checks) | not yet mapped |
| `stores order` (purchasing steps) | `stores.order-step` | none named yet | not yet mapped |

Checks for the person:
- whether `InventoryItem` is the right home for a catalogue item, or only for a held quantity at a place;
- whether a transfer between two wards is a `SupplyDelivery` or needs its own record;
- whether a count (`stock.counted`) has any standard home at all.

## Stores measures

None of these has a published standard definition that has been checked. Each is a local definition, written word for word in `web/app/modules/stores/commands.js` (`KPIS`). The public area page and the stores demo carry the same words; if a definition changes, they are rebuilt to match (the #184 and #44 checks).

| Measure id | Name in the app | Status |
|---|---|---|
| `stores-tracer-stock-out-rate` | Stock-out rate on critical items | Ospeli's definition; not yet mapped |
| `stores-request-wait` | Request wait | Ospeli's definition; not yet mapped |
| `stores-order-cycle` | Order cycle time | Ospeli's definition; not yet mapped |
| `stores-fill-rate` | Fill rate (filled in the end) | Ospeli's definition; not yet mapped |

What is known, from PubMed (checked 30 Nov 2026):
- **Stock-out rate.** No published definition in item-days was found. Field studies report days out of stock for each item they follow, read from stock cards: Tefera et al. 2022, PLoS One, PMID 36112721, [doi:10.1371/journal.pone.0274776](https://doi.org/10.1371/journal.pone.0274776); Gils et al. 2018, PLoS One, PMID 29351338, [doi:10.1371/journal.pone.0191294](https://doi.org/10.1371/journal.pone.0191294). Ospeli's measure is close to these but is not the same, so it is labelled "Ospeli's definition" on screen. The derived part (a zero balance between counts) depends on how often a place counts; each place shows its usual count interval (item 2, merged 27 Nov).
- **Request wait, order cycle time, fill rate.** No source checked yet. Fill rate has more than one use in practice (filled in the end, or filled in full at the first issue); the app's definition says which one it shows.

## The level-check rule (guide rule 1)

"A week's use plus a quarter" is an example setting, not a standard, and the rule says so. It has no safety-stock reasoning: its basis line now says it does not allow for uneven use or late deliveries. Single-site studies support a fixed top-up with bins rather than this formula: Logrono et al. 2025, BMJ Open Quality, PMID 41224328, [doi:10.1136/bmjoq-2025-003416](https://doi.org/10.1136/bmjoq-2025-003416); O'Mahony et al. 2021, Int J Environ Res Public Health, PMID 34769529, [doi:10.3390/ijerph182111011](https://doi.org/10.3390/ijerph182111011).

## Left for a decision

- `careAffected` (item 3): a stated use, or removal, is the founder's decision. Today the stores screen shows "care affected" or "care not affected" on ended stock-outs.
- Recall question from the panel: when a batch is put on hold at one place, can a stores assistant find every place that holds that batch in one step? Not answered here; it belongs in the stock follow-ups.
