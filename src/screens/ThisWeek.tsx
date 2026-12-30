import { useState } from 'react';
import type { Tab } from '../App';
import { addTask, commitGoal, currentWeek, deleteQuest, ensureWeekAt, saveCheckpoint, saveQuest, planningWeek, recommitGoal, removeGoal, reviewTargetStart, reviewWeek, updateGoal } from '../domain/actions';
import type { ReviewChoice } from '../domain/actions';
import { CALM_LABELS, CHECKPOINT_QUESTIONS, GOAL_CAP, activeGoals, addDays, calmSeries, checkpointDue, formatMonth, formatQuarter, monthOf, prevMonth, quarterOf, questGoals, questsFor, dayLoad, formatDay, formatMins, goalProjectId, goalTitle, isAtRisk, liveTasks, loadLevel, rankIdeas, score, sortTasks } from '../domain/rules';
import { BLOCKS, GOAL_STATUSES, MAINTENANCE, QUEST_STATUSES } from '../domain/types';
import type { Block, Goal, GoalStatus, Quest, QuestStatus, Side, Week } from '../domain/types';
import { useStore } from '../store';
import { ErrorNote, Header, Progress, ProjectTag, Segmented } from '../ui';

interface ReviewRun { weekId: string; targetStart: string; step: 1 | 2 | 3 | 4 }

export default function ThisWeek({ go }: { go: (t: Tab) => void }) {
  const { state, today, run, set } = useStore();
  const week = planningWeek(state, today);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewRun | null>(null);
  if (!week) return null;

  const isNext = week.startDate > (currentWeek(state, today)?.startDate ?? today);
  const goals = state.goals.filter((g) => g.weekId === week.id);
  const active = activeGoals(state.goals, week.id);
  const closed = !!week.closedAt;

  const pastWeeks = state.weeks.filter((w) => w.startDate < week.startDate).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const unclosed = pastWeeks.filter((w) => !w.closedAt && state.goals.some((g) => g.weekId === w.id));
  const lastClosed = pastWeeks.find((w) => w.closedAt);
  const thisWeekIdeas = new Set(goals.map((g) => g.ideaId));
  const carryable = lastClosed ? state.goals.filter((g) => g.weekId === lastClosed.id && g.status !== 'Done' && !thisWeekIdeas.has(g.ideaId)) : [];
  const startReview = (w: Week) => setReview({ weekId: w.id, targetStart: reviewTargetStart(w, today), step: 1 });

  if (review) {
    return (
      <>
        <Header eyebrow="Weekly review" title={`Step ${review.step} of 4`} sub="About 8 minutes" />
        <GuidedReview run={review} onStep={(step) => setReview({ ...review, step })} onExit={() => setReview(null)} />
      </>
    );
  }

  return (
    <>
      <Header eyebrow={isNext ? 'Next week' : 'This week'} title={`Week of ${formatDay(week.startDate)}`} sub={`${active.length}/${GOAL_CAP} active goals`} />
      <ErrorNote text={error} />

      {unclosed.map((w) => (
        <ReviewPrompt key={w.id} title={`Week of ${formatDay(w.startDate)} was never reviewed`} onStart={() => startReview(w)} />
      ))}

      <QuarterCard quarter={quarterOf(week.startDate)} />

      <WeekGrid week={week} />

      {closed && (
        <section className="card warn">
          <p>This week is reviewed and read-only.</p>
          <button className="btn small" onClick={() => set((s) => ensureWeekAt(s, addDays(week.startDate, 7)))}>Plan next week</button>
        </section>
      )}

      {goals.length === 0 && !adding && !closed && (
        <section className="card empty">
          <p>No goals yet. Pick up to {GOAL_CAP} from your ranked ideas.</p>
          {state.ideas.length === 0 && <button className="btn" onClick={() => go('ideas')}>Capture ideas first</button>}
        </section>
      )}

      {goals.map((g) => (
        <GoalCard key={g.id} goal={g} week={week} readOnly={closed} onError={setError} />
      ))}

      {carryable.length > 0 && !closed && (
        <section className="card">
          <h2>Unfinished from last week</h2>
          {carryable.map((g) => (
            <div key={g.id} className="item">
              <div className="grow">
                <div>{goalTitle(state, g)}</div>
                <div className="meta">{g.status}</div>
              </div>
              <button className="btn small" onClick={() => setError(run((s) => recommitGoal(s, g.id, week.id)))}>Re-commit</button>
            </div>
          ))}
        </section>
      )}

      {!closed && (adding ? (
        <AddGoal weekId={week.id} active={active} onClose={() => setAdding(false)} />
      ) : (
        <button className="btn primary wide" onClick={() => setAdding(true)}>Add goal</button>
      ))}

      {!closed && goals.length > 0 && !isNext && <ReviewPrompt title="Weekly review" onStart={() => startReview(week)} />}

      <CalmChart />
    </>
  );
}

