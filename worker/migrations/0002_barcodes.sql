-- Shared barcode nutrition. Macros are stored per 100g. serving_g is optional.
CREATE TABLE IF NOT EXISTS barcodes (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kcal REAL NOT NULL,
  protein REAL NOT NULL,
  carbs REAL NOT NULL,
  fat REAL NOT NULL,
  serving_g REAL,
  updated_at INTEGER NOT NULL,
  user_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS barcode_events (
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_barcode_events ON barcode_events(kind, actor, at);
