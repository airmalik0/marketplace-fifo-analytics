-- P&L by product and marketplace for a period.
-- Params: :from, :to (YYYY-MM-DD, inclusive), :mp ('ozon' | 'wb' | NULL for all marketplaces).
-- Money in kopecks. Profit = revenue - cost of goods (FIFO) - marketplace expenses; margin = profit / revenue.
WITH ledger AS (
  SELECT *
  FROM v_fin_ledger
  WHERE date BETWEEN :from AND :to
    AND (:mp IS NULL OR marketplace_code = :mp)
),
agg AS (
  SELECT
    product_id,
    marketplace_code,
    SUM(CASE WHEN metric = 'revenue' THEN qty ELSE 0 END) AS qty,
    SUM(CASE WHEN metric = 'revenue' THEN amount ELSE 0 END) AS revenue,
    COALESCE(SUM(CASE WHEN metric = 'cogs' THEN amount END), 0) AS cogs,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'commission' THEN amount ELSE 0 END) AS commission,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'logistics' THEN amount ELSE 0 END) AS logistics,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'advertising' THEN amount ELSE 0 END) AS advertising,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'return_logistics' THEN amount ELSE 0 END) AS return_logistics,
    SUM(CASE WHEN metric = 'expense' AND expense_type IN ('storage', 'other') THEN amount ELSE 0 END) AS other,
    SUM(CASE WHEN metric = 'expense' THEN amount ELSE 0 END) AS expenses,
    SUM(CASE WHEN metric = 'cogs' AND receipt_id IS NULL THEN qty ELSE 0 END) AS shortage_qty
  FROM ledger
  GROUP BY product_id, marketplace_code
)
SELECT
  p.id AS product_id,
  p.name AS product_name,
  a.marketplace_code,
  a.qty,
  a.revenue,
  a.cogs,
  a.commission,
  a.logistics,
  a.advertising,
  a.return_logistics,
  a.other,
  a.expenses,
  a.revenue - a.cogs - a.expenses AS profit,
  CASE WHEN a.revenue = 0 THEN NULL
       ELSE ROUND(100.0 * (a.revenue - a.cogs - a.expenses) / a.revenue, 1) END AS margin_pct,
  a.shortage_qty
FROM agg a
JOIN product p ON p.id = a.product_id
ORDER BY profit DESC, p.name, a.marketplace_code;
