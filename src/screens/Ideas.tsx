import { useState } from 'react';
import type { ReactNode } from 'react';
import { addIdea, deleteIdea, linkIdeas, reorderIdeas, resetIdeaOrder, uid, unlinkIdeas, updateIdea, setIdeaDone } from '../domain/actions';
import { ideaLinks, rankIdeas, score, similarIdeas } from '../domain/rules';
import { GENERIC_PROMPTS, PROMPTS } from '../domain/seed';
import { IDEA_STATUSES } from '../domain/types';
import type { Idea, IdeaLink, IdeaStatus } from '../domain/types';
import { moved, Sortable } from '../sortable';
import { useStore } from '../store';
import { ErrorNote, Header, ProjectChips, ProjectTag, Segmented, Check } from '../ui';

export default function Ideas() {
  const [mode, setMode] = useState<'Capture' | 'Rank'>('Capture');
  return (
    <>
      <Header title="Ideas" right={<Segmented options={['Capture', 'Rank'] as const} value={mode} onChange={setMode} label="Mode" />} />
      {mode === 'Capture' ? <Capture /> : <Rank />}
    </>
  );
}

const LINK_TEXT: Record<IdeaLink, string> = { sister: 'Sister idea', after: 'Comes after it', before: 'Comes before it' };

function Capture() {
  const { state, run, set } = useStore();
  const [projectId, setProjectId] = useState<string | null>(state.projects[0]?.id ?? null);
  const [title, setTitle] = useState('');
  const [promptIdx, setPromptIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const project = state.projects.find((p) => p.id === projectId);
  const prompts = (project && PROMPTS[project.name.toLowerCase()]) || GENERIC_PROMPTS;
  const prompt = prompts[promptIdx % prompts.length];
  const recent = state.ideas.filter((i) => i.status === 'Inbox').slice(-8).reverse();
  const added = state.ideas.find((i) => i.id === justAdded);
  const [doneIdea, setDoneIdea] = useState<Idea | null>(null);
  const markDone = (i: Idea) => { set((s) => setIdeaDone(s, i.id, true)); setDoneIdea(i); };

  const submit = () => {
    if (!projectId) return setError('Pick a project.');
    const id = uid();
    const err = run((s) => addIdea(s, { title, projectId, id }, new Date().toISOString()));
    setError(err);
    if (!err) {
      setTitle('');
      setJustAdded(id);
    }
  };

  return (
    <>
      <section className="card">
        <ProjectChips projects={state.projects} value={projectId} onChange={(id) => { setProjectId(id); setPromptIdx(0); }} />
        <div className="prompt">
          <p>{prompt}</p>
          <button className="btn small ghost" onClick={() => setPromptIdx(promptIdx + 1)}>Next question</button>
        </div>
        <div className="row gap-s">
          <input
            className="grow"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="Type or dictate an idea…"
            aria-label="New idea"
            enterKeyHint="done"
          />
          <button className="btn primary" onClick={submit}>Add</button>
        </div>
        <ErrorNote text={error} />
      </section>

      {added && <AskConnect idea={added} onDone={() => setJustAdded(null)} />}
      <DoneUndo idea={doneIdea} onClear={() => setDoneIdea(null)} />

      <section className="card">
        <h2>Inbox</h2>
        {recent.length === 0 && <p className="muted">Nothing captured yet. No scoring here; that happens in Rank.</p>}
        {recent.map((i) =>
          openId === i.id ? (
            <div key={i.id} className="item column">
              <IdeaEditor idea={i} onClose={() => setOpenId(null)} />
            </div>
          ) : (
            <div key={i.id} className="item">
              <Check done={false} label={`Mark ${i.title} done`} onToggle={() => markDone(i)} />
              <button className="grow row-btn inbox-btn" onClick={() => setOpenId(i.id)} aria-label={`Edit ${i.title}`}>
                <span className="grow">{i.title}</span>
                <ProjectTag projectId={i.projectId} />
                <span className="muted small" aria-hidden="true">Edit</span>
              </button>
            </div>
          ),
        )}
      </section>
    </>
  );
}

/** Straight after capture: "is this connected to …?" for the closest matches. */
function AskConnect({ idea, onDone }: { idea: Idea; onDone: () => void }) {
  const { state, run } = useStore();
  const [error, setError] = useState<string | null>(null);
  const matches = similarIdeas(idea, state.ideas);
  if (!matches.length) return null;
  const link = (other: string, kind: IdeaLink) => setError(run((s) => linkIdeas(s, idea.id, other, kind)));

  return (
    <section className="card ask">
      <div className="row between">
        <h2>Connected to any of these?</h2>
        <button className="btn small ghost" onClick={onDone}>Not connected</button>
      </div>
      <p className="muted small">"{idea.title}" shares words with these ideas. Tell me how they relate.</p>
      {matches.map((m) => (
        <div key={m.id} className="item column">
          <div>
            <div>{m.title}</div>
            <div className="meta"><ProjectTag projectId={m.projectId} /> {m.status}</div>
          </div>
          <div className="row gap-s">
            {(['sister', 'after', 'before'] as const).map((k) => (
              <button key={k} className="btn small" onClick={() => link(m.id, k)}>{LINK_TEXT[k]}</button>
            ))}
          </div>
        </div>
      ))}
      <ErrorNote text={error} />
    </section>
  );
}

function Rank() {
  const { state, set } = useStore();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [status, setStatus] = useState<IdeaStatus | 'Open'>('Open');
  const [openId, setOpenId] = useState<string | null>(null);
  const [doneIdea, setDoneIdea] = useState<Idea | null>(null);

  const inView = (i: Idea) => (projectId ? i.projectId === projectId : true) && (status === 'Open' ? i.status !== 'Done' && i.status !== 'Parked' : i.status === status);
  const all = rankIdeas(state.ideas, state.projects);
  const ranked = all.filter(inView);
  const custom = state.ideas.some((i) => i.rankOrder != null);
  let n = 0;
  const ranks = new Map(ranked.map((i) => [i.id, score(i) == null ? null : ++n]));

  // Move within what you see, then save the full order so hidden ideas keep their places.
  const onMove = (from: number, to: number) => {
    const item = ranked[from];
    const seen = moved(ranked, from, to);
    const rest = all.filter((i) => i.id !== item.id);
    const prev = seen[to - 1];
    const next = seen[to + 1];
    const at = prev ? rest.findIndex((i) => i.id === prev.id) + 1 : next ? rest.findIndex((i) => i.id === next.id) : 0;
    rest.splice(at, 0, item);
    set((s) => reorderIdeas(s, rest.map((i) => i.id)));
  };

  return (
    <>
      <section className="card">
        <ProjectChips projects={state.projects} value={projectId} onChange={setProjectId} allowAll />
        <div className="chips">
          {(['Open', ...IDEA_STATUSES] as const).map((s) => (
            <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>{s}</button>
          ))}
        </div>
        <div className="row between">
          <span className="muted small">{custom ? 'Your order. New ideas slot in by score.' : 'Ranked by score. Drag the handle to reorder.'}</span>
          {custom && <button className="btn small ghost" onClick={() => set(resetIdeaOrder)}>Rank by score again</button>}
        </div>
      </section>
      <DoneUndo idea={doneIdea} onClear={() => setDoneIdea(null)} />
      {ranked.length === 0 && <p className="muted center">No ideas here.</p>}
      <Sortable
        items={ranked}
        keyOf={(i) => i.id}
        label={(i) => i.title}
        onMove={onMove}
        render={(i, handle) => (
          <IdeaRow
            idea={i}
            rank={ranks.get(i.id) ?? null}
            handle={handle}
            open={openId === i.id}
            onToggle={() => setOpenId(openId === i.id ? null : i.id)}
            onDone={(done) => { set((s) => setIdeaDone(s, i.id, done)); setDoneIdea(done ? i : null); }}
          />
        )}
      />
    </>
  );
}

const DIMS = [
  { key: 'impact', label: 'Impact' },
  { key: 'confidence', label: 'Confidence' },
  { key: 'ease', label: 'Ease' },
] as const;

function IdeaRow({ idea, rank, handle, open, onToggle, onDone }: { idea: Idea; rank: number | null; handle: ReactNode; open: boolean; onToggle: () => void; onDone: (done: boolean) => void }) {
  const { state, run } = useStore();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const sc = score(idea);
  const patch = (p: Partial<Idea>) => setError(run((s) => updateIdea(s, idea.id, p)));
  const { sisters, after, leadsTo } = ideaLinks(idea, state.ideas);
  const waiting = after && after.status !== 'Done';

  return (
    <section className={`card idea ${open ? 'open' : ''} ${idea.status === 'Done' ? 'is-done' : ''}`}>
      <div className="row gap-s idea-head">
        <Check done={idea.status === 'Done'} label={idea.status === 'Done' ? `Reopen ${idea.title}` : `Mark ${idea.title} done`} onToggle={() => onDone(idea.status !== 'Done')} />
        <span className="rank">{rank ?? '·'}</span>
        <button className="grow idea-title" aria-expanded={open} onClick={onToggle}>
          <div>{idea.title}</div>
          <div className="meta">
            <ProjectTag projectId={idea.projectId} />
            {sc == null && <span className="badge">Not scored</span>}
            {waiting && <span className="badge warn">After: {after.title}</span>}
            {sisters.length > 0 && <span className="badge">{sisters.length} sister{sisters.length === 1 ? '' : 's'}</span>}
            {leadsTo.length > 0 && <span className="badge">Leads to {leadsTo.length}</span>}
          </div>
        </button>
        <div className="score big" aria-label="Score">{sc ?? '·'}</div>
        {handle}
      </div>
      {open && !editing && (
        <>
          {DIMS.map((d) => (
            <div key={d.key} className="dim">
              <span>{d.label}</span>
              <div className="pips" role="radiogroup" aria-label={d.label}>
                {[1, 2, 3, 4, 5].map((v) => (
                  <button key={v} role="radio" aria-checked={idea[d.key] === v} className={`pip ${idea[d.key] != null && v <= (idea[d.key] as number) ? 'on' : ''}`} onClick={() => patch({ [d.key]: idea[d.key] === v ? null : v })}>
                    {v}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="row between">
            <select aria-label="Status" value={idea.status} onChange={(e) => patch({ status: e.target.value as IdeaStatus })}>
              {IDEA_STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
            <button className="btn small" onClick={() => setEditing(true)}>Edit idea</button>
          </div>
          {idea.notes && <p className="small notes">{idea.notes}</p>}
          <Connections idea={idea} />
        </>
      )}
      {open && editing && <IdeaEditor idea={idea} onClose={() => setEditing(false)} />}
      <ErrorNote text={error} />
    </section>
  );
}

/** Edit title, project and notes, or delete. */
function IdeaEditor({ idea, onClose }: { idea: Idea; onClose: () => void }) {
  const { state, run } = useStore();
  const [title, setTitle] = useState(idea.title);
  const [projectId, setProjectId] = useState<string | null>(idea.projectId);
  const [notes, setNotes] = useState(idea.notes);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const err = run((s) => updateIdea(s, idea.id, { title, projectId: projectId ?? '', notes }));
    setError(err);
    if (!err) onClose();
  };
  const remove = () => {
    if (!confirm(`Delete "${idea.title}"? This cannot be undone.`)) return;
    const err = run((s) => deleteIdea(s, idea.id));
    setError(err);
  };

  return (
    <div className="stack editor">
      <label className="field">
        <span>Idea</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      </label>
      <div className="field">
        <span>Project</span>
        <ProjectChips projects={state.projects} value={projectId} onChange={setProjectId} />
      </div>
      <label className="field">
        <span>Notes</span>
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="row between">
        <div className="row gap-s">
          <button className="btn small primary" onClick={save}>Save</button>
          <button className="btn small ghost" onClick={onClose}>Cancel</button>
        </div>
        <button className="btn small ghost danger-text" onClick={remove}>Delete</button>
      </div>
      <ErrorNote text={error} />
    </div>
  );
}

/** Sister ideas and the order ideas follow each other in, with suggestions. */
function Connections({ idea }: { idea: Idea }) {
  const { state, run, set } = useStore();
  const [adding, setAdding] = useState(false);
  const [other, setOther] = useState('');
  const [kind, setKind] = useState<IdeaLink>('sister');
  const [error, setError] = useState<string | null>(null);
  const { sisters, after, leadsTo } = ideaLinks(idea, state.ideas);
  const suggestions = similarIdeas(idea, state.ideas);
  const unlink = (id: string) => set((s) => unlinkIdeas(s, idea.id, id));
  const link = (id: string, k: IdeaLink) => {
    const err = run((s) => linkIdeas(s, idea.id, id, k));
    setError(err);
    if (!err) { setOther(''); setAdding(false); }
  };

  const chip = (i: Idea, prefix: string) => (
    <span key={i.id} className={`link-chip ${i.status === 'Done' ? 'is-done' : ''}`}>
      <span className="muted">{prefix} </span>
      {i.title}
      <button aria-label={`Disconnect ${i.title}`} onClick={() => unlink(i.id)}>×</button>
    </span>
  );

  const nothing = !sisters.length && !after && !leadsTo.length;
  return (
    <div className="stack connections">
      <h3 className="block-label">Connections</h3>
      {nothing && <p className="muted small">None yet.</p>}
      {after && <div className="links">{chip(after, 'Comes after')}</div>}
      {leadsTo.length > 0 && <div className="links">{leadsTo.map((i) => chip(i, 'Leads to'))}</div>}
      {sisters.length > 0 && <div className="links">{sisters.map((i) => chip(i, 'Sister'))}</div>}

      {suggestions.length > 0 && (
        <div className="stack">
          <p className="muted small">These look related. How do they connect?</p>
          {suggestions.map((m) => (
            <div key={m.id} className="suggest-row">
              <span className="grow small">{m.title}</span>
              <div className="row gap-s">
                {(['sister', 'after', 'before'] as const).map((k) => (
                  <button key={k} className="btn small" onClick={() => link(m.id, k)}>{LINK_TEXT[k]}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {!adding ? (
        <button className="btn small ghost" onClick={() => setAdding(true)}>Connect another idea</button>
      ) : (
        <div className="stack">
          <select aria-label="Idea to connect" value={other} onChange={(e) => setOther(e.target.value)}>
            <option value="">Pick an idea</option>
            {state.ideas.filter((i) => i.id !== idea.id).sort((a, b) => a.title.localeCompare(b.title)).map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}
          </select>
          <div className="row gap-s">
            <select aria-label="How they connect" value={kind} onChange={(e) => setKind(e.target.value as IdeaLink)}>
              {(['sister', 'after', 'before'] as const).map((k) => <option key={k} value={k}>{LINK_TEXT[k]}</option>)}
            </select>
            <button className="btn small primary" disabled={!other} onClick={() => link(other, kind)}>Connect</button>
            <button className="btn small ghost" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </div>
      )}
      <ErrorNote text={error} />
    </div>
  );
}

/** "Marked done" with an Undo, since a done idea leaves the list it was in. */
function DoneUndo({ idea, onClear }: { idea: Idea | null; onClear: () => void }) {
  const { set } = useStore();
  return (
    <div aria-live="polite">
      {idea && (
        <div className="undo">
          <span className="grow">Marked "{idea.title}" done</span>
          <button className="btn small" onClick={() => { set((s) => ({ ...s, ideas: s.ideas.map((i) => (i.id === idea.id ? { ...i, status: idea.status } : i)) })); onClear(); }}>Undo</button>
          <button className="btn small ghost" aria-label="Dismiss" onClick={onClear}>✕</button>
        </div>
      )}
    </div>
  );
}
