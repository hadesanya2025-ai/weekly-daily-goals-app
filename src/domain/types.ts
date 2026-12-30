export type ID = string;

export const IDEA_STATUSES = ['Inbox', 'Shortlist', 'This week', 'Parked', 'Done'] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

export const GOAL_STATUSES = ['Not started', 'On track', 'At risk', 'Done'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const BLOCKS = ['Morning', 'Afternoon', 'Evening'] as const;
export type Block = (typeof BLOCKS)[number];

export type TaskKind = 'goal' | 'habit' | 'review';

export interface Project {
  id: ID;
  name: string;
  colour: string;
  priority: number; // 1 = highest
  targetShare: number; // percent
  /** Which 90-day quest this project feeds. */
  side?: Side | null;
}

export type Side = 'work' | 'life';

export const QUEST_STATUSES = ['Active', 'Done', 'Dropped'] as const;
export type QuestStatus = (typeof QUEST_STATUSES)[number];

/** A 90-day main quest: one for work and one for life each quarter. */
export interface Quest {
  id: ID;
  quarter: string; // YYYY-Qn
  kind: Side;
  title: string;
  doneWhen: string;
  status: QuestStatus;
}

/** The monthly checkpoint for the month in `id` (YYYY-MM). */
export interface Checkpoint {
  id: string;
  answers: string[];
  doneAt: string;
}

/** Goal.questId when the goal keeps things running rather than serving a quest. */
export const MAINTENANCE = 'maintenance';

export interface Idea {
  id: ID;
  title: string;
  projectId: ID;
  impact: number | null;
  confidence: number | null;
  ease: number | null;
  status: IdeaStatus;
  notes: string;
  createdAt: string; // ISO timestamp
  /** Position set by dragging in Rank; null or missing means "place by score". */
  rankOrder?: number | null;
  /** Sister ideas: related, no order between them. Kept on both sides. */
  related?: ID[] | null;
  /** This idea comes after (builds on) that one. */
  afterId?: ID | null;
}

export type IdeaLink = 'sister' | 'after' | 'before';

export interface Week {
  id: ID;
  startDate: string; // YYYY-MM-DD, a Monday
  reviewNotes: string;
  closedAt: string | null;
  /** Minutes you have in each part of the day, this week. Missing means the default. */
  capacity?: Capacity | null;
  /** Days of this week switched to the bad-day plan. */
  badDays?: string[] | null;
  /** Calm check-in at review: how much work stayed on your mind after hours, 1 (hardly) to 5 (constantly). */
  calm?: number | null;
}

export type Capacity = Record<Block, number>;

export interface Goal {
  id: ID;
  weekId: ID;
  ideaId: ID;
  outcome: string;
  nextAction: string;
  doneWhen: string;
  status: GoalStatus;
  /** "If ___ gets in the way" */
  obstacle?: string | null;
  /** "then I'll ___": the smallest step that still counts. */
  backup?: string | null;
  /** The quest this goal serves, or MAINTENANCE. */
  questId?: ID | null;
}

export interface Task {
  id: ID;
  date: string; // YYYY-MM-DD
  title: string;
  goalId: ID | null;
  kind: TaskKind;
  projectId: ID | null;
  block: Block;
  estMins: number;
  done: boolean;
  carryCount: number;
  dropped: boolean;
  /** Position within its day and block, set by dragging on Today. */
  order?: number | null;
  /** If-then backup plan for this task. */
  blocker?: string | null;
  backup?: string | null;
  /** Optional exact start, HH:MM, and place ("desk", "library"). */
  startTime?: string | null;
  place?: string | null;
}

export interface RoutineItem {
  id: ID;
  label: string;
  order: number;
  days: number[]; // 0 = Monday ... 6 = Sunday
  active: boolean;
}

export interface RoutineLog {
  itemId: ID;
  date: string;
  done: boolean;
}

export type ReminderKey = 'routine' | 'plan' | 'close' | 'weekly';

export interface Reminder {
  key: ReminderKey;
  label: string;
  time: string; // HH:MM, Europe/London
  enabled: boolean;
}

export interface State {
  version: 1;
  projects: Project[];
  ideas: Idea[];
  weeks: Week[];
  goals: Goal[];
  tasks: Task[];
  routineItems: RoutineItem[];
  routineLogs: RoutineLog[];
  reminders: Reminder[];
  quests: Quest[];
  checkpoints: Checkpoint[];
}

export type Result = { ok: true; state: State } | { ok: false; error: string; code?: string };
