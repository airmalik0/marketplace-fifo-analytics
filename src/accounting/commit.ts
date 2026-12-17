// Every write goes through commit(): apply the change in memory, rerun FIFO for each touched product,
// refuse manual edits that create a shortage, then write the operation, the new cost allocations and
// the audit record in one atomic batch.

import { stmt, type Db, type Stmt } from '../db/db';
import { dayMonth, rub } from '../format';
import { newShortages, runFifo, totalCost, type FifoResult, type ProductEvents } from './fifo';

export type Source = 'manual' | 'seed' | 'ozon' | 'wb';

/** A business rule refused the write. Nothing was saved; the message is shown to the user as is. */
export class Refused extends Error {
  constructor(message: string, readonly status: 404 | 409 | 422 = 422) {
    super(message);
  }
}

export interface AuditEntry {
  action: string;
  entity: string;
  summary: string;
}

export interface Change {
  /** Products whose FIFO has to be recalculated. */
  products: number[];
  /** Applies the change to in-memory events of those products (same thing the SQL statements do). */
  apply(events: Map<number, ProductEvents>): void;
  /** SQL of the operation itself. */
  statements: Stmt[];
  source: Source;
  audit: (productId: number) => AuditEntry;
  /** Extra audit line not tied to one product (for example the totals of a sync run). */
  auditGeneral?: AuditEntry;
}

export interface CommitResult {
  auditIds: number[];
  products: { productId: number; name: string; cogsBefore: number; cogsAfter: number; shortageQty: number }[];
}

/** Hands out ids before the batch, so rows inserted in one batch can reference each other. */
export class Ids {
  // The MAX(id) query is cached as a promise: concurrent take() calls (Promise.all) must not read it twice
  // and hand out the same id.
  private readonly base = new Map<string, Promise<number>>();
  private readonly used = new Map<string, number>();
  constructor(private readonly db: Db) {}

