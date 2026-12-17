-- Data control strip on the dashboard. Params: :to (YYYY-MM-DD).
-- purchases must equal cost of goods sold (from lots) + stock value: every bought ruble is either sold or still in stock.
SELECT
  (SELECT COALESCE(SUM(qty * unit_cost), 0) FROM receipt WHERE date <= :to) AS purchases,
  (SELECT COALESCE(SUM(qty * unit_cost), 0) FROM cost_allocation WHERE receipt_id IS NOT NULL AND date <= :to) AS cogs_to_date,
  (SELECT COALESCE(SUM(qty), 0) FROM cost_allocation WHERE receipt_id IS NULL AND date <= :to) AS shortage_qty,
  (SELECT COUNT(*) FROM external_record WHERE status = 'unmatched') AS unmatched,
  (SELECT MAX(finished_at) FROM import_run) AS last_sync;
