import { describe, expect, it } from 'vitest';
import { addIdea, addTask, captureThought, commitGoal, currentWeek, deleteProject, deleteQuest, ensureWeek, planningWeek, reviewTargetStart, reviewWeek, saveCheckpoint, saveQuest, setCapacity, setTaskBackup, setTaskWhen, toggleBadDay, toggleTask, updateGoal } from './actions';
import { DEFAULT_CAPACITY, badDayPlan, calmSeries, capacityFor, checkpointDue, dayLoad, formatMins, freshStart, isBadDay, loadLevel, questsFor, whenWhere } from './rules';
import { MAINTENANCE } from './types';
import { seedState } from './seed';
import type { Result, State } from './types';

const MON = '2026-11-23';
const SUN = '2026-11-29';
const must = (r: Result): State => {
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

/** A week with two goals (g0, g1) behind ideas i0, i1. */
function setup(): State {
  let s = ensureWeek(seedState(), MON);
  const week = currentWeek(s, MON)!;
  for (const i of [0, 1]) {
    s = must(addIdea(s, { title: `Idea ${i}`, projectId: s.projects[0].id, id: `i${i}` }, '2026-11-01T00:00:00Z'));
    s = must(commitGoal(s, week.id, { ideaId: `i${i}`, outcome: `Outcome ${i}`, nextAction: `Next ${i}`, doneWhen: `Done ${i}` }));
  }
  return s;
}
const goal = (s: State, i: number) => s.goals.find((g) => g.ideaId === `i${i}`)!;
const task = (s: State, title: string, goalId: string, block: 'Morning' | 'Afternoon' | 'Evening' = 'Morning', estMins = 30, extra = {}) =>
  must(addTask(s, { date: MON, title, goalId, kind: 'goal', projectId: null, block, estMins, ...extra }));

describe('if-then backup plans', () => {
  it('saves a backup on a goal and a task, and trims empty ones away', () => {
    let s = setup();
    s = must(updateGoal(s, goal(s, 0).id, { obstacle: ' Meetings run over ', backup: 'Send one application' }));
    expect(goal(s, 0)).toMatchObject({ obstacle: 'Meetings run over', backup: 'Send one application' });
    s = task(s, 'Draft letter', goal(s, 0).id, 'Morning', 30, { blocker: '  ', backup: '' });
    expect(s.tasks[0].blocker).toBeUndefined();
    s = must(setTaskBackup(s, s.tasks[0].id, { blocker: 'Too tired', backup: 'Write the first line' }));
    expect(s.tasks[0]).toMatchObject({ blocker: 'Too tired', backup: 'Write the first line' });
  });
  it('needs the "then" once there is an "if"', () => {
    const base = setup();
    const s = task(base, 'Draft letter', goal(base, 0).id);
    expect(setTaskBackup(s, s.tasks[0].id, { blocker: 'Too tired', backup: '' }).ok).toBe(false);
  });
});

describe('bad day', () => {
  it('collapses the day to one step per goal, preferring the backup', () => {
    let s = setup();
    const [g0, g1] = [goal(s, 0).id, goal(s, 1).id];
    s = must(updateGoal(s, g1, { obstacle: 'No time', backup: 'read one page' }));
    s = task(s, 'Afternoon task', g0, 'Afternoon');
    s = task(s, 'Morning task', g0, 'Morning', 30, { blocker: 'Tired', backup: 'Open the doc' });
    s = task(s, 'Study task', g1, 'Evening');
    const plan = badDayPlan(s, MON);
    expect(plan.map((p) => p.step)).toEqual(['Open the doc', 'Read one page']);
    s = must(toggleTask(s, plan[0].task.id));
    expect(badDayPlan(s, MON)[0].step).toBe('Do the first 10 minutes of "Afternoon task"');
  });
  it('switches on and off without touching tasks', () => {
    const base = setup();
    let s = task(base, 'Morning task', goal(base, 0).id);
    const before = s.tasks;
    s = toggleBadDay(s, MON);
    expect(isBadDay(s, MON)).toBe(true);
    expect(isBadDay(s, '2026-11-24')).toBe(false);
    s = toggleBadDay(s, MON);
    expect(isBadDay(s, MON)).toBe(false);
    expect(s.tasks).toBe(before);
  });
});

describe('capacity', () => {
  it('totals planned minutes per block against what you have', () => {
    let s = setup();
    s = task(s, 'A', goal(s, 0).id, 'Morning', 60);
    s = task(s, 'B', goal(s, 1).id, 'Morning', 45);
    const load = dayLoad(s, MON);
    expect(load.blocks[0]).toEqual({ block: 'Morning', planned: 105, cap: DEFAULT_CAPACITY.Morning });
    expect(loadLevel(105, 120)).toBe('high');
    expect(loadLevel(90, 120)).toBe('ok');
    expect(loadLevel(130, 120)).toBe('over');
  });
  it('keeps your capacity for later weeks', () => {
    let s = setup();
    s = must(setCapacity(s, MON, { Morning: 60, Afternoon: 180, Evening: 0 }));
    expect(capacityFor(s, '2026-12-08').Morning).toBe(60);
    expect(capacityFor(s, '2026-11-16')).toEqual(DEFAULT_CAPACITY);
    expect(setCapacity(s, MON, { Morning: -5, Afternoon: 0, Evening: 0 }).ok).toBe(false);
  });
  it('formats minutes', () => {
    expect([formatMins(45), formatMins(60), formatMins(330)]).toEqual(['45m', '1h', '5h 30m']);
  });
});

describe('guided weekly review', () => {
  it('plans the next week on Sunday and the current week when catching up', () => {
    const week = currentWeek(setup(), MON)!;
    expect(reviewTargetStart(week, SUN)).toBe('2026-11-30');
    expect(reviewTargetStart(week, '2026-12-09')).toBe('2026-12-07');
  });
  it('keeps, breaks down or parks each unfinished goal', () => {
    let s = setup();
    const week = currentWeek(s, MON)!;
    s = must(updateGoal(s, goal(s, 0).id, { obstacle: 'Tired', backup: 'One line' }));
    s = must(reviewWeek(s, week.id, [
      { goalId: goal(s, 0).id, choice: 'smaller', nextAction: 'Outline only' },
      { goalId: goal(s, 1).id, choice: 'park' },
    ], 'ok', '2026-11-29T19:00:00Z', SUN));
    const next = s.weeks.find((w) => w.startDate === '2026-11-30')!;
    expect(s.weeks.find((w) => w.id === week.id)!.closedAt).toBeTruthy();
    const carried = s.goals.filter((g) => g.weekId === next.id);
    expect(carried).toHaveLength(1);
    expect(carried[0]).toMatchObject({ ideaId: 'i0', nextAction: 'Outline only', obstacle: 'Tired', backup: 'One line' });
    expect(s.ideas.find((i) => i.id === 'i1')!.status).toBe('Parked');
    expect(planningWeek(s, SUN)!.id).toBe(next.id);
  });
  it('refuses a break-down without the smaller step, and changes nothing', () => {
    const s = setup();
    const week = currentWeek(s, MON)!;
    const r = reviewWeek(s, week.id, [{ goalId: goal(s, 0).id, choice: 'smaller', nextAction: ' ' }], '', '2026-11-29T19:00:00Z', SUN);
    expect(r.ok).toBe(false);
  });
});

describe('deleting a project', () => {
  it('moves its ideas and tasks to another project and renumbers priorities', () => {
    let s = setup();
    const [p0, p1] = s.projects;
    s = task(s, 'Draft letter', goal(s, 0).id);
    s = must(deleteProject(s, p0.id, p1.id));
    expect(s.projects.map((p) => p.priority)).toEqual([1, 2, 3]);
    expect(s.ideas.every((i) => i.projectId === p1.id)).toBe(true);
    expect(s.tasks[0].projectId).toBe(p1.id);
  });
  it('needs somewhere to move things, and keeps the last project', () => {
    const s = setup();
    expect(deleteProject(s, s.projects[0].id, null).ok).toBe(false);
    expect(deleteProject(s, s.projects[3].id, null).ok).toBe(true); // unused
    const one = { ...s, projects: [s.projects[0]] };
    expect(deleteProject(one, s.projects[0].id, null).ok).toBe(false);
  });
});

describe('time and place', () => {
  it('stores an exact start and place, and rejects a bad time', () => {
    const base = setup();
    let s = task(base, 'Draft letter', goal(base, 0).id, 'Morning', 30, { startTime: '10:00', place: 'desk' });
    expect(whenWhere(s.tasks[0])).toBe('10:00 · desk');
    expect(setTaskWhen(s, s.tasks[0].id, { startTime: '25:00', place: '' }).ok).toBe(false);
    s = must(setTaskWhen(s, s.tasks[0].id, { startTime: '', place: '' }));
    expect(whenWhere(s.tasks[0])).toBeNull();
  });
});

describe('mind sweep and fresh starts', () => {
  it('captures a thought as an idea with its next step', () => {
    const s0 = setup();
    const s = must(captureThought(s0, { title: 'Ask Sam about Saturday', nextStep: 'Text Sam tomorrow', projectId: s0.projects[0].id }, '2026-11-28T21:00:00Z'));
    expect(s.ideas.at(-1)).toMatchObject({ title: 'Ask Sam about Saturday', notes: 'Next step: Text Sam tomorrow', status: 'Inbox' });
    expect(captureThought(s0, { title: 'x', nextStep: ' ', projectId: s0.projects[0].id }, '').ok).toBe(false);
  });
  it('spots quarters, months and Mondays', () => {
    expect(freshStart('2027-01-02')).toEqual({ kind: 'quarter', key: 'fresh:2027-Q1' });
    expect(freshStart('2026-12-01')).toEqual({ kind: 'month', key: 'fresh:2026-12' });
    expect(freshStart('2026-11-30')).toEqual({ kind: 'week', key: 'fresh:2026-11-30' });
    expect(freshStart('2026-11-28')).toBeNull();
  });
});

describe('calm check-in', () => {
  it('saves the rating with the review and charts it', () => {
    let s = setup();
    const week = currentWeek(s, MON)!;
    expect(reviewWeek(s, week.id, [], '', '2026-11-29T19:00:00Z', SUN, 7).ok).toBe(false);
    s = must(reviewWeek(s, week.id, [], '', '2026-11-29T19:00:00Z', SUN, 2));
    expect(calmSeries(s).map((x) => x.calm)).toEqual([2]);
  });
});

describe('quests and checkpoints', () => {
  it('allows one active quest per side each quarter', () => {
    let s = setup();
    s = must(saveQuest(s, { quarter: '2026-Q4', kind: 'work', title: 'Land a product role', doneWhen: 'Offer signed' }));
    expect(saveQuest(s, { quarter: '2026-Q4', kind: 'work', title: 'Another', doneWhen: '' }).ok).toBe(false);
    s = must(saveQuest(s, { quarter: '2026-Q4', kind: 'life', title: 'Run 10k', doneWhen: '' }));
    expect(questsFor(s, '2026-Q4').map((q) => q.kind)).toEqual(['work', 'life']);
  });
  it('keeps a goal on its quest within the quarter and drops the link across quarters', () => {
    let s = setup();
    s = must(saveQuest(s, { id: 'q1', quarter: '2026-Q4', kind: 'work', title: 'Land a product role', doneWhen: '' }));
    s = must(updateGoal(s, goal(s, 0).id, { questId: 'q1' }));
    s = must(updateGoal(s, goal(s, 1).id, { questId: MAINTENANCE }));
    const week = currentWeek(s, MON)!;
    const keepAll = (st: State, weekId: string) => st.goals.filter((g) => g.weekId === weekId).map((g) => ({ goalId: g.id, choice: 'keep' as const }));
    const kept = must(reviewWeek(s, week.id, keepAll(s, week.id), '', '2026-11-29T19:00:00Z', SUN));
    expect(kept.goals.filter((g) => g.weekId !== week.id).map((g) => g.questId)).toEqual(['q1', MAINTENANCE]);
    // Reviewing late December's week into January: the Q4 quest no longer applies.
    let late = ensureWeek(s, '2026-12-28');
    const dec = currentWeek(late, '2026-12-28')!;
    late = must(commitGoal(late, dec.id, { ideaId: 'i0', outcome: 'o', nextAction: 'n', doneWhen: 'd', questId: 'q1' }));
    late = must(reviewWeek(late, dec.id, keepAll(late, dec.id), '', '2027-01-03T19:00:00Z', '2027-01-03'));
    const jan = late.weeks.find((w) => w.startDate === '2027-01-04')!;
    expect(late.goals.find((g) => g.weekId === jan.id && g.ideaId === 'i0')!.questId).toBeUndefined();
    s = deleteQuest(s, 'q1');
    expect(goal(s, 0).questId).toBeNull();
  });
  it('asks for last month\'s checkpoint in the first week of a month', () => {
    const base = setup();
    let s = task(base, 'Draft letter', goal(base, 0).id);
    expect(checkpointDue(s, '2026-12-03')).toBe('2026-11');
    expect(checkpointDue(s, '2026-12-09')).toBeNull();
    s = must(saveCheckpoint(s, '2026-11', ['Sent 5 emails', '', '', ''], '2026-12-01T09:00:00Z'));
    expect(checkpointDue(s, '2026-12-03')).toBeNull();
    expect(saveCheckpoint(s, '2026-12', ['', ' '], '').ok).toBe(false);
  });
});

describe('marking ideas done', () => {
  it('ticks an idea off and reopens it where it belongs', async () => {
    const { setIdeaDone } = await import('./actions');
    let s = setup();
    s = must(addIdea(s, { title: 'Unscored', projectId: s.projects[0].id, id: 'u1' }, '2026-11-01T00:00:00Z'));
    s = setIdeaDone(s, 'u1', true);
    expect(s.ideas.find((i) => i.id === 'u1')!.status).toBe('Done');
    s = setIdeaDone(s, 'u1', false);
    expect(s.ideas.find((i) => i.id === 'u1')!.status).toBe('Inbox');
  });
});

describe('missed tasks', () => {
  it('can be marked done on their own day, which clears them from the missed list', async () => {
    const { overdue } = await import('./rules');
    const base = setup();
    let s = task(base, 'Draft letter', goal(base, 0).id);
    expect(overdue(s.tasks, '2026-11-25').carryable).toHaveLength(1);
    s = must(toggleTask(s, s.tasks[0].id));
    expect(overdue(s.tasks, '2026-11-25').carryable).toHaveLength(0);
    expect(s.tasks[0].date).toBe(MON);
  });
});
