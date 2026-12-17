import { seedIfEmpty } from '../src/accounting/seed';
import type { Db } from '../src/db/db';
import { migrate } from '../src/db/migrate';
import { NodeSqliteDb } from '../src/db/node';

/** Real SQLite in memory, real migrations, real seed. */
export async function freshDb(): Promise<NodeSqliteDb> {
  const db = new NodeSqliteDb(':memory:');
  await migrate(db);
  await seedIfEmpty(db);
  return db;
}

/** Rubles to kopecks, so test numbers read like the assignment. */
export const R = (rubles: number) => rubles * 100;

export const A = 1; // Товар А
export const B = 2; // Товар Б

export async function saleCogs(db: Db, saleId: number) {
  const r = await db.first<{ v: number }>(
    'SELECT COALESCE(SUM(qty * unit_cost), 0) AS v FROM cost_allocation WHERE sale_id = :id',
    { id: saleId },
  );
  return r!.v;
}

export async function productCogs(db: Db, productId: number) {
  const r = await db.first<{ v: number }>(
    'SELECT COALESCE(SUM(qty * unit_cost), 0) AS v FROM cost_allocation WHERE product_id = :id',
    { id: productId },
  );
  return r!.v;
}

/** Remaining units per lot of a product, oldest first: [[qty, unit cost in rubles], ...]. */
export async function lotsOf(db: Db, productId: number) {
  const rows = await db.all<{ remaining: number; unit_cost: number }>(
    `SELECT r.qty - COALESCE(SUM(ca.qty), 0) AS remaining, r.unit_cost
     FROM receipt r LEFT JOIN cost_allocation ca ON ca.receipt_id = r.id
     WHERE r.product_id = :p GROUP BY r.id HAVING remaining > 0 ORDER BY r.date, r.id`,
    { p: productId },
  );
  return rows.map((r) => [r.remaining, r.unit_cost / 100]);
}

export const sale = (over: Partial<import('../src/accounting/operations').SaleInput> = {}) => ({
  marketplace: 'ozon' as const,
  productId: A,
  date: '2026-12-10',
  qty: 1,
  unitPrice: R(1500),
  commission: 0,
  logistics: 0,
  advertising: 0,
  ...over,
});
