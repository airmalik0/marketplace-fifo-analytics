-- Sales that took units nobody bought (no FIFO lot): their cost of goods is unknown. Params: :to.
SELECT s.id AS sale_id, s.date, s.marketplace_code, p.name AS product_name, SUM(ca.qty) AS qty
FROM cost_allocation ca
LEFT JOIN sale_return r ON r.id = ca.return_id
JOIN sale s ON s.id = COALESCE(ca.sale_id, r.sale_id)
JOIN product p ON p.id = s.product_id
WHERE ca.receipt_id IS NULL AND ca.date <= :to
GROUP BY s.id
HAVING SUM(ca.qty) > 0
ORDER BY s.date, s.id;
