import { useState } from 'react';
import type { Tab } from '../App';
import { addTask, currentWeek, deleteTask } from '../domain/actions';
import { DAILY_GOAL_TASK_CAP, whenWhere, activeGoals, addDays, formatDay, goalProjectId, goalTaskCount, goalTitle, liveTasks, verbFirstWarning } from '../domain/rules';
import { BLOCKS } from '../domain/types';
import type { Block, TaskKind } from '../domain/types';
import { useStore } from '../store';
import { CapacityBar, ErrorNote, Header, ProjectChips, ProjectTag, Segmented } from '../ui';

const MINS = [15, 30, 45, 60];

export default function PlanDay({ go }: { go: (t: Tab) => void }) {
  const { state, today, run } = useStore();
  const [day, setDay] = useState<'Today' | 'Tomorrow'>('Today');
  const date = day === 'Today' ? today : addDays(today, 1);
  const week = currentWeek(state, date) ?? currentWeek(state, today);
  const goals = week ? activeGoals(state.goals, week.id) : [];

  const [title, setTitle] = useState('');
  const [target, setTarget] = useState<string>(''); // goal id, or 'habit' / 'review'
  const [projectId, setProjectId] = useState<string | null>(state.projects[0]?.id ?? null);
  const [block, setBlock] = useState<Block>('Morning');
  const [estMins, setEstMins] = useState(30);
  const [blocker, setBlocker] = useState('');
  const [backup, setBackup] = useState('');
  const [startTime, setStartTime] = useState('');
  const [place, setPlace] = useState('');
  const [error, setError] = useState<string | null>(null);

  const kind: TaskKind = target === 'habit' ? 'habit' : target === 'review' ? 'review' : 'goal';
  const planned = liveTasks(state.tasks).filter((t) => t.date === date);
  const used = goalTaskCount(state.tasks, date);
  const plannedGoalIds = new Set(planned.map((t) => t.goalId));
  const warning = verbFirstWarning(title);
  /** Picking a goal starts the backup plan from the goal's own. */
  const pickTarget = (id: string) => {
    setTarget(id);
    const g = state.goals.find((x) => x.id === id);
    setBlocker(g?.obstacle ?? '');
    setBackup(g?.backup ?? '');
  };

  const submit = () => {
    if (!target) return setError('Pick a goal, or mark it as a habit or review.');
    const err = run((s) =>
      addTask(s, { date, title, goalId: kind === 'goal' ? target : null, kind, projectId: kind === 'goal' ? goalProjectId(s, target) : projectId, block, estMins, startTime, place, ...(kind === 'goal' ? { blocker, backup } : {}) }),
    );
    setError(err);
    if (!err) { setTitle(''); setStartTime(''); setPlace(''); }
  };

  return (
    <>
      <Header eyebrow="Plan day" title={formatDay(date)} sub={`${used}/${DAILY_GOAL_TASK_CAP} goal tasks`} right={<Segmented options={['Today', 'Tomorrow'] as const} value={day} onChange={setDay} label="Day" />} />

      {goals.length === 0 ? (
        <section className="card empty">
          <p>No active goals this week, so only habits and the review can be planned.</p>
          <button className="btn primary" onClick={() => go('week')}>Commit this week's goals</button>
        </section>
      ) : (
        <section className="card">
          <h2>Suggested from your goals</h2>
          {goals.map((g) => (
            <button
              key={g.id}
              className={`suggest ${plannedGoalIds.has(g.id) ? 'muted' : ''}`}
              onClick={() => { pickTarget(g.id); setTitle(g.nextAction); setError(null); }}
            >
              <ProjectTag projectId={goalProjectId(state, g.id)} />
              <span className="grow">{g.nextAction}</span>
              <span className="muted small">{goalTitle(state, g)}</span>
            </button>
          ))}
        </section>
      )}

      <section className="card">
        <h2>Add a task</h2>
        <label className="field">
          <span>Task (verb first, 60 minutes or less)</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Draft the first page of the report…" onKeyDown={(e) => e.key === 'Enter' && submit()} />
        </label>
        {warning && <p className="hint">{warning}</p>}

        <label className="field">
          <span>For</span>
          <select value={target} onChange={(e) => pickTarget(e.target.value)}>
            <option value="">Choose…</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>Goal: {goalTitle(state, g)}</option>
            ))}
            <option value="habit">Habit (doesn't count towards the cap)</option>
            <option value="review">Weekly review</option>
          </select>
        </label>

        {kind !== 'goal' && (
          <div className="field">
            <span>Project</span>
            <ProjectChips projects={state.projects} value={projectId} onChange={setProjectId} />
          </div>
        )}

        <div className="field">
          <span>Block</span>
          <Segmented options={BLOCKS} value={block} onChange={setBlock} label="Block" />
        </div>

        <div className="field">
          <span>Estimate</span>
          <div className="row gap-s">
            {MINS.map((m) => (
              <button key={m} className={`chip ${estMins === m ? 'on' : ''}`} onClick={() => setEstMins(m)}>{m} min</button>
            ))}
            <input className="mins" type="number" inputMode="numeric" value={estMins} onChange={(e) => setEstMins(Number(e.target.value))} aria-label="Minutes" />
          </div>
        </div>

        <div className="row gap-s">
          <label className="field"><span>Start at (optional)</span><input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></label>
          <label className="field grow"><span>Where (optional)</span><input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. desk, library…" /></label>
        </div>

        {kind === 'goal' && target && (
          <fieldset className="field ifthen-fields">
            <legend>Backup plan (optional)</legend>
            <label className="field"><span>If this gets in the way</span><input value={blocker} onChange={(e) => setBlocker(e.target.value)} placeholder="e.g. the morning fills up with calls…" /></label>
            <label className="field"><span>then I'll</span><input value={backup} onChange={(e) => setBackup(e.target.value)} placeholder="e.g. do 10 minutes of it after lunch…" /></label>
          </fieldset>
        )}

        <ErrorNote text={error} />
        <button className="btn primary wide" onClick={submit}>Add to {day.toLowerCase()}</button>
      </section>

      <section className="card">
        <h2>Planned for {day.toLowerCase()}</h2>
        <CapacityBar date={date} />
        {planned.length === 0 && <p className="muted">Nothing yet.</p>}
        {planned.map((t) => (
          <div key={t.id} className="item">
            <div className="grow">
              <div>{t.title}</div>
              <div className="meta">{whenWhere(t) && <span className="when">{whenWhere(t)}</span>}<ProjectTag projectId={t.projectId} /> {t.block} · {t.estMins} min {t.kind !== 'goal' && <span className="badge cap">{t.kind}</span>}</div>
              {t.backup && <div className="ifthen">{t.blocker ? <>If {t.blocker}, then {t.backup}</> : <>Backup: {t.backup}</>}</div>}
            </div>
            {!t.done && <button className="btn small ghost" onClick={() => run((s) => deleteTask(s, t.id))}>Remove</button>}
          </div>
        ))}
      </section>
    </>
  );
}
