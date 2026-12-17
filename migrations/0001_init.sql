-- Core accounting schema. Money is INTEGER kopecks, dates are ISO 'YYYY-MM-DD' text.

CREATE TABLE marketplace (
  code TEXT PRIMARY KEY CHECK (code IN ('ozon', 'wb')),
  name TEXT NOT NULL
);

INSERT INTO marketplace (code, name) VALUES ('ozon', 'Ozon'), ('wb', 'Wildberries');

-- Our own product card. rev is bumped on every recalculation and guards against concurrent writes.
CREATE TABLE product (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0
);

-- The same product has its own identifier on every marketplace.
CREATE TABLE marketplace_listing (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES product (id),
  marketplace_code TEXT NOT NULL REFERENCES marketplace (code),
  external_sku TEXT NOT NULL,
  UNIQUE (marketplace_code, external_sku)
);

CREATE INDEX marketplace_listing_product ON marketplace_listing (product_id);

-- A receipt is a FIFO lot: one purchase of one product at one price.
CREATE TABLE receipt (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES product (id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  source TEXT NOT NULL DEFAULT 'manual'
);

CREATE INDEX receipt_product_date ON receipt (product_id, date);
CREATE INDEX receipt_date ON receipt (date);

CREATE TABLE sale (
  id INTEGER PRIMARY KEY,
  marketplace_code TEXT NOT NULL REFERENCES marketplace (code),
  product_id INTEGER NOT NULL REFERENCES product (id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  external_id TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'seed', 'ozon', 'wb')),
  UNIQUE (marketplace_code, external_id)
);

CREATE INDEX sale_product_date ON sale (product_id, date);
CREATE INDEX sale_date ON sale (date);

CREATE TABLE sale_return (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sale (id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  qty INTEGER NOT NULL CHECK (qty > 0),
  external_id TEXT,
  source TEXT NOT NULL DEFAULT 'manual'
);

CREATE INDEX sale_return_sale ON sale_return (sale_id);
CREATE INDEX sale_return_date ON sale_return (date);

-- Marketplace charges. Most of them belong to a sale or a return; storage and similar may stand alone.
CREATE TABLE expense (
  id INTEGER PRIMARY KEY,
  marketplace_code TEXT NOT NULL REFERENCES marketplace (code),
  product_id INTEGER REFERENCES product (id),
  sale_id INTEGER REFERENCES sale (id),
  return_id INTEGER REFERENCES sale_return (id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  type TEXT NOT NULL CHECK (type IN ('commission', 'logistics', 'advertising', 'return_logistics', 'storage', 'other')),
  amount INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual'
);

CREATE INDEX expense_product_date ON expense (product_id, date);
CREATE INDEX expense_date ON expense (date);
CREATE INDEX expense_sale ON expense (sale_id);
CREATE INDEX expense_return ON expense (return_id);

-- Result of FIFO: which lot every sold or returned unit came from.
-- qty > 0: units written off by a sale; qty < 0: units put back by a return.
-- receipt_id IS NULL means a shortage: the sale had no lot to take from, its cost is unknown.
CREATE TABLE cost_allocation (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES product (id),
  receipt_id INTEGER REFERENCES receipt (id),
  sale_id INTEGER REFERENCES sale (id),
  return_id INTEGER REFERENCES sale_return (id),
  date TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty <> 0),
  unit_cost INTEGER,
  CHECK ((sale_id IS NULL) <> (return_id IS NULL)),
  CHECK ((receipt_id IS NULL) = (unit_cost IS NULL))
);

CREATE INDEX cost_allocation_product_date ON cost_allocation (product_id, date);
CREATE INDEX cost_allocation_date ON cost_allocation (date);
CREATE INDEX cost_allocation_receipt ON cost_allocation (receipt_id);

CREATE TABLE import_run (
  id INTEGER PRIMARY KEY,
  marketplace_code TEXT NOT NULL REFERENCES marketplace (code),
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  fetched INTEGER NOT NULL,
  inserted INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  unchanged INTEGER NOT NULL,
  unmatched INTEGER NOT NULL
);

-- Every record ever received from a marketplace, keyed by its own id: the base of idempotent imports.
CREATE TABLE external_record (
  marketplace_code TEXT NOT NULL REFERENCES marketplace (code),
  external_id TEXT NOT NULL,
  external_sku TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('imported', 'unmatched')),
  import_run_id INTEGER REFERENCES import_run (id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (marketplace_code, external_id)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  product_id INTEGER,
  summary TEXT NOT NULL,
  cogs_before INTEGER,
  cogs_after INTEGER,
  source TEXT NOT NULL
);

CREATE INDEX audit_log_created ON audit_log (created_at);

-- One row per money movement. Every report reads from here, so a KPI always equals the sum of its detail rows.
CREATE VIEW v_fin_ledger AS
SELECT s.date, s.product_id, s.marketplace_code, 'revenue' AS metric, NULL AS expense_type,
       s.qty * s.unit_price AS amount, 'sale' AS op_type, s.id AS op_id, NULL AS receipt_id,
       s.qty AS qty, s.unit_price AS unit_value
FROM sale s
UNION ALL
SELECT r.date, s.product_id, s.marketplace_code, 'revenue', NULL,
       -r.qty * s.unit_price, 'return', r.id, NULL, -r.qty, s.unit_price
FROM sale_return r
JOIN sale s ON s.id = r.sale_id
UNION ALL
SELECT ca.date, ca.product_id, s.marketplace_code, 'cogs', NULL,
       ca.qty * ca.unit_cost, CASE WHEN ca.sale_id IS NOT NULL THEN 'sale' ELSE 'return' END,
       COALESCE(ca.sale_id, ca.return_id), ca.receipt_id, ca.qty, ca.unit_cost
FROM cost_allocation ca
LEFT JOIN sale_return r ON r.id = ca.return_id
JOIN sale s ON s.id = COALESCE(ca.sale_id, r.sale_id)
UNION ALL
SELECT e.date, e.product_id, e.marketplace_code, 'expense', e.type,
       e.amount, CASE WHEN e.return_id IS NOT NULL THEN 'return' WHEN e.sale_id IS NOT NULL THEN 'sale' ELSE 'expense' END,
       COALESCE(e.return_id, e.sale_id, e.id), NULL, NULL, NULL
FROM expense e;
