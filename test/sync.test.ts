import { describe, expect, it } from 'vitest';
import { createProduct } from '../src/accounting/operations';
import { ADAPTERS, syncMarketplace } from '../src/integrations/sync';
import { summary, type Filters } from '../src/reports/reports';
import { freshDb, lotsOf, R } from './helpers';

const DEC = { from: '2026-12-01', to: '2026-12-31' };
const ALL: Filters = { ...DEC, mp: null, preset: 'custom' };

describe('marketplace sync', () => {
  it('Ozon: 2 known sales skipped, 1 new sale, 1 unknown article', async () => {
    const db = await freshDb();
    const r = await syncMarketplace(db, ADAPTERS.ozon, DEC);
    expect(r).toMatchObject({ fetched: 4, inserted: 1, updated: 0, unchanged: 2, unmatched: 1 });
    const s = await summary(db, ALL);
    expect(s.kpi).toMatchObject({ revenue: R(6900 + 1200), cogs: R(4000 + 600), expenses: R(1290 + 220), profit: R(1610 + 380) });
    expect(await lotsOf(db, 2)).toEqual([[2, 600]]);
    expect(s.control.unmatched).toBe(1);
    expect(s.control.lastSync).not.toBeNull();
  });

  it('WB: the 06.12 sale changed after the fact (logistics 50 -> 80)', async () => {
    const db = await freshDb();
    const r = await syncMarketplace(db, ADAPTERS.wb, DEC);
    expect(r).toMatchObject({ fetched: 1, inserted: 0, updated: 1, unchanged: 0, unmatched: 0 });
    const s = await summary(db, ALL);
    expect(s.kpi).toMatchObject({ expenses: R(1290 + 30), profit: R(1610 - 30) });
    expect(s.marketplaces.find((m) => m.code === 'wb')!.profit).toBe(R(200 - 30));
    const audit = await db.first<{ summary: string }>("SELECT summary FROM audit_log WHERE summary LIKE '%задним числом%'");
    expect(audit!.summary.replace(/\u00a0/g, ' ')).toContain('логистика 50 ₽ → 80 ₽');
  });

  it('running both twice changes nothing the second time', async () => {
    const db = await freshDb();
    await syncMarketplace(db, ADAPTERS.ozon, DEC);
    await syncMarketplace(db, ADAPTERS.wb, DEC);
    const after = await summary(db, ALL);
    const again = [await syncMarketplace(db, ADAPTERS.ozon, DEC), await syncMarketplace(db, ADAPTERS.wb, DEC)];
    expect(again.map((r) => [r.inserted, r.updated])).toEqual([[0, 0], [0, 0]]);
    expect(again[0]).toMatchObject({ unchanged: 3, unmatched: 1 });
    expect((await summary(db, ALL)).kpi).toEqual(after.kpi);
    expect(after.kpi).toMatchObject({ revenue: R(8100), cogs: R(4600), expenses: R(1540), profit: R(1960), margin: 24.2, stockValue: R(2200) });
    expect(after.control.balanced).toBe(true);
  });

  it('an unknown article is imported once it is mapped to a product, as a sale without a lot', async () => {
    const db = await freshDb();
    await syncMarketplace(db, ADAPTERS.ozon, DEC);
    await createProduct(db, { sku: 'C-001', name: 'Товар В', ozonSku: '1745109999', wbSku: '' });
    const r = await syncMarketplace(db, ADAPTERS.ozon, DEC);
    expect(r).toMatchObject({ inserted: 1, unmatched: 0 });
    const s = await summary(db, ALL);
    expect(s.control.unmatched).toBe(0);
    expect(s.control.shortages).toHaveLength(1); // no receipts for Товар В yet: cost is unknown, shown in data control
  });
});
