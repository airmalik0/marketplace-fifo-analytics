import { describe, expect, it } from 'vitest';
import { createReceipt, createReturn } from '../src/accounting/operations';
import { details, summary, type Filters, type Metric } from '../src/reports/reports';
import { freshDb, R } from './helpers';

const ALL: Filters = { from: '2026-12-01', to: '2026-12-31', mp: null, preset: 'custom' };

describe('P&L from pnl.sql on the assignment data', () => {
  it('totals', async () => {
    const s = await summary(await freshDb(), ALL);
    expect(s.kpi).toEqual({
      revenue: R(6900),
      cogs: R(4000),
      expenses: R(1290),
      profit: R(1610),
      margin: 23.3,
      stockValue: R(2800),
      qty: 5, // 2 + 1 + 2 units sold
    });
  });

  it('by product and by marketplace', async () => {
    const s = await summary(await freshDb(), ALL);
    expect(s.products.map((p) => [p.name, p.profit / 100, p.margin])).toEqual([
      ['Товар А', 850, 18.9],
      ['Товар Б', 760, 31.7],
    ]);
    expect(s.marketplaces.map((m) => [m.code, m.profit / 100])).toEqual([
      ['ozon', 1410],
      ['wb', 200],
    ]);
    expect(s.stock.map((p) => [p.name, p.qty, p.value / 100])).toEqual([
      ['Товар А', 1, 1000],
      ['Товар Б', 3, 1800],
    ]);
    expect(s.control).toMatchObject({ purchases: R(6800), cogsToDate: R(4000), stockValue: R(2800), balanced: true });
  });

  it('a receipt dated 02.12 adds 600 to profit', async () => {
    const db = await freshDb();
    await createReceipt(db, { productId: 1, date: '2026-12-02', qty: 2, unitCost: R(700) });
    const s = await summary(db, ALL);
    expect(s.kpi.profit).toBe(R(1610 + 600));
    expect(s.kpi.stockValue).toBe(R(3 * 1000 + 3 * 600));
  });

  it('a return takes back revenue and cost of goods', async () => {
    const db = await freshDb();
    await createReturn(db, { saleId: 1, date: '2026-12-08', qty: 1, returnLogistics: 0 });
    const s = await summary(db, ALL);
    expect(s.kpi.revenue).toBe(R(6900 - 1500));
    expect(s.kpi.cogs).toBe(R(4000 - 1000));
    expect(s.stock.find((p) => p.name === 'Товар А')).toMatchObject({ qty: 2, value: R(2000) });
  });
});

describe('period and marketplace filters', () => {
  it('06.12 to 07.12 takes only the sales of those days', async () => {
    const s = await summary(await freshDb(), { ...ALL, from: '2026-12-06', to: '2026-12-07' });
    expect(s.kpi).toMatchObject({ revenue: R(3900), cogs: R(2200), expenses: R(740), profit: R(960), margin: 24.6 });
  });

  it('marketplace filter', async () => {
    const s = await summary(await freshDb(), { ...ALL, mp: 'wb' });
    expect(s.kpi).toMatchObject({ revenue: R(1500), cogs: R(1000), expenses: R(300), profit: R(200) });
  });
});

describe('every KPI equals the sum of its detail rows', () => {
  it('on seed data and after changes in the past', async () => {
    const db = await freshDb();
    for (const step of [
      async () => {},
      () => createReceipt(db, { productId: 1, date: '2026-12-02', qty: 2, unitCost: R(700) }),
      () => createReturn(db, { saleId: 1, date: '2026-12-08', qty: 1, returnLogistics: R(70) }),
    ]) {
      await step();
      for (const f of [ALL, { ...ALL, from: '2026-12-06', to: '2026-12-07' }, { ...ALL, mp: 'ozon' as const }]) {
        const s = await summary(db, f);
        const sum = async (m: Metric) => (await details(db, f, m, null)).total;
        expect(await sum('revenue')).toBe(s.kpi.revenue);
        expect(await sum('cogs')).toBe(s.kpi.cogs);
        expect(await sum('expense')).toBe(s.kpi.expenses);
        expect(await sum('profit')).toBe(s.kpi.profit);
        expect(await sum('stock')).toBe(s.kpi.stockValue);
        for (const p of s.products) {
          expect((await details(db, f, 'profit', p.productId)).total).toBe(p.profit);
        }
        // Every bought ruble is either in cost of goods or still in stock.
        expect(s.control.purchases).toBe(s.control.cogsToDate + s.control.stockValue);
      }
    }
  });
});