function ReviewPrompt({ title, onStart }: { title: string; onStart: () => void }) {
  return (
    <section className="card">
      <div className="row between">
        <h2>{title}</h2>
        <button className="btn small primary" onClick={onStart}>Start review</button>
      </div>
      <p className="muted small">4 short steps, about 8 minutes: decide what's unfinished, commit up to {GOAL_CAP} goals, plan for a bad day, then place each goal's first task.</p>
    </section>
  );
}

/* ---------- week at a glance ---------- */

const short = (date: string) => formatDay(date).split(' ').slice(0, 2).join(' ');

/** 7 days × Morning/Afternoon/Evening: planned tasks in their project's colour, and how full each block is. */
function WeekGrid({ week, compact }: { week: Week; compact?: boolean }) {
  const { state, today } = useStore();
  const [open, setOpen] = useState<string | null>(null);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week.startDate, i));
  const colour = (projectId: string | null) => state.projects.find((p) => p.id === projectId)?.colour ?? 'var(--muted)';
  const live = liveTasks(state.tasks);
  const total = days.reduce((n, d) => n + dayLoad(state, d).planned, 0);

  return (
    <section className={`card ${compact ? 'flat' : ''}`}>
      <div className="row between">
        <h2>Week at a glance</h2>
        <span className="muted small">{formatMins(total)} planned</span>
      </div>
      <div className="wk" role="table" aria-label="Planned time by day and part of the day">
        <div className="wk-row wk-head" role="row">
          <span role="columnheader"><span className="sr-only">Day</span></span>
          {BLOCKS.map((b) => <span key={b} role="columnheader">{b}</span>)}
        </div>
        {days.map((d) => {
          const load = dayLoad(state, d);
          const dayTasks = sortTasks(live.filter((t) => t.date === d));
          const isOpen = open === d;
          return (
            <div key={d} role="rowgroup" className={`wk-day ${d === today ? 'today' : ''} ${d < today ? 'past' : ''}`}>
              <div className="wk-row" role="row">
                <span role="rowheader">
                  <button className="wk-dayname" aria-expanded={isOpen} disabled={!dayTasks.length} onClick={() => setOpen(isOpen ? null : d)}>
                    {short(d)}
                    {d === today && <span className="sr-only"> (today)</span>}
                  </button>
                </span>
                {load.blocks.map((b) => {
                  const inBlock = dayTasks.filter((t) => t.block === b.block);
                  const level = loadLevel(b.planned, b.cap);
                  return (
                    <div key={b.block} role="cell" className={`wk-cell ${b.planned ? `lvl-${level}` : 'empty'}`} aria-label={`${short(d)} ${b.block}: ${inBlock.length} task${inBlock.length === 1 ? '' : 's'}, ${formatMins(b.planned)} of ${formatMins(b.cap)}`}>
                      <span className="wk-dots" aria-hidden="true">
                        {inBlock.map((t) => <i key={t.id} className={t.done ? 'done' : ''} style={{ ['--c' as string]: colour(t.projectId) }} />)}
                      </span>
                      <span className="wk-mins" aria-hidden="true">{b.planned ? formatMins(b.planned) : ''}</span>
                    </div>
                  );
                })}
              </div>
              {isOpen && (
                <ul className="wk-list">
                  {dayTasks.map((t) => (
                    <li key={t.id} className={t.done ? 'is-done' : ''}>
                      <i className="dot" style={{ ['--c' as string]: colour(t.projectId) }} />
                      <span className="grow">{t.title}</span>
                      <span className="muted small">{t.block} · {t.estMins} min</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      <p className="wk-key muted small">
        <span><i className="key lvl-high" /> Over 75% of the block's time</span>
        <span><i className="key lvl-over" /> More than the time you have</span>
      </p>
    </section>
  );
}

/* ---------- goals ---------- */

function GoalCard({ goal, week, readOnly, onError }: { goal: Goal; week: Week; readOnly: boolean; onError: (e: string | null) => void }) {
  const { state, today, run } = useStore();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(goal);
  const idea = state.ideas.find((i) => i.id === goal.ideaId);
  const atRisk = isAtRisk(goal, week, state.tasks, today);
  const tasks = state.tasks.filter((t) => t.goalId === goal.id && !t.dropped);

  return (
    <section className={`card goal ${goal.status === 'Done' ? 'is-done' : ''}`}>
      <div className="row between">
        <div className="grow">
          <h2>{idea?.title ?? goal.outcome}</h2>
          <div className="meta">
            <ProjectTag projectId={idea?.projectId ?? null} />
            {atRisk && goal.status !== 'At risk' && <span className="badge danger">At risk</span>}
          </div>
          <Progress label="Tasks" done={tasks.filter((t) => t.done).length} total={tasks.length} />
        </div>
        <select
          aria-label="Goal status"
          value={goal.status}
          disabled={readOnly}
          onChange={(e) => onError(run((s) => updateGoal(s, goal.id, { status: e.target.value as GoalStatus })))}
        >
          {GOAL_STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>

      {editing ? (
        <div className="stack">
          <GoalFields value={draft} onChange={(v) => setDraft({ ...draft, ...v })} />
          <QuestPicker quarter={quarterOf(week.startDate)} value={draft.questId ?? null} onChange={(questId) => setDraft({ ...draft, questId })} />
          <BackupFields value={draft} onChange={(v) => setDraft({ ...draft, ...v })} />
          <div className="row gap-s">
            <button className="btn small primary" onClick={() => { const e = run((s) => updateGoal(s, goal.id, draft)); onError(e); if (!e) setEditing(false); }}>Save</button>
            <button className="btn small ghost" onClick={() => { setDraft(goal); setEditing(false); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <dl className="goal-fields">
          <dt>Outcome</dt><dd>{goal.outcome}</dd>
          <dt>Next action</dt><dd>{goal.nextAction}</dd>
          <dt>Done when</dt><dd>{goal.doneWhen}</dd>
          <dt>Serves</dt><dd className={goal.questId ? '' : 'muted'}>{questLabel(state.quests ?? [], goal.questId)}</dd>
          <dt>Backup</dt>
          <dd className={goal.backup ? '' : 'muted'}>{goal.backup ? (goal.obstacle ? `If ${goal.obstacle}, then ${goal.backup}` : goal.backup) : 'None yet. Add one for bad days.'}</dd>
        </dl>
      )}

      {!readOnly && !editing && (
        <div className="row gap-s">
          <button className="btn small" onClick={() => { setDraft(goal); setEditing(true); }}>Edit</button>
          <button className="btn small ghost" onClick={() => { if (confirm('Send this goal back to Shortlist? Its unfinished tasks will be dropped.')) run((s) => ({ ok: true, state: removeGoal(s, goal.id) })); }}>Back to Shortlist</button>
        </div>
      )}
    </section>
  );
}

function GoalFields({ value, onChange }: { value: { outcome: string; nextAction: string; doneWhen: string }; onChange: (v: Partial<Goal>) => void }) {
  return (
    <>
      <label className="field"><span>Outcome</span><input value={value.outcome} onChange={(e) => onChange({ outcome: e.target.value })} placeholder="e.g. Portfolio site refreshed…" /></label>
      <label className="field"><span>Next action</span><input value={value.nextAction} onChange={(e) => onChange({ nextAction: e.target.value })} placeholder="e.g. Draft the new home page copy…" /></label>
      <label className="field"><span>Done when</span><input value={value.doneWhen} onChange={(e) => onChange({ doneWhen: e.target.value })} placeholder="e.g. the new home page is live…" /></label>
    </>
  );
}

function BackupFields({ value, onChange, legend = 'Backup plan (optional)' }: { value: { obstacle?: string | null; backup?: string | null }; onChange: (v: Partial<Goal>) => void; legend?: string }) {
  return (
    <fieldset className="field ifthen-fields">
      <legend>{legend}</legend>
      <label className="field"><span>If this gets in the way</span><input value={value.obstacle ?? ''} onChange={(e) => onChange({ obstacle: e.target.value })} placeholder="e.g. a busy day at work…" /></label>
      <label className="field"><span>then I'll</span><input value={value.backup ?? ''} onChange={(e) => onChange({ backup: e.target.value })} placeholder="e.g. do just the first paragraph…" /></label>
    </fieldset>
  );
}

function AddGoal({ weekId, active, onClose }: { weekId: string; active: Goal[]; onClose: () => void }) {
  const { state, run } = useStore();
  const [ideaId, setIdeaId] = useState<string | null>(null);
  const [fields, setFields] = useState<{ outcome: string; nextAction: string; doneWhen: string; obstacle?: string | null; backup?: string | null; questId?: string | null }>({ outcome: '', nextAction: '', doneWhen: '' });
  const week = state.weeks.find((w) => w.id === weekId);
  const quarter = quarterOf(week?.startDate ?? '');
  const quests = questsFor(state, quarter).filter((q) => q.status === 'Active');
  const [swap, setSwap] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const taken = new Set(state.goals.filter((g) => g.weekId === weekId).map((g) => g.ideaId));
  const candidates = rankIdeas(state.ideas.filter((i) => !taken.has(i.id) && i.status !== 'Done' && i.status !== 'Parked'), state.projects)
    .sort((a, b) => Number(b.status === 'Shortlist') - Number(a.status === 'Shortlist'));
  const full = active.length >= GOAL_CAP;

  if (!ideaId) {
    return (
      <section className="card">
        <div className="row between"><h2>Pick an idea</h2><button className="btn small ghost" onClick={onClose}>Cancel</button></div>
        {candidates.length === 0 && <p className="muted">No ideas to pick from. Capture and rank some first.</p>}
        {candidates.map((i) => (
          <button key={i.id} className="suggest" onClick={() => {
            const side = state.projects.find((p) => p.id === i.projectId)?.side ?? 'work';
            setIdeaId(i.id);
            setFields({ outcome: i.title, nextAction: '', doneWhen: '', questId: quests.find((q) => q.kind === side)?.id ?? null });
          }}>
            <ProjectTag projectId={i.projectId} />
            <span className="grow">{i.title}</span>
            <span className="score">{score(i) ?? 'unscored'}</span>
            {i.status === 'Shortlist' && <span className="badge">Shortlist</span>}
          </button>
        ))}
      </section>
    );
  }

  const submit = () => {
    if (quests.length && !fields.questId) return setError('Link the goal to a quest, or mark it as maintenance.');
    const err = run((s) => commitGoal(s, weekId, { ideaId, ...fields }, swap || undefined));
    setError(err);
    if (!err) onClose();
  };

  return (
    <section className="card">
      <h2>{state.ideas.find((i) => i.id === ideaId)?.title}</h2>
      <GoalFields value={fields} onChange={(v) => setFields({ ...fields, ...v })} />
      <QuestPicker quarter={quarter} value={fields.questId ?? null} onChange={(questId) => setFields({ ...fields, questId })} />
      <BackupFields value={fields} onChange={(v) => setFields({ ...fields, ...v })} />
      {full && (
        <div className="field">
          <span>Already {GOAL_CAP} goals. Which one goes back to Shortlist?</span>
          {active.map((g) => (
            <label key={g.id} className="radio">
              <input type="radio" name="swap" checked={swap === g.id} onChange={() => setSwap(g.id)} />
              {goalTitle(state, g)}
            </label>
          ))}
        </div>
      )}
      <ErrorNote text={error} />
      <div className="row gap-s">
        <button className="btn primary" onClick={submit}>{full ? 'Swap and commit' : 'Commit goal'}</button>
        <button className="btn ghost" onClick={() => setIdeaId(null)}>Back</button>
      </div>
    </section>
  );
}

/* ---------- guided weekly review ---------- */

const CHOICES: { value: ReviewChoice; label: string }[] = [
  { value: 'keep', label: 'Keep' },
  { value: 'smaller', label: 'Break down' },
  { value: 'park', label: 'Park' },
];

function GuidedReview({ run: r, onStep, onExit }: { run: ReviewRun; onStep: (s: ReviewRun['step']) => void; onExit: () => void }) {
  const { state } = useStore();
  const week = state.weeks.find((w) => w.id === r.weekId);
  const target = state.weeks.find((w) => w.startDate === r.targetStart);
  if (!week) return null;
  const nav = (
    <div className="row between review-nav">
      <button className="btn ghost" onClick={onExit}>{r.step === 1 ? 'Cancel' : 'Finish later'}</button>
      <ol className="steps" aria-label="Review steps">
        {[1, 2, 3, 4].map((n) => <li key={n} className={n === r.step ? 'on' : n < r.step ? 'done' : ''} aria-current={n === r.step ? 'step' : undefined}><span className="sr-only">Step </span>{n}</li>)}
      </ol>
    </div>
  );
  return (
    <>
      {r.step === 1 && <StepDecide week={week} onNext={() => onStep(2)} nav={nav} />}
      {r.step === 2 && target && <StepCommit week={target} onNext={() => onStep(3)} nav={nav} />}
      {r.step === 3 && target && <StepBackups week={target} onNext={() => onStep(4)} nav={nav} />}
      {r.step === 4 && target && <StepPlace week={target} onDone={onExit} nav={nav} />}
    </>
  );
}

function StepDecide({ week, onNext, nav }: { week: Week; onNext: () => void; nav: React.ReactNode }) {
  const { state, today, run } = useStore();
  const goals = state.goals.filter((g) => g.weekId === week.id);
  const open = goals.filter((g) => g.status !== 'Done');
  const done = goals.filter((g) => g.status === 'Done');
  const [choice, setChoice] = useState<Record<string, ReviewChoice>>(() => Object.fromEntries(open.map((g) => [g.id, 'keep'])));
  const [smaller, setSmaller] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState(week.reviewNotes);
  const [calm, setCalm] = useState<number | null>(week.calm ?? null);
  const [error, setError] = useState<string | null>(null);
  const targetLabel = formatDay(reviewTargetStart(week, today));

  const next = () => {
    const e = run((s) => reviewWeek(s, week.id, open.map((g) => ({ goalId: g.id, choice: choice[g.id], nextAction: smaller[g.id] })), notes, new Date().toISOString(), today, calm));
    setError(e);
    if (!e) onNext();
  };

  return (
    <>
      <section className="card">
        <h2>Decide what's unfinished</h2>
        <p className="muted small">Week of {formatDay(week.startDate)}. Keep a goal for the week of {targetLabel}, break it into a smaller next step, or park it.</p>
        {done.length > 0 && <p className="ok">Done: {done.map((g) => goalTitle(state, g)).join(', ')}</p>}
        {open.length === 0 && <p className="muted">Nothing unfinished.</p>}
        {open.map((g) => (
          <div key={g.id} className="item column decide">
            <div className="row between">
              <div className="grow">
                <div>{goalTitle(state, g)}</div>
                <div className="meta">{g.status} · next: {g.nextAction}</div>
              </div>
            </div>
            <Segmented options={CHOICES.map((c) => c.label)} value={CHOICES.find((c) => c.value === choice[g.id])!.label} onChange={(label) => setChoice((c) => ({ ...c, [g.id]: CHOICES.find((x) => x.label === label)!.value }))} label={`What happens to ${goalTitle(state, g)}`} />
            {choice[g.id] === 'smaller' && (
              <label className="field"><span>Smaller next action</span><input value={smaller[g.id] ?? ''} onChange={(e) => setSmaller((m) => ({ ...m, [g.id]: e.target.value }))} placeholder="e.g. Outline the first section only…" autoFocus /></label>
            )}
          </div>
        ))}
        <div className="field" role="radiogroup" aria-labelledby="calm-q">
          <span id="calm-q">How much did work stay on your mind after hours this week?</span>
          <div className="calm-scale">
            {CALM_LABELS.map((label, i) => (
              <button key={label} role="radio" aria-checked={calm === i + 1} className={`chip ${calm === i + 1 ? 'on' : ''}`} onClick={() => setCalm(calm === i + 1 ? null : i + 1)}>
                <b>{i + 1}</b> {label}
              </button>
            ))}
          </div>
        </div>
        <label className="field"><span>What worked, what slipped? (optional)</span><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <ErrorNote text={error} />
        <button className="btn primary wide" onClick={next}>Close the week and continue</button>
      </section>
      {nav}
    </>
  );
}

function StepCommit({ week, onNext, nav }: { week: Week; onNext: () => void; nav: React.ReactNode }) {
  const { state } = useStore();
  const [adding, setAdding] = useState(false);
  const active = activeGoals(state.goals, week.id);
  return (
    <>
      <section className="card">
        <h2>Commit up to {GOAL_CAP} goals</h2>
        <p className="muted small">For the week of {formatDay(week.startDate)}. {active.length}/{GOAL_CAP} committed.</p>
        {active.map((g) => (
          <div key={g.id} className="item">
            <ProjectTag projectId={goalProjectId(state, g.id)} />
            <span className="grow">{goalTitle(state, g)}</span>
          </div>
        ))}
        {!adding && active.length < GOAL_CAP && <button className="btn" onClick={() => setAdding(true)}>Add a goal</button>}
      </section>
      {adding && <AddGoal weekId={week.id} active={active} onClose={() => setAdding(false)} />}
      <button className="btn primary wide" onClick={onNext} disabled={adding}>Next: plan for a bad day</button>
      {nav}
    </>
  );
}

function StepBackups({ week, onNext, nav }: { week: Week; onNext: () => void; nav: React.ReactNode }) {
  const { state, run } = useStore();
  const goals = activeGoals(state.goals, week.id);
  const [draft, setDraft] = useState<Record<string, { obstacle: string; backup: string }>>(() =>
    Object.fromEntries(goals.map((g) => [g.id, { obstacle: g.obstacle ?? '', backup: g.backup ?? '' }])),
  );
  const [error, setError] = useState<string | null>(null);
  const next = () => {
    for (const g of goals) {
      const d = draft[g.id];
      if (!d) continue;
      const e = run((s) => updateGoal(s, g.id, d));
      if (e) return setError(e);
    }
    onNext();
  };
  return (
    <>
      <section className="card">
        <h2>Plan for a bad day</h2>
        <p className="muted small">For each goal, name the most likely obstacle and the smallest step that still counts. Today's Bad day button switches to these.</p>
        {goals.length === 0 && <p className="muted">No goals committed yet.</p>}
        {goals.map((g) => (
          <BackupFields
            key={g.id}
            legend={goalTitle(state, g)}
            value={draft[g.id] ?? { obstacle: '', backup: '' }}
            onChange={(v) => setDraft((d) => ({ ...d, [g.id]: { ...(d[g.id] ?? { obstacle: '', backup: '' }), ...(v as { obstacle?: string; backup?: string }) } }))}
          />
        ))}
        <ErrorNote text={error} />
      </section>
      <button className="btn primary wide" onClick={next}>Next: place the first tasks</button>
      {nav}
    </>
  );
}

function StepPlace({ week, onDone, nav }: { week: Week; onDone: () => void; nav: React.ReactNode }) {
  const { state } = useStore();
  const goals = activeGoals(state.goals, week.id);
  return (
    <>
      <section className="card">
        <h2>Place each goal's first task</h2>
        <p className="muted small">Pick a day and a part of the day for each goal's next action. Watch the grid below fill up.</p>
        {goals.length === 0 && <p className="muted">No goals committed yet.</p>}
        {goals.map((g) => <PlaceTask key={g.id} goal={g} week={week} />)}
      </section>
      <WeekGrid week={week} compact />
      <button className="btn primary wide" onClick={onDone}>Finish review</button>
      {nav}
    </>
  );
}

function PlaceTask({ goal, week }: { goal: Goal; week: Week }) {
  const { state, today, run } = useStore();
  const days = Array.from({ length: 7 }, (_, i) => addDays(week.startDate, i)).filter((d) => d >= today);
  const placed = liveTasks(state.tasks).find((t) => t.goalId === goal.id && t.date >= week.startDate && t.date <= addDays(week.startDate, 6));
  const [title, setTitle] = useState(goal.nextAction);
  const [date, setDate] = useState(days[0] ?? week.startDate);
  const [block, setBlock] = useState<Block>('Morning');
  const [estMins, setEstMins] = useState(30);
  const [error, setError] = useState<string | null>(null);

  if (placed) {
    return (
      <div className="item">
        <span className="ok grow">{goalTitle(state, goal)}: "{placed.title}" on {formatDay(placed.date)}, {placed.block.toLowerCase()}</span>
      </div>
    );
  }
  const place = () =>
    setError(run((s) => addTask(s, { date, title, goalId: goal.id, kind: 'goal', projectId: null, block, estMins, blocker: goal.obstacle, backup: goal.backup })));

  return (
    <fieldset className="field place">
      <legend>{goalTitle(state, goal)}</legend>
      <label className="field"><span>Task</span><input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="row gap-s wrap">
        <label className="field"><span>Day</span>
          <select value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => <option key={d} value={d}>{formatDay(d)}</option>)}
          </select>
        </label>
        <label className="field"><span>Minutes</span><input className="mins" type="number" inputMode="numeric" min={5} max={60} step={5} value={estMins} onChange={(e) => setEstMins(Number(e.target.value))} /></label>
      </div>
      <Segmented options={BLOCKS} value={block} onChange={setBlock} label="Part of the day" />
      <ErrorNote text={error} />
      <button className="btn small primary" onClick={place}>Place task</button>
    </fieldset>
  );
}

/* ---------- quests, checkpoint, calm ---------- */

function questLabel(quests: Quest[], id: string | null | undefined): string {
  if (!id) return 'Not linked to a quest';
  if (id === MAINTENANCE) return 'Maintenance';
  const q = quests.find((x) => x.id === id);
  return q ? `${q.kind === 'work' ? 'Work' : 'Life'} quest: ${q.title}` : 'A quest that was deleted';
}

/** Weekly goals serve a quest or are marked maintenance. Shown once the quarter has quests. */
function QuestPicker({ quarter, value, onChange }: { quarter: string; value: string | null; onChange: (id: string | null) => void }) {
  const { state } = useStore();
  const quests = questsFor(state, quarter).filter((q) => q.status === 'Active' || q.id === value);
  if (!quests.length) return null;
  return (
    <label className="field">
      <span>Serves</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Choose…</option>
        {quests.map((q) => <option key={q.id} value={q.id}>{q.kind === 'work' ? 'Work' : 'Life'} quest: {q.title}</option>)}
        <option value={MAINTENANCE}>Maintenance (keeps things running)</option>
      </select>
    </label>
  );
}

function QuarterCard({ quarter }: { quarter: string }) {
  const { state, today } = useStore();
  const quests = questsFor(state, quarter);
  const due = checkpointDue(state, today);
  const [checkpoint, setCheckpoint] = useState<string | null>(null);
  const month = due ?? (Number(today.slice(8, 10)) <= 7 ? prevMonth(monthOf(today)) : monthOf(today));
  return (
    <section className="card quarter">
      <div className="row between">
        <h2>90-day quests</h2>
        <span className="muted small">{formatQuarter(quarter)}</span>
      </div>
      {(['work', 'life'] as Side[]).map((side) => (
        <QuestSlot key={side} quarter={quarter} side={side} quest={quests.find((q) => q.kind === side)} />
      ))}
      {checkpoint ? (
        <Checkpoint month={checkpoint} onClose={() => setCheckpoint(null)} />
      ) : due ? (
        <div className="item">
          <span className="grow">Monthly checkpoint for {formatMonth(due)}: 4 questions</span>
          <button className="btn small primary" onClick={() => setCheckpoint(due)}>Start</button>
        </div>
      ) : (
        <button className="btn small ghost" onClick={() => setCheckpoint(month)}>Monthly checkpoint ({formatMonth(month)})</button>
      )}
    </section>
  );
}

function QuestSlot({ quarter, side, quest }: { quarter: string; side: Side; quest?: Quest }) {
  const { state, run, set } = useStore();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(quest?.title ?? '');
  const [doneWhen, setDoneWhen] = useState(quest?.doneWhen ?? '');
  const [error, setError] = useState<string | null>(null);
  const label = side === 'work' ? 'Work' : 'Life';
  const feeders = state.projects.filter((p) => (p.side ?? 'work') === side).sort((a, b) => a.priority - b.priority);
  const goals = quest ? questGoals(state, quest.id) : [];

  if (!quest && !editing) {
    return (
      <div className="quest row between">
        <span className="muted">No {label.toLowerCase()} quest this quarter.</span>
        <button className="btn small" onClick={() => setEditing(true)}>Set {label.toLowerCase()} quest</button>
      </div>
    );
  }

  if (!quest || editing) {
    const save = () => {
      const e = run((s) => saveQuest(s, { id: quest?.id, quarter, kind: side, title, doneWhen, status: quest?.status }));
      setError(e);
      if (!e) setEditing(false);
    };
    return (
      <fieldset className="field place">
        <legend>{label} quest</legend>
        <label className="field"><span>Quest</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={side === 'work' ? 'e.g. Launch the new website…' : 'e.g. Run a 10k…'} /></label>
        <label className="field"><span>Done when (optional)</span><input value={doneWhen} onChange={(e) => setDoneWhen(e.target.value)} placeholder={side === 'work' ? 'e.g. Site live and shared…' : 'e.g. 10k finished under an hour…'} /></label>
        <ErrorNote text={error} />
        <div className="row gap-s">
          <button className="btn small primary" onClick={save}>{quest ? 'Save' : `Set ${label.toLowerCase()} quest`}</button>
          <button className="btn small ghost" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </fieldset>
    );
  }

  return (
    <div className={`quest ${quest.status === 'Done' ? 'is-done' : ''}`}>
      <div className="row between">
        <div className="grow">
          <p className="eyebrow">{label} quest</p>
          <div className="quest-title">{quest.title}</div>
          {quest.doneWhen && <div className="meta">Done when: {quest.doneWhen}</div>}
          <div className="meta">
            {feeders.map((p) => <span key={p.id} className="tag" style={{ ['--c' as string]: p.colour }}><i className="dot" />{p.name} {p.targetShare}%</span>)}
            <span>{goals.length} weekly goal{goals.length === 1 ? '' : 's'}, {goals.filter((g) => g.status === 'Done').length} done</span>
          </div>
        </div>
        <select aria-label={`${label} quest status`} value={quest.status} onChange={(e) => setError(run((s) => saveQuest(s, { ...quest, status: e.target.value as QuestStatus })))}>
          {QUEST_STATUSES.map((st) => <option key={st}>{st}</option>)}
        </select>
      </div>
      <ErrorNote text={error} />
      <div className="row gap-s">
        <button className="btn small ghost" onClick={() => { setTitle(quest.title); setDoneWhen(quest.doneWhen); setEditing(true); }}>Edit</button>
        <button className="btn small ghost" onClick={() => { if (confirm(`Delete the ${label.toLowerCase()} quest? Goals linked to it keep their progress but lose the link.`)) set((s) => deleteQuest(s, quest.id)); }}>Delete</button>
      </div>
    </div>
  );
}

function Checkpoint({ month, onClose }: { month: string; onClose: () => void }) {
  const { state, run } = useStore();
  const saved = (state.checkpoints ?? []).find((c) => c.id === month);
  const [answers, setAnswers] = useState<string[]>(saved?.answers ?? CHECKPOINT_QUESTIONS.map(() => ''));
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const e = run((s) => saveCheckpoint(s, month, answers, new Date().toISOString()));
    setError(e);
    if (!e) onClose();
  };
  return (
    <fieldset className="field place">
      <legend>Monthly checkpoint: {formatMonth(month)}</legend>
      {CHECKPOINT_QUESTIONS.map((q, i) => (
        <label key={q} className="field"><span>{q}</span>
          <textarea rows={2} value={answers[i] ?? ''} onChange={(e) => setAnswers((a) => a.map((x, j) => (j === i ? e.target.value : x)))} />
        </label>
      ))}
      <ErrorNote text={error} />
      <div className="row gap-s">
        <button className="btn small primary" onClick={save}>Save checkpoint</button>
        <button className="btn small ghost" onClick={onClose}>Cancel</button>
      </div>
    </fieldset>
  );
}

/** Weekly calm rating over time: the measure this planner is meant to move. Lower is calmer. */
function CalmChart() {
  const { state } = useStore();
  const series = calmSeries(state);
  if (!series.length) return null;
  const W = 320, H = 130, top = 12, bottom = 22, left = 18;
  const plotH = H - top - bottom;
  const step = (W - left) / Math.max(series.length, 6);
  const barW = Math.min(22, step - 6);
  const y = (v: number) => top + plotH - (v / 5) * plotH;
  const last = series[series.length - 1];
  const avg = series.reduce((n, x) => n + x.calm, 0) / series.length;
  return (
    <section className="card">
      <div className="row between">
        <h2>After-hours calm</h2>
        <span className="muted small">Lower is calmer</span>
      </div>
      <p className="muted small">How much work stayed on your mind after hours, from each weekly review (1 hardly at all, 5 constantly). Latest: {last.calm}, {CALM_LABELS[last.calm - 1].toLowerCase()}. Average {avg.toFixed(1)} over {series.length} week{series.length === 1 ? '' : 's'}.</p>
      <svg className="calm-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Calm rating by week, latest ${last.calm} of 5`}>
        {[1, 3, 5].map((v) => (
          <g key={v}>
            <line x1={left} x2={W} y1={y(v)} y2={y(v)} className="grid" />
            <text x={left - 6} y={y(v) + 3} className="axis" textAnchor="end">{v}</text>
          </g>
        ))}
        <line x1={left} x2={W} y1={y(0)} y2={y(0)} className="base" />
        {series.map(({ week, calm }, i) => {
          const x = left + i * step + (step - barW) / 2;
          const h = y(0) - y(calm);
          return (
            <g key={week.id} className="bar-g">
              <title>{`Week of ${formatDay(week.startDate)}: ${calm}, ${CALM_LABELS[calm - 1].toLowerCase()}`}</title>
              <rect x={left + i * step} y={top} width={step} height={plotH} className="hit" />
              <path d={`M${x},${y(0)} V${y(0) - h + 4} Q${x},${y(0) - h} ${x + 4},${y(0) - h} H${x + barW - 4} Q${x + barW},${y(0) - h} ${x + barW},${y(0) - h + 4} V${y(0)} Z`} className="bar" />
              {(i === series.length - 1 || i === 0) && (
                <text x={x + barW / 2} y={H - 6} className="axis" textAnchor="middle">{short(week.startDate).replace(/^\w+ /, '')} {formatDay(week.startDate).split(' ')[2]}</text>
              )}
            </g>
          );
        })}
      </svg>
      <table className="sr-only">
        <caption>Calm rating by week</caption>
        <thead><tr><th>Week of</th><th>Rating (1 to 5)</th></tr></thead>
        <tbody>{series.map(({ week, calm }) => <tr key={week.id}><td>{formatDay(week.startDate)}</td><td>{calm}</td></tr>)}</tbody>
      </table>
    </section>
  );
}
