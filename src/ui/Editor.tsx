import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor as Tiptap } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import Highlight from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Markdown } from '@tiptap/markdown';
import { Bold, CheckSquare, Code, Heading1, Heading2, Heading3, Highlighter, Italic, Link2, List, ListOrdered, Minus, Paperclip, Quote, Redo2, Strikethrough, Table, Undo2 } from 'lucide-react';
import { saveFile } from '../platform';
import { store } from '../core/store';
import { ask, toast } from './bits';

const urls = new Map<string, string>();
const mimeOf = (f: string) => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' })[f.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';
async function blobUrl(file: string) {
  const hit = urls.get(file);
  if (hit) return hit;
  const data = await store.attachment(file);
  if (!data) return null;
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mimeOf(file) }));
  urls.set(file, url);
  return url;
}

/** Shows images kept in the local attachment store; the document itself keeps the portable path. */
const Picture = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('img');
      const src: string = node.attrs.src ?? '';
      dom.alt = node.attrs.alt ?? '';
      if (node.attrs.title) dom.title = node.attrs.title;
      const file = src.startsWith('_attachments/') ? src.slice(13) : '';
      const show = async () => {
        const url = await blobUrl(file);
        dom.classList.toggle('missing', !url);
        if (url) dom.src = url;
      };
      const arrived = (e: Event) => { if ((e as CustomEvent).detail === file) void show(); };
      if (file) { void show(); addEventListener('tansu:attachment', arrived); } else dom.src = src;
      return { dom, destroy: () => removeEventListener('tansu:attachment', arrived) };
    };
  },
});

export const extensions = (placeholder = '') => [
  StarterKit.configure({ link: { openOnClick: false, autolink: true, protocols: ['note'], isAllowedUri: (url, ctx) => /^(note:|_attachments\/)/.test(url) || ctx.defaultValidate(url) } }),
  Picture.configure({ inline: true }),
  TaskList, TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { resizable: false } }),
  Highlight, Placeholder.configure({ placeholder }), Markdown,
];

interface Props { id: string; body: string; readOnly?: boolean; onChange: (md: string) => void; onOpenNote: (id: string) => void }

export function Editor({ id, body, readOnly, onChange, onOpenNote }: Props) {
  const saved = useRef(body);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const change = useRef(onChange); change.current = onChange;
  const editor = useEditor({
    extensions: extensions('Start writing, or drop a file here'),
    content: body, contentType: 'markdown', editable: !readOnly,
    editorProps: {
      attributes: { class: 'prose', 'aria-label': 'Note text' },
      handlePaste: (_v, e) => insertFiles(e.clipboardData?.files),
      handleDrop: (_v, e, _s, moved) => !moved && insertFiles(e.dataTransfer?.files),
      handleClick: (_v, _p, e) => {
        const a = (e.target as HTMLElement).closest('a');
        if (!a) return false;
        e.preventDefault();
        const href = a.getAttribute('href') ?? '';
        if (href.startsWith('note:')) onOpenNote(href.slice(5));
        else if (href.startsWith('_attachments/')) void openFile(href.slice(13), a.textContent || 'file');
        else if (/^(https?|mailto):/i.test(href)) window.open(href, '_blank', 'noopener');
        return true;
      },
    },
    onUpdate: () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 400); },
    onBlur: () => flush(),
  }, [id]);
  const ref = useRef<Tiptap | null>(null); ref.current = editor;

  function flush() {
    clearTimeout(timer.current); timer.current = undefined;
    const e = ref.current;
    if (!e || e.isDestroyed) return;
    const md = e.getMarkdown().trimEnd();
    if (md === saved.current) return;
    saved.current = md;
    change.current(md);
  }
  function insertFiles(files?: FileList | File[] | null) {
    if (!files?.length) return false;
    void (async () => {
      for (const f of files) {
        if (f.size > 100 * 1024 * 1024) { toast(`${f.name} is larger than 100 MB and was not attached.`); continue; }
        const file = await store.attach(f.name || 'image.png', new Uint8Array(await f.arrayBuffer()));
        const label = (f.name || 'image').replace(/[[\]]/g, '');
        ref.current?.chain().focus().insertContent(f.type.startsWith('image/')
          ? { type: 'image', attrs: { src: `_attachments/${file}`, alt: label } }
          : [{ type: 'text', text: label, marks: [{ type: 'link', attrs: { href: `_attachments/${file}` } }] }, { type: 'text', text: ' ' }]).run();
      }
    })();
    return true;
  }

  useEffect(() => {
    // Save before the window goes away or another note opens.
    const now = () => { if (timer.current) flush(); };
    addEventListener('pagehide', now); document.addEventListener('visibilitychange', now);
    return () => { removeEventListener('pagehide', now); document.removeEventListener('visibilitychange', now); };
  }, []);
  useEffect(() => {
    // A newer version arrived from sync, history or a task toggle.
    if (!editor || body === saved.current) return;
    clearTimeout(timer.current); timer.current = undefined;
    saved.current = body;
    editor.commands.setContent(body, { contentType: 'markdown', emitUpdate: false });
  }, [body, editor]);

  return <>
    {editor && !readOnly && <Toolbar editor={editor} attach={insertFiles} />}
    <EditorContent editor={editor} className="editor" onClick={(e) => { if (e.target === e.currentTarget) editor?.commands.focus('end'); }} />
  </>;
}

