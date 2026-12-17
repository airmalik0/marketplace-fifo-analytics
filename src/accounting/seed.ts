// Loads data/seed.json into an empty database (and back, on "reset to test data").
// Everything, including FIFO allocations, goes in one batch.

import seed from '../../data/seed.json';
import { stmt, type Db, type Stmt } from '../db/db';
import type { MarketplaceCode } from '../format';
import { hashSale } from '../integrations/types';
import { allocationStatements, auditStatement } from './commit';
import { runFifo, totalCost, type ProductEvents } from './fifo';

const rub = (v: number) => Math.round(v * 100);

/** Tables in an order that respects foreign keys when deleting. */
const TABLES = [
  'cost_allocation',
  'expense',
  'external_record',
  'sale_return',
  'sale',
  'receipt',
  'marketplace_listing',
  'import_run',
  'audit_log',
  'product',
];

export async function seedStatements(): Promise<Stmt[]> {
  const out: Stmt[] = [];
  const productBySku = new Map(seed.products.map((p) => [p.sku, p]));
  const events = new Map<number, ProductEvents>(seed.products.map((p) => [p.id, { receipts: [], sales: [], returns: [] }]));
  const now = new Date().toISOString();

  for (const p of seed.products) {
    out.push(stmt('INSERT INTO product (id, sku, name) VALUES (:id, :sku, :name)', { id: p.id, sku: p.sku, name: p.name }));
    for (const [mp, ext] of Object.entries(p.listings)) {
      out.push(
        stmt('INSERT INTO marketplace_listing (product_id, marketplace_code, external_sku) VALUES (:p, :mp, :ext)', {
          p: p.id, mp, ext,
        }),
      );
    }
  }
  for (const r of seed.receipts) {
    const p = productBySku.get(r.product)!;
    out.push(
      stmt(`INSERT INTO receipt (id, product_id, date, qty, unit_cost, source) VALUES (:id, :p, :date, :qty, :cost, 'seed')`, {
        id: r.id, p: p.id, date: r.date, qty: r.qty, cost: rub(r.unit_cost),
      }),
    );
    events.get(p.id)!.receipts.push({ id: r.id, date: r.date, qty: r.qty, unitCost: rub(r.unit_cost) });
  }
  let expenseId = 1;
  for (const s of seed.sales) {
    const p = productBySku.get(s.product)!;
    const mp = s.marketplace as MarketplaceCode;
    out.push(
      stmt(
        `INSERT INTO sale (id, marketplace_code, product_id, date, qty, unit_price, external_id, source)
         VALUES (:id, :mp, :p, :date, :qty, :price, :ext, 'seed')`,
        { id: s.id, mp, p: p.id, date: s.date, qty: s.qty, price: rub(s.unit_price), ext: s.external_id },
      ),
    );
    for (const [type, amount] of Object.entries(s.expenses)) {
      out.push(
        stmt(
          `INSERT INTO expense (id, marketplace_code, product_id, sale_id, date, type, amount, source)
           VALUES (:id, :mp, :p, :sale, :date, :type, :amount, 'seed')`,
          { id: expenseId++, mp, p: p.id, sale: s.id, date: s.date, type, amount: rub(amount) },
        ),
      );
    }
    // The seed sales came from the marketplaces, so they carry the same external ids as the mock API
    // and the same hash: the first sync recognises them as already known.
    const normalized = {
      externalSku: p.listings[mp],
      date: s.date,
      qty: s.qty,
      unitPrice: rub(s.unit_price),
      commission: rub(s.expenses.commission),
      logistics: rub(s.expenses.logistics),
      advertising: rub(s.expenses.advertising),
    };
    out.push(
      stmt(
        `INSERT INTO external_record (marketplace_code, external_id, external_sku, payload_hash, payload, status, updated_at)
         VALUES (:mp, :ext, :sku, :hash, :payload, 'imported', :at)`,
        { mp, ext: s.external_id, sku: normalized.externalSku, hash: await hashSale(normalized), payload: JSON.stringify(normalized), at: now },
      ),
    );
    events.get(p.id)!.sales.push({ id: s.id, date: s.date, qty: s.qty });
  }
  let auditId = 1;
  for (const p of seed.products) {
    const fifo = runFifo(events.get(p.id)!);
    out.push(...allocationStatements(p.id, fifo));
    out.push(
      auditStatement(
        auditId++,
        { action: 'seed', entity: 'product', summary: `Загружены тестовые данные: «${p.name}»` },
        'seed',
        p.id,
        null,
        totalCost(fifo.allocations),
      ),
    );
  }
  return out;
}

export async function seedIfEmpty(db: Db): Promise<boolean> {
  const any = await db.first('SELECT 1 AS x FROM product LIMIT 1');
  if (any) return false;
  try {
    await db.batch(await seedStatements());
  } catch (e) {
    // Two fresh instances may seed at the same moment; ids are fixed, so the second batch fails as a whole.
    if (!(await db.first('SELECT 1 AS x FROM product LIMIT 1'))) throw e;
    return false;
  }
  return true;
}

/** Demo button "reset to test data": wipe and seed in one transaction. */
export async function resetToSeed(db: Db): Promise<void> {
  await db.batch([...TABLES.map((t) => stmt(`DELETE FROM ${t}`)), ...(await seedStatements())]);
}
