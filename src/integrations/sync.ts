// Idempotent import of marketplace operations.
// Key: (marketplace, external_id). Same hash -> skip; new id -> insert; different hash -> the marketplace changed
// the operation after the fact: update it, recalculate FIFO, write it to the journal. Unknown article -> keep the
// record as "unmatched" and do not touch accounting until someone maps the article to a product.
// The whole run (operations, recalculation, run statistics, journal) is one atomic batch.

import { commit, Ids, type CommitResult } from '../accounting/commit';
import type { ProductEvents } from '../accounting/fifo';
import { saleExpenseStatements } from '../accounting/operations';
import { stmt, type Db, type Stmt } from '../db/db';
import { dateRu, mpName, qty as fmtQty, rub } from '../format';
import { ozon } from './ozon';
import { hashSale, type ExternalSale, type MarketplaceAdapter, type Period } from './types';
import { wb } from './wb';

export const ADAPTERS: Record<'ozon' | 'wb', MarketplaceAdapter> = { ozon, wb };

export interface SyncResult {
  runId: number;
  fetched: number;
  inserted: number;
  updated: number;
  unchanged: number;
  unmatched: number;
  commit: CommitResult;
}

interface Known {
  saleId: number;
  productId: number;
  date: string;
  qty: number;
  unitPrice: number;
  commission: number;
  logistics: number;
  advertising: number;
}

function diff(old: Known, op: ExternalSale): string {
  const parts: string[] = [];
  if (old.date !== op.date) parts.push(`дата ${dateRu(old.date)} → ${dateRu(op.date)}`);
  if (old.qty !== op.qty) parts.push(`количество ${old.qty} → ${op.qty}`);
  for (const [k, label] of [['unitPrice', 'цена'], ['commission', 'комиссия'], ['logistics', 'логистика'], ['advertising', 'реклама']] as const) {
    if (old[k] !== op[k]) parts.push(`${label} ${rub(old[k])} → ${rub(op[k])}`);
  }
  return parts.join(', ') || 'служебные поля';
}

