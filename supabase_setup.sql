-- Run this ONCE in Supabase Dashboard → SQL Editor

-- Table: users (per-user stats)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,               -- Telegram user id (stored as text)
  pdfs_processed INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Table: global_stats (single row holding overall totals)
CREATE TABLE IF NOT EXISTS global_stats (
  id INTEGER PRIMARY KEY DEFAULT 1,
  total_pdfs_processed INTEGER DEFAULT 0
);

-- Insert the single global_stats row if it doesn't exist
INSERT INTO global_stats (id, total_pdfs_processed)
VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;

-- Table: admins (first /pdadmin user becomes owner)
CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,               -- Telegram user id
  added_at TIMESTAMPTZ DEFAULT NOW()
);

-- Function: atomically increments both user's count and global count
CREATE OR REPLACE FUNCTION increment_user_pdfs(uid TEXT)
RETURNS VOID AS $$
BEGIN
  INSERT INTO users (id, pdfs_processed)
  VALUES (uid, 1)
  ON CONFLICT (id) DO UPDATE SET pdfs_processed = users.pdfs_processed + 1;

  UPDATE global_stats
  SET total_pdfs_processed = total_pdfs_processed + 1
  WHERE id = 1;
END;
$$ LANGUAGE plpgsql;
