import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, CalendarDays, CheckSquare, ChevronRight, Cloud, CloudAlert, CloudOff, FileText, Folder, FolderPlus, Hash, Home as HomeIcon, LayoutTemplate, Menu as MenuIcon, Pin, Plus, RefreshCw, Search, Settings as Gear, Star, Trash2, X } from 'lucide-react';
import { store, useStore, type Settings as Prefs } from '../core/store';
import { search } from '../core/search';
import { buildTree, inNotebook, leaf, parentOf, plainText, SCRATCH_ID, tasksOf, TEMPLATES, withAncestors, type Note, type TreeNode } from '../core/model';
import { ask, Asker, confirm, Dialog, Menu, toast, when } from './bits';
import { MoveDialog, NoteView } from './NoteView';
import { Home } from './Home';
import { Tasks } from './Tasks';
import { Calendar } from './Calendar';
import { Settings } from './Settings';
import { UpdateNotice } from './Update';
import { onClipper, onShared } from '../platform';

export interface Place { view: 'home' | 'notes' | 'tasks' | 'calendar' | 'trash' | 'settings'; notebook?: string; tag?: string; q?: string; note?: string; day?: string }
export type Go = (p: Partial<Place>) => void;

export const visible = (n: Note) => !n.trashed && n.id !== SCRATCH_ID;

export function App() {
  useStore();
  const [place, setPlace] = useState<Place>({ view: 'home' });
  const [drawer, setDrawer] = useState(false);
  const [full, setFull] = useState(false);
  const [templates, setTemplates] = useState(false);
  const placeRef = useRef(place); placeRef.current = place;

  const go: Go = (p) => {
    const cur = placeRef.current;
    // Opening a note keeps the list it came from; choosing a view starts fresh.
    const next: Place = p.view ? { view: p.view, notebook: p.notebook, tag: p.tag, q: p.q, note: p.note, day: p.day } : { ...cur, day: undefined, view: cur.view === 'trash' ? 'trash' : 'notes', ...p };
    if (JSON.stringify(next) !== JSON.stringify(cur)) history.pushState(next, '');
    setPlace(next); setDrawer(false);
  };
  const create = async (p: Partial<Note> = {}) => {
    const cur = placeRef.current;
    const inList = cur.view === 'notes';
    const n = await store.create({ notebook: (inList && cur.notebook) || '', tags: inList && cur.tag ? [cur.tag] : [], ...p });
    go(inList && !cur.q ? { note: n.id } : { view: 'notes', note: n.id });
  };

  useEffect(() => {
    history.replaceState(placeRef.current, '');
    const pop = (e: PopStateEvent) => { setPlace(e.state ?? { view: 'home' }); setDrawer(false); };
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open]')) return;
      const k = e.key.toLowerCase();
      if (k === 'n' && !e.shiftKey) { e.preventDefault(); void create(); }
      if (k === 'k' || (k === 'f' && e.shiftKey)) { e.preventDefault(); setDrawer(innerWidth < 800); setTimeout(() => document.querySelector<HTMLInputElement>('.search input')?.focus()); }
      if (k === 'd' && !e.shiftKey) { e.preventDefault(); void store.today().then((note) => go({ view: 'notes', note })); }
      if (k === 's') { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); void store.syncNow(); }
    };
    onClipper({ notebooks: () => store.notebooks, clip: async (c) => { await store.saveClip(c); toast(`Saved “${c.title}” from your browser.`); } });
    onShared(async (s, read) => {
      const { note, lost } = await store.saveShared(s, read);
      if (note) go({ view: 'notes', note: note.id });
      if (lost.length) toast(`Could not read ${lost.join(', ')}.`); else if (note) toast('Saved as a new note.');
    });
    addEventListener('popstate', pop); addEventListener('keydown', key);
    // Android's back button walks the same history, and leaves the app from Home.
    let off: (() => void) | undefined;
    void import('@capacitor/app').then(({ App: A }) => A.addListener('backButton', ({ canGoBack }) => { if (canGoBack && placeRef.current.view !== 'home') history.back(); else void A.minimizeApp(); })).then((h) => { off = () => void h.remove(); }).catch(() => {});
    return () => { removeEventListener('popstate', pop); removeEventListener('keydown', key); off?.(); };
  }, []);
  const { theme } = store.settings;
  useEffect(() => { document.documentElement.dataset.theme = theme === 'system' ? '' : theme; }, [theme]);

  const open = place.note ? store.notes.get(place.note) : undefined;
  const listing = place.view === 'notes' || place.view === 'trash';
  return (
    <div className={`app ${drawer ? 'drawer' : ''} ${listing && open ? 'has-note' : ''} ${full && listing && open ? 'full' : ''}`}>
      <Sidebar place={place} go={go} create={create} fromTemplate={() => { setDrawer(false); setTemplates(true); }} />
      <div className="scrim" onClick={() => setDrawer(false)} />
      <div className="main">
        <div className="mobile-bar"><button type="button" className="icon-btn" aria-label="Open menu" onClick={() => setDrawer(true)}><MenuIcon size={21} /></button><b>Certi-Fried</b><span className="grow" /><SyncButton go={go} small /></div>
        {place.view === 'home' && <Home go={go} create={create} />}
        {place.view === 'tasks' && <Tasks go={go} />}
        {place.view === 'calendar' && <Calendar day={place.day} go={go} />}
        {place.view === 'settings' && <Settings />}
        {listing && <div className="split">
          <NoteList place={place} go={go} create={create} />
          <section className="pane" aria-label="Note">
            {open ? <NoteView key={open.id} note={open} go={go} full={full} setFull={setFull} back={() => go({ note: undefined })} /> : <div className="empty"><FileText size={34} /><p>Choose a note, or start a new one.</p></div>}
          </section>
        </div>}
        {place.view !== 'settings' && <button type="button" className="fab" aria-label="New note" onClick={() => void create()}><Plus size={26} /></button>}
      </div>
      {templates && <Templates onClose={() => setTemplates(false)} create={create} />}
      <Asker />
    </div>
  );
}

