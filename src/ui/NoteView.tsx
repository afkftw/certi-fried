import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Folder, Maximize2, Minimize2, Pin, Star, X } from 'lucide-react';
import { store, useStore, type Version, type VersionItem } from '../core/store';
import { diff } from '../core/history';
import { attachmentRefs, serialize, safeName } from '../core/markdown';
import { buildTree, plainText, TEMPLATES, type Note } from '../core/model';
import { validEvent } from '../core/ifttt';
import { saveFile } from '../platform';
import { ask, confirm, Dialog, Menu, toast, when } from './bits';
import { Editor } from './Editor';
import type { Go } from './App';

export function NoteView({ note, go, back, full, setFull }: { note: Note; go: Go; back: () => void; full: boolean; setFull: (b: boolean) => void }) {
  useStore();
  const [source, setSource] = useState(false);
  const [dialog, setDialog] = useState<'' | 'move' | 'history' | 'info' | 'link'>('');
  const title = useRef<HTMLTextAreaElement>(null);
  const n = note;
  useEffect(() => { if (!n.title && !n.body && !n.trashed) title.current?.focus({ preventScroll: true }); setSource(false); }, [n.id]);
  useEffect(() => { const t = title.current; if (t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; } }, [n.title, n.id, full]);

  const starred = store.settings.shortcuts.includes('note:' + n.id);
  const sendTo = async () => {
    const rules = store.settings.rules;
    const event = await ask({ title: 'Send to IFTTT', text: 'Event name of the applet that should receive this note.', value: rules[0]?.event ?? 'certifried_note', ok: 'Send', suggestions: [...new Set(rules.map((r) => r.event))] });
    if (!event) return;
    if (!validEvent(event)) return toast('Event names can only use letters, numbers and underscores.');
    const r = await store.sendNow(n.id, event, rules.find((x) => x.event === event)?.format ?? 'html');
    toast(r ? (r.ok ? 'Sent to IFTTT.' : `Not sent: ${r.message}`) : 'Queued.');
  };
  const duplicate = async (p: Partial<Note>) => { const c = await store.create({ title: n.title, body: n.body, tags: n.tags, notebook: n.notebook, ...p }); go({ note: c.id }); };

  return (
    <article className="note">
      <header className="note-bar">
        <button type="button" className="icon-btn only-narrow" aria-label="Back" onClick={back}><ArrowLeft size={20} /></button>
        <button type="button" className="icon-btn only-wide" aria-label={full ? 'Show note list' : 'Expand note'} title={full ? 'Show note list' : 'Expand note'} onClick={() => setFull(!full)}>{full ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
        <button type="button" className="crumb" onClick={() => setDialog('move')} disabled={n.trashed} title="Move to another notebook">
          <Folder size={15} />{n.notebook ? n.notebook.split('/').map((s, i) => <span key={i}>{i > 0 && <ChevronRight size={13} />}{s}</span>) : <span>Unfiled</span>}
        </button>
        <span className="grow" />
        <span className="edited">{when(n.updated)}</span>
        {!n.trashed && <>
          <button type="button" className={`icon-btn ${n.pinned ? 'on' : ''}`} aria-pressed={n.pinned} aria-label="Pin to Home" title="Pin to Home" onClick={() => store.mark(n.id, { pinned: !n.pinned })}><Pin size={17} /></button>
          <button type="button" className={`icon-btn ${starred ? 'on' : ''}`} aria-pressed={starred} aria-label="Shortcut" title="Shortcut in sidebar" onClick={() => store.toggleShortcut('note:' + n.id)}><Star size={17} /></button>
        </>}
        <Menu label="Note actions" items={n.trashed ? [
          { label: 'Restore note', run: () => void store.restore(n.id) },
          { label: 'Delete forever', danger: true, run: async () => { if (await confirm('Delete this note forever?', 'It is also removed from your NAS and your other devices. This cannot be undone.', 'Delete forever')) { back(); await store.purge([n.id]); } } },
        ] : [
          { label: 'Move to notebook…', run: () => setDialog('move') },
          { label: 'Link to another note…', run: () => setDialog('link') },
          { label: source ? 'Show formatted text' : 'Edit as Markdown', run: () => setSource(!source) },
          { label: 'Version history…', run: () => setDialog('history') },
          { label: 'Note info…', run: () => setDialog('info') },
          { label: 'Send to IFTTT…', run: () => void sendTo() },
          { label: 'Duplicate', run: () => void duplicate({ title: `${n.title || 'Untitled'} (copy)` }) },
          { label: 'Save as template', run: () => void duplicate({ notebook: TEMPLATES }) },
          { label: 'Export as Markdown', run: () => void saveFile(safeName(n.title) + '.md', new TextEncoder().encode(serialize(n)), 'text/markdown') },
          { label: 'Move to trash', danger: true, run: () => { back(); void store.trash(n.id); toast('Moved to trash.'); } },
        ]} />
      </header>
      {n.trashed && <p className="banner">This note is in the trash. <button type="button" className="link" onClick={() => store.restore(n.id)}>Restore it</button> to edit.</p>}
      <div className="page">
        <textarea ref={title} className="title" rows={1} aria-label="Title" placeholder="Title" value={n.title} readOnly={n.trashed}
          onChange={(e) => void store.edit(n.id, { title: e.target.value.replace(/\n/g, ' ') })}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.querySelector<HTMLElement>('.note .prose, .note .source')?.focus(); } }} />
        <Tags note={n} go={go} />
        {source
          ? <textarea className="source" aria-label="Markdown" value={n.body} readOnly={n.trashed} spellCheck={false} onChange={(e) => void store.edit(n.id, { body: e.target.value })} />
          : <Editor key={n.id + n.trashed} id={n.id} body={n.body} readOnly={n.trashed} onChange={(body) => void store.edit(n.id, { body })}
              onOpenNote={(id) => (store.notes.has(id) ? go({ note: id }) : toast('That note no longer exists on this device.'))} />}
      </div>
      {dialog === 'move' && <MoveDialog current={n.notebook} onClose={() => setDialog('')} onPick={(nb) => { void store.edit(n.id, { notebook: nb }); setDialog(''); }} />}
      {dialog === 'history' && <History note={n} onClose={() => setDialog('')} />}
      {dialog === 'info' && <Info note={n} onClose={() => setDialog('')} />}
      {dialog === 'link' && <LinkDialog note={n} onClose={() => setDialog('')} />}
    </article>
  );
}

