import { describe, expect, it } from 'vitest';
import { runFifo } from '../src/accounting/fifo';
import { A, B, freshDb, lotsOf, productCogs, R, saleCogs } from './helpers';

describe('FIFO on the assignment data', () => {
  it('writes off the oldest lots first', async () => {
    const db = await freshDb();
    expect(await saleCogs(db, 1)).toBe(R(800 + 1000)); // Ozon 05.12, Товар А: 1 x 800 + 1 x 1 000
    expect(await saleCogs(db, 2)).toBe(R(1000)); // WB 06.12, Товар А
    expect(await saleCogs(db, 3)).toBe(R(2 * 600)); // Ozon 07.12, Товар Б
    expect(await productCogs(db, A)).toBe(R(2800)); // all 3 units of Товар А
    expect(await productCogs(db, B)).toBe(R(1200));
  });

  it('leaves the right lots in stock', async () => {
    const db = await freshDb();
    expect(await lotsOf(db, A)).toEqual([[1, 1000]]);
    expect(await lotsOf(db, B)).toEqual([[3, 600]]);
  });
});

describe('FIFO engine rules', () => {
  const receipts = [
    { id: 1, date: '2026-12-01', qty: 1, unitCost: 800 },
    { id: 2, date: '2026-12-03', qty: 3, unitCost: 1000 },
  ];

  it('returns units into the lots they came from, last taken first', () => {
    const r = runFifo({
      receipts,
      sales: [{ id: 1, date: '2026-12-05', qty: 2 }],
      returns: [{ id: 1, saleId: 1, date: '2026-12-08', qty: 1 }],
    });
    expect(r.allocations.filter((a) => a.returnId === 1)).toEqual([
      { receiptId: 2, saleId: null, returnId: 1, date: '2026-12-08', qty: -1, unitCost: 1000 },
    ]);
    expect(r.lots.map((l) => l.remaining)).toEqual([0, 3]);
  });

  it('processes a same-day return after its own sale', () => {
    const r = runFifo({
      receipts,
      sales: [{ id: 1, date: '2026-12-05', qty: 1 }],
      returns: [{ id: 1, saleId: 1, date: '2026-12-05', qty: 1 }],
    });
    expect(r.lots.map((l) => l.remaining)).toEqual([1, 3]);
    expect(r.shortages).toEqual([]);
  });

  it('marks units sold without a lot as a shortage with unknown cost', () => {
    const r = runFifo({ receipts: [receipts[0]!], sales: [{ id: 7, date: '2026-12-05', qty: 3 }], returns: [] });
    expect(r.shortages).toEqual([{ saleId: 7, date: '2026-12-05', qty: 2, available: 1 }]);
    expect(r.allocations.at(-1)).toMatchObject({ receiptId: null, qty: 2, unitCost: null });
  });
});
