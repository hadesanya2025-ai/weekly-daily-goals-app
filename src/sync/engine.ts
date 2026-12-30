// Sync engine: local-first. The store keeps working on localStorage; this pushes pending field
// edits to Supabase when online and pulls other devices' changes (on focus, on realtime events,
// every minute while visible). Pure merge rules live in model.ts.
import type { RealtimeChannel, User } from '@supabase/supabase-js';
import { ensureWeek } from '../domain/actions';
import { todayLondon } from '../domain/rules';
import type { State } from '../domain/types';
import { supabase } from './client';
import { checkSignInLink } from './link';
import {
  TABLES,
  applyRemote,
  confirmPushed,
  emptyMeta,
  hasServerData,
  isUntouched,
  pendingCount,
  pendingRows,
  reconcile,
  stateFromRows,
  track,
  trackAll,
} from './model';
import type { ServerRow, SyncMeta, TableName } from './model';

const META_KEY = 'weekly-daily-goals:sync';
const OVERLAP_MS = 60_000; // re-read a minute before the cursor, merges are idempotent

export type Phase = 'off' | 'signed-out' | 'choose' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncStatus {
  phase: Phase;
  email: string | null;
  pending: number;
  lastSyncedAt: number | null;
  error: string | null;
  /** Set when this device and the account both hold data on first sign-in. */
  choice: { local: number; account: number } | null;
}

type Rows = Partial<Record<TableName, ServerRow[]>>;

function loadMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) return JSON.parse(raw) as SyncMeta;
  } catch {
    /* start fresh */
  }
  return emptyMeta();
}

const countRows = (s: State) => s.ideas.length + s.goals.length + s.tasks.length;

class SyncEngine {
  private meta: SyncMeta = loadMeta();
  private get!: () => State;
  private put!: (s: State) => void;
  private user: User | null = null;
  private channel: RealtimeChannel | null = null;
  private pushTimer: number | undefined;
  private pullTimer: number | undefined;
  private busy: Promise<void> | null = null;
  private again = false;
  private staged: Rows | null = null;
  private lastTs = 0;
  private attached = false;
  private listeners = new Set<() => void>();
  status: SyncStatus = { phase: supabase ? 'signed-out' : 'off', email: null, pending: pendingCount(this.meta), lastSyncedAt: null, error: null, choice: null };

