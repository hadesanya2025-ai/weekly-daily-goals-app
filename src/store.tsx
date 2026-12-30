import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ensureWeek, upgradeState } from './domain/actions';
import { todayLondon } from './domain/rules';
import { seedState } from './domain/seed';
import type { Result, State } from './domain/types';
import { sync } from './sync/engine';

const KEY = 'weekly-daily-goals:v1';

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as State;
      if (parsed.version === 1) return { ...parsed, quests: parsed.quests ?? [], checkpoints: parsed.checkpoints ?? [] };
    }
  } catch {
    /* fall through to seed */
  }
  return seedState();
}

interface Store {
  state: State;
  today: string;
  /** Apply a pure action. Returns the error message, or null on success. */
  run: (fn: (s: State) => Result) => string | null;
  /** Apply an update that cannot fail. */
  set: (fn: (s: State) => State) => void;
  replace: (s: State) => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(() => ensureWeek(load(), todayLondon()));
  const [today, setToday] = useState(todayLondon());
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(state));
  }, [state]);

  /** Every local edit goes through here so the sync layer can record what changed. */
  const commit = useCallback((next: State) => {
    const prev = stateRef.current;
    if (next === prev) return;
    stateRef.current = next;
    sync.local(prev, next);
    setState(next);
  }, []);

  // Sync writes merged server data straight in, without recording it as a local edit.
  useEffect(() => {
    sync.attach(
      () => stateRef.current,
      (s) => {
        stateRef.current = s;
        setState(s);
      },
    );
  }, []);

  // Older saved data (e.g. the old 30-minute weekly reminder label), saved as an edit so it syncs.
  useEffect(() => {
    commit(upgradeState(stateRef.current));
  }, [commit]);

  // Roll over to a new day (and week) while the app stays open.
  useEffect(() => {
    const tick = () => {
      const t = todayLondon();
      setToday((prev) => (prev === t ? prev : t));
      commit(ensureWeek(stateRef.current, t));
    };
    const id = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [commit]);

  const run = useCallback((fn: (s: State) => Result) => {
    const r = fn(stateRef.current);
    if (!r.ok) return r.error;
    commit(r.state);
    return null;
  }, [commit]);

  const set = useCallback((fn: (s: State) => State) => commit(fn(stateRef.current)), [commit]);

  const replace = useCallback((s: State) => commit(ensureWeek(s, todayLondon())), [commit]);

  const value = useMemo(() => ({ state, today, run, set, replace }), [state, today, run, set, replace]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore outside StoreProvider');
  return v;
}
