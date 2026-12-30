// Pure sync bookkeeping: map State to rows, track local edits per field, merge server rows back in.
// No network here, so it is all unit tested in model.test.ts.
import type { State } from '../domain/types';

export const TABLES = ['projects', 'ideas', 'weeks', 'goals', 'tasks', 'routine_items', 'routine_logs', 'reminders', 'quests', 'checkpoints'] as const;
export type TableName = (typeof TABLES)[number];

type Item = Record<string, unknown>;
type ListKey = 'projects' | 'ideas' | 'weeks' | 'goals' | 'tasks' | 'routineItems' | 'routineLogs' | 'reminders' | 'quests' | 'checkpoints';

interface TableDef {
  key: ListKey;
  fields: string[];
  id: (x: Item) => string;
  /** Fields holding ISO timestamps; normalised so server formatting does not look like an edit. */
  isoFields?: string[];
}

export const DEFS: Record<TableName, TableDef> = {
  projects: { key: 'projects', fields: ['name', 'colour', 'priority', 'targetShare', 'side'], id: (x) => x.id as string },
  ideas: {
    key: 'ideas',
    fields: ['title', 'projectId', 'impact', 'confidence', 'ease', 'status', 'notes', 'createdAt', 'rankOrder', 'related', 'afterId'],
    id: (x) => x.id as string,
    isoFields: ['createdAt'],
  },
  weeks: { key: 'weeks', fields: ['startDate', 'reviewNotes', 'closedAt', 'capacity', 'badDays', 'calm'], id: (x) => x.id as string, isoFields: ['closedAt'] },
  goals: { key: 'goals', fields: ['weekId', 'ideaId', 'outcome', 'nextAction', 'doneWhen', 'status'], id: (x) => x.id as string },
  tasks: {
    key: 'tasks',
    fields: ['date', 'title', 'goalId', 'kind', 'projectId', 'block', 'estMins', 'done', 'carryCount', 'dropped', 'order', 'blocker', 'backup', 'startTime', 'place'],
    id: (x) => x.id as string,
  },
  routine_items: { key: 'routineItems', fields: ['label', 'order', 'days', 'active'], id: (x) => x.id as string },
  routine_logs: { key: 'routineLogs', fields: ['itemId', 'date', 'done'], id: (x) => `${x.itemId}:${x.date}` },
  reminders: { key: 'reminders', fields: ['key', 'label', 'time', 'enabled'], id: (x) => x.key as string },
  quests: { key: 'quests', fields: ['quarter', 'kind', 'title', 'doneWhen', 'status'], id: (x) => x.id as string },
  checkpoints: { key: 'checkpoints', fields: ['answers', 'doneAt'], id: (x) => x.id as string, isoFields: ['doneAt'] },
};

/** Tables whose `done` field is a tick that sync must never silently undo. */
const TICK_TABLES: TableName[] = ['tasks', 'routine_logs'];