export async function syncMarketplace(db: Db, adapter: MarketplaceAdapter, period: Period): Promise<SyncResult> {
  const mp = adapter.code;
  const startedAt = new Date().toISOString();
  const ops = adapter.normalize(await adapter.fetchOperations(period));

  const [listings, records, known] = await Promise.all([
    db.all<{ external_sku: string; product_id: number }>(
      'SELECT external_sku, product_id FROM marketplace_listing WHERE marketplace_code = :mp',
      { mp },
    ),
    db.all<{ external_id: string; payload_hash: string; status: string }>(
      'SELECT external_id, payload_hash, status FROM external_record WHERE marketplace_code = :mp',
      { mp },
    ),
    db.all<Known & { external_id: string }>(
      `SELECT s.external_id, s.id AS saleId, s.product_id AS productId, s.date, s.qty, s.unit_price AS unitPrice,
         COALESCE((SELECT SUM(amount) FROM expense e WHERE e.sale_id = s.id AND e.type = 'commission'), 0) AS commission,
         COALESCE((SELECT SUM(amount) FROM expense e WHERE e.sale_id = s.id AND e.type = 'logistics'), 0) AS logistics,
         COALESCE((SELECT SUM(amount) FROM expense e WHERE e.sale_id = s.id AND e.type = 'advertising'), 0) AS advertising
       FROM sale s WHERE s.marketplace_code = :mp AND s.external_id IS NOT NULL`,
      { mp },
    ),
  ]);
  const productBySku = new Map(listings.map((l) => [l.external_sku, l.product_id]));
  const recordById = new Map(records.map((r) => [r.external_id, r]));
  const saleByExt = new Map(known.map((k) => [k.external_id, k]));

  const ids = new Ids(db);
  const runId = await ids.take('import_run');
  const counts = { fetched: ops.length, inserted: 0, updated: 0, unchanged: 0, unmatched: 0 };
  const statements: Stmt[] = [];
  const mutations: ((m: Map<number, ProductEvents>) => void)[] = [];
  const products = new Set<number>();
  const notes = new Map<number, string[]>();
  const note = (p: number, text: string) => notes.set(p, [...(notes.get(p) ?? []), text]);
  const now = new Date().toISOString();

  const record = (op: ExternalSale, hash: string, status: 'imported' | 'unmatched') =>
    stmt(
      `INSERT INTO external_record (marketplace_code, external_id, external_sku, payload_hash, payload, status, import_run_id, updated_at)
       VALUES (:mp, :ext, :sku, :hash, :payload, :status, :run, :at)
       ON CONFLICT (marketplace_code, external_id) DO UPDATE SET
         external_sku = excluded.external_sku, payload_hash = excluded.payload_hash, payload = excluded.payload,
         status = excluded.status, import_run_id = excluded.import_run_id, updated_at = excluded.updated_at`,
      { mp, ext: op.externalId, sku: op.externalSku, hash, payload: JSON.stringify({ ...op, raw: op.raw }), status, run: runId, at: now },
    );

  for (const op of ops) {
    const hash = await hashSale(op);
    const rec = recordById.get(op.externalId);
    const productId = productBySku.get(op.externalSku);

    if (productId === undefined) {
      counts.unmatched++;
      if (!rec || rec.payload_hash !== hash || rec.status !== 'unmatched') statements.push(record(op, hash, 'unmatched'));
      continue;
    }

    const old = saleByExt.get(op.externalId);
    if (old && rec?.status === 'imported' && rec.payload_hash === hash) {
      counts.unchanged++;
      continue;
    }

    const expenses = (saleId: number) =>
      saleExpenseStatements({ expense: () => ids.take('expense') }, { ...op, id: saleId, marketplace: mp, productId, source: mp });

    if (!old) {
      const id = await ids.take('sale');
      statements.push(
        stmt(
          `INSERT INTO sale (id, marketplace_code, product_id, date, qty, unit_price, external_id, source)
           VALUES (:id, :mp, :p, :date, :qty, :price, :ext, :mp)`,
          { id, mp, p: productId, date: op.date, qty: op.qty, price: op.unitPrice, ext: op.externalId },
        ),
        ...(await expenses(id)),
      );
      mutations.push((m) => m.get(productId)!.sales.push({ id, date: op.date, qty: op.qty }));
      products.add(productId);
      note(productId, `новая продажа #${id} (${op.externalId}): ${dateRu(op.date)}, ${fmtQty(op.qty)} × ${rub(op.unitPrice)}`);
      counts.inserted++;
    } else {
      statements.push(
        stmt('DELETE FROM expense WHERE sale_id = :id', { id: old.saleId }),
        stmt('UPDATE sale SET product_id = :p, date = :date, qty = :qty, unit_price = :price WHERE id = :id', {
          id: old.saleId, p: productId, date: op.date, qty: op.qty, price: op.unitPrice,
        }),
        stmt('UPDATE expense SET product_id = :p WHERE return_id IN (SELECT id FROM sale_return WHERE sale_id = :id)', {
          id: old.saleId, p: productId,
        }),
        ...(await expenses(old.saleId)),
      );
      mutations.push((m) => {
        const from = m.get(old.productId)!;
        const moved = from.returns.filter((r) => r.saleId === old.saleId);
        from.sales = from.sales.filter((s) => s.id !== old.saleId);
        from.returns = from.returns.filter((r) => r.saleId !== old.saleId);
        const to = m.get(productId)!;
        to.sales.push({ id: old.saleId, date: op.date, qty: op.qty });
        to.returns.push(...moved);
      });
      products.add(old.productId);
      products.add(productId);
      note(productId, `изменено маркетплейсом задним числом: продажа #${old.saleId} (${op.externalId}): ${diff(old, op)}`);
      counts.updated++;
    }
    statements.push(record(op, hash, 'imported'));
  }

  // import_run goes first: external_record rows reference it.
  statements.unshift(
    stmt(
      `INSERT INTO import_run (id, marketplace_code, period_from, period_to, started_at, finished_at, fetched, inserted, updated, unchanged, unmatched)
       VALUES (:id, :mp, :from, :to, :started, :finished, :fetched, :inserted, :updated, :unchanged, :unmatched)`,
      { id: runId, mp, from: period.from, to: period.to, started: startedAt, finished: new Date().toISOString(), ...counts },
    ),
  );

  const totals =
    `${mpName(mp)}: получено ${counts.fetched}, новых ${counts.inserted}, изменено ${counts.updated}, ` +
    `без изменений ${counts.unchanged}, нераспознано ${counts.unmatched}`;
  const result = await commit(
    db,
    {
      products: [...products],
      apply: (m) => mutations.forEach((f) => f(m)),
      statements,
      source: mp,
      audit: (p) => ({ action: 'sync', entity: 'sale', summary: `${mpName(mp)}: ${(notes.get(p) ?? ['пересчёт после переноса продажи']).join('; ')}` }),
      auditGeneral: { action: 'sync', entity: 'import_run', summary: totals },
    },
    ids,
  );
  return { runId, ...counts, commit: result };
}
