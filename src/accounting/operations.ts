// Business operations: receipts, sales, returns, products. Each one validates, describes its SQL and
// its in-memory effect on FIFO events, and hands both to commit().

import { stmt, type Db, type Stmt } from '../db/db';
import { dateRu, mpName, qty as fmtQty, rub, type MarketplaceCode } from '../format';
import { commit, Ids, Refused, type CommitResult, type Source } from './commit';
import type { ProductEvents } from './fifo';

export interface ReceiptInput {
  productId: number;
  date: string;
  qty: number;
  unitCost: number; // kopecks
}

export interface SaleExpenses {
  commission: number;
  logistics: number;
  advertising: number;
}

export interface SaleInput extends SaleExpenses {
  marketplace: MarketplaceCode;
  productId: number;
  date: string;
  qty: number;
  unitPrice: number; // kopecks
}

export interface ReturnInput {
  saleId: number;
  date: string;
  qty: number;
  returnLogistics: number;
}

interface SaleRow {
  id: number;
  marketplace_code: MarketplaceCode;
  product_id: number;
  date: string;
  qty: number;
  unit_price: number;
  external_id: string | null;
  source: Source;
}

const productName = async (db: Db, id: number) => {
  const p = await db.first<{ name: string }>('SELECT name FROM product WHERE id = :id', { id });
  if (!p) throw new Refused(`Товар #${id} не найден`, 404);
  return p.name;
};

async function getSale(db: Db, id: number): Promise<SaleRow> {
  const s = await db.first<SaleRow>('SELECT * FROM sale WHERE id = :id', { id });
  if (!s) throw new Refused(`Продажа #${id} не найдена`, 404);
  return s;
}

async function getReceipt(db: Db, id: number) {
  const r = await db.first<{ id: number; product_id: number; date: string; qty: number; unit_cost: number }>(
    'SELECT * FROM receipt WHERE id = :id',
    { id },
  );
  if (!r) throw new Refused(`Поступление #${id} не найдено`, 404);
  return r;
}

const returnsOf = (db: Db, saleId: number) =>
  db.all<{ id: number; date: string; qty: number }>('SELECT id, date, qty FROM sale_return WHERE sale_id = :id', {
    id: saleId,
  });

const ev = (m: Map<number, ProductEvents>, productId: number) => m.get(productId)!;

// ---------- receipts ----------

export async function createReceipt(db: Db, input: ReceiptInput, source: Source = 'manual'): Promise<CommitResult> {
  const name = await productName(db, input.productId);
  const ids = new Ids(db);
  const id = await ids.take('receipt');
  const summary = `Поступление #${id}: «${name}», ${dateRu(input.date)}, ${fmtQty(input.qty)} × ${rub(input.unitCost)}`;
  return commit(
    db,
    {
      products: [input.productId],
      apply: (m) => ev(m, input.productId).receipts.push({ id, date: input.date, qty: input.qty, unitCost: input.unitCost }),
      statements: [
        stmt('INSERT INTO receipt (id, product_id, date, qty, unit_cost, source) VALUES (:id, :p, :date, :qty, :cost, :source)', {
          id, p: input.productId, date: input.date, qty: input.qty, cost: input.unitCost, source,
        }),
      ],
      source,
      audit: () => ({ action: 'create', entity: 'receipt', summary }),
    },
    ids,
  );
}

export async function updateReceipt(db: Db, id: number, input: ReceiptInput): Promise<CommitResult> {
  const old = await getReceipt(db, id);
  const name = await productName(db, input.productId);
  const summary =
    `Поступление #${id} изменено: «${name}», ${dateRu(input.date)}, ${fmtQty(input.qty)} × ${rub(input.unitCost)}` +
    ` (было ${dateRu(old.date)}, ${fmtQty(old.qty)} × ${rub(old.unit_cost)})`;
  return commit(db, {
    products: [old.product_id, input.productId],
    apply: (m) => {
      const from = ev(m, old.product_id);
      from.receipts = from.receipts.filter((r) => r.id !== id);
      ev(m, input.productId).receipts.push({ id, date: input.date, qty: input.qty, unitCost: input.unitCost });
    },
    statements: [
      stmt('UPDATE receipt SET product_id = :p, date = :date, qty = :qty, unit_cost = :cost WHERE id = :id', {
        id, p: input.productId, date: input.date, qty: input.qty, cost: input.unitCost,
      }),
    ],
    source: 'manual',
    audit: () => ({ action: 'update', entity: 'receipt', summary }),
  });
}

