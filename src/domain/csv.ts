// CSV import of the current sheet (one tab at a time) and CSV export of every table.
import { uid } from './actions';
import { addDays, weekStart } from './rules';
import { BLOCKS, GOAL_STATUSES, IDEA_STATUSES } from './types';
import type { Block, GoalStatus, Idea, IdeaStatus, Project, State, TaskKind } from './types';

export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const esc = (v: unknown): string => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCSV(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Rows as objects keyed by field. Exact header match first, then a header that starts with an alias ("Impact (1-5)"). */
function records(text: string, fields: Record<string, string[]>): Record<string, string>[] {
  const [header, ...body] = parseCSV(text);
  if (!header) return [];
  const idx: Record<string, number> = {};
  const normed = header.map(norm);
  const used = new Set<number>();
  for (const pass of ['exact', 'prefix'] as const) {
    for (const [field, aliases] of Object.entries(fields)) {
      if (field in idx) continue;
      const i = normed.findIndex((h, j) => !used.has(j) && aliases.some((a) => (pass === 'exact' ? h === a : a.length >= 4 && h.startsWith(a))));
      if (i >= 0) { idx[field] = i; used.add(i); }
    }
  }
  return body.map((r) => Object.fromEntries(Object.entries(idx).map(([f, i]) => [f, (r[i] ?? '').trim()])));
}

/** Accepts YYYY-MM-DD, UK DD/MM/YYYY, or "24 Nov 2026". */
export function parseDate(v: string): string | null {
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const w = s.match(/^(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})$/i);
  if (w) {
    const mon = MONTHS.indexOf(w[2].toLowerCase());
    if (mon >= 0) return `${w[3]}-${String(mon + 1).padStart(2, '0')}-${w[1].padStart(2, '0')}`;
  }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const truthy = (v: string) => /^(true|yes|y|x|1|done|✓|✔|complete|completed)$/i.test(v.trim());
const num15 = (v: string): number | null => {
  if (!v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? Math.round(n) : null;
};
const pick = <T extends string>(v: string, options: readonly T[], fallback: T): T =>
  options.find((o) => o.toLowerCase() === v.toLowerCase()) ?? fallback;

/** The sheet's project names, normalised, mapped to the app's. */
const PROJECT_ALIASES: Record<string, string> = { businesspipeline: 'businessideas', business: 'businessideas', jobs: 'jobsearch' };

function projectFor(state: State, name: string): { state: State; id: string } {
  const key = norm(name);
  const want = PROJECT_ALIASES[key] ?? key;
  const found = state.projects.find((p) => norm(p.name) === want);
  if (found) return { state, id: found.id };
  if (!key) return { state, id: state.projects[0]?.id ?? '' };
  const p: Project = { id: uid(), name: name.trim(), colour: '#6b6f76', priority: state.projects.length + 1, targetShare: 0 };
  return { state: { ...state, projects: [...state.projects, p] }, id: p.id };
}

/** "G2: Pipeline live" → "G2". */
const goalCode = (text: string): string | null => text.match(/^\s*(G\d+)\s*[:.\-]/i)?.[1].toUpperCase() ?? null;

const words = (s: string) => s.toLowerCase().replace(/\(\d+\)/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 1);

/** Finds the idea a goal came from: every word of one "+"-separated part of `source` appears in the idea's title. */
function findIdea(ideas: Idea[], source: string): Idea | undefined {
  for (const part of source.split('+')) {
    const ws = words(part);
    if (!ws.length) continue;
    const hit = ideas.find((i) => { const t = words(i.title); return ws.every((w) => t.includes(w)); });
    if (hit) return hit;
  }
  return undefined;
}

export type ImportKind = 'ideas' | 'goals' | 'tasks' | 'routine';

export const IMPORT_HEADERS: Record<ImportKind, string> = {
  ideas: 'Idea, Project, Impact (1-5), Confidence (1-5), Ease (1-5), Status, Notes (Score and Rank are recalculated)',
  goals: 'Goal (outcome), Project, Next action, Done when, Status, Week of, Source idea. Keep the "G1:" codes so Daily tasks can link',
  tasks: 'Date, Task, Done, Goal (G1, G2, Habit or Review), Project, Block, Mins',
  routine: 'The Routine grid: items down column A, one tick column per day; ticks import too',
};

const DAY_NAMES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export function importCSV(
  state: State,
  kind: ImportKind,
  text: string,
  nowIso: string,
  opts: { replaceRoutine?: boolean } = {},
): { state: State; count: number; skipped: number } {
  let s = state;
  if (kind === 'routine' && opts.replaceRoutine) s = { ...s, routineItems: [], routineLogs: [] };
  let count = 0;
  let skipped = 0;
  if (kind === 'ideas') {
    for (const r of records(text, {
      title: ['idea', 'title', 'name'], project: ['project'], impact: ['impact', 'i'], confidence: ['confidence', 'c'],
      ease: ['ease', 'e'], status: ['status'], notes: ['notes', 'note'],
    })) {
      if (!r.title) { skipped++; continue; }
      const p = projectFor(s, r.project ?? '');
      s = p.state;
      s = { ...s, ideas: [...s.ideas, {
        id: uid(), title: r.title, projectId: p.id, impact: num15(r.impact ?? ''), confidence: num15(r.confidence ?? ''),
        ease: num15(r.ease ?? ''), status: pick<IdeaStatus>(r.status ?? '', IDEA_STATUSES, 'Inbox'), notes: r.notes ?? '', createdAt: nowIso,
      }] };
      count++;
    }
  } else if (kind === 'goals') {
    for (const r of records(text, {
      week: ['weekof', 'weekstart', 'week'], title: ['goal', 'goaloutcome', 'title'], source: ['sourceidea', 'idea'], project: ['project'],
      outcome: ['outcome'], next: ['nextaction', 'next'], doneWhen: ['donewhen'], status: ['status'],
    })) {
      const date = parseDate(r.week ?? '');
      if (!r.title || !date) { skipped++; continue; }
      const start = weekStart(date);
      let week = s.weeks.find((w) => w.startDate === start);
      if (!week) { week = { id: uid(), startDate: start, reviewNotes: '', closedAt: null }; s = { ...s, weeks: [...s.weeks, week] }; }
      const p = projectFor(s, r.project ?? '');
      s = p.state;
      const plainTitle = r.title.replace(/^\s*G\d+\s*[:.\-]\s*/i, '');
      let idea = findIdea(s.ideas, r.source ?? '') ?? s.ideas.find((i) => i.title.toLowerCase() === plainTitle.toLowerCase());
      if (!idea) {
        idea = { id: uid(), title: plainTitle, projectId: p.id, impact: null, confidence: null, ease: null, status: 'This week', notes: r.source ?? '', createdAt: nowIso };
        s = { ...s, ideas: [...s.ideas, idea] };
      }
      const linked = idea.id;
      if (s.goals.some((g) => g.weekId === week!.id && (g.ideaId === linked || g.outcome === (r.outcome || r.title)))) { skipped++; continue; }
      const status = pick<GoalStatus>(r.status ?? '', GOAL_STATUSES, 'Not started');
      s = {
        ...s,
        ideas: s.ideas.map((i) => (i.id === linked && status !== 'Done' ? { ...i, status: 'This week' } : i)),
        goals: [...s.goals, {
          id: uid(), weekId: week.id, ideaId: linked, outcome: r.outcome || r.title, nextAction: r.next || '(add next action)',
          doneWhen: r.doneWhen || '(add done when)', status,
        }],
      };
      count++;
    }
  } else if (kind === 'tasks') {
    for (const r of records(text, {
      date: ['date', 'day'], title: ['task', 'title'], goal: ['goal'], project: ['project'], kind: ['kind', 'type'],
      block: ['block', 'timeblock', 'time'], est: ['mins', 'estmins', 'est', 'minutes', 'estimate'], done: ['done', 'complete', 'status'],
    })) {
      const date = parseDate(r.date ?? '');
      if (!r.title || !date) { skipped++; continue; }
      const goalText = (r.goal ?? '').trim();
      const code = goalCode(`${goalText}:`);
      const weekId = s.weeks.find((w) => w.startDate === weekStart(date))?.id;
      let goal = code ? s.goals.find((g) => g.weekId === weekId && goalCode(g.outcome) === code) : undefined;
      if (!goal && goalText && !code) {
        const idea = s.ideas.find((i) => i.title.toLowerCase() === goalText.toLowerCase());
        goal = idea && s.goals.find((g) => g.ideaId === idea.id);
      }
      const p = projectFor(s, r.project ?? '');
      s = p.state;
      const hint = `${r.kind ?? ''} ${goalText}`.toLowerCase();
      const kindVal: TaskKind = goal ? 'goal' : hint.includes('review') ? 'review' : 'habit';
      const goalProject = goal ? s.ideas.find((i) => i.id === goal!.ideaId)?.projectId : undefined;
      const est = Math.min(60, Math.max(5, Number(r.est) || 30));
      s = { ...s, tasks: [...s.tasks, {
        id: uid(), date, title: r.title, goalId: goal?.id ?? null, kind: kindVal, projectId: goalProject ?? p.id,
        block: pick<Block>(r.block ?? '', BLOCKS, 'Morning'), estMins: est, done: truthy(r.done ?? ''), carryCount: 0, dropped: false,
      }] };
      count++;
    }
  } else {
    const rows = parseCSV(text);
    const header = rows[0] ?? [];
    const dayCols = header.map((h, i) => ({ i, wd: DAY_NAMES.indexOf(h.trim().slice(0, 3).toLowerCase()), dom: Number(h.match(/\d{1,2}/)?.[0]) })).filter((c) => c.i > 0 && c.wd >= 0);
    if (dayCols.length) {
      // Grid: items down column A, a tick column per day. "Week of 23 Nov" in A1 dates the ticks.
      const wk = header[0].match(/(\d{1,2})\s+([a-z]{3})/i);
      const year = Number(nowIso.slice(0, 4)) || new Date().getFullYear();
      const start = wk ? parseDate(`${wk[1]} ${wk[2]} ${year}`) : null;
      for (const row of rows.slice(1)) {
        const label = (row[0] ?? '').replace(/^\s*\d+[.)]\s*/, '').trim();
        if (!label || /^(done|total)$/i.test(label)) { skipped += label ? 0 : 1; continue; }
        const item = { id: uid(), label, order: s.routineItems.length, days: [0, 1, 2, 3, 4, 5, 6], active: true };
        s = { ...s, routineItems: [...s.routineItems, item] };
        if (start) {
          const logs = dayCols.filter((c) => truthy(row[c.i] ?? '')).map((c) => ({ itemId: item.id, date: addDays(start, c.wd), done: true }));
          s = { ...s, routineLogs: [...s.routineLogs, ...logs] };
        }
        count++;
      }
    } else {
      for (const r of records(text, { label: ['item', 'label', 'routine', 'habit', 'task'], days: ['days', 'day'] })) {
        if (!r.label) { skipped++; continue; }
        const days = (r.days ?? '').toLowerCase().split(/[\s,/]+/).map((d) => DAY_NAMES.indexOf(d.slice(0, 3))).filter((d) => d >= 0);
        s = { ...s, routineItems: [...s.routineItems, { id: uid(), label: r.label, order: s.routineItems.length, days: days.length ? days : [0, 1, 2, 3, 4, 5, 6], active: true }] };
        count++;
      }
    }
  }
  return { state: s, count, skipped };
}

export function exportAll(state: State): { name: string; csv: string }[] {
  const pname = (id: string | null) => state.projects.find((p) => p.id === id)?.name ?? '';
  const ititle = (id: string) => state.ideas.find((i) => i.id === id)?.title ?? '';
  const wstart = (id: string) => state.weeks.find((w) => w.id === id)?.startDate ?? '';
  const gtitle = (id: string | null) => { const g = state.goals.find((x) => x.id === id); return g ? ititle(g.ideaId) : ''; };
  return [
    { name: 'projects.csv', csv: toCSV(['Project', 'Colour', 'Priority', 'Target share %'], state.projects.map((p) => [p.name, p.colour, p.priority, p.targetShare])) },
    { name: 'ideas.csv', csv: toCSV(['Idea', 'Project', 'Impact', 'Confidence', 'Ease', 'Status', 'Notes', 'Created'], state.ideas.map((i) => [i.title, pname(i.projectId), i.impact, i.confidence, i.ease, i.status, i.notes, i.createdAt])) },
    { name: 'goals.csv', csv: toCSV(['Week start', 'Goal', 'Outcome', 'Next action', 'Done when', 'Status'], state.goals.map((g) => [wstart(g.weekId), ititle(g.ideaId), g.outcome, g.nextAction, g.doneWhen, g.status])) },
    { name: 'tasks.csv', csv: toCSV(['Date', 'Task', 'Goal', 'Project', 'Kind', 'Block', 'Est mins', 'Done', 'Carried', 'Dropped'], state.tasks.map((t) => [t.date, t.title, gtitle(t.goalId), pname(t.projectId), t.kind, t.block, t.estMins, t.done, t.carryCount, t.dropped])) },
    { name: 'routine.csv', csv: toCSV(['Item', 'Days', 'Active'], state.routineItems.map((r) => [r.label, r.days.map((d) => DAY_NAMES[d]).join(' '), r.active])) },
    { name: 'routine-log.csv', csv: toCSV(['Date', 'Item', 'Done'], state.routineLogs.map((l) => [l.date, state.routineItems.find((r) => r.id === l.itemId)?.label ?? '', l.done])) },
  ];
}
