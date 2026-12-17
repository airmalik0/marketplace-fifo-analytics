import { describe, expect, it } from 'vitest';
import { Refused } from '../src/accounting/commit';
import { createReceipt, createReturn, createSale, deleteReceipt, deleteSale, updateReceipt, updateSale } from '../src/accounting/operations';
import { A, B, freshDb, lotsOf, productCogs, R, sale, saleCogs } from './helpers';

const count = async (db: Awaited<ReturnType<typeof freshDb>>, table: string) =>
  (await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;

describe('recalculation after changes in the past', () => {
  it('a receipt dated 02.12 moves cost of goods of later sales', async () => {
    const db = await freshDb();
    const res = await createReceipt(db, { productId: A, date: '2026-12-02', qty: 2, unitCost: R(700) });
    expect(await saleCogs(db, 1)).toBe(R(800 + 700)); // Ozon 05.12 now takes 01.12 and 02.12 lots
    expect(await saleCogs(db, 2)).toBe(R(700)); // WB 06.12 takes the last 02.12 unit
    expect(await lotsOf(db, A)).toEqual([[3, 1000]]); // 03.12 lot untouched
    expect(res.products).toEqual([
      { productId: A, name: 'Товар А', cogsBefore: R(2800), cogsAfter: R(2200), shortageQty: 0 },
    ]);
    const audit = await db.first<{ cogs_before: number; cogs_after: number; source: string }>(
      'SELECT cogs_before, cogs_after, source FROM audit_log WHERE id = :id',
      { id: res.auditIds[0]! },
    );
    expect(audit).toEqual({ cogs_before: R(2800), cogs_after: R(2200), source: 'manual' });
  });

  it('a new price of the 01.12 lot adds 100 to cost of goods', async () => {
    const db = await freshDb();
    await updateReceipt(db, 1, { productId: A, date: '2026-12-01', qty: 1, unitCost: R(900) });
    expect(await saleCogs(db, 1)).toBe(R(900 + 1000));
    expect(await productCogs(db, A)).toBe(R(2900));
  });

  it('two writes at the same moment: one is saved, the other is asked to retry, nothing is half-written', async () => {
    const db = await freshDb();
    // Both writes read the next receipt id before either of them is committed, so they get the same id.
    const results = await Promise.allSettled([
      createReceipt(db, { productId: A, date: '2026-12-02', qty: 2, unitCost: R(700) }),
      createReceipt(db, { productId: B, date: '2026-12-02', qty: 1, unitCost: R(500) }),
    ]);
    const statuses = results.map((r) => (r.status === 'fulfilled' ? 'ok' : r.reason instanceof Refused ? r.reason.status : String(r.reason)));
    expect(statuses).toEqual(['ok', 409]);
    expect(await count(db, 'receipt')).toBe(4);
    expect(await productCogs(db, A)).toBe(R(2200));
    expect(await productCogs(db, B)).toBe(R(1200)); // the refused write left Товар Б as it was
  });

  it('moving a sale to another product recalculates both products', async () => {
    const db = await freshDb();
    await updateSale(db, 2, sale({ marketplace: 'wb', productId: B, date: '2026-12-06', qty: 1 }));
    expect(await productCogs(db, A)).toBe(R(1800));
    expect(await productCogs(db, B)).toBe(R(1800)); // 2 x 600 + 1 x 600
    expect(await lotsOf(db, A)).toEqual([[2, 1000]]);
  });
});

describe('returns', () => {
  it('a return of 1 unit from Ozon 05.12 puts it back into its own lot', async () => {
    const db = await freshDb();
    await createReturn(db, { saleId: 1, date: '2026-12-08', qty: 1, returnLogistics: R(50) });
    expect(await saleCogs(db, 1)).toBe(R(1800)); // the sale itself is unchanged
    const ret = await db.first<{ v: number }>('SELECT SUM(qty * unit_cost) AS v FROM cost_allocation WHERE return_id IS NOT NULL');
    expect(ret!.v).toBe(-R(1000)); // the last unit taken (03.12, 1 000) comes back first
    expect(await lotsOf(db, A)).toEqual([[2, 1000]]);
  });

  it('refuses to return more than was sold or before the sale date', async () => {
    const db = await freshDb();
    await expect(createReturn(db, { saleId: 1, date: '2026-12-08', qty: 3, returnLogistics: 0 })).rejects.toThrow(/не больше 2/);
    await expect(createReturn(db, { saleId: 1, date: '2026-12-04', qty: 1, returnLogistics: 0 })).rejects.toThrow(/раньше продажи/);
  });
});

describe('refusals keep the data untouched', () => {
  it('a sale bigger than the stock is refused with a clear message', async () => {
    const db = await freshDb();
    const before = await count(db, 'sale');
    const err = await createSale(db, sale({ qty: 2, date: '2026-12-10' })).catch((e) => e);
    expect(err).toBeInstanceOf(Refused);
    expect(err.message).toContain('на 10.12 доступно 1 шт «Товар А», а новой продаже нужно 2 шт');
    expect(await count(db, 'sale')).toBe(before);
    expect(await productCogs(db, A)).toBe(R(2800));
  });

  it('deleting a receipt that earlier sales rely on is refused', async () => {
    const db = await freshDb();
    const err = await deleteReceipt(db, 2).catch((e) => e);
    expect(err).toBeInstanceOf(Refused);
    expect(err.message).toContain('на 05.12 доступно 1 шт «Товар А», а продаже #1 нужно 2 шт');
    expect(await count(db, 'receipt')).toBe(3);
  });

  it('deleting a sale with returns is refused, without returns it frees the units', async () => {
    const db = await freshDb();
    await createReturn(db, { saleId: 2, date: '2026-12-09', qty: 1, returnLogistics: 0 });
    await expect(deleteSale(db, 2)).rejects.toThrow(/есть возвраты/);
    await deleteSale(db, 3);
    expect(await lotsOf(db, B)).toEqual([[5, 600]]);
  });
});
