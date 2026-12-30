// Runs the real migration in PGlite (Postgres in WASM) with a stub of Supabase's auth schema,
// then checks row-level security and the sync_push merge rules.
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
let db: PGlite;

const STUB = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
  insert into auth.users values ('${A}'), ('${B}');
`;

async function as<T>(user: string, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  const r = await db.query<T>(sql, params);
  await db.exec('reset role');
  return r.rows;
}

type Row = { id: string; data: Record<string, unknown>; ts: Record<string, number>; basis?: Record<string, number> };
async function push(user: string, table: string, rows: Row[]) {
  const [r] = await as<{ out: Record<string, unknown>[] }>(user, 'select public.sync_push($1, $2::jsonb) as out', [table, JSON.stringify(rows)]);
  return r.out;
}

const task = (over: Record<string, unknown> = {}) => ({
  date: '2026-11-25', title: 'Write trip report', goal_id: null, kind: 'goal', project_id: 'p1',
  block: 'Morning', est_mins: 30, done: false, carry_count: 0, dropped: false, deleted: false, ...over,
});
const allTs = (data: Record<string, unknown>, t: number) => Object.fromEntries(Object.keys(data).map((k) => [k, t]));

beforeAll(async () => {
  db = new PGlite();
  await db.exec(STUB);
  for (const f of readdirSync(new URL('./migrations/', import.meta.url)).filter((x) => x.endsWith('.sql')).sort())
    await db.exec(readFileSync(new URL(`./migrations/${f}`, import.meta.url), 'utf8'));
}, 30_000); // PGlite start-up is slow when the other test files run alongside it

describe('sync_push', () => {
  it('stores task order and idea connections', async () => {
    const [t] = await push(A, 'tasks', [{ id: 'ord1', data: { ...task(), sort_order: 2 }, ts: { title: 1, sort_order: 1 } }]);
    expect(t.sort_order).toBe(2);
    const idea = { title: 'Idea', rank_order: 1.5, related: ['x', 'y'], after_id: 'z' };
    const [i] = await push(A, 'ideas', [{ id: 'idea1', data: idea, ts: allTs(idea, 1) }]);
    expect(i).toMatchObject({ related: ['x', 'y'], after_id: 'z' });
    expect(Number(i.rank_order)).toBe(1.5);
  });

  it('inserts a new row with its field timestamps', async () => {
    const data = task();
    const [row] = await push(A, 'tasks', [{ id: 't1', data, ts: allTs(data, 1000) }]);
    expect(row.title).toBe('Write trip report');
    expect(row.date).toBe('2026-11-25');
    expect((row.field_ts as Record<string, number>).title).toBe(1000);
  });

  it('merges per field: newer wins, older is ignored', async () => {
    await push(A, 'tasks', [{ id: 't1', data: { title: 'Newer title' }, ts: { title: 2000 } }]);
    const [row] = await push(A, 'tasks', [{ id: 't1', data: { title: 'Stale', est_mins: 45 }, ts: { title: 1500, est_mins: 2100 } }]);
    expect(row.title).toBe('Newer title');
    expect(row.est_mins).toBe(45);
  });

  it('never lets a stale untick remove a tick it did not see', async () => {
    // Phone ticks at 3000. Laptop, which only saw the old untouched state, unticks with basis 0.
    await push(A, 'tasks', [{ id: 't1', data: { done: true }, ts: { done: 3000 } }]);
    const [row] = await push(A, 'tasks', [{ id: 't1', data: { done: false }, ts: { done: 4000 }, basis: { done: 0 } }]);
    expect(row.done).toBe(true);
  });

  it('lets a deliberate untick of the tick it saw through, and a retried old tick does not undo it', async () => {
    const [un] = await push(A, 'tasks', [{ id: 't1', data: { done: false }, ts: { done: 5000 }, basis: { done: 3000 } }]);
    expect(un.done).toBe(false);
    const [retry] = await push(A, 'tasks', [{ id: 't1', data: { done: true }, ts: { done: 3000 } }]);
    expect(retry.done).toBe(false);
    const [fresh] = await push(A, 'tasks', [{ id: 't1', data: { done: true }, ts: { done: 6000 } }]);
    expect(fresh.done).toBe(true);
  });

  it('a tick made offline before a later untick of an older tick still wins', async () => {
    const data = { item_id: 'r1', date: '2026-11-25', done: true, deleted: false };
    await push(A, 'routine_logs', [{ id: 'r1:2026-11-25', data, ts: allTs(data, 1000) }]);
    // Laptop unticks the 1000 tick at 3000.
    await push(A, 'routine_logs', [{ id: 'r1:2026-11-25', data: { done: false }, ts: { done: 3000 }, basis: { done: 1000 } }]);
    // Phone had re-ticked offline at 2000, after seeing its own tick; it never saw the untick.
    const [row] = await push(A, 'routine_logs', [{ id: 'r1:2026-11-25', data: { done: true }, ts: { done: 2000 } }]);
    expect(row.done).toBe(true);
  });

  it('stores arrays and tombstones', async () => {
    const data = { label: 'Stretch', sort_order: 2, days: [0, 1, 2], active: true, deleted: false };
    await push(A, 'routine_items', [{ id: 'ri1', data, ts: allTs(data, 1000) }]);
    const [row] = await push(A, 'routine_items', [{ id: 'ri1', data: { deleted: true }, ts: { deleted: 2000 } }]);
    expect(row.days).toEqual([0, 1, 2]);
    expect(row.deleted).toBe(true);
  });

  it('rejects unknown tables and signed-out callers', async () => {
    await expect(push(A, 'reminder_sends', [])).rejects.toThrow(/unknown table/);
    await expect(push('', 'tasks', [])).rejects.toThrow(/not signed in/);
  });
});

describe('row-level security', () => {
  it('keeps each user to their own rows', async () => {
    const data = task({ title: 'B task' });
    await push(B, 'tasks', [{ id: 't1', data, ts: allTs(data, 1) }]);
    const aRows = await as<{ title: string }>(A, 'select title from public.tasks');
    const bRows = await as<{ title: string }>(B, 'select title from public.tasks');
    expect(aRows.map((r) => r.title)).not.toContain('B task');
    expect(bRows.map((r) => r.title)).toEqual(['B task']);
  });

  it('blocks writing rows for another user', async () => {
    await expect(as(A, `insert into public.tasks (user_id, id, title) values ('${B}', 'x', 'sneaky')`)).rejects.toThrow(/row-level security/);
  });

  it('hides reminder_sends from signed-in users', async () => {
    await expect(as(A, 'select * from public.reminder_sends')).rejects.toThrow(/permission denied/);
  });
});

describe('quests and checkpoints tables', () => {
  it('sync like the others and stay private to their owner', async () => {
    const quest = { quarter: '2026-Q4', kind: 'work', title: 'Land a product role', done_when: 'Offer signed', status: 'Active' };
    const [q] = await push(A, 'quests', [{ id: 'q1', data: quest, ts: allTs(quest, 1) }]);
    expect(q).toMatchObject(quest);
    const cp = { answers: ['Sent 5 emails', '', '', ''], done_at: '2026-12-01T09:00:00Z' };
    const [c] = await push(A, 'checkpoints', [{ id: '2026-11', data: cp, ts: allTs(cp, 1) }]);
    expect(c.answers).toEqual(cp.answers);
    expect(await as(B, 'select * from public.quests')).toEqual([]);
    const t = { start_time: '10:00', place: 'desk' };
    const [row] = await push(A, 'tasks', [{ id: 'tp1', data: { ...task(), ...t }, ts: allTs(t, 1) }]);
    expect(row).toMatchObject(t);
  });
});
