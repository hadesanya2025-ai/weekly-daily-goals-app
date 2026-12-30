// Pure state transitions. Every cap and rule from the spec is enforced here, not in the UI.
import {
  DAILY_GOAL_TASK_CAP,
  GOAL_CAP,
  activeGoals,
  goalProjectId,
  goalTaskCount,
  validateGoal,
  addDays,
  isTime,
  quarterOf,
  validateTask,
  weekStart,
} from './rules';
import { MAINTENANCE } from './types';
import type { Block, Capacity, Goal, ID, Idea, IdeaLink, Quest, QuestStatus, Result, Side, State, Task, TaskKind, Week } from './types';

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

const ok = (state: State): Result => ({ ok: true, state });
const fail = (error: string, code?: string): Result => ({ ok: false, error, code });

/* ---------- weeks ---------- */

export function currentWeek(state: State, today: string): Week | undefined {
  return state.weeks.find((w) => w.startDate === weekStart(today));
}

export function ensureWeek(state: State, today: string): State {
  return ensureWeekAt(state, weekStart(today));
}

/** Make sure the week starting `start` (a Monday) exists. */
export function ensureWeekAt(state: State, start: string): State {
  if (state.weeks.some((w) => w.startDate === start)) return state;
  const week: Week = { id: uid(), startDate: start, reviewNotes: '', closedAt: null };
  return { ...state, weeks: [...state.weeks, week] };
}

/** The week the Week tab plans: this week, or next week once this one is reviewed and next week exists. */
export function planningWeek(state: State, today: string): Week | undefined {
  const cur = currentWeek(state, today);
  if (!cur?.closedAt) return cur;
  return state.weeks.find((w) => w.startDate === addDays(cur.startDate, 7)) ?? cur;
}

/** Minutes you have per block, from the week of `today` on. */
export function setCapacity(state: State, today: string, capacity: Capacity): Result {
  for (const v of Object.values(capacity)) {
    if (!Number.isFinite(v) || v < 0 || v > 600) return fail('Use 0 to 600 minutes for each part of the day.');
  }
  const s = ensureWeek(state, today);
  const start = weekStart(today);
  return ok({ ...s, weeks: s.weeks.map((w) => (w.startDate >= start ? { ...w, capacity: { ...capacity } } : w)) });
}

/** Switch `date` to or from its bad-day plan. Nothing about the tasks changes, so switching back is lossless. */
export function toggleBadDay(state: State, date: string): State {
  const s = ensureWeek(state, date);
  return {
    ...s,
    weeks: s.weeks.map((w) => {
      if (w.startDate !== weekStart(date)) return w;
      const days = w.badDays ?? [];
      return { ...w, badDays: days.includes(date) ? days.filter((d) => d !== date) : [...days, date] };
    }),
  };
}

function weekOf(state: State, weekId: ID) {
  return state.weeks.find((w) => w.id === weekId);
}

export function closeWeek(state: State, weekId: ID, notes: string, nowIso: string): Result {
  const week = weekOf(state, weekId);
  if (!week) return fail('Week not found.');
  if (week.closedAt) return fail('This week is already closed.');
  const goals = state.goals.filter((g) => g.weekId === weekId);
  const doneIdeas = new Set(goals.filter((g) => g.status === 'Done').map((g) => g.ideaId));
  const openIdeas = new Set(goals.filter((g) => g.status !== 'Done').map((g) => g.ideaId));
  return ok({
    ...state,
    weeks: state.weeks.map((w) => (w.id === weekId ? { ...w, reviewNotes: notes, closedAt: nowIso } : w)),
    ideas: state.ideas.map((i) =>
      doneIdeas.has(i.id) ? { ...i, status: 'Done' } : openIdeas.has(i.id) ? { ...i, status: 'Shortlist' } : i,
    ),
  });
}

/* ---------- upgrades to stored data ---------- */

