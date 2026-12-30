import { useState } from 'react';
import type { ReactNode } from 'react';
import { LOAD_WARN, dayLoad, formatMins, loadLevel } from './domain/rules';
import type { Project } from './domain/types';
import { useStore } from './store';

export function ProjectTag({ projectId }: { projectId: string | null }) {
  const { state } = useStore();
  const p = state.projects.find((x) => x.id === projectId);
  if (!p) return null;
  return (
    <span className="tag" style={{ ['--c' as string]: p.colour }}>
      <i className="dot" />
      {p.name}
    </span>
  );
}

export function ProjectChips({ projects, value, onChange, allowAll }: { projects: Project[]; value: string | null; onChange: (id: string | null) => void; allowAll?: boolean }) {
  return (
    <div className="chips" role="radiogroup">
      {allowAll && (
        <button role="radio" aria-checked={value === null} className={`chip ${value === null ? 'on' : ''}`} onClick={() => onChange(null)}>All</button>
      )}
      {[...projects].sort((a, b) => a.priority - b.priority).map((p) => (
        <button key={p.id} role="radio" aria-checked={value === p.id} className={`chip ${value === p.id ? 'on' : ''}`} style={{ ['--c' as string]: p.colour }} onClick={() => onChange(p.id)}>
          <i className="dot" />
          {p.name}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: readonly T[]; value: T; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o} role="radio" aria-checked={o === value} className={o === value ? 'on' : ''} onClick={() => onChange(o)}>{o}</button>
      ))}
    </div>
  );
}

export function ErrorNote({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="error" role="alert">{text}</p>;
}

export function Header({ title, sub, right, eyebrow }: { title: string; sub?: ReactNode; right?: ReactNode; eyebrow?: string }) {
  return (
    <header className="head">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {right}
    </header>
  );
}

export function Check({ done, onToggle, label }: { done: boolean; onToggle: () => void; label: string }) {
  return (
    <button className={`check ${done ? 'done' : ''}`} role="checkbox" aria-checked={done} aria-label={label} onClick={onToggle}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
}

/** A labelled progress bar: "Routine ▬▬▬── 3/8". */
export function Progress({ label, done, total }: { label: string; done: number; total: number }) {
  const pct = total ? done / total : 0;
  return (
    <div className="progress-row">
      <span>{label}</span>
      <div className={`bar ${total && done >= total ? 'complete' : ''}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{ transform: `scaleX(${pct})` }} />
      </div>
      <b>{done}/{total}</b>
    </div>
  );
}

/** Planned time against the time you have on `date`, per part of the day, with the 75% line. */
export function CapacityBar({ date }: { date: string }) {
  const { state } = useStore();
  const load = dayLoad(state, date);
  const level = loadLevel(load.planned, load.cap);
  const overBlocks = load.blocks.filter((b) => loadLevel(b.planned, b.cap) === 'over').map((b) => b.block);
  const pct = load.cap ? Math.min(1, load.planned / load.cap) : load.planned ? 1 : 0;
  return (
    <div className={`capacity lvl-${level}`}>
      <div className="cap-head">
        <span>Time planned</span>
        <b>{formatMins(load.planned)} of {formatMins(load.cap)}</b>
      </div>
      <div className="cap-bar" role="img" aria-label={`${formatMins(load.planned)} planned of ${formatMins(load.cap)} available`}>
        <i style={{ transform: `scaleX(${pct})` }} />
        <span className="cap-line" style={{ left: `${LOAD_WARN * 100}%` }} aria-hidden="true" />
      </div>
      <ul className="cap-blocks">
        {load.blocks.map((b) => (
          <li key={b.block} className={`lvl-${loadLevel(b.planned, b.cap)}`}>
            <span>{b.block}</span> {formatMins(b.planned)}/{formatMins(b.cap)}
          </li>
        ))}
      </ul>
      {level === 'high' && <p className="cap-note">Over {LOAD_WARN * 100}% of your time is planned. Leave room for interruptions.</p>}
      {level === 'over' && <p className="cap-note">More is planned than you have time for. Move or carry something.</p>}
      {level !== 'over' && overBlocks.length > 0 && (
        <p className="cap-note">{overBlocks.join(' and ')} {overBlocks.length > 1 ? 'have' : 'has'} more planned than you have time for. Move something to another part of the day.</p>
      )}
    </div>
  );
}

const FLAGS = 'weekly-daily-goals:dismissed';

/** A per-device "done / dismissed" flag, e.g. for today's mind sweep or this month's fresh-start card. */
export function useFlag(key: string): [boolean, (on: boolean) => void] {
  const read = () => {
    try {
      return (JSON.parse(localStorage.getItem(FLAGS) ?? '[]') as string[]).includes(key);
    } catch {
      return false;
    }
  };
  const [, bump] = useState(0);
  const set = (on: boolean) => {
    let list: string[] = [];
    try { list = JSON.parse(localStorage.getItem(FLAGS) ?? '[]'); } catch { /* start fresh */ }
    list = list.filter((k) => k !== key);
    if (on) list.push(key);
    localStorage.setItem(FLAGS, JSON.stringify(list.slice(-60)));
    bump((n) => n + 1);
  };
  return [read(), set];
}