  /** Called once by the store. */
  attach(get: () => State, put: (s: State) => void) {
    this.get = get;
    this.put = put;
    if (!supabase || this.attached) return;
    this.attached = true;
    supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user ?? null;
      if (u?.id === this.user?.id) return;
      // Defer: supabase-js warns against awaiting its own calls inside this callback.
      window.setTimeout(() => void this.onUser(u), 0);
    });
    window.addEventListener('online', () => this.kick());
    window.addEventListener('offline', () => this.update({ phase: 'offline' }));
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.kick());
    window.setInterval(() => document.visibilityState === 'visible' && this.kick(), 60_000);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getStatus = () => this.status;

  private update(p: Partial<SyncStatus>) {
    this.status = { ...this.status, ...p, pending: pendingCount(this.meta) };
    this.listeners.forEach((l) => l());
  }

  private save() {
    localStorage.setItem(META_KEY, JSON.stringify(this.meta));
  }

  private now() {
    this.lastTs = Math.max(Date.now(), this.lastTs + 1);
    return this.lastTs;
  }

  /** Every local state change goes through here (from the store). */
  local(prev: State, next: State) {
    if (!this.meta.userId || prev === next) return;
    track(this.meta, prev, next, this.now());
    this.save();
    this.update({});
    window.clearTimeout(this.pushTimer);
    this.pushTimer = window.setTimeout(() => this.kick(), 800);
  }

  /* ---------- auth ---------- */

  async sendLink(email: string): Promise<string | null> {
    if (!supabase) return 'Sync is not set up.';
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
    return error ? error.message : null;
  }

  async verifyCode(email: string, token: string): Promise<string | null> {
    if (!supabase) return 'Sync is not set up.';
    const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
    return error ? error.message : null;
  }

  /** Open a sign-in link pasted from the email, inside this app (see link.ts). */
  openEmailLink(pasted: string): string | null {
    const r = checkSignInLink(pasted, (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '');
    if ('error' in r) return r.error;
    window.location.assign(r.url);
    return null;
  }

  async signOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    // Local data stays on this device; signing in again offers to keep or replace it.
    this.meta = emptyMeta();
    this.save();
  }

  private async onUser(u: User | null) {
    this.user = u;
    this.channel?.unsubscribe();
    this.channel = null;
    if (!u) {
      this.update({ phase: 'signed-out', email: null, choice: null });
      return;
    }
    this.update({ email: u.email ?? null, error: null });
    if (this.meta.userId === u.id) {
      this.listen(u.id);
      this.kick();
      return;
    }
    await this.firstSignIn(u);
  }

  /** One-off migration: decide what to do with this device's localStorage data. */
  private async firstSignIn(u: User) {
    this.update({ phase: 'syncing' });
    let rows: Rows;
    try {
      rows = await this.fetchAll(null);
    } catch (e) {
      this.update({ phase: navigator.onLine ? 'error' : 'offline', error: String(e) });
      window.setTimeout(() => this.user?.id === u.id && void this.firstSignIn(u), 30_000);
      return;
    }
    const local = this.get();
    if (!hasServerData(rows)) {
      this.meta = emptyMeta(u.id);
      trackAll(this.meta, local, this.now());
      this.finishFirst(u);
    } else if (isUntouched(local)) {
      this.adopt(u, rows);
    } else {
      this.staged = rows;
      const account = (rows.ideas?.length ?? 0) + (rows.goals?.length ?? 0) + (rows.tasks?.length ?? 0);
      this.update({ phase: 'choose', choice: { local: countRows(local), account } });
    }
  }

  /** Answer to the first sign-in question. */
  choose(keep: 'merge' | 'account') {
    const u = this.user;
    const rows = this.staged;
    if (!u || !rows) return;
    this.staged = null;
    if (keep === 'account') {
      this.adopt(u, rows);
      return;
    }
    this.meta = emptyMeta(u.id);
    const local = this.get();
    trackAll(this.meta, local, this.now());
    let s = local;
    for (const t of TABLES) s = applyRemote(s, this.meta, t, rows[t] ?? []);
    this.commitRemote(s);
    this.finishFirst(u);
  }

  private adopt(u: User, rows: Rows) {
    this.meta = emptyMeta(u.id);
    const s = stateFromRows(rows, this.meta);
    this.meta.cursor = maxUpdated(rows, null);
    this.commitRemote(s);
    this.finishFirst(u);
  }

  private finishFirst(u: User) {
    this.save();
    this.update({ choice: null });
    this.listen(u.id);
    this.kick();
  }

  /* ---------- push and pull ---------- */

  private listen(userId: string) {
    if (!supabase || this.channel) return;
    const ch = supabase.channel(`sync:${userId}`);
    for (const t of TABLES) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `user_id=eq.${userId}` }, () => {
        window.clearTimeout(this.pullTimer);
        this.pullTimer = window.setTimeout(() => this.kick(), 400);
      });
    }
    this.channel = ch.subscribe();
  }

  /** Push then pull, one run at a time. */
  kick() {
    if (!supabase || !this.user || this.meta.userId !== this.user.id) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = this.cycle().finally(() => {
      this.busy = null;
      if (this.again) {
        this.again = false;
        this.kick();
      }
    });
  }

  private async cycle() {
    if (!navigator.onLine) {
      this.update({ phase: 'offline' });
      return;
    }
    this.update({ phase: 'syncing' });
    try {
      await this.push();
      await this.pull();
      this.update({ phase: 'synced', lastSyncedAt: Date.now(), error: null });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.update({ phase: navigator.onLine ? 'error' : 'offline', error: msg });
    }
  }

  private async push() {
    const batches = pendingRows(this.meta, this.get());
    for (const t of TABLES) {
      const rows = batches[t];
      if (!rows?.length) continue;
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200);
        const { data, error } = await supabase!.rpc('sync_push', { p_table: t, p_rows: chunk });
        if (error) throw new Error(error.message);
        confirmPushed(this.meta, t, chunk);
        this.commitRemote(applyRemote(this.get(), this.meta, t, (data ?? []) as ServerRow[]));
        this.save();
      }
    }
  }

  private async pull() {
    const rows = await this.fetchAll(this.meta.cursor);
    let s = this.get();
    for (const t of TABLES) s = applyRemote(s, this.meta, t, rows[t] ?? []);
    this.meta.cursor = maxUpdated(rows, this.meta.cursor);
    this.commitRemote(s);
    this.save();
    // Reconciling (duplicate weeks) can create edits of its own.
    if (pendingCount(this.meta)) await this.push();
  }

  private async fetchAll(cursor: string | null): Promise<Rows> {
    const since = cursor ? new Date(new Date(cursor).getTime() - OVERLAP_MS).toISOString() : null;
    const out: Rows = {};
    await Promise.all(
      TABLES.map(async (t) => {
        const acc: ServerRow[] = [];
        for (let from = 0; ; from += 1000) {
          let q = supabase!.from(t).select('*').order('updated_at').range(from, from + 999);
          if (since) q = q.gt('updated_at', since);
          const { data, error } = await q;
          if (error) throw new Error(error.message);
          acc.push(...((data ?? []) as ServerRow[]));
          if (!data || data.length < 1000) break;
        }
        out[t] = acc;
      }),
    );
    return out;
  }

  /** Put merged state into the store. Local fix-ups (new week, duplicate weeks) are tracked as edits. */
  private commitRemote(merged: State) {
    const fixed = reconcile(ensureWeek(merged, todayLondon()));
    if (fixed !== merged && this.meta.userId) track(this.meta, merged, fixed, this.now());
    if (fixed !== this.get()) this.put(fixed);
  }
}

function maxUpdated(rows: Rows, cursor: string | null): string | null {
  let best = cursor;
  for (const t of TABLES)
    for (const r of rows[t] ?? []) {
      const u = r.updated_at as string;
      if (u && (!best || new Date(u) > new Date(best))) best = u;
    }
  return best;
}

export const sync = new SyncEngine();
