-- Run this ONCE in Supabase Dashboard → SQL Editor

-- Table: users (per-user stats)
create table if not exists users (
  id text primary key,               -- Telegram user id (stored as text)
  pdfs_processed integer default 0,
  created_at timestamp with time zone default now()
);

-- Table: global_stats (single row holding overall totals)
create table if not exists global_stats (
  id integer primary key default 1,
  total_pdfs_processed integer default 0
);

-- Insert the single global_stats row if it doesn't exist
insert into global_stats (id, total_pdfs_processed)
values (1, 0)
on conflict (id) do nothing;

-- Function: atomically increments both user's count and global count
create or replace function increment_user_pdfs(uid text)
returns void as $$
begin
  insert into users (id, pdfs_processed)
  values (uid, 1)
  on conflict (id) do update set pdfs_processed = users.pdfs_processed + 1;

  update global_stats
  set total_pdfs_processed = total_pdfs_processed + 1
  where id = 1;
end;
$$ language plpgsql;
