-- ============================================================
-- AI Layoffs Tracker — Supabase schema
-- Run this once in the Supabase SQL Editor to set up the tables.
-- ============================================================

-- Ensure the pgcrypto extension is available for gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------
-- layoff_events
-- ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS layoff_events (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  headline      TEXT        NOT NULL,
  source        TEXT        NOT NULL,
  date          DATE        NOT NULL,
  jobs_lost     INTEGER     NOT NULL DEFAULT 0,
  company       TEXT        NOT NULL,
  sector        TEXT        NOT NULL
                            CHECK (sector IN (
                              'tech', 'finance', 'media', 'retail',
                              'manufacturing', 'healthcare', 'other'
                            )),
  summary       TEXT,
  confidence    TEXT        NOT NULL
                            CHECK (confidence IN ('high', 'medium', 'low')),
  url           TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified      BOOLEAN     NOT NULL DEFAULT FALSE
);

-- Indexes for the most common query patterns
CREATE INDEX IF NOT EXISTS idx_layoff_events_company
  ON layoff_events (LOWER(company));

CREATE INDEX IF NOT EXISTS idx_layoff_events_date
  ON layoff_events (date DESC);

CREATE INDEX IF NOT EXISTS idx_layoff_events_sector
  ON layoff_events (sector);

-- ----------------------------------------------------------
-- tracker_meta  (single-row aggregate store)
-- ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS tracker_meta (
  id                  INTEGER     PRIMARY KEY,
  total_jobs_all_time INTEGER     NOT NULL DEFAULT 0,
  last_fetched        TIMESTAMPTZ,
  article_count       INTEGER     NOT NULL DEFAULT 0
);

-- Seed the single metadata row (id = 1)
INSERT INTO tracker_meta (id, total_jobs_all_time, last_fetched, article_count)
VALUES (1, 0, NULL, 0)
ON CONFLICT (id) DO NOTHING;
