import { describe, expect, it } from 'vitest';
import { addIdea, addTask, deleteIdea, ensureWeek, linkIdeas, moveTaskBlock, reorderIdeas, reorderTasks, resetIdeaOrder, updateIdea, currentWeek, commitGoal } from './actions';
import { ideaLinks, rankIdeas, similarIdeas, sortTasks } from './rules';
import { seedState } from './seed';
import type { Result, State } from './types';

const MON = '2026-11-23';
const must = (r: Result): State => {
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

function ideas(titles: string[], scores: (number | null)[] = []): State {
  let s = ensureWeek(seedState(), MON);
  titles.forEach((title, i) => {
    s = must(addIdea(s, { title, projectId: s.projects[0].id, id: `i${i}` }, `2026-11-0${i + 1}T00:00:00Z`));
    const v = scores[i];
    if (v != null) s = must(updateIdea(s, `i${i}`, { impact: v, confidence: 1, ease: 1 }));
  });
  return s;
}
const ids = (s: State) => rankIdeas(s.ideas, s.projects).map((i) => i.id);

describe('dragging ideas in Rank', () => {
  it('ranks by score until you drag', () => {
    expect(ids(ideas(['a', 'b', 'c'], [2, 5, 3]))).toEqual(['i1', 'i2', 'i0']);
  });
  it('keeps your order, and slots new scored ideas in by score', () => {
    let s = ideas(['a', 'b', 'c'], [2, 5, 3]);
    s = reorderIdeas(s, ['i0', 'i1', 'i2']); // you put the 2 on top
    expect(ids(s)).toEqual(['i0', 'i1', 'i2']);
    s = must(addIdea(s, { title: 'd', projectId: s.projects[0].id, id: 'i3' }, '2026-11-09T00:00:00Z'));
    s = must(updateIdea(s, 'i3', { impact: 4, confidence: 1, ease: 1 }));
    // 4 goes above the first placed idea scoring less than 4 (the 2 you put first).
    expect(ids(s)).toEqual(['i3', 'i0', 'i1', 'i2']);
    s = must(addIdea(s, { title: 'e', projectId: s.projects[0].id, id: 'i4' }, '2026-11-09T00:00:00Z'));
    expect(ids(s).at(-1)).toBe('i4'); // unscored goes last
  });
  it('can go back to score order', () => {
    const s = resetIdeaOrder(reorderIdeas(ideas(['a', 'b'], [2, 5]), ['i0', 'i1']));
    expect(ids(s)).toEqual(['i1', 'i0']);
  });
});

describe('connecting ideas', () => {
  it('sister ideas are kept on both sides and can be removed', () => {
    const s = must(linkIdeas(ideas(['a', 'b']), 'i0', 'i1', 'sister'));
    expect(ideaLinks(s.ideas[0], s.ideas).sisters.map((i) => i.id)).toEqual(['i1']);
    expect(ideaLinks(s.ideas[1], s.ideas).sisters.map((i) => i.id)).toEqual(['i0']);
  });
  it('records which idea comes after which, and refuses loops', () => {
    let s = ideas(['a', 'b', 'c']);
    s = must(linkIdeas(s, 'i1', 'i0', 'after')); // b after a
    s = must(linkIdeas(s, 'i1', 'i2', 'before')); // c after b
    expect(s.ideas.find((i) => i.id === 'i2')!.afterId).toBe('i1');
    expect(ideaLinks(s.ideas[0], s.ideas).leadsTo.map((i) => i.id)).toEqual(['i1']);
    const loop = linkIdeas(s, 'i0', 'i2', 'after'); // a after c: a → b → c → a
    expect(loop.ok).toBe(false);
  });
  it('changing a link replaces the old one', () => {
    let s = must(linkIdeas(ideas(['a', 'b']), 'i0', 'i1', 'sister'));
    s = must(linkIdeas(s, 'i0', 'i1', 'after'));
    expect(s.ideas[0].related).toEqual([]);
    expect(s.ideas[1].related).toEqual([]);
    expect(s.ideas[0].afterId).toBe('i1');
  });
  it('suggests ideas that share words, best match first, not ones already linked', () => {
    const s = ideas(['Email 5 local cafe owners', 'Draft menu for cafe owners', 'Book Spanish exam', 'Fix the bike']);
    expect(similarIdeas(s.ideas[0], s.ideas).map((i) => i.id)).toEqual(['i1']);
    const linked = must(linkIdeas(s, 'i0', 'i1', 'sister'));
    expect(similarIdeas(linked.ideas[0], linked.ideas)).toEqual([]);
  });
});

describe('editing and deleting ideas', () => {
  it('edits title, project and notes, and needs a title', () => {
    let s = ideas(['a']);
    s = must(updateIdea(s, 'i0', { title: '  Better  ', projectId: s.projects[1].id, notes: 'why' }));
    expect(s.ideas[0]).toMatchObject({ title: 'Better', projectId: s.projects[1].id, notes: 'why' });
    expect(updateIdea(s, 'i0', { title: ' ' }).ok).toBe(false);
  });
  it('deletes an idea and its connections, but not one behind a goal', () => {
    let s = must(linkIdeas(ideas(['a', 'b', 'c']), 'i0', 'i1', 'sister'));
    s = must(linkIdeas(s, 'i2', 'i0', 'after'));
    s = must(deleteIdea(s, 'i0'));
    expect(s.ideas.map((i) => i.id)).toEqual(['i1', 'i2']);
    expect(s.ideas[0].related).toEqual([]);
    expect(s.ideas[1].afterId).toBeNull();
    const week = currentWeek(s, MON)!;
    s = must(commitGoal(s, week.id, { ideaId: 'i1', outcome: 'o', nextAction: 'n', doneWhen: 'd' }));
    expect(deleteIdea(s, 'i1').ok).toBe(false);
  });
});

describe('dragging tasks on Today', () => {
  it('keeps your order; new and moved tasks go to the end', () => {
    let s = ensureWeek(seedState(), MON);
    for (const title of ['Draft one', 'Draft two', 'Draft three'])
      s = must(addTask(s, { date: MON, title, goalId: null, kind: 'habit', projectId: s.projects[0].id, block: 'Morning', estMins: 20 }));
    const [a, b, c] = s.tasks.map((t) => t.id);
    s = reorderTasks(s, [c, a, b]);
    expect(sortTasks(s.tasks).map((t) => t.id)).toEqual([c, a, b]);
    s = must(addTask(s, { date: MON, title: 'Draft four', goalId: null, kind: 'habit', projectId: s.projects[0].id, block: 'Morning', estMins: 20 }));
    expect(sortTasks(s.tasks).at(-1)!.title).toBe('Draft four');
    s = moveTaskBlock(s, c, 'Evening');
    expect(s.tasks.find((t) => t.id === c)).toMatchObject({ block: 'Evening', order: null });
  });
});