export async function deleteReceipt(db: Db, id: number): Promise<CommitResult> {
  const old = await getReceipt(db, id);
  const name = await productName(db, old.product_id);
  return commit(db, {
    products: [old.product_id],
    apply: (m) => {
      const e = ev(m, old.product_id);
      e.receipts = e.receipts.filter((r) => r.id !== id);
    },
    statements: [stmt('DELETE FROM receipt WHERE id = :id', { id })],
    source: 'manual',
    audit: () => ({
      action: 'delete',
      entity: 'receipt',
      summary: `Поступление #${id} удалено: «${name}», ${dateRu(old.date)}, ${fmtQty(old.qty)} × ${rub(old.unit_cost)}`,
    }),
  });
}

// ---------- sales ----------

export function saleExpenseStatements(
  ids: { expense: () => Promise<number> },
  sale: { id: number; marketplace: string; productId: number; date: string; source: Source } & SaleExpenses,
): Promise<Stmt[]> {
  const items = (['commission', 'logistics', 'advertising'] as const).filter((t) => sale[t] !== 0);
  return Promise.all(
    items.map(async (type) =>
      stmt(
        `INSERT INTO expense (id, marketplace_code, product_id, sale_id, date, type, amount, source)
         VALUES (:id, :mp, :p, :sale, :date, :type, :amount, :source)`,
        { id: await ids.expense(), mp: sale.marketplace, p: sale.productId, sale: sale.id, date: sale.date, type, amount: sale[type], source: sale.source },
      ),
    ),
  );
}

const saleSummary = (id: number, s: SaleInput, name: string) =>
  `Продажа #${id}: ${mpName(s.marketplace)}, «${name}», ${dateRu(s.date)}, ${fmtQty(s.qty)} × ${rub(s.unitPrice)}; ` +
  `комиссия ${rub(s.commission)}, логистика ${rub(s.logistics)}, реклама ${rub(s.advertising)}`;

export async function createSale(db: Db, input: SaleInput): Promise<CommitResult> {
  const name = await productName(db, input.productId);
  const ids = new Ids(db);
  const id = await ids.take('sale');
  const expenses = await saleExpenseStatements({ expense: () => ids.take('expense') }, { id, ...input, source: 'manual' });
  return commit(
    db,
    {
      products: [input.productId],
      apply: (m) => ev(m, input.productId).sales.push({ id, date: input.date, qty: input.qty }),
      statements: [
        stmt(
          `INSERT INTO sale (id, marketplace_code, product_id, date, qty, unit_price, source)
           VALUES (:id, :mp, :p, :date, :qty, :price, 'manual')`,
          { id, mp: input.marketplace, p: input.productId, date: input.date, qty: input.qty, price: input.unitPrice },
        ),
        ...expenses,
      ],
      source: 'manual',
      audit: () => ({ action: 'create', entity: 'sale', summary: saleSummary(id, input, name) }),
    },
    ids,
  );
}

