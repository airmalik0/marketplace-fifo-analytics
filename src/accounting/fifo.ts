// FIFO cost of goods sold for one product. Pure function: events in, allocations out.
// The database only stores its result (cost_allocation), so any change to the past is handled
// by running it again over all events of the product.

export interface ReceiptEvent {
  id: number;
  date: string;
  qty: number;
  unitCost: number;
}

export interface SaleEvent {
  id: number;
  date: string;
  qty: number;
}

export interface ReturnEvent {
  id: number;
  saleId: number;
  date: string;
  qty: number;
}

export interface ProductEvents {
  receipts: ReceiptEvent[];
  sales: SaleEvent[];
  returns: ReturnEvent[];
}

export interface Allocation {
  receiptId: number | null; // null = shortage, no lot to take from
  saleId: number | null;
  returnId: number | null;
  date: string;
  qty: number; // + written off by a sale, - put back by a return
  unitCost: number | null;
}

export interface Shortage {
  saleId: number;
  date: string;
  qty: number; // units sold without a lot
  available: number; // units that were in stock at that moment
}

export interface Lot {
  receiptId: number;
  date: string;
  unitCost: number;
  remaining: number;
}

export interface FifoResult {
  allocations: Allocation[];
  shortages: Shortage[];
  lots: Lot[];
}

// Within one day: receipts first, then returns (a returned unit can be sold again the same day), then sales.
const RANK = { receipt: 0, return: 1, sale: 2 } as const;

type Ev =
  | { kind: 'receipt'; e: ReceiptEvent }
  | { kind: 'sale'; e: SaleEvent }
  | { kind: 'return'; e: ReturnEvent };

export function orderEvents(events: ProductEvents): Ev[] {
  const all: Ev[] = [
    ...events.receipts.map((e) => ({ kind: 'receipt' as const, e })),
    ...events.sales.map((e) => ({ kind: 'sale' as const, e })),
    ...events.returns.map((e) => ({ kind: 'return' as const, e })),
  ];
  return all.sort(
    (a, b) =>
      (a.e.date < b.e.date ? -1 : a.e.date > b.e.date ? 1 : 0) || RANK[a.kind] - RANK[b.kind] || a.e.id - b.e.id,
  );
}

export function runFifo(events: ProductEvents): FifoResult {
  const lots: Lot[] = [];
  const allocations: Allocation[] = [];
  const shortages: Shortage[] = [];
  // What each sale took, in the order it was taken; returns undo it from the end.
  const taken = new Map<number, { receiptId: number | null; unitCost: number | null; qty: number }[]>();
  const pendingReturns = new Map<number, ReturnEvent[]>();

  const applyReturn = (r: ReturnEvent) => {
    const takes = taken.get(r.saleId) ?? [];
    let left = r.qty;
    for (let i = takes.length - 1; i >= 0 && left > 0; i--) {
      const t = takes[i]!;
      const q = Math.min(t.qty, left);
      if (q === 0) continue;
      t.qty -= q;
      left -= q;
      if (t.receiptId !== null) lots.find((l) => l.receiptId === t.receiptId)!.remaining += q;
      allocations.push({ receiptId: t.receiptId, saleId: null, returnId: r.id, date: r.date, qty: -q, unitCost: t.unitCost });
    }
    if (left > 0) throw new Error(`Return #${r.id} is larger than what is left of sale #${r.saleId}`);
  };

  for (const ev of orderEvents(events)) {
    if (ev.kind === 'receipt') {
      lots.push({ receiptId: ev.e.id, date: ev.e.date, unitCost: ev.e.unitCost, remaining: ev.e.qty });
    } else if (ev.kind === 'sale') {
      const s = ev.e;
      const takes: { receiptId: number | null; unitCost: number | null; qty: number }[] = [];
      let need = s.qty;
      for (const lot of lots) {
        if (need === 0) break;
        if (lot.remaining === 0) continue;
        const q = Math.min(lot.remaining, need);
        lot.remaining -= q;
        need -= q;
        takes.push({ receiptId: lot.receiptId, unitCost: lot.unitCost, qty: q });
        allocations.push({ receiptId: lot.receiptId, saleId: s.id, returnId: null, date: s.date, qty: q, unitCost: lot.unitCost });
      }
      if (need > 0) {
        takes.push({ receiptId: null, unitCost: null, qty: need });
        allocations.push({ receiptId: null, saleId: s.id, returnId: null, date: s.date, qty: need, unitCost: null });
        shortages.push({ saleId: s.id, date: s.date, qty: need, available: s.qty - need });
      }
      taken.set(s.id, takes);
      // A return dated the same day as its sale is ordered before it by RANK; apply it right after the sale.
      for (const r of pendingReturns.get(s.id) ?? []) applyReturn(r);
      pendingReturns.delete(s.id);
    } else {
      const r = ev.e;
      if (taken.has(r.saleId)) applyReturn(r);
      else pendingReturns.set(r.saleId, [...(pendingReturns.get(r.saleId) ?? []), r]);
    }
  }
  if (pendingReturns.size > 0) throw new Error('A return is dated before its sale');
  return { allocations, shortages, lots };
}

/** Sum of allocated cost; shortage units have no cost and are not included. */
export const totalCost = (allocations: Allocation[]) =>
  allocations.reduce((s, a) => s + (a.unitCost === null ? 0 : a.qty * a.unitCost), 0);

/**
 * Shortages that appeared or grew compared to the previous state. Manual edits are refused when this is not empty;
 * data from a marketplace is accepted and the shortage is shown in data control instead.
 */
export function newShortages(before: FifoResult, after: FifoResult): Shortage[] {
  const was = new Map(before.shortages.map((s) => [s.saleId, s.qty]));
  return after.shortages
    .filter((s) => s.qty > (was.get(s.saleId) ?? 0))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.saleId - b.saleId));
}
