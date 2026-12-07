// Pilot pack P12 (ospeli/ospeli#342): the test's own reading of the raw event log, for the handover's
// done_when (the unit and end-to-end tests both use it). Short rules written for the test, not the
// modules' code: a record is open from the event that raises it until the event that closes it.
// Keys are kind:id, as the handover lists them. Not a test file itself.
export function expectedOpen(events) {
  const open = new Map(); // key -> true
  const set = (k, on) => (on ? open.set(k, true) : open.delete(k));
  const req = new Map(); // stock request id -> { want: Map(item -> qty), got: Map(item -> qty) }
  const ord = new Map(); // order id -> { want, got, approved, cancelled }
  const timedFeedback = new Set(['complaint', 'concern']);
  for (const e of events) {
    const d = e.data || {};
    switch (e.type) {
      case 'asset.fault-reported': if (d.workOrder) set(`workorder:${d.workOrder}`, true); break;
      case 'workorder.completed': set(`workorder:${e.subject}`, false); break;
      case 'task.requested': set(`task:${e.subject}`, true); break;
      case 'task.completed': case 'task.cancelled': set(`task:${e.subject}`, false); break;
      // A vacated bed is a cleaning job on the cleaning board until the bed is cleaned.
      case 'bed.vacated': set(`task:clean-${e.subject}`, true); break;
      case 'bed.cleaned': set(`task:clean-${e.subject}`, false); break;
      case 'stock.stock-out-started': set(`stock-out:${e.subject}`, true); break;
      case 'stock.stock-out-ended': set(`stock-out:${e.subject}`, false); break;
      case 'stock.requested': req.set(e.subject, { want: new Map(d.lines.map((l) => [l.itemId, l.qty])), got: new Map() }); set(`stock-request:${e.subject}`, true); break;
      case 'stock.issued': {
        const q = req.get(e.subject);
        for (const l of d.lines || []) q.got.set(l.itemId, (q.got.get(l.itemId) || 0) + l.qty);
        if ([...q.want].every(([i, n]) => (q.got.get(i) || 0) >= n)) set(`stock-request:${e.subject}`, false);
        // #369: an issue sent "on its way" is open until the place that asked marks it Received.
        if (d.awaitArrival === true) { q.away = (q.away || 0) + 1; set(`stock-arrival:${e.subject}`, true); }
        break;
      }
      case 'stock.arrived': case 'stock.issue-undone': {
        const q = req.get(e.subject);
        if (q?.away) { q.away -= 1; if (!q.away) set(`stock-arrival:${e.subject}`, false); }
        break;
      }
      case 'stock.request-cancelled': set(`stock-request:${e.subject}`, false); break;
      case 'stores.order-step':
        if (d.step === 'requested') { ord.set(e.subject, { want: new Map(d.lines.map((l) => [l.itemId, l.qty])), got: new Map(), approved: false }); set(`order:${e.subject}`, true); }
        if (d.step === 'approved') ord.get(e.subject).approved = true;
        if (d.step === 'cancelled') set(`order:${e.subject}`, false);
        break;
      case 'feedback.logged': if (timedFeedback.has(d.kind)) set(`feedback:${e.subject}`, true); break;
      case 'feedback.closed': set(`feedback:${e.subject}`, false); break;
      case 'action.created': set(`action:${e.subject}`, true); break;
      case 'action.status': set(`action:${e.subject}`, !['done', 'dropped'].includes(d.status)); break;
      default: break;
    }
    if (e.type === 'stock.received' && d.orderRef && ord.has(d.orderRef)) {
      const o = ord.get(d.orderRef);
      for (const l of d.lines || []) o.got.set(l.itemId, (o.got.get(l.itemId) || 0) + l.qty);
    }
  }
  for (const [id, o] of ord) if (o.approved && [...o.want].every(([i, n]) => (o.got.get(i) || 0) >= n)) open.delete(`order:${id}`);
  return [...open.keys()];
}
