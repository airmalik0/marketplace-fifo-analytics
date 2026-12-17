// Runs the SQL in sql/reports and shapes the result for the dashboard and the JSON API.
// Totals by product and by marketplace are sums of pnl.sql rows (integers, so no rounding drift).

import controlSql from '../../sql/reports/control.sql';
import ledgerSql from '../../sql/reports/ledger.sql';
import pnlSql from '../../sql/reports/pnl.sql';
import shortagesSql from '../../sql/reports/shortages.sql';
import stockSql from '../../sql/reports/stock.sql';
import type { Db } from '../db/db';
import { dayMonth, expenseName, marginPct, mpName, qty as fmtQty, rub, type MarketplaceCode } from '../format';

export interface Filters {
  from: string;
  to: string;
  mp: MarketplaceCode | null;
  preset: 'all' | 'dec2026' | '7d' | 'custom';
}

export interface PnlRow {
  product_id: number;
  product_name: string;
  marketplace_code: MarketplaceCode;
  qty: number;
  revenue: number;
  cogs: number;
  commission: number;
  logistics: number;
  advertising: number;
  return_logistics: number;
  other: number;
  expenses: number;
  profit: number;
  margin_pct: number | null;
  shortage_qty: number;
}

export interface Totals {
  qty: number;
  revenue: number;
  cogs: number;
  expenses: number;
  profit: number;
  margin: number | null;
  shortageQty: number;
}

export interface StockLot {
  receipt_id: number;
  product_id: number;
  product_name: string;
  date: string;
  bought: number;
  unit_cost: number;
  remaining: number;
  value: number;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: string | undefined): s is string => !!s && ISO.test(s) && !Number.isNaN(Date.parse(s));

/** Today in Moscow time, as YYYY-MM-DD. */
export const todayMsk = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

const shiftDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86400_000).toISOString().slice(0, 10);

export async function resolveFilters(db: Db, q: Record<string, string | undefined>): Promise<Filters> {
  const mp = q.mp === 'ozon' || q.mp === 'wb' ? q.mp : null;
  const today = todayMsk();
  if (q.preset === 'dec2026') return { from: '2026-12-01', to: '2026-12-31', mp, preset: 'dec2026' };
  if (q.preset === '7d') return { from: shiftDays(today, -6), to: today, mp, preset: '7d' };
  if (q.preset !== 'all' && (isDate(q.from) || isDate(q.to))) {
    const from = isDate(q.from) ? q.from : '2000-01-01';
    const to = isDate(q.to) ? q.to : today;
    return from <= to ? { from, to, mp, preset: 'custom' } : { from: to, to: from, mp, preset: 'custom' };
  }
  const b = await db.first<{ min: string | null; max: string | null }>(
    `SELECT MIN(d) AS min, MAX(d) AS max FROM (
       SELECT date AS d FROM receipt UNION ALL SELECT date FROM sale
       UNION ALL SELECT date FROM sale_return UNION ALL SELECT date FROM expense)`,
  );
  const from = b?.min ?? today;
  const to = b?.max && b.max > today ? b.max : today;
  return { from, to, mp, preset: 'all' };
}

export function sumRows(rows: PnlRow[]): Totals {
  const t = rows.reduce(
    (a, r) => ({
      qty: a.qty + r.qty,
      revenue: a.revenue + r.revenue,
      cogs: a.cogs + r.cogs,
      expenses: a.expenses + r.expenses,
      profit: a.profit + r.profit,
      shortageQty: a.shortageQty + r.shortage_qty,
    }),
    { qty: 0, revenue: 0, cogs: 0, expenses: 0, profit: 0, shortageQty: 0 },
  );
  return { ...t, margin: marginPct(t.profit, t.revenue) };
}

