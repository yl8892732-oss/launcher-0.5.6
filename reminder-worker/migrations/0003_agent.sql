CREATE TABLE IF NOT EXISTS agent_runs (run TEXT PRIMARY KEY, device TEXT NOT NULL, started INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS agent_expiry ON agent_runs(expires);
CREATE INDEX IF NOT EXISTS agent_device ON agent_runs(device,started);