const OLD_WEEKLY_LABEL = 'Weekly plan: 30 minutes (Sundays)';
export const WEEKLY_LABEL = 'Weekly review: 10 minutes (Sundays)';

/** Bring older saved data up to date. Returns the same object when nothing changes. */
export function upgradeState(state: State): State {
  if (!state.quests || !state.checkpoints) state = { ...state, quests: state.quests ?? [], checkpoints: state.checkpoints ?? [] };
  if (!state.reminders.some((r) => r.key === 'weekly' && r.label === OLD_WEEKLY_LABEL)) return state;
  return { ...state, reminders: state.reminders.map((r) => (r.key === 'weekly' && r.label === OLD_WEEKLY_LABEL ? { ...r, label: WEEKLY_LABEL } : r)) };
}

/* ---------- weekly review ---------- */

export type ReviewChoice = 'keep' | 'smaller' | 'park';
export interface ReviewDecision {
  goalId: ID;
  choice: ReviewChoice;
  /** For 'smaller': the new, smaller next action. */
  nextAction?: string;
}

/** The week a review plans: the week after the reviewed one, or this week if that is already past. */
export function reviewTargetStart(week: Week, today: string): string {
  const next = addDays(week.startDate, 7);
  const cur = weekStart(today);
  return next > cur ? next : cur;
}

/**
 * Step 1 of the guided review: close the week and act on each unfinished goal. Kept goals
 * (as they were, or with a smaller next action) move to the target week with their backup plan;
 * parked ones go to Parked.
 */
export function reviewWeek(state: State, weekId: ID, decisions: ReviewDecision[], notes: string, nowIso: string, today: string, calm: number | null = null): Result {
  const week = weekOf(state, weekId);
  if (!week) return fail('Week not found.');
  if (calm != null && (!Number.isInteger(calm) || calm < 1 || calm > 5)) return fail('Rate the week from 1 to 5.');
  for (const d of decisions) {
    if (d.choice === 'smaller' && !d.nextAction?.trim()) return fail('Write the smaller next action for each goal you are breaking down.');
  }
  const closed = closeWeek(state, weekId, notes, nowIso);
  if (!closed.ok) return closed;
  const start = reviewTargetStart(week, today);
  let s = ensureWeekAt(closed.state, start);
  if (calm != null) s = { ...s, weeks: s.weeks.map((w) => (w.id === weekId ? { ...w, calm } : w)) };
  const target = s.weeks.find((w) => w.startDate === start)!;
  for (const d of decisions) {
    const goal = s.goals.find((g) => g.id === d.goalId);
    if (!goal || goal.status === 'Done') continue;
    if (d.choice === 'park') {
      s = { ...s, ideas: s.ideas.map((i) => (i.id === goal.ideaId ? { ...i, status: 'Parked' } : i)) };
      continue;
    }
    if (s.goals.some((g) => g.weekId === target.id && g.ideaId === goal.ideaId)) continue;
    const r = commitGoal(s, target.id, {
      ideaId: goal.ideaId,
      outcome: goal.outcome,
      nextAction: d.choice === 'smaller' ? d.nextAction!.trim() : goal.nextAction,
      doneWhen: goal.doneWhen,
      obstacle: goal.obstacle ?? null,
      backup: goal.backup ?? null,
      questId: questStillOn(s, goal.questId, start),
    });
    if (!r.ok) return r;
    s = r.state;
  }
  return ok(s);
}

/** A goal's quest link carried into the week starting `start`: kept only if that quest belongs to its quarter. */
function questStillOn(state: State, questId: ID | null | undefined, start: string): ID | null {
  if (!questId) return null;
  if (questId === MAINTENANCE) return MAINTENANCE;
  const q = (state.quests ?? []).find((x) => x.id === questId);
  return q && q.quarter === quarterOf(start) && q.status === 'Active' ? questId : null;
}

/* ---------- projects ---------- */