export async function updateSale(db: Db, id: number, input: SaleInput): Promise<CommitResult> {
  const old = await getSale(db, id);
  const name = await productName(db, input.productId);
  const returns = await returnsOf(db, id);
  const returned = returns.reduce((s, r) => s + r.qty, 0);
  if (input.qty < returned) throw new Refused(`По продаже уже возвращено ${fmtQty(returned)}, количество не может быть меньше`);
  const firstReturn = returns.map((r) => r.date).sort()[0];
  if (firstReturn && input.date > firstReturn) {
    throw new Refused(`Дата продажи не может быть позже возврата от ${dateRu(firstReturn)}`);
  }
  const ids = new Ids(db);
  const expenses = await saleExpenseStatements({ expense: () => ids.take('expense') }, { id, ...input, source: old.source });
  return commit(
    db,
    {
      products: [old.product_id, input.productId],
      apply: (m) => {
        const from = ev(m, old.product_id);
        const moved = from.returns.filter((r) => r.saleId === id);
        from.sales = from.sales.filter((s) => s.id !== id);
        from.returns = from.returns.filter((r) => r.saleId !== id);
        const to = ev(m, input.productId);
        to.sales.push({ id, date: input.date, qty: input.qty });
        to.returns.push(...moved);
      },
      statements: [
        stmt('DELETE FROM expense WHERE sale_id = :id', { id }),
        stmt(
          `UPDATE sale SET marketplace_code = :mp, product_id = :p, date = :date, qty = :qty, unit_price = :price
           WHERE id = :id`,
          { id, mp: input.marketplace, p: input.productId, date: input.date, qty: input.qty, price: input.unitPrice },
        ),
        stmt(
          `UPDATE expense SET product_id = :p, marketplace_code = :mp
           WHERE return_id IN (SELECT id FROM sale_return WHERE sale_id = :id)`,
          { id, p: input.productId, mp: input.marketplace },
        ),
        ...expenses,
      ],
      source: 'manual',
      audit: () => ({
        action: 'update',
        entity: 'sale',
        summary: `${saleSummary(id, input, name)} (было ${dateRu(old.date)}, ${fmtQty(old.qty)} × ${rub(old.unit_price)})`,
      }),
    },
    ids,
  );
}

export async function deleteSale(db: Db, id: number): Promise<CommitResult> {
  const old = await getSale(db, id);
  const name = await productName(db, old.product_id);
  if ((await returnsOf(db, id)).length > 0) {
    throw new Refused(`У продажи #${id} есть возвраты: сначала удалите их`);
  }
  return commit(db, {
    products: [old.product_id],
    apply: (m) => {
      const e = ev(m, old.product_id);
      e.sales = e.sales.filter((s) => s.id !== id);
    },
    statements: [
      stmt('DELETE FROM expense WHERE sale_id = :id', { id }),
      stmt('DELETE FROM external_record WHERE marketplace_code = :mp AND external_id = :ext', {
        mp: old.marketplace_code,
        ext: old.external_id,
      }),
      stmt('DELETE FROM sale WHERE id = :id', { id }),
    ],
    source: 'manual',
    audit: () => ({
      action: 'delete',
      entity: 'sale',
      summary: `Продажа #${id} удалена: ${mpName(old.marketplace_code)}, «${name}», ${dateRu(old.date)}, ${fmtQty(old.qty)} × ${rub(old.unit_price)}`,
    }),
  });
}

// ---------- returns ----------

export async function createReturn(db: Db, input: ReturnInput): Promise<CommitResult> {
  const sale = await getSale(db, input.saleId);
  const name = await productName(db, sale.product_id);
  const returned = (await returnsOf(db, sale.id)).reduce((s, r) => s + r.qty, 0);
  if (input.qty > sale.qty - returned) {
    throw new Refused(`По продаже #${sale.id} можно вернуть не больше ${fmtQty(sale.qty - returned)}`);
  }
  if (input.date < sale.date) throw new Refused(`Возврат не может быть раньше продажи (${dateRu(sale.date)})`);
  const ids = new Ids(db);
  const id = await ids.take('sale_return');
  const statements = [
    stmt('INSERT INTO sale_return (id, sale_id, date, qty, source) VALUES (:id, :sale, :date, :qty, :source)', {
      id, sale: sale.id, date: input.date, qty: input.qty, source: 'manual',
    }),
  ];
  if (input.returnLogistics !== 0) {
    statements.push(
      stmt(
        `INSERT INTO expense (id, marketplace_code, product_id, return_id, date, type, amount, source)
         VALUES (:id, :mp, :p, :ret, :date, 'return_logistics', :amount, 'manual')`,
        { id: await ids.take('expense'), mp: sale.marketplace_code, p: sale.product_id, ret: id, date: input.date, amount: input.returnLogistics },
      ),
    );
  }
  return commit(
    db,
    {
      products: [sale.product_id],
      apply: (m) => ev(m, sale.product_id).returns.push({ id, saleId: sale.id, date: input.date, qty: input.qty }),
      statements,
      source: 'manual',
      audit: () => ({
        action: 'create',
        entity: 'return',
        summary:
          `Возврат #${id} по продаже #${sale.id}: «${name}», ${mpName(sale.marketplace_code)}, ${dateRu(input.date)}, ` +
          `${fmtQty(input.qty)} × ${rub(sale.unit_price)}; обратная логистика ${rub(input.returnLogistics)}`,
      }),
    },
    ids,
  );
}

