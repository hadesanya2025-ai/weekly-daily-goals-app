import { describe, expect, it } from 'vitest';
import { addIdea, addTask, carryTask, closeWeek, commitGoal, ensureWeek, rescopeTask, splitTask, updateGoal, updateIdea, currentWeek } from './actions';
import { importCSV, parseCSV } from './csv';
import { addDays, isAtRisk, overdue, rankIdeas, routineFor, score, todayLondon, verbFirstWarning, weekStart } from './rules';
import { seedState } from './seed';
import type { Result, State } from './types';

const MON = '2026-11-23';
const must = (r: Result): State => {
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

function withIdeas(n: number): State {
  let s = ensureWeek(seedState(), MON);
  for (let i = 0; i < n; i++) s = must(addIdea(s, { title: `Idea ${i}`, projectId: s.projects[0].id }, `2026-11-0${i + 1}T00:00:00Z`));
  return s;
}

const goalInput = (ideaId: string) => ({ ideaId, outcome: 'Out', nextAction: 'Next', doneWhen: 'When' });

function withGoals(n: number) {
  let s = withIdeas(Math.max(n, 4));
  const week = currentWeek(s, MON)!;
  for (let i = 0; i < n; i++) s = must(commitGoal(s, week.id, goalInput(s.ideas[i].id)));
  return { s, week };
}

const task = (s: State, goalId: string | null, date = MON, extra: Partial<Parameters<typeof addTask>[1]> = {}) =>
  addTask(s, { date, title: 'Draft thing', goalId, kind: goalId ? 'goal' : 'habit', projectId: s.projects[1].id, block: 'Morning', estMins: 30, ...extra });

describe('dates', () => {
  it('weeks start on Monday', () => {
    expect(weekStart('2026-11-29')).toBe(MON); // Sunday
    expect(weekStart(MON)).toBe(MON);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('uses the London calendar', () => {
    expect(todayLondon(new Date('2026-06-30T23:30:00Z'))).toBe('2026-07-01'); // BST
    expect(todayLondon(new Date('2026-11-30T23:30:00Z'))).toBe('2026-11-30'); // GMT
  });
});

describe('scoring and ranking', () => {
  it('score = I × C × E, blank when any is missing', () => {
    expect(score({ impact: 5, confidence: 5, ease: 5 })).toBe(125);
    expect(score({ impact: 5, confidence: null, ease: 5 })).toBeNull();
  });
  it('ties break by project priority, then age; unranked last', () => {
    const s = seedState();
    const [p1, p2] = [s.projects[0], s.projects[1]];
    const base = { status: 'Inbox' as const, notes: '' };
    const ideas = [
      { ...base, id: 'old-low-prio', title: '', projectId: p2.id, impact: 2, confidence: 2, ease: 2, createdAt: '2026-01-01' },
      { ...base, id: 'new-high-prio', title: '', projectId: p1.id, impact: 2, confidence: 2, ease: 2, createdAt: '2026-02-01' },
      { ...base, id: 'blank', title: '', projectId: p1.id, impact: 5, confidence: null, ease: 5, createdAt: '2025-01-01' },
      { ...base, id: 'top', title: '', projectId: p2.id, impact: 3, confidence: 3, ease: 3, createdAt: '2026-03-01' },
    ];
    expect(rankIdeas(ideas, s.projects).map((i) => i.id)).toEqual(['top', 'new-high-prio', 'old-low-prio', 'blank']);
  });
  it('rejects scores outside 1–5', () => {
    const s = withIdeas(1);
    expect(updateIdea(s, s.ideas[0].id, { impact: 6 }).ok).toBe(false);
  });
});

describe('weekly goals', () => {
  it('needs outcome, next action and done when', () => {
    const s = withIdeas(1);
    const r = commitGoal(s, currentWeek(s, MON)!.id, { ...goalInput(s.ideas[0].id), doneWhen: ' ' });
    expect(r.ok).toBe(false);
  });
  it('caps at 3 active goals and forces a swap for a 4th', () => {
    const { s, week } = withGoals(3);
    const fourth = s.ideas[3].id;
    const blocked = commitGoal(s, week.id, goalInput(fourth));
    expect(blocked.ok).toBe(false);
    expect(!blocked.ok && blocked.code).toBe('cap');
    const swapId = s.goals[0].id;
    const swapped = must(commitGoal(s, week.id, goalInput(fourth), swapId));
    expect(swapped.goals.filter((g) => g.weekId === week.id)).toHaveLength(3);
    expect(swapped.ideas.find((i) => i.id === s.goals[0].ideaId)?.status).toBe('Shortlist');
  });
  it('a Done goal frees its slot', () => {
    const { s, week } = withGoals(3);
    const s2 = must(updateGoal(s, s.goals[0].id, { status: 'Done' }));
    expect(commitGoal(s2, week.id, goalInput(s2.ideas[3].id)).ok).toBe(true);
  });
  it('closed weeks are read-only', () => {
    const { s, week } = withGoals(1);
    const closed = must(closeWeek(s, week.id, 'notes', '2026-11-29T20:00:00Z'));
    expect(updateGoal(closed, s.goals[0].id, { status: 'Done' }).ok).toBe(false);
    expect(closed.ideas.find((i) => i.id === s.goals[0].ideaId)?.status).toBe('Shortlist');
  });
  it('flags at risk: nothing done by end of Thursday', () => {
    const { s, week } = withGoals(1);
    const g = s.goals[0];
    expect(isAtRisk(g, week, s.tasks, '2026-11-26')).toBe(false); // Thursday itself
    expect(isAtRisk(g, week, s.tasks, '2026-11-27')).toBe(true); // Friday
  });
  it('flags at risk: two tasks carried over', () => {
    let { s, week } = withGoals(1);
    s = must(task(s, s.goals[0].id));
    s = must(task(s, s.goals[0].id));
    s = must(carryTask(s, s.tasks[0].id, addDays(MON, 1)));
    expect(isAtRisk(s.goals[0], week, s.tasks, MON)).toBe(false);
    s = must(carryTask(s, s.tasks[1].id, addDays(MON, 1)));
    expect(isAtRisk(s.goals[0], week, s.tasks, MON)).toBe(true);
  });
});

describe('daily tasks', () => {
  it('blocks estimates over 60 minutes', () => {
    const { s } = withGoals(1);
    const r = task(s, s.goals[0].id, MON, { estMins: 61 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/split/);
  });
  it('caps goal tasks at 3 a day; habits are exempt', () => {
    let { s } = withGoals(1);
    for (let i = 0; i < 3; i++) s = must(task(s, s.goals[0].id));
    expect(task(s, s.goals[0].id).ok).toBe(false);
    expect(task(s, null).ok).toBe(true);
  });
  it('goal tasks inherit the goal project', () => {
    let { s } = withGoals(1);
    s = must(task(s, s.goals[0].id));
    expect(s.tasks[0].projectId).toBe(s.projects[0].id);
  });
  it('carries over once, then demands split, re-scope or drop', () => {
    let { s } = withGoals(1);
    s = must(task(s, s.goals[0].id));
    const id = s.tasks[0].id;
    s = must(carryTask(s, id, addDays(MON, 1)));
    const second = carryTask(s, id, addDays(MON, 2));
    expect(!second.ok && second.code).toBe('decide');
    expect(overdue(s.tasks, addDays(MON, 2)).mustDecide).toHaveLength(1);
    const rescoped = must(rescopeTask(s, id, { title: 'Draft intro only', estMins: 20 }, addDays(MON, 2)));
    expect(rescoped.tasks[0]).toMatchObject({ carryCount: 0, date: addDays(MON, 2), estMins: 20 });
  });
  it('split replaces one task with two and respects the cap', () => {
    let { s } = withGoals(1);
    s = must(task(s, s.goals[0].id));
    s = must(task(s, s.goals[0].id));
    const id = s.tasks[0].id;
    const split = must(splitTask(s, id, [{ title: 'Do A', estMins: 20 }, { title: 'Do B', estMins: 20 }], MON));
    expect(split.tasks.filter((t) => !t.dropped)).toHaveLength(3);
    expect(splitTask(split, split.tasks[1].id, [{ title: 'X', estMins: 10 }, { title: 'Y', estMins: 10 }], MON).ok).toBe(false);
  });
  it('carrying into a full day is blocked', () => {
    let { s } = withGoals(1);
    const tue = addDays(MON, 1);
    for (let i = 0; i < 3; i++) s = must(task(s, s.goals[0].id, tue));
    s = must(task(s, s.goals[0].id, MON));
    const r = carryTask(s, s.tasks[3].id, tue);
    expect(!r.ok && r.code).toBe('daily-cap');
  });
  it('warns on non-verb-first titles', () => {
    expect(verbFirstWarning('Draft trip report')).toBeNull();
    expect(verbFirstWarning('The trip report')).not.toBeNull();
    expect(verbFirstWarning('Writing notes')).not.toBeNull();
  });
});

describe('routine', () => {
  it('shows items only on their days', () => {
    const s = seedState();
    const sunday = '2026-11-29';
    expect(routineFor(s, sunday).some((r) => r.item.label === 'Tidy one room')).toBe(false);
    expect(routineFor(s, MON).some((r) => r.item.label === 'Tidy one room')).toBe(true);
  });
});

describe('csv', () => {
  it('parses quotes, commas and newlines', () => {
    expect(parseCSV('a,"b, c","d ""e"""\r\n1,2,3\n')).toEqual([['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
  });
  it('imports sheet tabs with loose headers and UK dates', () => {
    let s = seedState();
    s = importCSV(s, 'ideas', 'Idea,Project,I,C,E\nUpdate website,Work,5,4,3\nBlank row,,,,\n', 'now').state;
    expect(s.ideas[0]).toMatchObject({ title: 'Update website', impact: 5, confidence: 4, ease: 3 });
    const g = importCSV(s, 'goals', 'Week of,Goal,Outcome,Next action,Done when\n25/11/2026,Update website,Live,Write copy,Submitted\n', 'now');
    expect(g.count).toBe(1);
    expect(g.state.weeks.some((w) => w.startDate === MON)).toBe(true);
    const t = importCSV(g.state, 'tasks', 'Date,Task,Goal,Minutes,Done\n2026-11-25,Write copy,Update website,90,yes\n', 'now');
    expect(t.state.tasks[0]).toMatchObject({ kind: 'goal', estMins: 60, done: true });
    const r = importCSV(seedState(), 'routine', 'Item,Days\nGym,Mon Wed Fri\n', 'now');
    expect(r.state.routineItems.at(-1)).toMatchObject({ label: 'Gym', days: [0, 2, 4] });
  });
});