/** Delete a project. Its ideas and tasks move to `moveTo`, so nothing loses its project. */
export function deleteProject(state: State, id: ID, moveTo: ID | null): Result {
  if (!state.projects.some((p) => p.id === id)) return fail('Project not found.');
  if (state.projects.length <= 1) return fail('Keep at least one project.');
  const used = state.ideas.some((i) => i.projectId === id) || state.tasks.some((t) => t.projectId === id);
  if (used && (!moveTo || moveTo === id || !state.projects.some((p) => p.id === moveTo))) return fail('Pick a project to move its ideas and tasks to.');
  const left = state.projects.filter((p) => p.id !== id).sort((a, b) => a.priority - b.priority).map((p, i) => (p.priority === i + 1 ? p : { ...p, priority: i + 1 }));
  return ok({
    ...state,
    projects: left,
    ideas: state.ideas.map((i) => (i.projectId === id ? { ...i, projectId: moveTo! } : i)),
    tasks: state.tasks.map((t) => (t.projectId === id ? { ...t, projectId: moveTo } : t)),
  });
}

export function setProjectSide(state: State, id: ID, side: Side | null): State {
  return { ...state, projects: state.projects.map((p) => (p.id === id ? { ...p, side } : p)) };
}

/* ---------- quests and checkpoints ---------- */

export interface QuestInput { id?: ID; quarter: string; kind: Side; title: string; doneWhen: string; status?: QuestStatus }

/** Create or update a 90-day quest. A quarter holds one active quest per side. */
export function saveQuest(state: State, input: QuestInput): Result {
  if (!input.title.trim()) return fail('Name the quest.');
  if (!/^\d{4}-Q[1-4]$/.test(input.quarter)) return fail('Quarter not recognised.');
  const quests = state.quests ?? [];
  const status = input.status ?? 'Active';
  const clash = quests.find((q) => q.id !== input.id && q.quarter === input.quarter && q.kind === input.kind && q.status === 'Active');
  if (status === 'Active' && clash) return fail(`There is already an active ${input.kind} quest this quarter.`);
  const quest: Quest = { id: input.id ?? uid(), quarter: input.quarter, kind: input.kind, title: input.title.trim(), doneWhen: input.doneWhen.trim(), status };
  const exists = quests.some((q) => q.id === quest.id);
  return ok({ ...state, quests: exists ? quests.map((q) => (q.id === quest.id ? quest : q)) : [...quests, quest] });
}

/** Delete a quest; goals that served it lose the link. */
export function deleteQuest(state: State, id: ID): State {
  return {
    ...state,
    quests: (state.quests ?? []).filter((q) => q.id !== id),
    goals: state.goals.map((g) => (g.questId === id ? { ...g, questId: null } : g)),
  };
}

export function saveCheckpoint(state: State, month: string, answers: string[], nowIso: string): Result {
  const clean = answers.map((a) => a.trim());
  if (!clean.some(Boolean)) return fail('Answer at least one question.');
  const list = state.checkpoints ?? [];
  const cp = { id: month, answers: clean, doneAt: nowIso };
  return ok({ ...state, checkpoints: list.some((c) => c.id === month) ? list.map((c) => (c.id === month ? cp : c)) : [...list, cp] });
}

/* ---------- end of day ---------- */

/** Mind sweep: put a lingering thought in Ideas with a one-line next step in its notes. */
export function captureThought(state: State, input: { title: string; nextStep: string; projectId: ID }, nowIso: string): Result {
  if (!input.nextStep.trim()) return fail('Add a one-line next step, so it can leave your head.');
  const r = addIdea(state, { title: input.title, projectId: input.projectId }, nowIso);
  if (!r.ok) return r;
  const idea = r.state.ideas[r.state.ideas.length - 1];
  return ok({ ...r.state, ideas: r.state.ideas.map((i) => (i === idea ? { ...i, notes: `Next step: ${input.nextStep.trim()}` } : i)) });
}

