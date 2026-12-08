CREATE TABLE IF NOT EXISTS upload_quota (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bytes_used INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO upload_quota (id, bytes_used) VALUES (1, 0);
