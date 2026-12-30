-- Weekly Daily Goals: schema, row-level security and the sync merge function.
-- Tables mirror src/domain/types.ts (camelCase fields become snake_case columns;
-- RoutineItem.order becomes sort_order). Every row belongs to one user.
--
-- Sync columns on every synced table:
--   deleted     tombstone, so deletes reach other devices
--   field_ts    {"column": epoch ms of the last write}, used for last write wins per field
--   updated_at  server time of the last change, used as the pull cursor

create table public.projects (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  name text,
  colour text,
  priority integer,
  target_share numeric,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.ideas (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  title text,
  project_id text,
  impact numeric,
  confidence numeric,
  ease numeric,
  status text,
  notes text,
  created_at timestamptz,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.weeks (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  start_date date,
  review_notes text,
  closed_at timestamptz,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.goals (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  week_id text,
  idea_id text,
  outcome text,
  next_action text,
  done_when text,
  status text,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.tasks (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  date date,
  title text,
  goal_id text,
  kind text,
  project_id text,
  block text,
  est_mins integer,
  done boolean,
  carry_count integer,
  dropped boolean,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.routine_items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  label text,
  sort_order integer,
  days integer[],
  active boolean,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- id is "<item_id>:<date>", so one log per item per day.
create table public.routine_logs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  item_id text,
  date date,
  done boolean,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- id is the reminder key: routine, plan, close or weekly. time is HH:MM, Europe/London.
create table public.reminders (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  key text,
  label text,
  time text,
  enabled boolean,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index tasks_user_date on public.tasks (user_id, date);
create index projects_updated on public.projects (user_id, updated_at);
create index ideas_updated on public.ideas (user_id, updated_at);
create index weeks_updated on public.weeks (user_id, updated_at);
create index goals_updated on public.goals (user_id, updated_at);
create index tasks_updated on public.tasks (user_id, updated_at);
create index routine_items_updated on public.routine_items (user_id, updated_at);
create index routine_logs_updated on public.routine_logs (user_id, updated_at);
create index reminders_updated on public.reminders (user_id, updated_at);

-- Web Push subscriptions, one per browser or installed app.
create table public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

-- Which reminder went out on which London date, so a reminder is sent at most once a day.
-- Only the Edge Function (service role) touches this table.
create table public.reminder_sends (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  date date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key, date)
);

/* ---------- row-level security ---------- */

do $$
declare t text;
begin
  foreach t in array array['projects','ideas','weeks','goals','tasks','routine_items','routine_logs','reminders','push_subscriptions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy own_rows on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

alter table public.reminder_sends enable row level security;
revoke all on public.reminder_sends from anon, authenticated;

/* ---------- sync merge ---------- */

-- Push a batch of changed rows for one table and return the merged rows.
-- Each element of p_rows: {"id": text, "data": {column: value}, "ts": {column: epoch ms}, "basis": {"done": epoch ms}}
-- Only the columns named in "ts" are written. A column is taken when its ts is newer than the stored one.
-- Ticks (done on tasks and routine_logs) are special: an untick only removes the tick it saw
-- ("basis" is the ts of that tick), so a sync never un-ticks a tick made elsewhere.
create or replace function public.sync_push(p_table text, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cols text;
  r jsonb;
  cur jsonb;
  merged jsonb;
  mts jsonb;
  f text;
  it bigint;
  st bigint;
  incoming boolean;
  stored boolean;
  basis bigint;
  accept boolean;
  saved jsonb;
  result jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_table not in ('projects','ideas','weeks','goals','tasks','routine_items','routine_logs','reminders') then
    raise exception 'unknown table %', p_table;
  end if;

  select string_agg(format('%I = excluded.%I', column_name, column_name), ', ')
    into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = p_table and column_name not in ('user_id', 'id');

  for r in select value from jsonb_array_elements(p_rows) loop
    execute format('select to_jsonb(t) from public.%I t where user_id = $1 and id = $2 for update', p_table)
      into cur using v_uid, r->>'id';

    if cur is null then
      merged := jsonb_build_object('deleted', false);
      mts := '{}'::jsonb;
    else
      merged := cur;
      mts := coalesce(cur->'field_ts', '{}'::jsonb);
    end if;

    for f, it in select key, value::bigint from jsonb_each_text(coalesce(r->'ts', '{}'::jsonb)) loop
      if f in ('user_id', 'id', 'field_ts', 'updated_at') or f like '%\_basis' then
        continue;
      end if;
      st := coalesce((mts->>f)::bigint, 0);

      if f = 'done' and p_table in ('tasks', 'routine_logs') and cur is not null then
        incoming := coalesce((r->'data'->>'done')::boolean, false);
        stored := coalesce((cur->>'done')::boolean, false);
        if incoming and stored then
          accept := it > st;
        elsif incoming and not stored then
          -- Take the tick unless the stored untick already accounted for it.
          accept := it > coalesce((mts->>'done_basis')::bigint, 0);
        elsif not incoming and stored then
          -- Untick only the tick this device saw (or a newer untick of it).
          basis := coalesce((r->'basis'->>'done')::bigint, 0);
          accept := basis >= st;
        else
          accept := it > st;
        end if;
        if accept and not incoming then
          mts := mts || jsonb_build_object('done_basis', greatest(coalesce((r->'basis'->>'done')::bigint, 0), coalesce((mts->>'done_basis')::bigint, 0)));
        end if;
      else
        accept := cur is null or it > st;
      end if;

      if accept then
        merged := merged || jsonb_build_object(f, r->'data'->f);
        mts := mts || jsonb_build_object(f, it);
      end if;
    end loop;

    merged := merged || jsonb_build_object('user_id', v_uid, 'id', r->>'id', 'field_ts', mts, 'updated_at', clock_timestamp());

    execute format(
      'insert into public.%1$I as t select * from jsonb_populate_record(null::public.%1$I, $1) on conflict (user_id, id) do update set %2$s returning to_jsonb(t.*)',
      p_table, v_cols)
      into saved using merged;
    result := result || jsonb_build_array(saved);
  end loop;

  return result;
end $$;

revoke all on function public.sync_push(text, jsonb) from public, anon;
grant execute on function public.sync_push(text, jsonb) to authenticated;

/* ---------- realtime, so the other device pulls straight away ---------- */

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['projects','ideas','weeks','goals','tasks','routine_items','routine_logs','reminders'] loop
      execute format('alter publication supabase_realtime add table public.%I', t);
    end loop;
  end if;
end $$;
