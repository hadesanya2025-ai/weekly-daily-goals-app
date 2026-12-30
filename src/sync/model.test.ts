import { describe, expect, it } from 'vitest';
import { addTask, ensureWeek, toggleRoutine, toggleTask } from '../domain/actions';
import { seedState } from '../domain/seed';
import type { State } from '../domain/types';
import { applyRemote, confirmPushed, emptyMeta, isUntouched, pendingCount, pendingRows, reconcile, track, trackAll } from './model';
import type { ServerRow } from './model';

const TODAY = '2026-11-25';
const base = (): State => ensureWeek(seedState(), TODAY);

function withTask(s: State) {
  const r = addTask(s, { date: TODAY, title: 'Send two emails', goalId: null, kind: 'habit', projectId: s.projects[0].id, block: 'Morning', estMins: 30 });
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Turn a push row into what the server would hand back (accepting it as is). */
const echo = (rows: { id: string; data: Record<string, unknown>; ts: Record<string, number> }[], base: Record<string, unknown> = {}): ServerRow[] =>
  rows.map((r) => ({ ...base, ...r.data, id: r.id, deleted: Boolean(r.data.deleted), field_ts: r.ts }));

describe('track and pendingRows', () => {
  it('records only the fields that changed, in server column names', () => {
    const meta = emptyMeta('u');
    const s0 = withTask(base());
    trackAll(meta, s0, 1);
    for (const [t, rows] of Object.entries(pendingRows(meta, s0))) confirmPushed(meta, t as never, rows!);
    expect(pendingCount(meta)).toBe(0);

    const id = s0.tasks[0].id;
    const r = toggleTask(s0, id);
    if (!r.ok) throw new Error();
    track(meta, s0, r.state, 2);
    const rows = pendingRows(meta, r.state).tasks!;
    expect(rows).toEqual([{ id, data: { done: true }, ts: { done: 2 } }]);
  });

  it('maps camelCase fields to snake_case columns, order to sort_order', () => {
    const meta = emptyMeta('u');
    const s = base();
    trackAll(meta, s, 1);
    const item = pendingRows(meta, s).routine_items![0];
    expect(Object.keys(item.data).sort()).toEqual(['active', 'days', 'deleted', 'label', 'sort_order']);
    const reminder = pendingRows(meta, s).reminders!.find((r) => r.id === 'routine')!;
    expect(reminder.data.time).toBe('07:00');
  });

  it('sends a tombstone for deleted rows', () => {
    const meta = emptyMeta('u');
    const s0 = withTask(base());
    const s1 = { ...s0, tasks: [] };
    track(meta, s0, s1, 5);
    expect(pendingRows(meta, s1).tasks).toEqual([{ id: s0.tasks[0].id, data: { deleted: true }, ts: { deleted: 5 } }]);
  });

  it('an untick carries the ts of the tick it removed', () => {
    const meta = emptyMeta('u');
    const s0 = base();
    const item = s0.routineItems[0].id;
    const s1 = toggleRoutine(s0, item, TODAY);
    track(meta, s0, s1, 10);
    const s2 = toggleRoutine(s1, item, TODAY);
    track(meta, s1, s2, 20);
    const row = pendingRows(meta, s2).routine_logs![0];
    expect(row.id).toBe(`${item}:${TODAY}`);
    expect(row.basis).toEqual({ done: 10 });
  });

  it('does not track anything before sign-in is linked to edits', () => {
    const meta = emptyMeta('u');
    const s = base();
    track(meta, s, s, 1);
    expect(pendingCount(meta)).toBe(0);
  });
});

describe('applyRemote', () => {
  it('adds rows from another device', () => {
    const phone = emptyMeta('u');
    const s0 = withTask(base());
    trackAll(phone, s0, 1);
    const fromPhone = echo(pendingRows(phone, s0).tasks!);

    const laptop = emptyMeta('u');
    const merged = applyRemote(base(), laptop, 'tasks', fromPhone);
    expect(merged.tasks).toHaveLength(1);
    expect(merged.tasks[0]).toEqual(s0.tasks[0]);
    expect(pendingCount(laptop)).toBe(0);
  });

  it('keeps a pending local tick when the server still says not done', () => {
    const meta = emptyMeta('u');
    const s0 = withTask(base());
    const id = s0.tasks[0].id;
    const r = toggleTask(s0, id);
    if (!r.ok) throw new Error();
    track(meta, s0, r.state, 50);
    const server: ServerRow = { id, deleted: false, done: false, title: 'Renamed on laptop', field_ts: { done: 40, title: 60 } };
    const merged = applyRemote(r.state, meta, 'tasks', [server]);
    expect(merged.tasks[0].done).toBe(true);
    expect(merged.tasks[0].title).toBe('Renamed on laptop');
  });

  it('removes rows deleted elsewhere, but not ones with local edits waiting', () => {
    const meta = emptyMeta('u');
    const s0 = withTask(base());
    const id = s0.tasks[0].id;
    expect(applyRemote(s0, meta, 'tasks', [{ id, deleted: true }]).tasks).toHaveLength(0);
    const r = toggleTask(s0, id);
    if (!r.ok) throw new Error();
    track(meta, s0, r.state, 5);
    expect(applyRemote(r.state, meta, 'tasks', [{ id, deleted: true }]).tasks).toHaveLength(1);
  });

  it('normalises server timestamps so they do not look like edits', () => {
    const meta = emptyMeta('u');
    const s = base();
    const w = s.weeks[0];
    const merged = applyRemote(s, meta, 'weeks', [{ id: w.id, deleted: false, start_date: w.startDate, review_notes: '', closed_at: '2026-11-29T20:00:00+00:00' }]);
    expect(merged.weeks[0].closedAt).toBe('2026-11-29T20:00:00.000Z');
  });
});

describe('reconcile', () => {
  it('merges two copies of the same week onto the smaller id and moves goals', () => {
    const s = base();
    const a = { id: 'aaa', startDate: '2026-11-23', reviewNotes: '', closedAt: null };
    const b = { id: 'bbb', startDate: '2026-11-23', reviewNotes: '', closedAt: null };
    const goal = { id: 'g', weekId: 'bbb', ideaId: 'i', outcome: 'o', nextAction: 'n', doneWhen: 'd', status: 'Not started' as const };
    const out = reconcile({ ...s, weeks: [b, a], goals: [goal] });
    expect(out.weeks.map((w) => w.id)).toEqual(['aaa']);
    expect(out.goals[0].weekId).toBe('aaa');
  });

  it('leaves a clean state alone', () => {
    const s = base();
    expect(reconcile(s)).toBe(s);
  });
});

describe('isUntouched', () => {
  it('is true for the sample setup and false once there is real data', () => {
    expect(isUntouched(base())).toBe(true);
    expect(isUntouched(withTask(base()))).toBe(false);
  });
});