async function openFile(file: string, name: string) {
  const data = await store.attachment(file);
  if (!data) return toast('This attachment has not been downloaded yet. Sync and try again.');
  await saveFile(/\.\w+$/.test(name) ? name.replace(/[\\/:*?"<>|]/g, '-') : file, data, mimeOf(file));
}

function Toolbar({ editor, attach }: { editor: Tiptap; attach: (f: FileList | null) => boolean }) {
  const pick = useRef<HTMLInputElement>(null);
  const on = useEditorState({ editor, selector: ({ editor: e }) => ({
    bold: e.isActive('bold'), italic: e.isActive('italic'), strike: e.isActive('strike'), highlight: e.isActive('highlight'), code: e.isActive('code'),
    h1: e.isActive('heading', { level: 1 }), h2: e.isActive('heading', { level: 2 }), h3: e.isActive('heading', { level: 3 }),
    task: e.isActive('taskList'), ul: e.isActive('bulletList'), ol: e.isActive('orderedList'), quote: e.isActive('blockquote'), link: e.isActive('link'), table: e.isActive('table'),
    undo: e.can().undo(), redo: e.can().redo(),
  }) });
  const c = () => editor.chain().focus();
  const link = async () => {
    const href = await ask({ title: 'Link', text: 'Web address. Leave empty to remove the link.', value: editor.getAttributes('link').href ?? '', ok: 'Apply', allowEmpty: true });
    if (href === null) return;
    if (!href) { c().extendMarkRange('link').unsetLink().run(); return; }
    const url = /^[a-z][a-z0-9+.-]*:|^_attachments\//i.test(href) ? href : 'https://' + href;
    if (editor.state.selection.empty && !on.link) c().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href: url } }] }).run();
    else c().extendMarkRange('link').setLink({ href: url }).run();
  };
  const B = ({ label, icon: I, run, active, off }: { label: string; icon: typeof Bold; run: () => void; active?: boolean; off?: boolean }) => (
    <button type="button" className={`icon-btn ${active ? 'on' : ''}`} aria-label={label} title={label} aria-pressed={active} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={run}><I size={17} /></button>
  );
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <B label="Undo" icon={Undo2} off={!on.undo} run={() => c().undo().run()} />
      <B label="Redo" icon={Redo2} off={!on.redo} run={() => c().redo().run()} />
      <i />
      <B label="Checklist" icon={CheckSquare} active={on.task} run={() => c().toggleTaskList().run()} />
      <B label="Bold" icon={Bold} active={on.bold} run={() => c().toggleBold().run()} />
      <B label="Italic" icon={Italic} active={on.italic} run={() => c().toggleItalic().run()} />
      <B label="Strikethrough" icon={Strikethrough} active={on.strike} run={() => c().toggleStrike().run()} />
      <B label="Highlight" icon={Highlighter} active={on.highlight} run={() => c().toggleHighlight().run()} />
      <i />
      <B label="Large heading" icon={Heading1} active={on.h1} run={() => c().toggleHeading({ level: 1 }).run()} />
      <B label="Medium heading" icon={Heading2} active={on.h2} run={() => c().toggleHeading({ level: 2 }).run()} />
      <B label="Small heading" icon={Heading3} active={on.h3} run={() => c().toggleHeading({ level: 3 }).run()} />
      <i />
      <B label="Bulleted list" icon={List} active={on.ul} run={() => c().toggleBulletList().run()} />
      <B label="Numbered list" icon={ListOrdered} active={on.ol} run={() => c().toggleOrderedList().run()} />
      <B label="Quote" icon={Quote} active={on.quote} run={() => c().toggleBlockquote().run()} />
      <B label="Code" icon={Code} active={on.code} run={() => (editor.state.selection.empty ? c().toggleCodeBlock() : c().toggleCode()).run()} />
      <B label="Divider" icon={Minus} run={() => c().setHorizontalRule().run()} />
      <i />
      <B label="Link" icon={Link2} active={on.link} run={() => void link()} />
      <B label="Attach a file" icon={Paperclip} run={() => pick.current!.click()} />
      <B label="Insert table" icon={Table} off={on.table} run={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
      {on.table && <>
        <button type="button" className="mini" onClick={() => c().addRowAfter().run()}>Add row</button>
        <button type="button" className="mini" onClick={() => c().addColumnAfter().run()}>Add column</button>
        <button type="button" className="mini" onClick={() => c().deleteRow().run()}>Delete row</button>
        <button type="button" className="mini" onClick={() => c().deleteColumn().run()}>Delete column</button>
        <button type="button" className="mini" onClick={() => c().deleteTable().run()}>Delete table</button>
      </>}
      <input ref={pick} type="file" multiple hidden onChange={(e) => { attach([...e.target.files!] as unknown as FileList); e.target.value = ''; }} />
    </div>
  );
}