function Tags({ note: n, go }: { note: Note; go: Go }) {
  const [v, setV] = useState('');
  const all = [...new Set([...store.notes.values()].flatMap((x) => x.tags))].filter((t) => !n.tags.includes(t)).sort();
  const add = () => {
    const t = v.replace(/^#/, '').replace(/,/g, '').split('/').map((s) => s.trim()).filter(Boolean).join('/');
    if (t && !n.tags.includes(t)) void store.edit(n.id, { tags: [...n.tags, t] });
    setV('');
  };
  return (
    <div className="tags">
      {n.tags.map((t) => <span key={t} className="tag"><button type="button" onClick={() => go({ view: 'notes', tag: t })}>{t}</button>
        {!n.trashed && <button type="button" aria-label={`Remove tag ${t}`} onClick={() => store.edit(n.id, { tags: n.tags.filter((x) => x !== t) })}><X size={12} /></button>}</span>)}
      {!n.trashed && <input aria-label="Add tag" placeholder={n.tags.length ? 'Add tag' : 'Add a tag. Use a/b to nest'} value={v} list="all-tags" onChange={(e) => setV(e.target.value)} onBlur={add}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } if (e.key === 'Backspace' && !v && n.tags.length) void store.edit(n.id, { tags: n.tags.slice(0, -1) }); }} />}
      <datalist id="all-tags">{all.map((t) => <option key={t} value={t} />)}</datalist>
    </div>
  );
}