  async take(table: 'product' | 'marketplace_listing' | 'receipt' | 'sale' | 'sale_return' | 'expense' | 'audit_log' | 'import_run'): Promise<number> {
    let base = this.base.get(table);
    if (!base) {
      base = this.db.first<{ m: number }>(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`).then((r) => (r?.m ?? 0) + 1);
      this.base.set(table, base);
    }
    const start = await base;
    const n = this.used.get(table) ?? 0;
    this.used.set(table, n + 1);
    return start + n;
  }
}

interface ProductState {
  id: number;
  name: string;
  rev: number;
  events: ProductEvents;
}

export async function loadProduct(db: Db, productId: number): Promise<ProductState> {
  const p = await db.first<{ id: number; name: string; rev: number }>('SELECT id, name, rev FROM product WHERE id = :p', {
    p: productId,
  });
  if (!p) throw new Refused(`Товар #${productId} не найден`, 404);
  const [receipts, sales, returns] = await Promise.all([
    db.all<{ id: number; date: string; qty: number; unitCost: number }>(
      'SELECT id, date, qty, unit_cost AS unitCost FROM receipt WHERE product_id = :p',
      { p: productId },
    ),
    db.all<{ id: number; date: string; qty: number }>('SELECT id, date, qty FROM sale WHERE product_id = :p', {
      p: productId,
    }),
    db.all<{ id: number; saleId: number; date: string; qty: number }>(
      `SELECT r.id, r.sale_id AS saleId, r.date, r.qty
       FROM sale_return r JOIN sale s ON s.id = r.sale_id WHERE s.product_id = :p`,
      { p: productId },
    ),
  ]);
  return { id: p.id, name: p.name, rev: p.rev, events: { receipts, sales, returns } };
}

const cloneEvents = (e: ProductEvents): ProductEvents => ({
  receipts: e.receipts.map((x) => ({ ...x })),
  sales: e.sales.map((x) => ({ ...x })),
  returns: e.returns.map((x) => ({ ...x })),
});

export function allocationStatements(productId: number, result: FifoResult): Stmt[] {
  return result.allocations.map((a) =>
    stmt(
      `INSERT INTO cost_allocation (product_id, receipt_id, sale_id, return_id, date, qty, unit_cost)
       VALUES (:product, :receipt, :sale, :ret, :date, :qty, :cost)`,
      { product: productId, receipt: a.receiptId, sale: a.saleId, ret: a.returnId, date: a.date, qty: a.qty, cost: a.unitCost },
    ),
  );
}

export function auditStatement(id: number, entry: AuditEntry, source: Source, productId: number | null, before: number | null, after: number | null): Stmt {
  return stmt(
    `INSERT INTO audit_log (id, created_at, action, entity, product_id, summary, cogs_before, cogs_after, source)
     VALUES (:id, :at, :action, :entity, :product, :summary, :before, :after, :source)`,
    { id, at: new Date().toISOString(), ...entry, product: productId, before, after, source },
  );
}

export async function commit(db: Db, change: Change, ids = new Ids(db)): Promise<CommitResult> {
  const productIds = [...new Set(change.products)];
  const states = await Promise.all(productIds.map((p) => loadProduct(db, p)));

  const after = new Map<number, ProductEvents>(states.map((s) => [s.id, cloneEvents(s.events)]));
  change.apply(after);

  const results = states.map((s) => {
    const before = runFifo(s.events);
    let next: FifoResult;
    try {
      next = runFifo(after.get(s.id)!);
    } catch {
      throw new Refused('Возврат не может быть раньше своей продажи или больше проданного количества');
    }
    return { state: s, before, next };
  });

  if (change.source === 'manual') {
    for (const { state, before, next } of results) {
      const s = newShortages(before, next)[0];
      if (s) {
        const isNew = !state.events.sales.some((x) => x.id === s.saleId);
        throw new Refused(
          `Не хватает товара: на ${dayMonth(s.date)} доступно ${s.available} шт «${state.name}», ` +
            `а ${isNew ? 'новой продаже' : `продаже #${s.saleId}`} нужно ${s.available + s.qty} шт. ` +
            'Ничего не записано: сначала внесите поступление.',
        );
      }
    }
  }

  const batch: Stmt[] = [];
  // Optimistic lock: if someone recalculated the product after we read it, rev differs, the UPDATE writes NULL
  // into a NOT NULL column and the whole batch is rolled back.
  for (const { state } of results) {
    batch.push(
      stmt('UPDATE product SET rev = CASE WHEN rev = :rev THEN rev + 1 ELSE NULL END WHERE id = :id', {
        rev: state.rev,
        id: state.id,
      }),
    );
    batch.push(stmt('DELETE FROM cost_allocation WHERE product_id = :id', { id: state.id }));
  }
  batch.push(...change.statements);
  const out: CommitResult = { auditIds: [], products: [] };
  for (const { state, before, next } of results) {
    batch.push(...allocationStatements(state.id, next));
    const cogsBefore = totalCost(before.allocations);
    const cogsAfter = totalCost(next.allocations);
    const auditId = await ids.take('audit_log');
    batch.push(auditStatement(auditId, change.audit(state.id), change.source, state.id, cogsBefore, cogsAfter));
    out.auditIds.push(auditId);
    out.products.push({
      productId: state.id,
      name: state.name,
      cogsBefore,
      cogsAfter,
      shortageQty: next.shortages.reduce((s, x) => s + x.qty, 0),
    });
  }
  if (change.auditGeneral) {
    const auditId = await ids.take('audit_log');
    batch.push(auditStatement(auditId, change.auditGeneral, change.source, null, null, null));
    out.auditIds.unshift(auditId);
  }

  try {
    await db.batch(batch);
  } catch (e) {
    // product.rev: someone recalculated the same product after we read it.
    // UNIQUE on an id: another write took the same pre-assigned id a moment earlier (ids are handed out before the batch).
    if (String(e).includes('product.rev') || /UNIQUE constraint failed: \w+\.id\b/.test(String(e))) {
      throw new Refused('Данные только что изменились в другом окне. Обновите страницу и повторите.', 409);
    }
    throw e;
  }
  return out;
}

/** Text for the flash message after a write: "Пересчитано: себестоимость «Товар А» 2 800 ₽ → 2 200 ₽". */
export function recalcMessage(rows: { name: string | null; cogs_before: number | null; cogs_after: number | null }[]): string[] {
  return rows
    .filter((r) => r.name !== null && r.cogs_before !== null && r.cogs_after !== null)
    .map((r) =>
      r.cogs_before === r.cogs_after
        ? `Пересчитано: себестоимость «${r.name}» не изменилась, ${rub(r.cogs_after)}`
        : `Пересчитано: себестоимость «${r.name}» ${rub(r.cogs_before)} → ${rub(r.cogs_after)}`,
    );
}
