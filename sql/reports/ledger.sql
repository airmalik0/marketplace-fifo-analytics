-- Detail rows behind every KPI: the same v_fin_ledger rows the P&L sums up, so KPI = sum of these rows.
-- Params: :from, :to, :mp, :product (id or NULL), :metric ('revenue' | 'cogs' | 'expense' | NULL for all).
SELECT
  l.date,
  l.metric,
  l.expense_type,
  l.amount,
  l.op_type,
  l.op_id,
  l.qty,
  l.unit_value,
  l.receipt_id,
  rc.date AS receipt_date,
  l.product_id,
  p.name AS product_name,
  l.marketplace_code
FROM v_fin_ledger l
JOIN product p ON p.id = l.product_id
LEFT JOIN receipt rc ON rc.id = l.receipt_id
WHERE l.date BETWEEN :from AND :to
  AND (:mp IS NULL OR l.marketplace_code = :mp)
  AND (:product IS NULL OR l.product_id = :product)
  AND (:metric IS NULL OR l.metric = :metric)
ORDER BY l.date, l.op_type DESC, l.op_id,
  CASE l.metric WHEN 'revenue' THEN 0 WHEN 'cogs' THEN 1 ELSE 2 END, l.receipt_id;
