// Synthetic walked maps for the monthly report's browser tests (pilot pack P19, #356): Example
// Polyclinic's two sites in November 2026, made the way a walk records them (one record per walk,
// seconds only). Central: 2 walks in October and 4 in November weeks 1-2 before a change marked
// after walk 6, then 6 walks in weeks 3-4 after it (the walk chart's rule: a real change). Riverside:
// 2 walks before its change and 1 after (not enough walks yet). Entirely fictional; steps and roles only.
const WORK = [2, 7, 12];
const LIST = (id) => [
  { id: `${id}-s1`, name: 'Checked in at reception', role: 'Reception', wait: 0, work: 0, msg: false, par: false },
  { id: `${id}-s2`, name: 'Seen by a nurse', role: 'Nurse', wait: 0, work: 0, msg: false, par: false },
  { id: `${id}-s3`, name: 'Seen by a doctor', role: 'Doctor', wait: 0, work: 0, msg: false, par: false },
];
export function walkedMap(id, title, walks, changeAfterWalk = null) {
  const list = LIST(id);
  const records = walks.map(([at, waits], k) => {
    const steps = list.map((s, i) => ({ stepId: s.id, waitSec: waits[i] * 60, workSec: WORK[i] * 60 }));
    const total = steps.reduce((n, s) => n + s.waitSec + s.workSec, 0);
    return { id: `walk-${id}-${k + 1}`, startedAt: at, finishedAt: new Date(Date.parse(at) + total * 1000).toISOString(), guidanceSeen: true, steps };
  });
  return { id, title, start: '', from: 'blank', today: list, proposed: list, tried: [], hidden: [], revision: 1, nextStep: 4, createdAt: records[0].startedAt, createdByRole: 'outpatient-manager', updatedAt: records.at(-1).finishedAt,
    walk: { id: records[0].id, startedAt: records[0].startedAt, finishedAt: records[0].finishedAt, guidanceSeen: true, department: 'outpatients' }, walks: records, ...(changeAfterWalk ? { changeAfterWalk } : {}) };
}
const day = (d) => `2026-${d}T14:00:00.000Z`; // 10:00 at the example site (UTC-4)
export const MONTH_MAPS = [
  walkedMap('map-001', 'Clinic visit (Central)', [
    [day('10-20'), [9, 24, 32]], [day('10-27'), [10, 25, 30]],
    [day('11-03'), [9, 24, 33]], [day('11-05'), [8, 23, 35]], [day('11-10'), [9, 26, 31]], [day('11-12'), [10, 22, 34]],
    [day('11-16'), [3, 11, 13]], [day('11-18'), [3, 10, 14]], [day('11-20'), [4, 11, 15]], [day('11-23'), [3, 12, 14]], [day('11-25'), [2, 11, 12]], [day('11-27'), [3, 10, 14]],
  ], 6),
  walkedMap('map-002', 'Clinic visit (Riverside)', [[day('11-04'), [5, 20, 25]], [day('11-11'), [5, 19, 24]], [day('11-24'), [5, 10, 12]]], 2),
];
// The actions raised from the walks (P3): each names a place, so its map is read as that site's.
export const MONTH_ACTIONS = [
  { type: 'action.created', subject: 'act-09001', actorRole: 'outpatient-manager', at: '2026-11-14T16:00:00.000Z', data: { title: 'Give each patient their own arrival time', ownerRole: 'outpatient-manager', sourceKind: 'walk', sourceId: 'map001-3', placeId: 'dept-central-consulting' } },
  { type: 'action.status', subject: 'act-09001', actorRole: 'outpatient-manager', at: '2026-11-15T16:00:00.000Z', data: { status: 'done' } },
  { type: 'action.created', subject: 'act-09002', actorRole: 'outpatient-manager', at: '2026-11-15T16:00:00.000Z', data: { title: 'Call the next patient as soon as a room is free', ownerRole: 'clinic-nurse', sourceKind: 'walk', sourceId: 'map002-3', placeId: 'dept-riverside-consulting' } },
];
