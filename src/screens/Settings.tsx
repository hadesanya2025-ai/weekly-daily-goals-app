import { useState } from 'react';
import { deleteProject, setCapacity, setProjectSide, uid } from '../domain/actions';
import { LOAD_WARN, capacityFor, formatMins } from '../domain/rules';
import { BLOCKS } from '../domain/types';
import type { Capacity, Side } from '../domain/types';
import { IMPORT_HEADERS, exportAll, importCSV } from '../domain/csv';
import type { ImportKind } from '../domain/csv';
import { seedState } from '../domain/seed';
import type { Project, Reminder, RoutineItem } from '../domain/types';
import { askPermission } from '../reminders';
import { useStore } from '../store';
import { ErrorNote, Header, Segmented } from '../ui';
import Account from './Account';

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export default function Settings() {
  return (
    <>
      <Header title="Settings" />
      <Account />
      <Projects />
      <TimeAvailable />
      <Routine />
      <Reminders />
      <Data />
    </>
  );
}

function Projects() {
  const { state, set, run } = useStore();
  const projects = [...state.projects].sort((a, b) => a.priority - b.priority);
  const total = projects.reduce((n, p) => n + (Number(p.targetShare) || 0), 0);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const patch = (id: string, p: Partial<Project>) => set((s) => ({ ...s, projects: s.projects.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const move = (idx: number, dir: -1 | 1) => {
    const other = projects[idx + dir];
    if (!other) return;
    const me = projects[idx];
    set((s) => ({ ...s, projects: s.projects.map((x) => (x.id === me.id ? { ...x, priority: other.priority } : x.id === other.id ? { ...x, priority: me.priority } : x)) }));
  };
  const add = () => {
    const used = new Set(projects.map((p) => p.colour));
    const colour = ['#6b4c9a', '#2f7d8c', '#9a4c6b', '#5c7a2f', '#8c5a2f'].find((c) => !used.has(c)) ?? '#5c5f66';
    set((s) => ({ ...s, projects: [...s.projects, { id: uid(), name: 'New project', colour, priority: s.projects.length + 1, targetShare: 0, side: 'work' }] }));
  };
  const sideShare = (side: Side) => projects.filter((p) => (p.side ?? 'work') === side).reduce((n, p) => n + (Number(p.targetShare) || 0), 0);

  return (
    <section className="card">
      <h2>Projects</h2>
      <p className="muted small">Order sets priority (ties in Rank). Target shares should add up to 100%. Each project feeds your work or life quest.</p>
      {projects.map((p, i) => (
        <div key={p.id} className="item column project-row">
          <div className="row gap-s">
            <input type="color" value={p.colour} onChange={(e) => patch(p.id, { colour: e.target.value })} aria-label={`${p.name} colour`} />
            <input className="grow" value={p.name} onChange={(e) => patch(p.id, { name: e.target.value })} aria-label="Project name" />
            <input className="mins" type="number" inputMode="numeric" value={p.targetShare} onChange={(e) => patch(p.id, { targetShare: Number(e.target.value) })} aria-label={`${p.name} target share %`} />
            <span className="muted">%</span>
          </div>
          <div className="row gap-s wrap">
            <Segmented options={['Work', 'Life'] as const} value={p.side === 'life' ? 'Life' : 'Work'} onChange={(v) => set((s) => setProjectSide(s, p.id, v === 'Life' ? 'life' : 'work'))} label={`${p.name} feeds`} />
            <span className="grow" />
            <button className="btn small ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${p.name} up`}>↑</button>
            <button className="btn small ghost" disabled={i === projects.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${p.name} down`}>↓</button>
            <button className="btn small ghost danger" disabled={projects.length <= 1} onClick={() => { setRemoving(removing === p.id ? null : p.id); setError(null); }} aria-expanded={removing === p.id}>Delete</button>
          </div>
          {removing === p.id && <RemoveProject id={p.id} onDone={(e) => { setError(e); if (!e) setRemoving(null); }} onCancel={() => setRemoving(null)} run={run} />}
        </div>
      ))}
      <ErrorNote text={error} />
      <p className={total === 100 ? 'muted small' : 'error'}>Total: {total}% (work {sideShare('work')}%, life {sideShare('life')}%)</p>
      <button className="btn small" onClick={add}>Add project</button>
    </section>
  );
}

function RemoveProject({ id, onDone, onCancel, run }: { id: string; onDone: (e: string | null) => void; onCancel: () => void; run: ReturnType<typeof useStore>['run'] }) {
  const { state } = useStore();
  const p = state.projects.find((x) => x.id === id)!;
  const others = [...state.projects].filter((x) => x.id !== id).sort((a, b) => a.priority - b.priority);
  const ideas = state.ideas.filter((i) => i.projectId === id).length;
  const tasks = state.tasks.filter((t) => t.projectId === id && !t.dropped).length;
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? '');
  const used = ideas + tasks > 0;
  return (
    <div className="confirm" role="group" aria-label={`Delete ${p.name}`}>
      {used ? (
        <label className="field">
          <span>{ideas} idea{ideas === 1 ? '' : 's'} and {tasks} task{tasks === 1 ? '' : 's'} use {p.name}. Move them to</span>
          <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      ) : (
        <p className="small">Nothing uses {p.name}, so it can go straight away.</p>
      )}
      <div className="row gap-s">
        <button className="btn small danger-solid" onClick={() => onDone(run((s) => deleteProject(s, id, used ? moveTo : null)))}>Delete {p.name}</button>
        <button className="btn small ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function TimeAvailable() {
  const { state, today, run } = useStore();
  const saved = capacityFor(state, today);
  const [draft, setDraft] = useState<Capacity>(saved);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const total = BLOCKS.reduce((n, b) => n + (Number(draft[b]) || 0), 0);
  const changed = BLOCKS.some((b) => draft[b] !== saved[b]);
  const save = () => {
    const e = run((s) => setCapacity(s, today, draft));
    setError(e);
    setSavedNote(!e);
  };

  return (
    <section className="card">
      <h2>Time you have each day</h2>
      <p className="muted small">Minutes free for planned tasks in each part of the day. Today and Plan day warn when more than {LOAD_WARN * 100}% is planned, leaving room for interruptions. Applies from this week on.</p>
      {BLOCKS.map((b) => (
        <div key={b} className="item">
          <label className="grow" htmlFor={`cap-${b}`}>{b}</label>
          <input id={`cap-${b}`} className="mins" type="number" inputMode="numeric" min={0} max={600} step={15} value={draft[b]} onChange={(e) => { setDraft({ ...draft, [b]: Number(e.target.value) }); setSavedNote(false); }} />
          <span className="muted">min</span>
        </div>
      ))}
      <p className="muted small">Total: {formatMins(total)} a day</p>
      <ErrorNote text={error} />
      <div className="row gap-s">
        <button className="btn small primary" disabled={!changed} onClick={save}>Save</button>
        {savedNote && !changed && <span className="muted small" role="status">Saved</span>}
      </div>
    </section>
  );
}

function Routine() {
  const { state, set } = useStore();
  const items = [...state.routineItems].sort((a, b) => a.order - b.order);
  const [label, setLabel] = useState('');
  const patch = (id: string, p: Partial<RoutineItem>) => set((s) => ({ ...s, routineItems: s.routineItems.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const move = (idx: number, dir: -1 | 1) => {
    const other = items[idx + dir];
    if (!other) return;
    const me = items[idx];
    set((s) => ({ ...s, routineItems: s.routineItems.map((x) => (x.id === me.id ? { ...x, order: other.order } : x.id === other.id ? { ...x, order: me.order } : x)) }));
  };
  const add = () => {
    if (!label.trim()) return;
    set((s) => ({ ...s, routineItems: [...s.routineItems, { id: uid(), label: label.trim(), order: Math.max(-1, ...s.routineItems.map((r) => r.order)) + 1, days: [0, 1, 2, 3, 4, 5, 6], active: true }] }));
    setLabel('');
  };

  return (
    <section className="card">
      <h2>Routine</h2>
      {items.map((r, i) => (
        <div key={r.id} className={`item column ${r.active ? '' : 'is-done'}`}>
          <div className="row gap-s">
            <input className="grow" value={r.label} onChange={(e) => patch(r.id, { label: e.target.value })} aria-label="Routine item" />
            <button className="btn small ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
            <button className="btn small ghost" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
          </div>
          <div className="row between">
            <div className="days" role="group" aria-label="Days">
              {DAY_LETTERS.map((d, wd) => (
                <button key={wd} aria-pressed={r.days.includes(wd)} className={`day ${r.days.includes(wd) ? 'on' : ''}`} onClick={() => patch(r.id, { days: r.days.includes(wd) ? r.days.filter((x) => x !== wd) : [...r.days, wd].sort() })}>{d}</button>
              ))}
            </div>
            <div className="row gap-s">
              <button className="btn small ghost" onClick={() => patch(r.id, { active: !r.active })}>{r.active ? 'Pause' : 'Resume'}</button>
              <button className="btn small ghost" onClick={() => confirm(`Delete "${r.label}"?`) && set((s) => ({ ...s, routineItems: s.routineItems.filter((x) => x.id !== r.id) }))}>Delete</button>
            </div>
          </div>
        </div>
      ))}
      <div className="row gap-s">
        <input className="grow" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="e.g. Stretch 10 minutes…" />
        <button className="btn" onClick={add}>Add</button>
      </div>
    </section>
  );
}

function Reminders() {
  const { state, set } = useStore();
  const [perm, setPerm] = useState<string>('Notification' in window ? Notification.permission : 'unsupported');
  const patch = (key: Reminder['key'], p: Partial<Reminder>) => set((s) => ({ ...s, reminders: s.reminders.map((r) => (r.key === key ? { ...r, ...p } : r)) }));

  return (
    <section className="card">
      <h2>Reminders</h2>
      {state.reminders.map((r) => (
        <div key={r.key} className="item">
          <input type="checkbox" checked={r.enabled} onChange={(e) => patch(r.key, { enabled: e.target.checked })} aria-label={`Enable ${r.label}`} />
          <span className="grow">{r.label}</span>
          <input type="time" value={r.time} onChange={(e) => patch(r.key, { time: e.target.value })} aria-label={`${r.label} time`} />
        </div>
      ))}
      {perm !== 'granted' && perm !== 'unsupported' && (
        <button className="btn wide" onClick={async () => setPerm(await askPermission())}>Allow notifications</button>
      )}
      <p className="muted small">
        With push reminders on (Account and sync), these arrive even when the app is closed, at these times in UK time. Without push they fire only while the app is open or in the background.
        {perm === 'denied' && ' Notifications are blocked in your browser settings.'}
      </p>
    </section>
  );
}

function Data() {
  const { state, replace } = useStore();
  const [kind, setKind] = useState<ImportKind>('ideas');
  const [msg, setMsg] = useState<string | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const replaceRoutine = kind === 'routine' && state.routineItems.length > 0 && confirm('Replace your current routine items with the imported ones? Choose Cancel to add them alongside.');
    const r = importCSV(state, kind, text, new Date().toISOString(), { replaceRoutine });
    replace(r.state);
    setMsg(`Imported ${r.count} ${kind}${r.skipped ? `, skipped ${r.skipped} rows (no title or date, or already imported)` : ''}.`);
  };

  const download = () => {
    for (const f of exportAll(state)) {
      const url = URL.createObjectURL(new Blob([f.csv], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  return (
    <section className="card">
      <h2>Data</h2>
      <div className="field">
        <span>Import a CSV tab from the sheet</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as ImportKind)}>
          <option value="ideas">Ideas</option>
          <option value="goals">This Week (goals)</option>
          <option value="tasks">Daily (tasks)</option>
          <option value="routine">Routine</option>
        </select>
        <p className="muted small">Expected columns: {IMPORT_HEADERS[kind]}. Import Ideas and goals before tasks so tasks can link to goals.</p>
        <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} />
      </div>
      {msg && <p className="ok">{msg}</p>}
      <div className="row gap-s">
        <button className="btn" onClick={download}>Export all as CSV</button>
        <button className="btn ghost" onClick={() => { if (confirm('Erase everything and start from the sample setup? Export first if you want a copy.')) replace(seedState()); }}>Reset</button>
      </div>
    </section>
  );
}