export function MoveDialog({ current, exclude, title = 'Move to notebook', none = 'Unfiled', onPick, onClose }: { current: string; exclude?: (p: string) => boolean; title?: string; none?: string; onPick: (p: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const flat: { path: string; depth: number; name: string }[] = [];
  const walk = (nodes: ReturnType<typeof buildTree>, depth: number) => nodes.forEach((x) => { flat.push({ path: x.path, depth, name: x.name }); walk(x.children, depth + 1); });
  walk(buildTree(store.notebooks), 0);
  const shown = flat.filter((f) => !exclude?.(f.path) && f.path.toLowerCase().includes(q.toLowerCase()));
  const exact = shown.some((f) => f.path.toLowerCase() === q.trim().toLowerCase());
  return (
    <Dialog title={title} onClose={onClose}>
      <input autoFocus aria-label="Find or create a notebook" placeholder="Find, or type a new one like Work/Ideas" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pick-list">
        {!q && <button type="button" className={current === '' ? 'on' : ''} onClick={() => onPick('')}>{none}</button>}
        {shown.map((f) => <button type="button" key={f.path} className={f.path === current ? 'on' : ''} style={{ paddingLeft: 12 + (q ? 0 : f.depth * 18) }} onClick={() => onPick(f.path)}>{q ? f.path : f.name}</button>)}
        {q.trim() && !exact && <button type="button" onClick={async () => onPick(await store.addNotebook(q))}>Create “{q.trim()}”</button>}
      </div>
      <div className="row end"><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </Dialog>
  );
}

function LinkDialog({ note, onClose }: { note: Note; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = [...store.notes.values()].filter((n) => n.id !== note.id && !n.trashed && n.title.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 30);
  return (
    <Dialog title="Link to another note" onClose={onClose}>
      <input autoFocus aria-label="Find a note" placeholder="Find a note by title" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pick-list">
        {list.map((n) => <button type="button" key={n.id} onClick={() => { void store.edit(note.id, { body: `${note.body.trimEnd()}\n\n[${(n.title || 'Untitled').replace(/[[\]]/g, '')}](note:${n.id})`.trim() }); onClose(); }}>{n.title || 'Untitled'}</button>)}
        {!list.length && <p className="muted">No other note matches.</p>}
      </div>
      <p className="muted">The link is added at the end of this note.</p>
      <div className="row end"><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </Dialog>
  );
}

function History({ note, onClose }: { note: Note; onClose: () => void }) {
  const [list, setList] = useState<VersionItem[] | null>(null);
  const [pick, setPick] = useState(0);
  const [v, setV] = useState<Version | null>(null);
  const [problem, setProblem] = useState('');
  const [changes, setChanges] = useState(true);
  useEffect(() => { void store.versions(note.id).then(setList); }, [note.id]);
  const item = list?.[pick];
  useEffect(() => {
    let live = true;
    setV(null); setProblem('');
    if (item) store.version(note.id, item).then((x) => { if (live) setV(x); }, (e) => { if (live) setProblem((e as Error).message); });
    return () => { live = false; };
  }, [item]);
  const lines = v && changes ? diff(v.body, note.body) : null;
  return (
    <Dialog title="Version history" wide onClose={onClose}>
      {!list ? null : !list.length ? <p className="muted">No earlier versions yet. Certi-Fried keeps one at most every ten minutes while you edit, and before a lot of text is removed.</p> : <div className="history">
        <div className="pick-list">{list.map((x, k) => <button type="button" key={x.at + x.hash} className={k === pick ? 'on' : ''} aria-current={k === pick || undefined} onClick={() => setPick(k)}>{new Date(x.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{!x.here && <small>From another device</small>}</button>)}</div>
        <div>
          <div className="seg"><button type="button" aria-pressed={changes} onClick={() => setChanges(true)}>Changes since</button><button type="button" aria-pressed={!changes} onClick={() => setChanges(false)}>Full text</button></div>
          {problem ? <p className="warn">{problem}</p> : !v ? <p className="muted">Loading…</p> : lines
            ? <div className="diff" role="group" aria-label="Changes">{v.title !== note.title && <><del>{v.title || 'Untitled'}</del><ins>{note.title || 'Untitled'}</ins></>}
              {lines.every((l) => l.kind === 'same') && v.title === note.title && <p className="muted">Same as the note now.</p>}
              {lines.map((l, k) => (l.kind === 'del' ? <del key={k}>{l.text || ' '}</del> : l.kind === 'add' ? <ins key={k}>{l.text || ' '}</ins> : <span key={k}>{l.text || ' '}</span>))}</div>
            : <pre>{v.title}{'\n\n'}{v.body}</pre>}
          {lines && <p className="muted">Crossed out: only in the older version. Highlighted: added since.</p>}
        </div>
      </div>}
      <div className="row end"><button type="button" className="btn" onClick={onClose}>Close</button>
        {v && !note.trashed && <button type="button" className="btn primary" onClick={async () => { await store.restoreVersion(note.id, v); toast('Restored. What you had before is in the version history.'); onClose(); }}>Restore this version</button>}</div>
    </Dialog>
  );
}

function Info({ note: n, onClose }: { note: Note; onClose: () => void }) {
  const text = plainText(n.body);
  const f = (d: string) => new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Dialog title="Note info" onClose={onClose}>
      <dl className="info"><dt>Created</dt><dd>{f(n.created)}</dd><dt>Edited</dt><dd>{f(n.updated)}</dd><dt>Notebook</dt><dd>{n.notebook || 'Unfiled'}</dd>
        <dt>Words</dt><dd>{text ? text.split(' ').length : 0}</dd><dt>Characters</dt><dd>{text.length}</dd><dt>Attachments</dt><dd>{new Set(attachmentRefs(n.body)).size}</dd></dl>
      <div className="row end"><button type="button" className="btn" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}