/* ---------- ideas ---------- */

export function addIdea(state: State, input: { title: string; projectId: ID; id?: ID }, nowIso: string): Result {
  if (!input.title.trim()) return fail('Type the idea first.');
  const idea: Idea = {
    id: input.id ?? uid(),
    title: input.title.trim(),
    projectId: input.projectId,
    impact: null,
    confidence: null,
    ease: null,
    status: 'Inbox',
    notes: '',
    createdAt: nowIso,
  };
  return ok({ ...state, ideas: [...state.ideas, idea] });
}

export function updateIdea(state: State, id: ID, patch: Partial<Idea>): Result {
  for (const k of ['impact', 'confidence', 'ease'] as const) {
    const v = patch[k];
    if (v != null && (v < 1 || v > 5)) return fail('Scores run from 1 to 5.');
  }
  if (patch.title !== undefined) {
    if (!patch.title.trim()) return fail('An idea needs a title.');
    patch = { ...patch, title: patch.title.trim() };
  }
  if (patch.projectId !== undefined && !state.projects.some((p) => p.id === patch.projectId)) return fail('Pick a project.');
  return ok({ ...state, ideas: state.ideas.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
}

/** Tick an idea off, or reopen it (back to Shortlist if scored, else Inbox). */
export function setIdeaDone(state: State, id: ID, done: boolean): State {
  return {
    ...state,
    ideas: state.ideas.map((i) => {
      if (i.id !== id) return i;
      if (done) return i.status === 'Done' ? i : { ...i, status: 'Done' };
      if (i.status !== 'Done') return i;
      const scored = i.impact != null && i.confidence != null && i.ease != null;
      return { ...i, status: scored ? 'Shortlist' : 'Inbox' };
    }),
  };
}

/** Delete an idea and its connections. Ideas behind a weekly goal stay, so the goal keeps its title. */
export function deleteIdea(state: State, id: ID): Result {
  if (state.goals.some((g) => g.ideaId === id)) return fail('This idea is behind a weekly goal, so it stays. Park it instead.');
  return ok({
    ...state,
    ideas: state.ideas
      .filter((i) => i.id !== id)
      .map((i) => (i.related?.includes(id) || i.afterId === id ? { ...i, related: (i.related ?? []).filter((r) => r !== id), afterId: i.afterId === id ? null : i.afterId } : i)),
  });
}

/** Does following `afterId` links from `from` reach `target`? */
function reaches(state: State, from: ID | null | undefined, target: ID): boolean {
  const seen = new Set<ID>();
  for (let cur = from; cur && !seen.has(cur); cur = state.ideas.find((i) => i.id === cur)?.afterId) {
    if (cur === target) return true;
    seen.add(cur);
  }
  return false;
}

/**
 * Connect idea `a` to idea `b`: sisters (related, either order), or `a` comes after / before `b`.
 * An idea follows at most one other idea; a new "after" replaces the old one.
 */
export function linkIdeas(state: State, a: ID, b: ID, kind: IdeaLink): Result {
  if (a === b) return fail('An idea cannot connect to itself.');
  if (!state.ideas.some((i) => i.id === a) || !state.ideas.some((i) => i.id === b)) return fail('Idea not found.');
  const s = unlinkIdeas(state, a, b);
  if (kind === 'sister') {
    return ok({
      ...s,
      ideas: s.ideas.map((i) => (i.id === a ? { ...i, related: [...(i.related ?? []), b] } : i.id === b ? { ...i, related: [...(i.related ?? []), a] } : i)),
    });
  }
  const [later, earlier] = kind === 'after' ? [a, b] : [b, a];
  if (reaches(s, earlier, later)) return fail('That would make a loop: the earlier idea already comes after this one.');
  return ok({ ...s, ideas: s.ideas.map((i) => (i.id === later ? { ...i, afterId: earlier } : i)) });
}

export function unlinkIdeas(state: State, a: ID, b: ID): State {
  const touches = (i: Idea, other: ID) => i.related?.includes(other) || i.afterId === other;
  if (!state.ideas.some((i) => (i.id === a && touches(i, b)) || (i.id === b && touches(i, a)))) return state;
  return {
    ...state,
    ideas: state.ideas.map((i) => {
      const other = i.id === a ? b : i.id === b ? a : null;
      if (!other || !touches(i, other)) return i;
      return { ...i, related: (i.related ?? []).filter((r) => r !== other), afterId: i.afterId === other ? null : i.afterId };
    }),
  };
}

/** Save a dragged Rank order: every listed idea gets its position. */
export function reorderIdeas(state: State, orderedIds: ID[]): State {
  const pos = new Map(orderedIds.map((id, i) => [id, i]));
  return { ...state, ideas: state.ideas.map((i) => (pos.has(i.id) && i.rankOrder !== pos.get(i.id) ? { ...i, rankOrder: pos.get(i.id)! } : i)) };
}

/** Forget the dragged order and rank by score again. */
export function resetIdeaOrder(state: State): State {
  if (!state.ideas.some((i) => i.rankOrder != null)) return state;
  return { ...state, ideas: state.ideas.map((i) => (i.rankOrder != null ? { ...i, rankOrder: null } : i)) };
}

/* ---------- goals ---------- */

export interface GoalInput {
  ideaId: ID;
  outcome: string;
  nextAction: string;
  doneWhen: string;
  obstacle?: string | null;
  backup?: string | null;
  questId?: ID | null;
}

const clean = (v: string | null | undefined) => (v?.trim() ? v.trim() : null);

/** Commit an idea as a weekly goal. A 4th active goal needs `swapGoalId` (goes back to Shortlist). */
export function commitGoal(state: State, weekId: ID, input: GoalInput, swapGoalId?: ID): Result {
  const week = weekOf(state, weekId);
  if (!week) return fail('Week not found.');
  if (week.closedAt) return fail('This week is closed; closed weeks are read-only.');
  const errors = validateGoal(input);
  if (errors.length) return fail(errors.join(' '));
  if (state.goals.some((g) => g.weekId === weekId && g.ideaId === input.ideaId)) {
    return fail('That idea is already a goal this week.');
  }
  let s = state;
  const active = activeGoals(s.goals, weekId);
  if (active.length >= GOAL_CAP) {
    if (!swapGoalId || !active.some((g) => g.id === swapGoalId)) {
      return fail(`A week holds at most ${GOAL_CAP} active goals. Pick one to send back to Shortlist.`, 'cap');
    }
    s = removeGoal(s, swapGoalId);
  }
  const goal: Goal = { id: uid(), weekId, status: 'Not started', ...input, outcome: input.outcome.trim(), nextAction: input.nextAction.trim(), doneWhen: input.doneWhen.trim() };
  for (const k of ['obstacle', 'backup'] as const) {
    if (clean(input[k])) goal[k] = clean(input[k]);
    else delete goal[k];
  }
  if (!goal.questId) delete goal.questId;
  return ok({
    ...s,
    goals: [...s.goals, goal],
    ideas: s.ideas.map((i) => (i.id === input.ideaId ? { ...i, status: 'This week' } : i)),
  });
}

/** Sends a goal back to Shortlist and drops its unfinished tasks. */
export function removeGoal(state: State, goalId: ID): State {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return state;
  return {
    ...state,
    goals: state.goals.filter((g) => g.id !== goalId),
    ideas: state.ideas.map((i) => (i.id === goal.ideaId ? { ...i, status: 'Shortlist' } : i)),
    tasks: state.tasks.map((t) => (t.goalId === goalId && !t.done ? { ...t, dropped: true } : t)),
  };
}

export function updateGoal(state: State, goalId: ID, patch: Partial<Goal>): Result {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return fail('Goal not found.');
  if (weekOf(state, goal.weekId)?.closedAt) return fail('This week is closed; closed weeks are read-only.');
  const next = { ...goal, ...patch };
  for (const k of ['obstacle', 'backup'] as const) if (k in patch) next[k] = clean(patch[k]);
  const errors = validateGoal(next);
  if (errors.length) return fail(errors.join(' '));
  let s: State = { ...state, goals: state.goals.map((g) => (g.id === goalId ? next : g)) };
  if (patch.status === 'Done') {
    // A finished goal closes its open tasks and frees its slot.
    s = { ...s, tasks: s.tasks.map((t) => (t.goalId === goalId && !t.done ? { ...t, dropped: true } : t)) };
  }
  return ok(s);
}

/** Copy an unfinished goal from a closed week into another week. */
export function recommitGoal(state: State, goalId: ID, toWeekId: ID): Result {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return fail('Goal not found.');
  if (goal.status === 'Done') return fail('That goal is already done.');
  return commitGoal(state, toWeekId, { ideaId: goal.ideaId, outcome: goal.outcome, nextAction: goal.nextAction, doneWhen: goal.doneWhen, obstacle: goal.obstacle, backup: goal.backup, questId: questStillOn(state, goal.questId, weekOf(state, toWeekId)?.startDate ?? '') });
}

/* ---------- tasks ---------- */

export interface TaskInput {
  date: string;
  title: string;
  goalId: ID | null;
  kind: TaskKind;
  projectId: ID | null;
  block: Block;
  estMins: number;
  blocker?: string | null;
  backup?: string | null;
  startTime?: string | null;
  place?: string | null;
}

function capCheck(state: State, date: string, kind: TaskKind, adding: number, excludeId?: string): string | null {
  if (kind !== 'goal') return null;
  if (goalTaskCount(state.tasks, date, excludeId) + adding > DAILY_GOAL_TASK_CAP) {
    return `At most ${DAILY_GOAL_TASK_CAP} goal tasks a day. Habits and the review don't count.`;
  }
  return null;
}

export function addTask(state: State, input: TaskInput): Result {
  const errors = validateTask(input);
  if (errors.length) return fail(errors.join(' '));
  if (input.kind === 'goal' && !input.goalId) return fail('A goal task needs a goal.');
  const cap = capCheck(state, input.date, input.kind, 1);
  if (cap) return fail(cap, 'daily-cap');
  if (input.startTime && !isTime(input.startTime)) return fail('Use a time like 09:30.');
  const projectId = input.kind === 'goal' ? goalProjectId(state, input.goalId) : input.projectId;
  const task: Task = { id: uid(), done: false, carryCount: 0, dropped: false, ...input, title: input.title.trim(), projectId };
  for (const k of ['blocker', 'backup', 'startTime', 'place'] as const) {
    if (clean(input[k])) task[k] = clean(input[k]);
    else delete task[k];
  }
  return ok({ ...state, tasks: [...state.tasks, task] });
}

/** Set or clear a task's if-then backup plan. */
export function setTaskBackup(state: State, id: ID, plan: { blocker: string; backup: string }): Result {
  if (!state.tasks.some((t) => t.id === id)) return fail('Task not found.');
  if (clean(plan.blocker) && !clean(plan.backup)) return fail('Add what you will do instead.');
  return ok(patchTask(state, id, { blocker: clean(plan.blocker), backup: clean(plan.backup) }));
}

/** Set or clear a task's exact start time and place. */
export function setTaskWhen(state: State, id: ID, when: { startTime: string; place: string }): Result {
  if (!state.tasks.some((t) => t.id === id)) return fail('Task not found.');
  if (when.startTime && !isTime(when.startTime)) return fail('Use a time like 09:30.');
  return ok(patchTask(state, id, { startTime: clean(when.startTime), place: clean(when.place) }));
}

/** Save a dragged order on Today: each listed task gets its position. */
export function reorderTasks(state: State, orderedIds: ID[]): State {
  const pos = new Map(orderedIds.map((id, i) => [id, i]));
  return { ...state, tasks: state.tasks.map((t) => (pos.has(t.id) && t.order !== pos.get(t.id) ? { ...t, order: pos.get(t.id)! } : t)) };
}

/** Move a task to another part of the day; it goes to the end of that block. */
export function moveTaskBlock(state: State, id: ID, block: Block): State {
  return patchTask(state, id, { block, order: null });
}

function patchTask(state: State, id: ID, patch: Partial<Task>): State {
  return { ...state, tasks: state.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

export function toggleTask(state: State, id: ID): Result {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return fail('Task not found.');
  const s = patchTask(state, id, { done: !t.done });
  // First progress on a goal moves it from Not started to On track.
  if (!t.done && t.goalId) {
    return ok({ ...s, goals: s.goals.map((g) => (g.id === t.goalId && g.status === 'Not started' ? { ...g, status: 'On track' } : g)) });
  }
  return ok(s);
}

export function dropTask(state: State, id: ID): Result {
  return ok(patchTask(state, id, { dropped: true }));
}

export function undropTask(state: State, id: ID): State {
  return patchTask(state, id, { dropped: false });
}

export function deleteTask(state: State, id: ID): Result {
  return ok({ ...state, tasks: state.tasks.filter((t) => t.id !== id) });
}

/** Move an unfinished task to `toDate`. Allowed once; after that the user must split, re-scope or drop. */
export function carryTask(state: State, id: ID, toDate: string): Result {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return fail('Task not found.');
  if (t.done) return fail('That task is already done.');
  if (t.carryCount >= 1) return fail('Already carried once. Split it, re-scope it or drop it.', 'decide');
  const cap = capCheck(state, toDate, t.kind, 1, t.id);
  if (cap) return fail(`${toDate === t.date ? 'That day' : 'The target day'} is full. ${cap}`, 'daily-cap');
  return ok(patchTask(state, id, { date: toDate, carryCount: t.carryCount + 1 }));
}

/** Rewrite a task smaller; it counts as a fresh task on `date`. */
export function rescopeTask(state: State, id: ID, patch: { title: string; estMins: number }, date: string): Result {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return fail('Task not found.');
  const errors = validateTask(patch);
  if (errors.length) return fail(errors.join(' '));
  const cap = capCheck(state, date, t.kind, 1, t.id);
  if (cap) return fail(cap, 'daily-cap');
  return ok(patchTask(state, id, { title: patch.title.trim(), estMins: patch.estMins, date, carryCount: 0, done: false }));
}

/** Replace a task with two smaller ones on `date`. */
export function splitTask(state: State, id: ID, parts: { title: string; estMins: number }[], date: string): Result {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return fail('Task not found.');
  if (parts.length < 2) return fail('Split into at least two tasks.');
  for (const p of parts) {
    const errors = validateTask(p);
    if (errors.length) return fail(errors.join(' '));
  }
  const cap = capCheck(state, date, t.kind, parts.length, t.id);
  if (cap) return fail(cap, 'daily-cap');
  const created: Task[] = parts.map((p) => ({ ...t, id: uid(), title: p.title.trim(), estMins: p.estMins, date, carryCount: 0, done: false, dropped: false }));
  const base = patchTask(state, id, { dropped: true });
  return ok({ ...base, tasks: [...base.tasks, ...created] });
}

/* ---------- routine ---------- */

export function toggleRoutine(state: State, itemId: ID, date: string): State {
  const existing = state.routineLogs.find((l) => l.itemId === itemId && l.date === date);
  if (existing) {
    return { ...state, routineLogs: state.routineLogs.map((l) => (l === existing ? { ...l, done: !l.done } : l)) };
  }
  return { ...state, routineLogs: [...state.routineLogs, { itemId, date, done: true }] };
}
