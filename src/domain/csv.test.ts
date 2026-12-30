// Imports made-up sample sheet tabs (fixtures/) in the order the app asks for.
import { describe, expect, it } from 'vitest';
import { importCSV } from './csv';
import { goalTaskCount, routineFor, score } from './rules';
import { seedState } from './seed';
import type { State } from './types';
import dailyCsv from './fixtures/daily.csv?raw';
import ideasCsv from './fixtures/ideas.csv?raw';
import routineCsv from './fixtures/routine.csv?raw';
import thisWeekCsv from './fixtures/this-week.csv?raw';

const TABS: Record<string, string> = { Ideas: ideasCsv, 'This Week': thisWeekCsv, Daily: dailyCsv, Routine: routineCsv };
const tab = (name: string) => TABS[name];
const NOW = '2026-11-25T12:00:00Z';

function importAll() {
  const results: Record<string, { count: number; skipped: number }> = {};
  let s: State = seedState();
  s = { ...s, projects: s.projects.map((p) => (p.name === 'Side projects' ? { ...p, name: 'Business ideas' } : p)) };
  for (const [kind, file] of [['ideas', 'Ideas'], ['goals', 'This Week'], ['tasks', 'Daily'], ['routine', 'Routine']] as const) {
    const r = importCSV(s, kind, tab(file), NOW, { replaceRoutine: true });
    results[kind] = { count: r.count, skipped: r.skipped };
    s = r.state;
  }
  return { s, results };
}

describe('importing a sheet', () => {
  const { s, results } = importAll();
  const ideaTitle = (id: string) => s.ideas.find((i) => i.id === id)!.title;
  const project = (id: string | null) => s.projects.find((p) => p.id === id)?.name;

  it('imports every filled row and skips the empty formula rows', () => {
    expect(results.ideas).toEqual({ count: 5, skipped: 0 }); // fully blank rows are dropped while parsing
    expect(results.goals).toEqual({ count: 3, skipped: 0 });
    expect(results.tasks).toEqual({ count: 9, skipped: 0 });
    expect(results.routine.count).toBe(4);
  });

  it('maps BusinessPipeline onto Business ideas instead of adding a project', () => {
    expect(s.projects).toHaveLength(4);
    const newsletter = s.ideas.find((i) => i.title.startsWith('Try a weekly newsletter'))!;
    expect(project(newsletter.projectId)).toBe('Business ideas');
  });

  it('reads the "(1-5)" score headers', () => {
    const site = s.ideas.find((i) => i.title.startsWith('Refresh portfolio'))!;
    expect(score(site)).toBe(80);
  });

  it('links each goal to its source idea without creating new ideas', () => {
    expect(s.ideas).toHaveLength(5);
    const byCode = Object.fromEntries(s.goals.map((g) => [g.outcome.slice(0, 2), ideaTitle(g.ideaId)]));
    expect(byCode.G1).toMatch(/^Refresh portfolio/);
    expect(byCode.G2).toMatch(/^Build a list of 20 local cafes/);
    expect(byCode.G3).toBe('Spanish level 2 exam prep');
    expect(s.weeks.find((w) => w.id === s.goals[0].weekId)?.startDate).toBe('2026-11-23');
  });

  it('links Daily tasks to goals by their G codes, and keeps habits and the review apart', () => {
    const goalTasks = s.tasks.filter((t) => t.kind === 'goal');
    expect(goalTasks).toHaveLength(6);
    expect(goalTasks.every((t) => t.goalId)).toBe(true);
    const habits = s.tasks.filter((t) => t.kind === 'habit');
    expect(habits.map((t) => t.title)).toEqual(['Vocabulary practice', 'Vocabulary practice']);
    expect(habits.every((t) => project(t.projectId) === 'Learning')).toBe(true);
    expect(s.tasks.filter((t) => t.kind === 'review')).toHaveLength(1);
    const test = s.tasks.find((t) => t.title.startsWith('Spanish practice test'))!;
    expect(project(test.projectId)).toBe('Learning');
    expect(goalTaskCount(s.tasks, '2026-11-25')).toBe(3);
  });

  it('turns the routine grid into items, without numbers or the Done row', () => {
    expect(routineFor(s, '2026-11-25').map((r) => r.item.label)).toEqual([
      'Drink water', 'Stretch', 'Make the bed', 'Plan the day (Daily tab)',
    ]);
  });

  it('imports ticks from the grid onto the right dates', () => {
    const ticked = tab('Routine').split('\n').map((l: string, i: number) => (i === 2 ? l.replace(/^(2\. Stretch),FALSE,FALSE,FALSE/, '$1,FALSE,FALSE,TRUE') : l)).join('\n');
    const r = importCSV(seedState(), 'routine', ticked, NOW, { replaceRoutine: true });
    const stretch = r.state.routineItems.find((x) => x.label === 'Stretch')!;
    expect(r.state.routineLogs).toEqual([{ itemId: stretch.id, date: '2026-11-25', done: true }]);
  });

  it('does not duplicate goals when This Week is imported twice', () => {
    const again = importCSV(s, 'goals', tab('This Week'), NOW);
    expect(again.count).toBe(0);
    expect(again.state.goals).toHaveLength(3);
  });
});
