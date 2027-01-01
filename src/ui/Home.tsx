import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, Folder, Plus } from 'lucide-react';
import { store, useStore, type WidgetId } from '../core/store';
import { buildTree, inNotebook, SCRATCH_ID, tasksOf, toggleTask, type Note } from '../core/model';
import { Card, visible, type Go } from './App';
import { Dialog } from './bits';

const NAMES: Record<WidgetId, string> = { recent: 'Recent notes', scratch: 'Scratch pad', tasks: 'Open tasks', pinned: 'Pinned', notebooks: 'Notebooks', tags: 'Tags' };

export function Home({ go, create }: { go: Go; create: (p?: Partial<Note>) => Promise<void> }) {
  const { settings, notes, notebooks } = useStore();
  const [edit, setEdit] = useState(false);
  const live = [...notes.values()].filter(visible).sort((a, b) => b.updated.localeCompare(a.updated));
  const h = new Date().getHours();
  const hello = (h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening') + (settings.name ? `, ${settings.name}` : '');
  const open = (n: Note) => go({ view: 'notes', note: n.id });

  const body: Record<WidgetId, () => React.ReactNode> = {
    recent: () => <div className="strip"><button type="button" className="card new-card" onClick={() => void create()}><Plus size={22} />New note</button>{live.slice(0, 8).map((n) => <Card key={n.id} n={n} nb open={() => open(n)} />)}</div>,
    scratch: () => <Scratch create={create} />,
    tasks: () => {
      const t = live.flatMap((n) => tasksOf(n.body).filter((x) => !x.done).map((x) => ({ n, x })));
      return t.length ? <><ul className="tasks">{t.slice(0, 7).map(({ n, x }) => <TaskRow key={n.id + x.index} n={n} index={x.index} text={x.text} done={false} open={() => open(n)} />)}</ul>{t.length > 7 && <button type="button" className="link" onClick={() => go({ view: 'tasks' })}>All {t.length} open tasks</button>}</> : <p className="muted">Checklist items from every note gather here.</p>;
    },
    pinned: () => { const p = live.filter((n) => n.pinned); return p.length ? <div className="stack">{p.map((n) => <Card key={n.id} n={n} nb open={() => open(n)} />)}</div> : <p className="muted">Pin a note to keep it within reach.</p>; },
    notebooks: () => { const t = buildTree(notebooks); return t.length ? <div className="chips">{t.map((n) => <button type="button" key={n.path} className="drawer-chip" onClick={() => go({ view: 'notes', notebook: n.path })}><Folder size={16} /><b>{n.name}</b><small>{live.filter((x) => inNotebook(x.notebook, n.path)).length}{n.children.length ? ` · ${n.children.length} inside` : ''}</small></button>)}</div> : <p className="muted">Create a notebook from the sidebar.</p>; },
    tags: () => { const t = [...new Set(live.flatMap((n) => n.tags))].sort(); return t.length ? <div className="chips">{t.slice(0, 40).map((x) => <button type="button" key={x} className="tag" onClick={() => go({ view: 'notes', tag: x })}><span>{x}</span></button>)}</div> : <p className="muted">Tags you add to notes appear here.</p>; },
  };
  const move = (i: number, by: number) => { const w = [...settings.widgets]; const [x] = w.splice(i, 1); w.splice(i + by, 0, x); void store.set({ widgets: w }); };
  return (
    <div className="home">
      <header><div><h1>{hello}</h1><p>{new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p></div><button type="button" className="btn" onClick={async () => go({ view: 'notes', note: await store.today() })}><CalendarDays size={17} />Today’s note</button><button type="button" className="btn" onClick={() => setEdit(true)}>Customize</button></header>
      <div className="grid">{settings.widgets.filter((w) => w.on).map((w) => <section key={w.id} className={`widget w-${w.id}`} aria-label={NAMES[w.id]}><h2>{NAMES[w.id]}</h2>{body[w.id]()}</section>)}</div>
      {edit && <Dialog title="Customize Home" onClose={() => setEdit(false)}>
        <ul className="sorter">{settings.widgets.map((w, i) => <li key={w.id}><label><input type="checkbox" checked={w.on} onChange={() => void store.set({ widgets: settings.widgets.map((x) => (x.id === w.id ? { ...x, on: !x.on } : x)) })} />{NAMES[w.id]}</label>
          <button type="button" className="icon-btn" aria-label={`Move ${NAMES[w.id]} up`} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
          <button type="button" className="icon-btn" aria-label={`Move ${NAMES[w.id]} down`} disabled={i === settings.widgets.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button></li>)}</ul>
        <div className="row end"><button type="button" className="btn primary" onClick={() => setEdit(false)}>Done</button></div>
      </Dialog>}
    </div>
  );
}

function Scratch({ create }: { create: (p?: Partial<Note>) => Promise<void> }) {
  const saved = store.notes.get(SCRATCH_ID)?.body ?? '';
  const [v, setV] = useState(saved);
  const last = useRef(saved);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(v); latest.current = v;
  const flush = () => { clearTimeout(timer.current); if (latest.current !== last.current) { last.current = latest.current; void store.setScratch(latest.current); } };
  useEffect(() => { if (saved !== last.current) { last.current = saved; setV(saved); } }, [saved]);
  useEffect(() => { addEventListener('pagehide', flush); return () => { removeEventListener('pagehide', flush); flush(); }; }, []);
  return <>
    <textarea aria-label="Scratch pad" placeholder="Jot something down. It syncs too." value={v} onBlur={flush} onChange={(e) => { setV(e.target.value); clearTimeout(timer.current); timer.current = setTimeout(flush, 500); }} />
    {v.trim() && <button type="button" className="link" onClick={async () => { const [first, ...rest] = v.trim().split('\n'); latest.current = ''; setV(''); flush(); await create({ title: first.slice(0, 80), body: first.length > 80 ? v.trim() : rest.join('\n').trim() }); }}>Turn into a note</button>}
  </>;
}

export function TaskRow({ n, index, text, done, open }: { n: Note; index: number; text: string; done: boolean; open: () => void }) {
  return <li><input type="checkbox" checked={done} aria-label={text} onChange={() => void store.edit(n.id, { body: toggleTask(n.body, index) })} /><button type="button" onClick={open}><span className={done ? 'done' : ''}>{text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~=]{2}|`/g, '')}</span><small>{n.title || 'Untitled'}</small></button></li>;
}