function SyncButton({ go, small }: { go: Go; small?: boolean }) {
  const { status } = useStore();
  const Icon = { off: CloudOff, idle: Cloud, busy: RefreshCw, error: CloudAlert }[status.state];
  return (
    <button type="button" className={`sync ${status.state}`} title={status.message} aria-label={small ? status.message : undefined}
      onClick={() => (status.state === 'off' || status.certificate ? go({ view: 'settings' }) : void store.syncNow())}>
      <Icon size={17} />{!small && <span>{status.state === 'off' ? 'Set up sync' : status.message}{status.state === 'idle' && status.at && <small>{when(status.at)}</small>}</span>}
    </button>
  );
}

function Sidebar({ place, go, create, fromTemplate }: { place: Place; go: Go; create: (p?: Partial<Note>) => Promise<void>; fromTemplate: () => void }) {
  const { settings, notes, notebooks } = store;
  const [q, setQ] = useState(place.q ?? '');
  const [moving, setMoving] = useState<string | null>(null);
  useEffect(() => setQ(place.q ?? ''), [place.q]);
  const live = [...notes.values()].filter(visible);
  const tags = buildTree(live.flatMap((n) => n.tags));
  const count = (p: string) => live.filter((n) => inNotebook(n.notebook, p)).length;
  const tagCount = (p: string) => live.filter((n) => n.tags.some((t) => inNotebook(t, p))).length;
  const item = (label: string, Icon: typeof FileText, p: Place) => (
    <button type="button" className={`nav ${place.view === p.view && !place.notebook && !place.tag && !place.q ? 'on' : ''}`} onClick={() => go(p)}><Icon size={17} /><span>{label}</span></button>
  );
  const newNotebook = async (parent = '') => {
    const name = await ask({ title: parent ? `New notebook inside ${leaf(parent)}` : 'New notebook', value: '', ok: 'Create' });
    if (name) { const p = await store.addNotebook(parent ? `${parent}/${name}` : name); if (p) go({ view: 'notes', notebook: p }); }
  };
  const move = (from: string, to: string) => store.moveNotebook(from, to).then(() => { if (place.notebook === from) go({ view: 'notes', notebook: to }); }, (e) => toast(e.message));
  const notebookMenu = (p: string) => [
    { label: 'New note here', run: () => void create({ notebook: p, tags: [] }) },
    { label: 'New notebook inside…', run: () => void newNotebook(p) },
    { label: 'Rename…', run: async () => { const v = await ask({ title: 'Rename notebook', value: leaf(p), ok: 'Rename' }); if (v) void move(p, (parentOf(p) ? parentOf(p) + '/' : '') + v.replace(/\//g, '-')); } },
    { label: 'Move…', run: () => setMoving(p) },
    { label: settings.shortcuts.includes('nb:' + p) ? 'Remove shortcut' : 'Add shortcut', run: () => void store.toggleShortcut('nb:' + p) },
    { label: 'Delete…', danger: true, run: async () => { const c = count(p); if (await confirm(`Delete “${leaf(p)}”?`, c ? `${c} ${c === 1 ? 'note' : 'notes'} inside, including nested notebooks, will move to the trash.` : 'The notebook is empty.', 'Delete notebook')) { await store.deleteNotebook(p); if (place.notebook && inNotebook(place.notebook, p)) go({ view: 'notes' }); } } },
  ];
  const tagMenu = (t: string) => [
    { label: 'Rename…', run: async () => { const v = await ask({ title: 'Rename tag', value: t, ok: 'Rename' }); if (v && v !== t) { await store.renameTag(t, v); if (place.tag === t) go({ view: 'notes', tag: v }); } } },
    { label: settings.shortcuts.includes('tag:' + t) ? 'Remove shortcut' : 'Add shortcut', run: () => void store.toggleShortcut('tag:' + t) },
    { label: 'Remove from all notes…', danger: true, run: async () => { if (await confirm(`Remove the tag “${t}”?`, 'It is taken off every note, including tags nested in it. The notes stay.', 'Remove tag')) { await store.renameTag(t, null); if (place.tag) go({ view: 'notes' }); } } },
  ];
  const shortcuts = settings.shortcuts.flatMap((s) => {
    const [kind, key] = [s.slice(0, s.indexOf(':')), s.slice(s.indexOf(':') + 1)];
    if (kind === 'note') { const n = notes.get(key); return n && !n.trashed ? [{ s, label: n.title || 'Untitled', Icon: FileText, to: { view: 'notes', note: key } as Place }] : []; }
    if (kind === 'nb') return notebooks.includes(key) ? [{ s, label: leaf(key), Icon: Folder, to: { view: 'notes', notebook: key } as Place }] : [];
    return [{ s, label: key, Icon: Hash, to: { view: 'notes', tag: key } as Place }];
  });
  return (
    <nav className="sidebar" aria-label="Main">
      <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); go({ view: 'notes', q }); }}>
        <Search size={16} /><input type="search" aria-label="Search notes" placeholder="Search" title={'Try tag:work, notebook:ideas, intitle:plan, todo:open or "exact words"'} value={q}
          onChange={(e) => { setQ(e.target.value); if (innerWidth >= 800) go(e.target.value ? { view: 'notes', q: e.target.value } : { view: 'notes' }); }} />
      </form>
      <div className="new"><button type="button" className="btn primary" onClick={() => void create()}><Plus size={18} />New note</button>
        <button type="button" className="btn primary" aria-label="New from template" title="New from template" onClick={fromTemplate}><LayoutTemplate size={17} /></button></div>
      <div className="nav-scroll">
        {item('Home', HomeIcon, { view: 'home' })}
        {item('All notes', FileText, { view: 'notes' })}
        {item('Tasks', CheckSquare, { view: 'tasks' })}
        {item('Calendar', CalendarDays, { view: 'calendar' })}
        {!!shortcuts.length && <><h3><Star size={13} />Shortcuts</h3>
          {shortcuts.map(({ s, label, Icon, to }) => <button type="button" key={s} className="nav" onClick={() => go(to)}><Icon size={16} /><span>{label}</span></button>)}</>}
        <h3><Folder size={13} />Notebooks<span className="grow" /><button type="button" className="icon-btn" aria-label="New notebook" title="New notebook" onClick={() => void newNotebook()}><FolderPlus size={16} /></button></h3>
        <Tree id="nb" nodes={buildTree(notebooks)} on={place.view === 'notes' ? place.notebook : undefined} count={count} pick={(p) => go({ view: 'notes', notebook: p })} menu={notebookMenu}
          drop={(data, p) => { if (data.startsWith('note:')) void store.edit(data.slice(5), { notebook: p }); else if (data.startsWith('nb:') && parentOf(data.slice(3)) !== p && data.slice(3) !== p) void move(data.slice(3), `${p}/${leaf(data.slice(3))}`); }} />
        {!notebooks.length && <p className="hint">Notebooks can hold notes and other notebooks, as deep as you like.</p>}
        {!!tags.length && <><h3><Hash size={13} />Tags</h3><Tree id="tag" nodes={tags} on={place.view === 'notes' ? place.tag : undefined} count={tagCount} pick={(t) => go({ view: 'notes', tag: t })} menu={tagMenu} /></>}
        <div className="gap" />
        {item('Trash', Trash2, { view: 'trash' })}
        {item('Settings', Gear, { view: 'settings' })}
      </div>
      <UpdateNotice />
      <SyncButton go={go} />
      {moving && <MoveDialog title={`Move “${leaf(moving)}” into`} none="Top level" current={parentOf(moving)} exclude={(p) => inNotebook(p, moving)} onClose={() => setMoving(null)}
        onPick={(p) => { setMoving(null); void move(moving, (p ? p + '/' : '') + leaf(moving)); }} />}
    </nav>
  );
}

function Tree({ id, nodes, on, count, pick, menu, drop }: { id: string; nodes: TreeNode[]; on?: string; count: (p: string) => number; pick: (p: string) => void; menu: (p: string) => Parameters<typeof Menu>[0]['items']; drop?: (data: string, p: string) => void }) {
  const [shut, setShut] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('shut:' + id) ?? '[]'); } catch { return []; } });
  const [over, setOver] = useState('');
  const save = (l: string[]) => { setShut(l); localStorage.setItem('shut:' + id, JSON.stringify(l)); };
  useEffect(() => { if (on) { const up = withAncestors(parentOf(on)); if (shut.some((s) => up.includes(s))) save(shut.filter((s) => !up.includes(s))); } }, [on]);
  const row = (n: TreeNode, depth: number) => {
    const closed = shut.includes(n.path);
    return (
      <li key={n.path}>
        <div className={`nav tree-row ${on === n.path ? 'on' : ''} ${over === n.path ? 'over' : ''}`} style={{ paddingLeft: 8 + depth * 15 }} draggable={!!drop}
          onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.setData('text/tansu', 'nb:' + n.path); }}
          onDragOver={(e) => { if (drop && e.dataTransfer.types.includes('text/tansu')) { e.preventDefault(); setOver(n.path); } }} onDragLeave={() => setOver('')}
          onDrop={(e) => { e.preventDefault(); setOver(''); drop?.(e.dataTransfer.getData('text/tansu'), n.path); }}>
          <button type="button" className={`twist ${closed ? '' : 'open'}`} style={{ visibility: n.children.length ? 'visible' : 'hidden' }} aria-label={`${closed ? 'Expand' : 'Collapse'} ${n.name}`} aria-expanded={!closed} onClick={() => save(closed ? shut.filter((s) => s !== n.path) : [...shut, n.path])}><ChevronRight size={14} /></button>
          <button type="button" className="tree-name" aria-current={on === n.path || undefined} onClick={() => pick(n.path)}><span>{n.name}</span><small>{count(n.path) || ''}</small></button>
          <Menu label={`Actions for ${n.name}`} items={menu(n.path)} />
        </div>
        {!closed && !!n.children.length && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };
  return <ul className="tree">{nodes.map((n) => row(n, 0))}</ul>;
}

