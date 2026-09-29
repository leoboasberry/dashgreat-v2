-- ── Dashboard multi-user auth ─────────────────────────────────────────────────
-- Run this in: Supabase → SQL Editor

CREATE TABLE IF NOT EXISTS dashboard_users (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  username      TEXT UNIQUE NOT NULL,
  email         TEXT,
  display_name  TEXT,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'viewer')),
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ DEFAULT now(),
  updated_at    TIMESTAMPTZ DEFAULT now()
);

-- Named filter views (owner_id NULL = admin/shared, visible to all)
CREATE TABLE IF NOT EXISTS dashboard_views (
  id         UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name       TEXT NOT NULL,
  owner_id   UUID REFERENCES dashboard_users(id) ON DELETE CASCADE,
  filters    JSONB NOT NULL DEFAULT '{}',
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_locked  BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- After running this, open the dashboard: you will see a "First Access" screen
-- to create the superadmin account. No manual seed needed.
