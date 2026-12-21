CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  subscription TEXT,
  updated INTEGER NOT NULL
);
CREATE TABLE plans (
  device TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  due INTEGER,
  state TEXT NOT NULL CHECK(state IN ('queued','sending','accepted','cancelled','expired','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next INTEGER,
  PRIMARY KEY(device,id)
);
CREATE INDEX ready ON plans(state,next);
CREATE TABLE scheduler_status (
  id INTEGER PRIMARY KEY CHECK(id=1),
  last_completed INTEGER NOT NULL
);
CREATE TABLE authorization_cache (
  audience TEXT PRIMARY KEY,
  header TEXT NOT NULL,
  issued INTEGER NOT NULL
);
CREATE TABLE quotas (
  bucket TEXT PRIMARY KEY,
  minute INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