const SORTS: Record<Prefs['sort'], string> = { updated: 'Last edited', created: 'Date created', title: 'Title' };
function NoteList({ place, go, create }: { place: Place; go: Go; create: () => Promise<void> }) {
  const s = useStore();
  const rev = s.snapshot();
  const [limit, setLimit] = useState(150);
  const { sort } = s.settings;
  const trash = place.view === 'trash';
  useEffect(() => setLimit(150), [place.notebook, place.tag, place.q, place.view]);
  const list = useMemo(() => {
    let l = [...s.notes.values()].filter((n) => (trash ? n.trashed : visible(n)));
    if (place.notebook) l = l.filter((n) => inNotebook(n.notebook, place.notebook!));
    if (place.tag) l = l.filter((n) => n.tags.some((t) => inNotebook(t, place.tag!)));
    if (place.q) l = search(l, place.q);
    return l.sort((a, b) => (sort === 'title' ? (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { numeric: true }) : b[sort].localeCompare(a[sort])));
  }, [rev, sort, trash, place.notebook, place.tag, place.q]);
  const heading = trash ? 'Trash' : place.q ? 'Search results' : place.notebook ? leaf(place.notebook) : place.tag ? '#' + place.tag : 'All notes';
  return (
    <section className="list" aria-label="Notes">
      <header><div><h1>{heading}</h1><small>{list.length} {list.length === 1 ? 'note' : 'notes'}</small></div>
        {place.q && <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => go({ view: 'notes' })}><X size={17} /></button>}
        {trash && !!list.length && <button type="button" className="mini" onClick={async () => { if (await confirm('Empty the trash?', `${list.length} ${list.length === 1 ? 'note is' : 'notes are'} deleted forever, here, on your NAS and on your other devices. This cannot be undone.`, 'Empty trash')) { go({ view: 'trash' }); await store.purge(list.map((n) => n.id)); } }}>Empty trash</button>}
        <Menu label={`Sort: ${SORTS[sort]}`} icon={<ArrowDownUp size={17} />} items={(Object.keys(SORTS) as Prefs['sort'][]).map((k) => ({ label: (k === sort ? '✓ ' : '') + SORTS[k], run: () => void store.set({ sort: k }) }))} />
      </header>
      <div className="cards">
        {list.slice(0, limit).map((n) => <Card key={n.id} n={n} on={n.id === place.note} open={() => go({ note: n.id })} nb={n.notebook !== (place.notebook ?? '')} />)}
        {list.length > limit && <button type="button" className="btn" onClick={() => setLimit(limit + 300)}>Show more</button>}
        {!list.length && <div className="empty">{trash ? <p>The trash is empty.</p> : place.q ? <p>No notes match “{place.q}”.</p> : <><p>No notes here yet.</p><button type="button" className="btn primary" onClick={() => void create()}>New note</button></>}</div>}
      </div>
    </section>
  );
}

