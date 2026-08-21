-- Schema for the SOC coverage estimator.
--
-- Plain PostgreSQL: the spec allows MongoDB / PostgreSQL / a vector DB, and the
-- semantic pass that would have needed pgvector is disabled by default (see
-- src/llm/embeddings.js). Rule retrieval uses PostgreSQL full-text search,
-- which needs no extension and is exact enough for a 45-rule catalogue.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS log_sources (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  category TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS detection_rules (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL,
  attack      TEXT[] NOT NULL,
  log_source  TEXT NOT NULL REFERENCES log_sources(id),
  severity    TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  status      TEXT NOT NULL CHECK (status IN ('production','tuning','disabled'))
);

-- Coverage matching is a lookup by technique tag, so index the array.
CREATE INDEX IF NOT EXISTS detection_rules_attack_idx
  ON detection_rules USING GIN (attack);

-- Free-text rule search, used to shortlist candidates for LLM adjudication
-- and by the /api/rules search endpoint.
CREATE INDEX IF NOT EXISTS detection_rules_fts_idx
  ON detection_rules USING GIN (
    to_tsvector('english', name || ' ' || description)
  );

-- One pricing profile per user: the rate card plus which log sources they
-- actually collect. This is the "user pricing setup" of the original spec.
CREATE TABLE IF NOT EXISTS profiles (
  user_id               INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  customer_name         TEXT NOT NULL,
  currency              TEXT NOT NULL DEFAULT 'ILS',
  rates                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  collected_log_sources TEXT[] NOT NULL DEFAULT '{}',
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every completed run is kept so the customer can compare assessments over
-- time and see coverage improve as remediation lands.
CREATE TABLE IF NOT EXISTS assessments (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename         TEXT NOT NULL,
  threat_actor     TEXT,
  report_title     TEXT,
  status           TEXT NOT NULL,
  coverage_percent NUMERIC(5,1),
  total_cost       NUMERIC(12,2),
  currency         TEXT,
  technique_count  INTEGER,
  gap_count        INTEGER,
  report           JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assessments_user_created_idx
  ON assessments (user_id, created_at DESC);