export async function deleteReturn(db: Db, id: number): Promise<CommitResult> {
  const r = await db.first<{ id: number; sale_id: number; date: string; qty: number }>('SELECT * FROM sale_return WHERE id = :id', { id });
  if (!r) throw new Refused(`Возврат #${id} не найден`, 404);
  const sale = await getSale(db, r.sale_id);
  const name = await productName(db, sale.product_id);
  return commit(db, {
    products: [sale.product_id],
    apply: (m) => {
      const e = ev(m, sale.product_id);
      e.returns = e.returns.filter((x) => x.id !== id);
    },
    statements: [
      stmt('DELETE FROM expense WHERE return_id = :id', { id }),
      stmt('DELETE FROM sale_return WHERE id = :id', { id }),
    ],
    source: 'manual',
    audit: () => ({
      action: 'delete',
      entity: 'return',
      summary: `Возврат #${id} удалён: «${name}», ${dateRu(r.date)}, ${fmtQty(r.qty)}`,
    }),
  });
}

// ---------- products ----------

export interface ProductInput {
  sku: string;
  name: string;
  ozonSku: string;
  wbSku: string;
}

export async function createProduct(db: Db, input: ProductInput): Promise<{ productId: number; auditId: number }> {
  if (await db.first('SELECT 1 FROM product WHERE sku = :sku', { sku: input.sku })) {
    throw new Refused(`Артикул ${input.sku} уже есть`);
  }
  for (const [mp, ext] of [['ozon', input.ozonSku], ['wb', input.wbSku]] as const) {
    if (ext && (await db.first('SELECT 1 FROM marketplace_listing WHERE marketplace_code = :mp AND external_sku = :ext', { mp, ext }))) {
      throw new Refused(`ID ${ext} на ${mpName(mp)} уже привязан к другому товару`);
    }
  }
  const ids = new Ids(db);
  const id = await ids.take('product');
  const statements: Stmt[] = [stmt('INSERT INTO product (id, sku, name) VALUES (:id, :sku, :name)', { id, sku: input.sku, name: input.name })];
  for (const [mp, ext] of [['ozon', input.ozonSku], ['wb', input.wbSku]] as const) {
    if (ext) {
      statements.push(
        stmt('INSERT INTO marketplace_listing (product_id, marketplace_code, external_sku) VALUES (:p, :mp, :ext)', { p: id, mp, ext }),
      );
    }
  }
  const auditId = await ids.take('audit_log');
  statements.push(
    stmt(
      `INSERT INTO audit_log (id, created_at, action, entity, product_id, summary, source)
       VALUES (:id, :at, 'create', 'product', :p, :summary, 'manual')`,
      {
        id: auditId,
        at: new Date().toISOString(),
        p: id,
        summary: `Товар «${input.name}» (${input.sku}), Ozon ${input.ozonSku || 'нет'}, WB ${input.wbSku || 'нет'}`,
      },
    ),
  );
  await db.batch(statements);
  return { productId: id, auditId };
}
