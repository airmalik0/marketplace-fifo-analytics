-- Stock by FIFO lot on a date: units bought up to :to minus units written off by sales (returns put units back).
-- Params: :to (YYYY-MM-DD), :product (id or NULL).
SELECT
  r.id AS receipt_id,
  r.product_id,
  p.name AS product_name,
  r.date,
  r.qty AS bought,
  r.unit_cost,
  r.qty - COALESCE(SUM(ca.qty), 0) AS remaining,
  (r.qty - COALESCE(SUM(ca.qty), 0)) * r.unit_cost AS value
FROM receipt r
JOIN product p ON p.id = r.product_id
LEFT JOIN cost_allocation ca ON ca.receipt_id = r.id AND ca.date <= :to
WHERE r.date <= :to
  AND (:product IS NULL OR r.product_id = :product)
GROUP BY r.id
HAVING remaining > 0
ORDER BY p.name, r.date, r.id;
