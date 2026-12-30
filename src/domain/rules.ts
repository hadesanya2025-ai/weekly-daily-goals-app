import { BLOCKS } from './types';
import type { Block, Capacity, Goal, Idea, Project, Quest, State, Task, Week } from './types';

export const GOAL_CAP = 3;
export const DAILY_GOAL_TASK_CAP = 3;
export const MAX_TASK_MINS = 60;
export const TZ = 'Europe/London';

/* ---------- dates (all YYYY-MM-DD strings, London calendar) ---------- */

export function todayLondon(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function nowLondonMinutes(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

function toUTC(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(date: string, n: number): string {
  const d = toUTC(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = Monday ... 6 = Sunday */
export function weekday(date: string): number {
  return (toUTC(date).getUTCDay() + 6) % 7;
}

export function weekStart(date: string): string {
  return addDays(date, -weekday(date));
}

export function formatDay(date: string): string {
  return toUTC(date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/* ---------- ideas ---------- */

export function score(idea: Pick<Idea, 'impact' | 'confidence' | 'ease'>): number | null {
  const { impact, confidence, ease } = idea;
  if (impact == null || confidence == null || ease == null) return null;
  return impact * confidence * ease;
}

/** Ranked ideas first (score desc, then project priority, then oldest), unranked after (oldest first). */
function rankByScore(ideas: Idea[], projects: Project[]): Idea[] {
  const prio = new Map(projects.map((p) => [p.id, p.priority]));
  return [...ideas].sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    if (sa == null && sb != null) return 1;
    if (sb == null && sa != null) return -1;
    if (sa != null && sb != null && sa !== sb) return sb - sa;
    if (sa != null && sb != null) {
      const pa = prio.get(a.projectId) ?? 99;
      const pb = prio.get(b.projectId) ?? 99;
      if (pa !== pb) return pa - pb;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Rank order. Ideas you dragged keep your order; ideas you have not placed slot in by score
 * (above the first placed idea with a lower score), and unscored ones go last.
 */
export function rankIdeas(ideas: Idea[], projects: Project[]): Idea[] {
  const byScore = rankByScore(ideas, projects);
  const placed = ideas.filter((i) => i.rankOrder != null).sort((a, b) => a.rankOrder! - b.rankOrder!);
  if (!placed.length) return byScore;
  const out = [...placed];
  for (const i of byScore) {
    if (i.rankOrder != null) continue;
    const s = score(i);
    const at = s == null ? -1 : out.findIndex((o) => { const so = score(o); return so == null || so < s; });
    if (at < 0) out.push(i);
    else out.splice(at, 0, i);
  }
  return out;
}

/* ---------- idea connections ---------- */

const STOP = new Set(
  'a an and are as at be by for from get go how i in into is it its my of on or our out so than that the then this to up use via vs was we what when which why will with without your about more most new make build start create set'.split(' '),
);

/** Meaningful words of an idea, lightly stemmed so "applications" matches "application". */
export function ideaWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    out.add(raw.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '') || raw);
  }
  return out;
}

export function ideaLinks(idea: Idea, ideas: Idea[]) {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const sisters = (idea.related ?? []).map((id) => byId.get(id)).filter((i): i is Idea => !!i);
  const after = idea.afterId ? byId.get(idea.afterId) ?? null : null;
  const leadsTo = ideas.filter((i) => i.afterId === idea.id);
  return { sisters, after, leadsTo };
}

export const isLinked = (a: Idea, b: Idea) =>
  (a.related ?? []).includes(b.id) || (b.related ?? []).includes(a.id) || a.afterId === b.id || b.afterId === a.id;

/**
 * Ideas that look related to `idea`: shared words in title and notes, with a nudge for the
 * same project. Already-connected ideas are left out. Best match first.
 */
export function similarIdeas(idea: Pick<Idea, 'id' | 'title' | 'notes' | 'projectId'>, ideas: Idea[], limit = 3): Idea[] {
  const mine = ideaWords(`${idea.title} ${idea.notes}`);
  if (!mine.size) return [];
  const self = ideas.find((i) => i.id === idea.id);
  const scored: { i: Idea; v: number }[] = [];
  for (const other of ideas) {
    if (other.id === idea.id || (self && isLinked(self, other))) continue;
    const theirs = ideaWords(`${other.title} ${other.notes}`);
    let shared = 0;
    for (const w of mine) if (theirs.has(w)) shared++;
    if (!shared) continue;
    const v = shared / Math.min(mine.size, theirs.size) + (other.projectId === idea.projectId ? 0.15 : 0);
    if (v >= 0.34) scored.push({ i: other, v });
  }
  return scored.sort((a, b) => b.v - a.v).slice(0, limit).map((x) => x.i);
}

/* ---------- goals ---------- */

export function activeGoals(goals: Goal[], weekId: string): Goal[] {
  return goals.filter((g) => g.weekId === weekId && g.status !== 'Done');
}

export function validateGoal(g: Pick<Goal, 'outcome' | 'nextAction' | 'doneWhen'>): string[] {
  const errors: string[] = [];
  if (!g.outcome.trim()) errors.push('Add an outcome.');
  if (!g.nextAction.trim()) errors.push('Add a next action.');
  if (!g.doneWhen.trim()) errors.push('Add a "done when".');
  return errors;
}

/** At risk: no task done by end of Thursday, or two of its tasks carried over. */
export function isAtRisk(goal: Goal, week: Week, tasks: Task[], today: string): boolean {
  if (goal.status === 'Done') return false;
  const own = tasks.filter((t) => t.goalId === goal.id && !t.dropped);
  if (own.filter((t) => t.carryCount >= 1).length >= 2) return true;
  const thursday = addDays(week.startDate, 3);
  return today > thursday && !own.some((t) => t.done);
}

export function goalProjectId(state: State, goalId: string | null): string | null {
  if (!goalId) return null;
  const goal = state.goals.find((g) => g.id === goalId);
  const idea = goal && state.ideas.find((i) => i.id === goal.ideaId);
  return idea?.projectId ?? null;
}

export function goalTitle(state: State, goal: Goal): string {
  return state.ideas.find((i) => i.id === goal.ideaId)?.title ?? goal.outcome;
}

/* ---------- tasks ---------- */

export function validateTask(t: { title: string; estMins: number }): string[] {
  const errors: string[] = [];
  if (!t.title.trim()) errors.push('Give the task a title.');
  if (!Number.isFinite(t.estMins) || t.estMins <= 0) errors.push('Add an estimate in minutes.');
  else if (t.estMins > MAX_TASK_MINS) errors.push(`Over ${MAX_TASK_MINS} minutes: split it into smaller tasks.`);
  return errors;
}

const NON_VERB_STARTS = new Set(['the', 'a', 'an', 'my', 'some', 'more', 'new', 'job', 'study', 'application', 'applications', 'email', 'emails', 'cv', 'notes']);

/** Soft check for verb-first wording ("Draft trip report", not "Trip report"). */
export function verbFirstWarning(title: string): string | null {
  const first = title.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!first) return null;
  if (NON_VERB_STARTS.has(first) || first.endsWith('ing') || /^\d/.test(first)) {
    return 'Start with a verb, e.g. "Draft", "Send", "Finish".';
  }
  return null;
}

export function liveTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.dropped);
}

/** Your dragged order first; tasks never placed keep the order they were added in, after the placed ones. */
export function sortTasks(tasks: Task[]): Task[] {
  return tasks
    .map((t, i) => ({ t, k: t.order ?? 1e6 + i }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.t);
}

export function goalTaskCount(tasks: Task[], date: string, excludeId?: string): number {
  return liveTasks(tasks).filter((t) => t.date === date && t.kind === 'goal' && t.id !== excludeId).length;
}

/** Past, unfinished tasks split into "carry once" and "must decide" (already carried). */
export function overdue(tasks: Task[], today: string): { carryable: Task[]; mustDecide: Task[] } {
  const late = liveTasks(tasks).filter((t) => t.date < today && !t.done);
  return { carryable: late.filter((t) => t.carryCount === 0), mustDecide: late.filter((t) => t.carryCount >= 1) };
}

export function routineFor(state: State, date: string) {
  const wd = weekday(date);
  return state.routineItems
    .filter((r) => r.active && r.days.includes(wd))
    .sort((a, b) => a.order - b.order)
    .map((item) => ({ item, done: state.routineLogs.some((l) => l.itemId === item.id && l.date === date && l.done) }));
}

/* ---------- capacity ---------- */

/** Minutes free in each part of the day until you change them in Settings. */
export const DEFAULT_CAPACITY: Capacity = { Morning: 120, Afternoon: 120, Evening: 90 };
/** Plan at most this share of your time, leaving the rest for interruptions. A rule of thumb, editable later. */
export const LOAD_WARN = 0.75;

/** The capacity that applies on `date`: that week's, else the last one you set, else the default. */
export function capacityFor(state: State, date: string): Capacity {
  const start = weekStart(date);
  const set = state.weeks.filter((w) => w.capacity && w.startDate <= start).sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  return { ...DEFAULT_CAPACITY, ...(set?.capacity ?? {}) };
}

export interface BlockLoad { block: Block; planned: number; cap: number }

/** Planned minutes per block on `date` (done tasks count: the time was still spent). */
export function dayLoad(state: State, date: string): { blocks: BlockLoad[]; planned: number; cap: number } {
  const cap = capacityFor(state, date);
  const day = liveTasks(state.tasks).filter((t) => t.date === date);
  const blocks = BLOCKS.map((block) => ({ block, planned: day.filter((t) => t.block === block).reduce((n, t) => n + t.estMins, 0), cap: cap[block] }));
  return { blocks, planned: blocks.reduce((n, b) => n + b.planned, 0), cap: blocks.reduce((n, b) => n + b.cap, 0) };
}

export type LoadLevel = 'ok' | 'high' | 'over';
export function loadLevel(planned: number, cap: number): LoadLevel {
  if (planned > cap) return 'over';
  if (planned > cap * LOAD_WARN) return 'high';
  return 'ok';
}

export function formatMins(m: number): string {
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/* ---------- bad day ---------- */

export function isBadDay(state: State, date: string): boolean {
  return !!state.weeks.find((w) => w.startDate === weekStart(date))?.badDays?.includes(date);
}

export interface BadDayStep { task: Task; goal: Goal | null; step: string; fromPlan: boolean }

/**
 * The bad-day version of `date`: one step per goal, taken from the first open task of each.
 * The step is the task's backup, else the goal's backup, else just starting the task.
 */
export function badDayPlan(state: State, date: string): BadDayStep[] {
  const open = sortTasks(liveTasks(state.tasks).filter((t) => t.date === date && t.kind === 'goal' && !t.done));
  const seen = new Set<string>();
  const out: BadDayStep[] = [];
  for (const block of BLOCKS) {
    for (const task of open.filter((t) => t.block === block)) {
      if (!task.goalId || seen.has(task.goalId)) continue;
      seen.add(task.goalId);
      const goal = state.goals.find((g) => g.id === task.goalId) ?? null;
      const backup = task.backup?.trim() || goal?.backup?.trim();
      const step = backup ? backup[0].toUpperCase() + backup.slice(1) : `Do the first 10 minutes of "${task.title}"`;
      out.push({ task, goal, step, fromPlan: !!backup });
    }
  }
  return out;
}

/* ---------- time and place ---------- */

export const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** "10:00 · desk", or null when neither is set. */
export function whenWhere(t: Pick<Task, 'startTime' | 'place'>): string | null {
  const parts = [t.startTime, t.place?.trim()].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/* ---------- landmarks: quarters, months, fresh starts ---------- */

export const monthOf = (date: string) => date.slice(0, 7);
export function quarterOf(date: string): string {
  return `${date.slice(0, 4)}-Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`;
}
export function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
export function formatMonth(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
export function formatQuarter(q: string): string {
  const [y, n] = q.split('-Q');
  const months = ['Jan to Mar', 'Apr to Jun', 'Jul to Sep', 'Oct to Dec'][Number(n) - 1];
  return `Q${n} ${y} (${months})`;
}

export type Landmark = { kind: 'quarter' | 'month' | 'week'; key: string };

/**
 * A fresh-start moment on `date`: the first 3 days of a quarter or month, or a Monday.
 * The key names the landmark, so dismissing it once covers its whole window.
 */
export function freshStart(date: string): Landmark | null {
  const day = Number(date.slice(8, 10));
  const month = Number(date.slice(5, 7));
  if (day <= 3 && (month - 1) % 3 === 0) return { kind: 'quarter', key: `fresh:${quarterOf(date)}` };
  if (day <= 3) return { kind: 'month', key: `fresh:${monthOf(date)}` };
  if (weekday(date) === 0) return { kind: 'week', key: `fresh:${date}` };
  return null;
}

/* ---------- quests and checkpoints ---------- */

export function questsFor(state: State, quarter: string): Quest[] {
  return (state.quests ?? []).filter((q) => q.quarter === quarter && q.status !== 'Dropped').sort((a, b) => a.kind.localeCompare(b.kind) * -1);
}

/** Goals that served a quest, done or not. */
export function questGoals(state: State, questId: string): Goal[] {
  return state.goals.filter((g) => g.questId === questId);
}

/**
 * The month to check in on: in the first 7 days of a month, last month, if you used the
 * app then and have not done its checkpoint yet.
 */
export function checkpointDue(state: State, today: string): string | null {
  if (Number(today.slice(8, 10)) > 7) return null;
  const month = prevMonth(monthOf(today));
  if ((state.checkpoints ?? []).some((c) => c.id === month)) return null;
  const used = state.tasks.some((t) => monthOf(t.date) === month) || state.weeks.some((w) => w.closedAt && monthOf(w.startDate) === month);
  return used ? month : null;
}

export const CHECKPOINT_QUESTIONS = [
  'What moved your quests forward this month?',
  'What stalled, and why?',
  'Is each quest still the right one? What would you change?',
  'What one thing will you do differently next month?',
];

/* ---------- calm ---------- */

export const CALM_LABELS = ['Hardly at all', 'A little', 'Some of the time', 'A lot', 'Constantly'];

/** Reviewed weeks with a calm rating, oldest first, at most `limit`. */
export function calmSeries(state: State, limit = 12): { week: Week; calm: number }[] {
  return state.weeks
    .filter((w) => w.calm != null)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(-limit)
    .map((week) => ({ week, calm: week.calm! }));
}
