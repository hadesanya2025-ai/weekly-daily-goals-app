-- If-then backup plans on goals and tasks, minutes available per block and bad days on weeks.
-- sync_push reads columns from information_schema, so new columns sync without changing it.
alter table public.goals
  add column if not exists obstacle text,
  add column if not exists backup text;

alter table public.tasks
  add column if not exists blocker text,
  add column if not exists backup text;

alter table public.weeks
  add column if not exists capacity jsonb,
  add column if not exists bad_days text[];
