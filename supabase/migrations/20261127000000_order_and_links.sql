-- Drag order on Today and in Rank, and connections between ideas.
-- sync_push reads columns from information_schema, so new columns sync without changing it.
alter table public.tasks add column if not exists sort_order integer;

alter table public.ideas
  add column if not exists rank_order numeric,
  add column if not exists related text[],
  add column if not exists after_id text;
