-- Planner upgrades 5-9: time and place on tasks, calm check-in on weeks, work/life side on
-- projects, quest links on goals, and two new synced tables: 90-day quests and monthly checkpoints.
alter table public.tasks
  add column if not exists start_time text,
  add column if not exists place text;

alter table public.weeks add column if not exists calm integer;
alter table public.projects add column if not exists side text;
alter table public.goals add column if not exists quest_id text;

create table if not exists public.quests (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  quarter text,
  kind text,
  title text,
  done_when text,
  status text,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- One row per month reviewed; id is the month, YYYY-MM.
create table if not exists public.checkpoints (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  answers text[],
  done_at timestamptz,
  deleted boolean not null default false,
  field_ts jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['quests','checkpoints'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format(
      'create policy own_rows on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Same merge as before; only the list of tables it accepts grows.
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
  if p_table not in ('projects','ideas','weeks','goals','tasks','routine_items','routine_logs','reminders','quests','checkpoints') then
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
