CREATE TABLE translations (
  id INTEGER PRIMARY KEY,
  image_hash TEXT NOT NULL,
  src TEXT NOT NULL,
  tgt TEXT NOT NULL,
  pipeline_version INTEGER NOT NULL,
  bubbles TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (image_hash, src, tgt, pipeline_version)
);