/** Column name on the server. */
export const col = (field: string): string => (field === 'order' ? 'sort_order' : field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`));

export interface RowMeta {
  /** Last write time (epoch ms) per field, as far as this device knows. */
  ts: Record<string, number>;
  /** Fields edited here and not yet confirmed by the server, with their edit time. */
  pending?: Record<string, number>;
  /** For an untick: the ts of the tick it removed. */
  basis?: number;
}

export interface SyncMeta {
  userId: string | null;
  cursor: string | null;
  rows: Partial<Record<TableName, Record<string, RowMeta>>>;
}

export const emptyMeta = (userId: string | null = null): SyncMeta => ({ userId, cursor: null, rows: {} });

export const emptyState = (): State => ({
  version: 1,
  projects: [],
  ideas: [],
  weeks: [],
  goals: [],
  tasks: [],
  routineItems: [],
  routineLogs: [],
  reminders: [],
  quests: [],
  checkpoints: [],
});

const list = (s: State, t: TableName) => s[DEFS[t].key] as unknown as Item[];
const byId = (s: State, t: TableName) => new Map(list(s, t).map((x) => [DEFS[t].id(x), x]));
const same = (a: unknown, b: unknown) => a === b || (a == null && b == null) || JSON.stringify(a) === JSON.stringify(b);
/** Fields added after launch: left off the local item while empty, as older data never had them. */
const OPTIONAL = new Set(['rankOrder', 'related', 'afterId', 'order', 'capacity', 'badDays', 'obstacle', 'backup', 'blocker', 'side', 'calm', 'questId', 'startTime', 'place']);

function rowMeta(meta: SyncMeta, t: TableName, id: string): RowMeta {
  const table = (meta.rows[t] ??= {});
  return (table[id] ??= { ts: {} });
}

/** Record every field that changed between prev and next as a pending local edit. Mutates meta. */
export function track(meta: SyncMeta, prev: State, next: State, now: number): void {
  for (const t of TABLES) {
    if (prev[DEFS[t].key] === next[DEFS[t].key]) continue;
    const before = byId(prev, t);
    const after = byId(next, t);
    const mark = (id: string, field: string) => {
      const m = rowMeta(meta, t, id);
      m.ts[field] = now;
      (m.pending ??= {})[field] = now;
    };
    for (const [id, n] of after) {
      const p = before.get(id);
      if (p === n) continue;
      if (!p) mark(id, 'deleted');
      for (const f of DEFS[t].fields) {
        if (p && same(p[f], n[f])) continue;
        if (p && f === 'done' && TICK_TABLES.includes(t) && p.done && !n.done) {
          rowMeta(meta, t, id).basis = rowMeta(meta, t, id).ts.done ?? 0;
        }
        mark(id, f);
      }
    }
    for (const id of before.keys()) if (!after.has(id)) mark(id, 'deleted');
  }
}

/** Mark the whole state as new local data (first sign-in migration). */
export function trackAll(meta: SyncMeta, state: State, now: number): void {
  track(meta, emptyState(), state, now);
}

export interface PushRow {
  id: string;
  data: Record<string, unknown>;
  ts: Record<string, number>;
  basis?: { done: number };
}

/** Rows with pending edits, in the shape sync_push expects. */
export function pendingRows(meta: SyncMeta, state: State): Partial<Record<TableName, PushRow[]>> {
  const out: Partial<Record<TableName, PushRow[]>> = {};
  for (const t of TABLES) {
    const rows = meta.rows[t];
    if (!rows) continue;
    const current = byId(state, t);
    for (const [id, m] of Object.entries(rows)) {
      if (!m.pending || !Object.keys(m.pending).length) continue;
      const item = current.get(id);
      const row: PushRow = { id, data: {}, ts: {} };
      if (!item) {
        row.data.deleted = true;
        row.ts.deleted = m.pending.deleted ?? m.ts.deleted ?? Date.now();
      } else {
        for (const [f, at] of Object.entries(m.pending)) {
          row.data[col(f)] = f === 'deleted' ? false : (item[f] ?? null);
          row.ts[col(f)] = at;
        }
        if (m.pending.done !== undefined && !item.done && m.basis !== undefined) row.basis = { done: m.basis };
      }
      (out[t] ??= []).push(row);
    }
  }
  return out;
}

export function pendingCount(meta: SyncMeta): number {
  let n = 0;
  for (const t of TABLES) for (const m of Object.values(meta.rows[t] ?? {})) if (m.pending && Object.keys(m.pending).length) n++;
  return n;
}

/** After a push succeeded: forget pending edits that were sent and not edited again since. */
export function confirmPushed(meta: SyncMeta, t: TableName, sent: PushRow[]): void {
  for (const row of sent) {
    const m = meta.rows[t]?.[row.id];
    if (!m?.pending) continue;
    for (const [c, at] of Object.entries(row.ts)) {
      const f = fieldOf(t, c);
      if (m.pending[f] === at) delete m.pending[f];
    }
    if (!Object.keys(m.pending).length) {
      delete m.pending;
      delete m.basis;
    }
  }
}

function fieldOf(t: TableName, column: string): string {
  if (column === 'deleted') return 'deleted';
  return DEFS[t].fields.find((f) => col(f) === column) ?? column;
}

function normalise(t: TableName, field: string, v: unknown): unknown {
  if (v == null) return null;
  if (DEFS[t].isoFields?.includes(field) && typeof v === 'string') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toISOString();
  }
  if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) && ['targetShare', 'impact', 'confidence', 'ease', 'rankOrder', 'calm'].includes(field)) return Number(v);
  return v;
}

export type ServerRow = Record<string, unknown> & { id: string; deleted: boolean; field_ts?: Record<string, number> };

/**
 * Merge server rows into local state. Fields with pending local edits keep the local value
 * (the next push lets the server decide); everything else follows the server.
 * Mutates meta; returns the new state.
 */
export function applyRemote(state: State, meta: SyncMeta, t: TableName, rows: ServerRow[]): State {
  if (!rows.length) return state;
  const def = DEFS[t];
  const items = [...list(state, t)];
  const index = new Map(items.map((x, i) => [def.id(x), i]));
  const removed = new Set<string>();

  for (const r of rows) {
    const m = rowMeta(meta, t, r.id);
    const pending = m.pending ?? {};
    for (const [c, at] of Object.entries(r.field_ts ?? {})) {
      const f = fieldOf(t, c);
      if (pending[f] === undefined) m.ts[f] = Number(at);
    }
    const at = index.get(r.id);
    const hasPending = Object.keys(pending).length > 0;

    if (r.deleted) {
      if (at !== undefined && !hasPending) removed.add(r.id);
      continue;
    }
    if (at === undefined) {
      if (pending.deleted !== undefined) continue; // deleted here, push will settle it
      const item: Item = t === 'routine_logs' || t === 'reminders' ? {} : { id: r.id };
      for (const f of def.fields) {
        const v = normalise(t, f, r[col(f)]);
        if (v != null || !OPTIONAL.has(f)) item[f] = v;
      }
      index.set(r.id, items.length);
      items.push(item);
      continue;
    }
    const local = items[at];
    let next: Item | null = null;
    for (const f of def.fields) {
      if (pending[f] !== undefined) continue;
      const v = normalise(t, f, r[col(f)]);
      if (!same(local[f], v)) (next ??= { ...local })[f] = v;
    }
    if (next) items[at] = next;
  }

  const final = removed.size ? items.filter((x) => !removed.has(def.id(x))) : items;
  return { ...state, [def.key]: final };
}

/**
 * Two devices can each create "this week" before they first sync. Keep the week with the
 * smallest id per start date and move goals over to it, so both devices settle on the same one.
 */
export function reconcile(state: State): State {
  const keep = new Map<string, string>();
  for (const w of state.weeks) {
    const k = keep.get(w.startDate);
    if (!k || w.id < k) keep.set(w.startDate, w.id);
  }
  if (keep.size === state.weeks.length) return state;
  const alias = new Map<string, string>();
  for (const w of state.weeks) {
    const k = keep.get(w.startDate)!;
    if (k !== w.id) alias.set(w.id, k);
  }
  const closed = new Map(state.weeks.filter((w) => w.closedAt).map((w) => [keep.get(w.startDate)!, w]));
  return {
    ...state,
    weeks: state.weeks
      .filter((w) => !alias.has(w.id))
      .map((w) => {
        const c = closed.get(w.id);
        return !w.closedAt && c ? { ...w, closedAt: c.closedAt, reviewNotes: w.reviewNotes || c.reviewNotes } : w;
      }),
    goals: state.goals.map((g) => (alias.has(g.weekId) ? { ...g, weekId: alias.get(g.weekId)! } : g)),
  };
}

/** True when this device holds only the sample setup: nothing the user would miss. */
export function isUntouched(s: State): boolean {
  return !s.ideas.length && !(s.quests ?? []).length && !s.goals.length && !s.tasks.length && !s.routineLogs.some((l) => l.done) && s.weeks.every((w) => !w.closedAt && !w.reviewNotes);
}

/** Build a full state from server rows (used when this device adopts the account's data). */
export function stateFromRows(rows: Partial<Record<TableName, ServerRow[]>>, meta: SyncMeta): State {
  let s = emptyState();
  for (const t of TABLES) s = applyRemote(s, meta, t, rows[t] ?? []);
  return s;
}

export function hasServerData(rows: Partial<Record<TableName, ServerRow[]>>): boolean {
  return TABLES.some((t) => (rows[t] ?? []).some((r) => !r.deleted));
}
