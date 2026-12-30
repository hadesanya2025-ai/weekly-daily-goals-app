import { useState } from 'react';
import type { Tab } from '../App';
import { addIdea, captureThought, carryTask, currentWeek, dropTask, setIdeaDone, setTaskWhen, updateIdea, undropTask, moveTaskBlock, reorderTasks, rescopeTask, setTaskBackup, splitTask, toggleBadDay, toggleRoutine, toggleTask } from '../domain/actions';
import { activeGoals, addDays, badDayPlan, formatDay, formatQuarter, freshStart, goalTitle, isBadDay, liveTasks, nowLondonMinutes, overdue, quarterOf, questsFor, rankIdeas, routineFor, sortTasks, whenWhere } from '../domain/rules';
import { BLOCKS } from '../domain/types';
import type { Idea, IdeaStatus, Task } from '../domain/types';
import { moved, Sortable } from '../sortable';
import { useStore } from '../store';
import { CapacityBar, Check, ErrorNote, Header, Progress, ProjectChips, ProjectTag, useFlag } from '../ui';

export default function Today({ go }: { go: (t: Tab) => void }) {
  const { state, today, run, set } = useStore();
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ task: Task; kind: 'dropped' | 'done' } | null>(null);
  const drop = (t: Task) => { act((s) => dropTask(s, t.id)); setUndo({ task: t, kind: 'dropped' }); };
  /** A missed task you did after all: tick it off on its own day. */
  const doneLate = (t: Task) => { act((s) => toggleTask(s, t.id)); setUndo({ task: t, kind: 'done' }); };

  const routine = routineFor(state, today);
  const tasks = sortTasks(liveTasks(state.tasks).filter((t) => t.date === today));
  const openTasks = tasks.filter((t) => !t.done);
  const doneTasks = tasks.filter((t) => t.done);
  const goalTasks = tasks.filter((t) => t.kind === 'goal');
  const { carryable, mustDecide } = overdue(state.tasks, today);
  const week = currentWeek(state, today);
  const hasGoals = week ? activeGoals(state.goals, week.id).length > 0 : false;
  const badDay = isBadDay(state, today);
  const steps = badDay ? badDayPlan(state, today) : [];
  const goalOpen = openTasks.filter((t) => t.kind === 'goal').length;
  const [backupFor, setBackupFor] = useState<string | null>(null);
  const [whenFor, setWhenFor] = useState<string | null>(null);
  const landmark = freshStart(today);
  const [freshDone, setFreshDone] = useFlag(landmark?.key ?? 'fresh:none');
  const [swept, setSwept] = useFlag(`sweep:${today}`);
  const [sweepOpen, setSweepOpen] = useState(false);
  const closeAt = state.reminders.find((r) => r.key === 'close')?.time ?? '21:00';
  const [ch, cm] = closeAt.split(':').map(Number);
  const showSweep = sweepOpen || (!swept && nowLondonMinutes() >= ch * 60 + cm);

  const act = (fn: Parameters<typeof run>[0]) => setError(run(fn));

  return (
    <>
      <Header eyebrow="Today" title={formatDay(today)} />
      <div className="progress" aria-label="Today's progress">
        <Progress label="Routine" done={routine.filter((r) => r.done).length} total={routine.length} />
        <Progress label="Tasks" done={goalTasks.filter((t) => t.done).length} total={goalTasks.length} />
      </div>
      <ErrorNote text={error} />
      <div aria-live="polite">
        {undo && (
          <div className="undo">
            <span className="grow">{undo.kind === 'done' ? 'Marked done' : 'Dropped'} "{undo.task.title}"</span>
            <button className="btn small" onClick={() => { const id = undo.task.id; if (undo.kind === 'done') act((s) => toggleTask(s, id)); else set((s) => undropTask(s, id)); setUndo(null); }}>Undo</button>
            <button className="btn small ghost" aria-label="Dismiss" onClick={() => setUndo(null)}>✕</button>
          </div>
        )}
      </div>

      {landmark && !freshDone && <FreshStart landmark={landmark} onDone={() => setFreshDone(true)} go={go} />}

      {(carryable.length > 0 || mustDecide.length > 0) && (
        <section className="card warn">
          <h2>From earlier days</h2>
          {carryable.map((t) => (
            <div key={t.id} className="item column">
              <div>
                <div>{t.title}</div>
                <div className="meta"><ProjectTag projectId={t.projectId} /> {formatDay(t.date)} · {t.estMins} min</div>
              </div>
              <div className="row gap-s wrap">
                <button className="btn small primary" onClick={() => act((s) => carryTask(s, t.id, today))}>Carry to today</button>
                <button className="btn small" onClick={() => doneLate(t)}>It's done</button>
                <button className="btn small ghost" onClick={() => drop(t)}>Drop</button>
              </div>
            </div>
          ))}
          {mustDecide.map((t) => (
            <div key={t.id} className="item column">
              <div>
                <div>{t.title} <span className="badge danger">Missed twice</span></div>
                <div className="meta">Did it already? Mark it done. Otherwise split it, re-scope it or drop it.</div>
              </div>
              <div className="row gap-s wrap">
                <button className="btn small" onClick={() => doneLate(t)}>It's done</button>
                <Fixer task={t} date={today} onDone={(e) => setError(e)} />
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="card">
        <h2>Morning routine</h2>
        {routine.length === 0 && <p className="muted">No routine items today. Add them in Settings.</p>}
        {routine.map(({ item, done }) => (
          <div key={item.id} className={`item tap ${done ? 'is-done' : ''}`} onClick={() => set((s) => toggleRoutine(s, item.id, today))}>
            <Check done={done} label={item.label} onToggle={() => {}} />
            <span className="grow">{item.label}</span>
          </div>
        ))}
      </section>

      <section className="card">
        <div className="row between">
          <h2>{badDay ? 'Bad-day plan' : 'Tasks'}</h2>
          <div className="row gap-s">
            {(badDay || goalOpen > 0) && (
              <button className={`btn small ${badDay ? 'primary' : ''}`} aria-pressed={badDay} onClick={() => set((s) => toggleBadDay(s, today))}>
                {badDay ? 'Back to full plan' : 'Bad day'}
              </button>
            )}
            {!badDay && <button className="btn small" onClick={() => go('plan')}>Plan day</button>}
          </div>
        </div>
        {badDay && (
          <>
            <p className="muted small">One small step per goal. The rest of today's plan waits; switch back any time and nothing is lost.</p>
            {steps.length === 0 && <p className="ok">No goal steps left today. Rest counts too.</p>}
            {steps.map(({ task, goal, step, fromPlan }) => (
              <div key={task.id} className="item">
                <Check done={false} label={step} onToggle={() => act((s) => toggleTask(s, task.id))} />
                <div className="grow">
                  <div>{step}</div>
                  <div className="meta">
                    <ProjectTag projectId={task.projectId} /> {goal ? goalTitle(state, goal) : task.title}
                    {!fromPlan && <span className="badge">No backup set</span>}
                  </div>
                </div>
              </div>
            ))}
            {openTasks.length > steps.length && <p className="muted small">{openTasks.length - steps.length} other task{openTasks.length - steps.length === 1 ? '' : 's'} set aside for today. Ticking a step marks its task done.</p>}
          </>
        )}
        {!badDay && tasks.length > 0 && <CapacityBar date={today} />}
        {!hasGoals && (
          <div className="empty">
            <p>No goals this week yet.</p>
            <button className="btn primary" onClick={() => go('week')}>Plan your week</button>
          </div>
        )}
        {hasGoals && tasks.length === 0 && (
          <div className="empty">
            <p>Nothing planned for today.</p>
            <button className="btn primary" onClick={() => go('plan')}>Plan the day: 5 minutes</button>
          </div>
        )}
        {!badDay && BLOCKS.map((block) => {
          const inBlock = openTasks.filter((t) => t.block === block);
          if (!inBlock.length) return null;
          return (
            <div key={block}>
              <h3 className="block-label">{block}</h3>
              <Sortable
                items={inBlock}
                keyOf={(t) => t.id}
                label={(t) => t.title}
                onMove={(from, to) => set((s) => reorderTasks(s, moved(inBlock, from, to).map((t) => t.id)))}
                render={(t, handle) => (
                  <>
                    <div className="item">
                      <Check done={false} label={t.title} onToggle={() => act((s) => toggleTask(s, t.id))} />
                      <div className="grow" onClick={() => act((s) => toggleTask(s, t.id))}>
                        <div>{t.title}</div>
                        <div className="meta">
                          {whenWhere(t) && <span className="when">{whenWhere(t)}</span>}
                          <ProjectTag projectId={t.projectId} /> {t.estMins} min
                          {t.kind !== 'goal' && <span className="badge cap">{t.kind}</span>}
                          {t.carryCount > 0 && <span className="badge warn">Carried</span>}
                        </div>
                        {t.backup && <div className="ifthen">{t.blocker ? <>If {t.blocker}, then {t.backup}</> : <>Backup: {t.backup}</>}</div>}
                      </div>
                      <button className="btn small ghost" aria-label="Task actions" aria-expanded={openId === t.id} onClick={() => setOpenId(openId === t.id ? null : t.id)}>···</button>
                      {handle}
                    </div>
                    {openId === t.id && backupFor === t.id && (
                      <BackupEditor
                        task={t}
                        onDone={(e) => { setError(e); if (!e) { setBackupFor(null); setOpenId(null); } }}
                        onCancel={() => setBackupFor(null)}
                      />
                    )}
                    {openId === t.id && whenFor === t.id && (
                      <WhenEditor task={t} onDone={(e) => { setError(e); if (!e) { setWhenFor(null); setOpenId(null); } }} onCancel={() => setWhenFor(null)} />
                    )}
                    {openId === t.id && backupFor !== t.id && whenFor !== t.id && (
                      <div className="actions">
                        <button className="btn small" onClick={() => setWhenFor(t.id)}>{whenWhere(t) ? 'Change time and place' : 'Set time and place'}</button>
                        {t.kind === 'goal' && <button className="btn small" onClick={() => setBackupFor(t.id)}>{t.backup ? 'Edit backup plan' : 'Add backup plan'}</button>}
                        <button className="btn small" onClick={() => { act((s) => carryTask(s, t.id, addDays(today, 1))); setOpenId(null); }}>Carry to tomorrow</button>
                        {BLOCKS.filter((b) => b !== t.block).map((b) => (
                          <button key={b} className="btn small" onClick={() => { set((s) => moveTaskBlock(s, t.id, b)); setOpenId(null); }}>Move to {b.toLowerCase()}</button>
                        ))}
                        <button className="btn small ghost" onClick={() => { drop(t); setOpenId(null); }}>Drop</button>
                        <Fixer task={t} date={today} onDone={(e) => { setError(e); if (!e) setOpenId(null); }} />
                      </div>
                    )}
                  </>
                )}
              />
            </div>
          );
        })}
        {!badDay && tasks.length > 0 && openTasks.length === 0 && <p className="ok">All of today's tasks are done.</p>}
      </section>

      {showSweep ? (
        <MindSweep onDone={() => { setSwept(true); setSweepOpen(false); }} />
      ) : (
        <button className="btn wide" onClick={() => setSweepOpen(true)}>{swept ? 'Add to tonight\'s mind sweep' : 'Close the day'}</button>
      )}

      {doneTasks.length > 0 && (
        <section className="card">
          <h2>Done</h2>
          {doneTasks.map((t) => (
            <div key={t.id} className="item is-done">
              <Check done label={t.title} onToggle={() => act((s) => toggleTask(s, t.id))} />
              <div className="grow" onClick={() => act((s) => toggleTask(s, t.id))}>
                <div>{t.title}</div>
                <div className="meta"><ProjectTag projectId={t.projectId} /> {t.estMins} min</div>
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** Exact start time and place: deciding when and where roughly doubles follow-through. */
function WhenEditor({ task, onDone, onCancel }: { task: Task; onDone: (error: string | null) => void; onCancel: () => void }) {
  const { run } = useStore();
  const [startTime, setStartTime] = useState(task.startTime ?? '');
  const [place, setPlace] = useState(task.place ?? '');
  return (
    <div className="fixer">
      <div className="row gap-s">
        <label className="field"><span>Start at</span><input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></label>
        <label className="field grow"><span>Where</span><input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. desk, library…" /></label>
      </div>
      <div className="row gap-s">
        <button className="btn small primary" onClick={() => onDone(run((s) => setTaskWhen(s, task.id, { startTime, place })))}>Save</button>
        {(task.startTime || task.place) && <button className="btn small ghost" onClick={() => onDone(run((s) => setTaskWhen(s, task.id, { startTime: '', place: '' })))}>Clear</button>}
        <button className="btn small ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Close of day: get what's still on your mind out of your head and into Ideas, each with a next step. */
function MindSweep({ onDone }: { onDone: () => void }) {
  const { state, run } = useStore();
  const first = [...state.projects].sort((a, b) => a.priority - b.priority)[0]?.id ?? '';
  const [title, setTitle] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [projectId, setProjectId] = useState<string | null>(first);
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    if (!title.trim()) return setError('Write the thought first.');
    const e = run((s) => captureThought(s, { title, nextStep, projectId: projectId ?? first }, new Date().toISOString()));
    setError(e);
    if (!e) { setAdded([...added, title.trim()]); setTitle(''); setNextStep(''); }
  };
  return (
    <section className="card">
      <h2>Close the day</h2>
      <p className="muted small">What's still on your mind? Give each thing a one-line next step and it goes to Ideas, so it can wait until tomorrow.</p>
      <label className="field"><span>On my mind</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. The boiler service is overdue…" /></label>
      <label className="field"><span>Next step</span><input value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="e.g. Ring to book it on Monday…" onKeyDown={(e) => e.key === 'Enter' && add()} /></label>
      <ProjectChips projects={state.projects} value={projectId} onChange={setProjectId} />
      <ErrorNote text={error} />
      <div aria-live="polite">{added.length > 0 && <p className="ok">Parked in Ideas: {added.join(', ')}</p>}</div>
      <div className="row gap-s">
        <button className="btn small" onClick={add}>Add</button>
        <button className="btn small primary" onClick={onDone}>Done for today</button>
      </div>
    </section>
  );
}

/** Mondays, the 1st of the month and new quarters: a moment to drop and to start. */
type FreshChoice = 'carry' | 'done' | 'park';
const FRESH_TEXT: Record<FreshChoice, string> = { carry: 'Carried over', done: 'Done', park: 'Parked' };

function FreshStart({ landmark, onDone, go }: { landmark: NonNullable<ReturnType<typeof freshStart>>; onDone: () => void; go: (t: Tab) => void }) {
  const { state, today, run, set } = useStore();
  const [start, setStart] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<string[]>([]);
  // Fixed when the card opens, so deciding one idea doesn't pull another into its place.
  const [ids] = useState(() => rankIdeas(state.ideas.filter((i) => i.status === 'Shortlist' || i.status === 'Inbox' || i.status === 'This week'), state.projects).slice(0, 6).map((i) => i.id));
  const [choices, setChoices] = useState<Record<string, { choice: FreshChoice; was: IdeaStatus }>>({});
  const candidates = ids.map((id) => state.ideas.find((i) => i.id === id)).filter((i): i is Idea => !!i);
  const first = [...state.projects].sort((a, b) => a.priority - b.priority)[0]?.id ?? '';
  const noQuests = landmark.kind === 'quarter' && questsFor(state, quarterOf(today)).length === 0;
  const period = landmark.kind === 'quarter' ? 'quarter' : landmark.kind === 'month' ? 'month' : 'week';
  const title = landmark.kind === 'quarter' ? `New quarter: ${formatQuarter(quarterOf(today))}` : `New ${period}, fresh start`;
  const undecided = candidates.filter((i) => !choices[i.id]);

  const choose = (i: Idea, choice: FreshChoice) => {
    if (choice === 'done') set((s) => setIdeaDone(s, i.id, true));
    if (choice === 'park') run((s) => updateIdea(s, i.id, { status: 'Parked' }));
    setChoices((c) => ({ ...c, [i.id]: { choice, was: i.status } }));
  };
  const undo = (i: Idea) => {
    const c = choices[i.id];
    if (c && c.choice !== 'carry') set((s) => ({ ...s, ideas: s.ideas.map((x) => (x.id === i.id ? { ...x, status: c.was } : x)) }));
    setChoices((all) => { const next = { ...all }; delete next[i.id]; return next; });
  };
  const addStart = () => {
    const e = run((s) => addIdea(s, { title: start, projectId: first }, new Date().toISOString()));
    setError(e);
    if (!e) { setStarted([...started, start.trim()]); setStart(''); }
  };

  return (
    <section className="card fresh">
      <h2>{title}</h2>
      <p className="muted small">A clean break is a good moment to decide what comes with you. Anything you don't decide on is carried over as it is.</p>
      {noQuests && <button className="btn small primary" onClick={() => go('week')}>Set this quarter's quests</button>}
      {candidates.length > 0 && (
        <div className="field">
          <span>Your open ideas: carry over, mark done or park?</span>
          {candidates.map((i) => {
            const c = choices[i.id];
            return (
              <div key={i.id} className="item column fresh-row">
                <span className={c && c.choice !== 'carry' ? 'muted' : ''}>{i.title}</span>
                {c ? (
                  <div className="row gap-s">
                    <span className={`badge ${c.choice === 'done' ? 'ok-badge' : ''}`}>{FRESH_TEXT[c.choice]}</span>
                    <button className="btn small ghost" onClick={() => undo(i)}>Undo</button>
                  </div>
                ) : (
                  <div className="row gap-s">
                    <button className="btn small" onClick={() => choose(i, 'carry')}>Carry over</button>
                    <button className="btn small" onClick={() => choose(i, 'done')}>Done</button>
                    <button className="btn small ghost" onClick={() => choose(i, 'park')}>Park</button>
                  </div>
                )}
              </div>
            );
          })}
          {undecided.length > 1 && <button className="btn small ghost" onClick={() => undecided.forEach((i) => choose(i, 'carry'))}>Carry all the rest over</button>}
        </div>
      )}
      <label className="field"><span>Start something?</span><input value={start} onChange={(e) => setStart(e.target.value)} placeholder="e.g. Learn the basics of Spanish…" onKeyDown={(e) => e.key === 'Enter' && addStart()} /></label>
      <ErrorNote text={error} />
      <div aria-live="polite">{started.length > 0 && <p className="ok">Added to Ideas: {started.join(', ')}</p>}</div>
      <div className="row gap-s">
        <button className="btn small" onClick={addStart} disabled={!start.trim()}>Add idea</button>
        <button className="btn small primary" onClick={onDone}>All set</button>
      </div>
    </section>
  );
}

/** Edit a task's "If ___, then I'll ___". Starts from the goal's backup plan when the task has none. */
function BackupEditor({ task, onDone, onCancel }: { task: Task; onDone: (error: string | null) => void; onCancel: () => void }) {
  const { state, run } = useStore();
  const goal = state.goals.find((g) => g.id === task.goalId);
  const [blocker, setBlocker] = useState(task.blocker ?? goal?.obstacle ?? '');
  const [backup, setBackup] = useState(task.backup ?? goal?.backup ?? '');
  return (
    <div className="fixer">
      <label className="field"><span>If this gets in the way</span><input value={blocker} onChange={(e) => setBlocker(e.target.value)} placeholder="e.g. the morning fills up with calls…" /></label>
      <label className="field"><span>then I'll</span><input value={backup} onChange={(e) => setBackup(e.target.value)} placeholder="e.g. do 10 minutes of it after lunch…" /></label>
      <div className="row gap-s">
        <button className="btn small primary" onClick={() => onDone(run((s) => setTaskBackup(s, task.id, { blocker, backup })))}>Save backup</button>
        {(task.backup || task.blocker) && <button className="btn small ghost" onClick={() => onDone(run((s) => setTaskBackup(s, task.id, { blocker: '', backup: '' })))}>Remove</button>}
        <button className="btn small ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Split or re-scope a task onto `date`. */
function Fixer({ task, date, onDone }: { task: Task; date: string; onDone: (error: string | null) => void }) {
  const { run } = useStore();
  const [mode, setMode] = useState<'none' | 'rescope' | 'split'>('none');
  const [a, setA] = useState({ title: task.title, estMins: Math.min(task.estMins, 30) });
  const [b, setB] = useState({ title: '', estMins: 30 });

  if (mode === 'none') {
    return (
      <div className="row gap-s">
        <button className="btn small" onClick={() => setMode('rescope')}>Re-scope</button>
        <button className="btn small" onClick={() => setMode('split')}>Split</button>
        {task.carryCount >= 1 && date !== task.date && (
          <button className="btn small ghost" onClick={() => onDone(run((s) => dropTask(s, task.id)))}>Drop</button>
        )}
      </div>
    );
  }

  const row = (v: typeof a, setV: typeof setA, ph: string) => (
    <div className="row gap-s">
      <input className="grow" value={v.title} placeholder={ph} onChange={(e) => setV({ ...v, title: e.target.value })} />
      <input className="mins" type="number" inputMode="numeric" min={5} max={60} step={5} value={v.estMins} onChange={(e) => setV({ ...v, estMins: Number(e.target.value) })} aria-label="Minutes" />
    </div>
  );

  return (
    <div className="fixer">
      {row(a, setA, 'Smaller task, verb first')}
      {mode === 'split' && row(b, setB, 'Second part, verb first')}
      <div className="row gap-s">
        <button
          className="btn small primary"
          onClick={() => onDone(run((s) => (mode === 'split' ? splitTask(s, task.id, [a, b], date) : rescopeTask(s, task.id, a, date))))}
        >
          {mode === 'split' ? 'Split for today' : 'Save for today'}
        </button>
        <button className="btn small ghost" onClick={() => setMode('none')}>Cancel</button>
      </div>
    </div>
  );
}
