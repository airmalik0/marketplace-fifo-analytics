// Read models for the operations, products and journal pages.

import type { Db } from '../db/db';
import { recalcMessage } from '../accounting/commit';

export interface ProductOpt {
  id: number;
  sku: string;
  name: string;
}

export const productOptions = (db: Db) => db.all<ProductOpt>('SELECT id, sku, name FROM product ORDER BY name');

export async function operationsData(db: Db) {
  const [products, receipts, sales, lots, returns, expenses] = await Promise.all([
    productOptions(db),
    db.all<{ id: number; date: string; product_id: number; product_name: string; qty: number; unit_cost: number; remaining: number; source: string }>(
      `SELECT r.id, r.date, r.product_id, p.name AS product_name, r.qty, r.unit_cost, r.source,
              r.qty - COALESCE((SELECT SUM(ca.qty) FROM cost_allocation ca WHERE ca.receipt_id = r.id), 0) AS remaining
       FROM receipt r JOIN product p ON p.id = r.product_id
       ORDER BY r.date DESC, r.id DESC`,
    ),
    db.all<{
      id: number; date: string; marketplace_code: string; product_id: number; product_name: string; qty: number;
      unit_price: number; external_id: string | null; source: string; cogs: number; shortage: number; expenses: number; returned: number;
    }>(
      `SELECT s.id, s.date, s.marketplace_code, s.product_id, p.name AS product_name, s.qty, s.unit_price, s.external_id, s.source,
              COALESCE((SELECT SUM(ca.qty * ca.unit_cost) FROM cost_allocation ca WHERE ca.sale_id = s.id AND ca.receipt_id IS NOT NULL), 0) AS cogs,
              COALESCE((SELECT SUM(ca.qty) FROM cost_allocation ca WHERE ca.sale_id = s.id AND ca.receipt_id IS NULL), 0) AS shortage,
              COALESCE((SELECT SUM(e.amount) FROM expense e WHERE e.sale_id = s.id), 0) AS expenses,
              COALESCE((SELECT SUM(r.qty) FROM sale_return r WHERE r.sale_id = s.id), 0) AS returned
       FROM sale s JOIN product p ON p.id = s.product_id
       ORDER BY s.date DESC, s.id DESC`,
    ),
    db.all<{ sale_id: number; receipt_id: number | null; receipt_date: string | null; qty: number; unit_cost: number | null }>(
      `SELECT ca.sale_id, ca.receipt_id, rc.date AS receipt_date, ca.qty, ca.unit_cost
       FROM cost_allocation ca LEFT JOIN receipt rc ON rc.id = ca.receipt_id
       WHERE ca.sale_id IS NOT NULL ORDER BY ca.id`,
    ),
    db.all<{ id: number; date: string; sale_id: number; marketplace_code: string; product_name: string; qty: number; unit_price: number; cogs: number; logistics: number }>(
      `SELECT r.id, r.date, r.sale_id, s.marketplace_code, p.name AS product_name, r.qty, s.unit_price,
              COALESCE((SELECT SUM(ca.qty * ca.unit_cost) FROM cost_allocation ca WHERE ca.return_id = r.id), 0) AS cogs,
              COALESCE((SELECT SUM(e.amount) FROM expense e WHERE e.return_id = r.id), 0) AS logistics
       FROM sale_return r JOIN sale s ON s.id = r.sale_id JOIN product p ON p.id = s.product_id
       ORDER BY r.date DESC, r.id DESC`,
    ),
    db.all<{ id: number; date: string; marketplace_code: string; product_name: string | null; type: string; amount: number; sale_id: number | null; return_id: number | null }>(
      `SELECT e.id, e.date, e.marketplace_code, p.name AS product_name, e.type, e.amount, e.sale_id, e.return_id
       FROM expense e LEFT JOIN product p ON p.id = e.product_id
       ORDER BY e.date DESC, e.id DESC`,
    ),
  ]);
  return { products, receipts, sales, lots, returns, expenses };
}

export type OperationsData = Awaited<ReturnType<typeof operationsData>>;

export const getReceiptRow = (db: Db, id: number) =>
  db.first<{ id: number; product_id: number; date: string; qty: number; unit_cost: number }>('SELECT * FROM receipt WHERE id = :id', { id });

export async function getSaleForm(db: Db, id: number) {
  const s = await db.first<{ id: number; marketplace_code: string; product_id: number; date: string; qty: number; unit_price: number; external_id: string | null }>(
    'SELECT * FROM sale WHERE id = :id',
    { id },
  );
  if (!s) return null;
  const ex = await db.all<{ type: string; amount: number }>('SELECT type, SUM(amount) AS amount FROM expense WHERE sale_id = :id GROUP BY type', { id });
  const get = (t: string) => ex.find((e) => e.type === t)?.amount ?? 0;
  return { ...s, commission: get('commission'), logistics: get('logistics'), advertising: get('advertising') };
}

/** Flash text for the audit rows written by the last action (ids come in the redirect URL). */
export async function flashFor(db: Db, done: string | undefined): Promise<string[]> {
  const ids = (done ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20);
  if (!ids.length) return [];
  const rows = await db.all<{ name: string | null; cogs_before: number | null; cogs_after: number | null; summary: string }>(
    `SELECT p.name, a.cogs_before, a.cogs_after, a.summary
     FROM audit_log a LEFT JOIN product p ON p.id = a.product_id
     WHERE a.id IN (${ids.map((_, i) => `:id${i}`).join(', ')}) ORDER BY a.product_id IS NOT NULL, a.id`,
    Object.fromEntries(ids.map((id, i) => [`id${i}`, id])),
  );
  const recalc = recalcMessage(rows);
  return [...new Set(rows.map((r) => r.summary)), ...recalc];
}

export const journal = (db: Db) =>
  db.all<{ id: number; created_at: string; action: string; entity: string; product_name: string | null; summary: string; cogs_before: number | null; cogs_after: number | null; source: string }>(
    `SELECT a.*, p.name AS product_name FROM audit_log a LEFT JOIN product p ON p.id = a.product_id
     ORDER BY a.id DESC LIMIT 300`,
  );

export const productsData = (db: Db, today: string) =>
  db.all<{ id: number; sku: string; name: string; ozon: string | null; wb: string | null; stock_qty: number; stock_value: number }>(
    `SELECT p.id, p.sku, p.name,
       (SELECT group_concat(external_sku, ', ') FROM marketplace_listing WHERE product_id = p.id AND marketplace_code = 'ozon') AS ozon,
       (SELECT group_concat(external_sku, ', ') FROM marketplace_listing WHERE product_id = p.id AND marketplace_code = 'wb') AS wb,
       COALESCE((SELECT SUM(r.qty) FROM receipt r WHERE r.product_id = p.id AND r.date <= :today), 0)
         - COALESCE((SELECT SUM(ca.qty) FROM cost_allocation ca WHERE ca.product_id = p.id AND ca.receipt_id IS NOT NULL AND ca.date <= :today), 0) AS stock_qty,
       COALESCE((SELECT SUM(r.qty * r.unit_cost) FROM receipt r WHERE r.product_id = p.id AND r.date <= :today), 0)
         - COALESCE((SELECT SUM(ca.qty * ca.unit_cost) FROM cost_allocation ca WHERE ca.product_id = p.id AND ca.receipt_id IS NOT NULL AND ca.date <= :today), 0) AS stock_value
     FROM product p ORDER BY p.name`,
    { today },
  );