function groupBy<K>(rows: PnlRow[], key: (r: PnlRow) => K) {
  const m = new Map<K, PnlRow[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
}

export const pnl = (db: Db, f: Pick<Filters, 'from' | 'to' | 'mp'>) =>
  db.all<PnlRow>(pnlSql, { from: f.from, to: f.to, mp: f.mp });

export const stockLots = (db: Db, to: string, product: number | null = null) =>
  db.all<StockLot>(stockSql, { to, product });

export async function summary(db: Db, f: Filters) {
  const [rows, lots, control, shortages] = await Promise.all([
    pnl(db, f),
    stockLots(db, f.to),
    db.first<{ purchases: number; cogs_to_date: number; shortage_qty: number; unmatched: number; last_sync: string | null }>(
      controlSql,
      { to: f.to },
    ),
    db.all<{ sale_id: number; date: string; marketplace_code: string; product_name: string; qty: number }>(shortagesSql, {
      to: f.to,
    }),
  ]);

  const products = [...groupBy(rows, (r) => r.product_id)].map(([id, rs]) => ({
    productId: id,
    name: rs[0]!.product_name,
    ...sumRows(rs),
  }));
  products.sort((a, b) => b.profit - a.profit);

  const marketplaces = [...groupBy(rows, (r) => r.marketplace_code)].map(([code, rs]) => ({
    code,
    name: mpName(code),
    ...sumRows(rs),
  }));
  marketplaces.sort((a, b) => b.profit - a.profit);

  // Expense matrix: type x marketplace, with the share of that marketplace's revenue.
  const types = ['commission', 'logistics', 'advertising', 'return_logistics', 'other'] as const;
  const expenses = types
    .map((type) => ({
      type,
      name: type === 'other' ? 'Хранение и прочее' : expenseName(type),
      cells: marketplaces.map((m) => {
        const amount = rows.filter((r) => r.marketplace_code === m.code).reduce((s, r) => s + r[type], 0);
        return { code: m.code, amount, share: marginPct(amount, m.revenue) };
      }),
    }))
    .filter((e) => e.cells.some((c) => c.amount !== 0));

  const stockByProduct = [...new Set(lots.map((l) => l.product_id))].map((id) => {
    const ls = lots.filter((l) => l.product_id === id);
    return {
      productId: id,
      name: ls[0]!.product_name,
      qty: ls.reduce((s, l) => s + l.remaining, 0),
      value: ls.reduce((s, l) => s + l.value, 0),
      lots: ls,
    };
  });
  const stockValue = lots.reduce((s, l) => s + l.value, 0);

  const totals = sumRows(rows);
  return {
    filters: f,
    kpi: {
      revenue: totals.revenue,
      cogs: totals.cogs,
      expenses: totals.expenses,
      profit: totals.profit,
      margin: totals.margin,
      stockValue,
      qty: totals.qty,
    },
    products,
    marketplaces,
    rows,
    expenses,
    stock: stockByProduct,
    control: {
      purchases: control?.purchases ?? 0,
      cogsToDate: control?.cogs_to_date ?? 0,
      stockValue,
      balanced: (control?.purchases ?? 0) === (control?.cogs_to_date ?? 0) + stockValue,
      shortageQty: control?.shortage_qty ?? 0,
      shortages,
      unmatched: control?.unmatched ?? 0,
      lastSync: control?.last_sync ?? null,
    },
  };
}

export type Summary = Awaited<ReturnType<typeof summary>>;

// ---------- details ----------

export type Metric = 'revenue' | 'cogs' | 'expense' | 'profit' | 'stock';
export const METRICS: Record<Metric, string> = {
  revenue: 'Выручка',
  cogs: 'Себестоимость FIFO',
  expense: 'Расходы маркетплейсов',
  profit: 'Прибыль',
  stock: 'Деньги в остатках',
};

export interface LedgerRow {
  date: string;
  metric: 'revenue' | 'cogs' | 'expense';
  expense_type: string | null;
  amount: number | null;
  op_type: 'sale' | 'return' | 'expense';
  op_id: number;
  qty: number | null;
  unit_value: number | null;
  receipt_id: number | null;
  receipt_date: string | null;
  product_id: number;
  product_name: string;
  marketplace_code: MarketplaceCode;
}

export interface DetailRow {
  date: string;
  operation: string;
  opType: string;
  opId: number;
  product: string;
  marketplace: string;
  article: string;
  formula: string;
  amount: number | null; // contribution to the chosen metric
}

const opLabel = (r: LedgerRow) =>
  r.op_type === 'sale' ? `Продажа #${r.op_id}` : r.op_type === 'return' ? `Возврат #${r.op_id}` : `Расход #${r.op_id}`;

function formula(r: LedgerRow): string {
  const q = r.qty ?? 0;
  if (r.metric === 'revenue') {
    return q < 0 ? `возврат ${fmtQty(-q)} × ${rub(r.unit_value)}` : `${fmtQty(q)} × ${rub(r.unit_value)}`;
  }
  if (r.metric === 'cogs') {
    if (r.receipt_id === null) return `${fmtQty(Math.abs(q))} без партии: себестоимость не определена`;
    const lot = `партия #${r.receipt_id} от ${dayMonth(r.receipt_date ?? '')}`;
    return q < 0 ? `возврат ${fmtQty(-q)} × ${rub(r.unit_value)} в ${lot}` : `${fmtQty(q)} × ${rub(r.unit_value)}, ${lot}`;
  }
  return expenseName(r.expense_type);
}

const ARTICLE = { revenue: 'Выручка', cogs: 'Себестоимость' } as const;

export async function details(
  db: Db,
  f: Pick<Filters, 'from' | 'to' | 'mp'>,
  metric: Metric | null,
  product: number | null,
): Promise<{ rows: DetailRow[]; total: number }> {
  if (metric === 'stock') {
    const lots = await stockLots(db, f.to, product);
    const rows = lots.map((l) => ({
      date: l.date,
      operation: `Поступление #${l.receipt_id}`,
      opType: 'receipt',
      opId: l.receipt_id,
      product: l.product_name,
      marketplace: 'склад',
      article: 'Остаток партии',
      formula: `${fmtQty(l.remaining)} из ${l.bought} × ${rub(l.unit_cost)}`,
      amount: l.value,
    }));
    return { rows, total: rows.reduce((s, r) => s + (r.amount ?? 0), 0) };
  }
  const ledger = await db.all<LedgerRow>(ledgerSql, {
    from: f.from,
    to: f.to,
    mp: f.mp,
    product,
    metric: metric === 'profit' ? null : metric,
  });
  const rows = ledger.map((r) => {
    const sign = metric === 'profit' && r.metric !== 'revenue' ? -1 : 1;
    return {
      date: r.date,
      operation: opLabel(r),
      opType: r.op_type,
      opId: r.op_id,
      product: r.product_name,
      marketplace: mpName(r.marketplace_code),
      article: r.metric === 'expense' ? `Расход: ${expenseName(r.expense_type).toLowerCase()}` : ARTICLE[r.metric],
      formula: formula(r),
      amount: r.amount === null ? null : sign * r.amount,
    };
  });
  return { rows, total: rows.reduce((s, r) => s + (r.amount ?? 0), 0) };
}