export function Card({ n, on, open, nb }: { n: Note; on?: boolean; open: () => void; nb?: boolean }) {
  const tasks = tasksOf(n.body);
  return (
    <button type="button" className={`card ${on ? 'on' : ''}`} aria-current={on || undefined} onClick={open} draggable onDragStart={(e) => e.dataTransfer.setData('text/tansu', 'note:' + n.id)}>
      <b>{n.pinned && <Pin size={13} />}{n.title || 'Untitled'}</b>
      <span className="snippet">{plainText(n.body.slice(0, 600)).slice(0, 180)}</span>
      <span className="meta"><span>{when(n.updated)}</span>{nb && n.notebook && <span>{n.notebook.replace(/\//g, ' › ')}</span>}{!!tasks.length && <span>{tasks.filter((t) => t.done).length}/{tasks.length} done</span>}{n.tags.slice(0, 3).map((t) => <span key={t} className="t">#{t}</span>)}</span>
    </button>
  );
}

const STARTERS = [
  { title: 'Meeting notes', body: '## Purpose\n\n\n## Notes\n\n- \n\n## Decisions\n\n- \n\n## Next steps\n\n- [ ] Who does what' },
  { title: 'Project plan', body: '## Goal\n\n\n## Done looks like\n\n- \n\n## Steps\n\n- [ ] First step\n- [ ] Second step\n\n## Open questions\n\n- ' },
  { title: 'Weekly review', body: '## Went well\n\n- \n\n## Got stuck\n\n- \n\n## Next week\n\n- [ ] Most important thing' },
  { title: 'Packing list', body: '## Documents\n\n- [ ] ID\n- [ ] Tickets\n\n## Clothes\n\n- [ ] \n\n## Electronics\n\n- [ ] Charger' },
];
function Templates({ onClose, create }: { onClose: () => void; create: (p?: Partial<Note>) => Promise<void> }) {
  const mine = [...store.notes.values()].filter((n) => visible(n) && inNotebook(n.notebook, TEMPLATES));
  const use = (t: { title: string; body: string; tags?: string[] }) => { onClose(); void create({ title: t.title, body: t.body, ...(t.tags?.length && { tags: t.tags }) }); };
  return (
    <Dialog title="New from template" onClose={onClose}>
      <div className="pick-list">
        {mine.map((n) => <button type="button" key={n.id} onClick={() => use(n)}>{n.title || 'Untitled'}</button>)}
        {STARTERS.map((t) => <button type="button" key={t.title} onClick={() => use(t)}>{t.title}</button>)}
      </div>
      <p className="muted">Any note in a notebook called “{TEMPLATES}” shows up here.</p>
      <div className="row end"><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </Dialog>
  );
}
