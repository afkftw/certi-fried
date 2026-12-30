import { parse, stringify } from 'yaml';
import { type Note } from './model';

export const ATTACH = '_attachments';
export const TRASH = '_trash';
export const INBOX = '_inbox';
export const META = '_tansu.json';

const KNOWN = ['id', 'title', 'created', 'updated', 'tags', 'pinned', 'notebook', 'ifttt_sent'];

export async function sha(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** File name that is valid on Windows, SMB, ext4 and Android alike. */
export function safeName(title: string): string {
  let s = title.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
  s = [...s].slice(0, 80).join('').replace(/^[._]+/, '').replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s += '-note';
  return s || 'Untitled';
}
/** Cleans a user-typed notebook path the same way. */
export const safePath = (p: string) => p.split('/').map((s) => s.trim()).filter(Boolean).map(safeName).join('/');

export const dirOf = (n: Note) => (n.trashed ? TRASH : n.notebook);

const depth = (dir: string) => (dir ? dir.split('/').length : 0);

export function serialize(n: Note): string {
  const fm: Record<string, unknown> = { ...n.extra, id: n.id, title: n.title, created: n.created, updated: n.updated };
  if (n.tags.length) fm.tags = [...n.tags].sort();
  if (n.pinned) fm.pinned = true;
  if (n.trashed) fm.notebook = n.notebook;
  if (n.sent.length) fm.ifttt_sent = [...n.sent].sort();
  // Relative links, so images also work when the file is opened in another Markdown app.
  const up = '../'.repeat(depth(dirOf(n)));
  const body = n.body.replace(/(\]\(<?)_attachments\//g, `$1${up}${ATTACH}/`);
  return `---\n${stringify(fm, { lineWidth: 0 })}---\n\n${body.trimEnd()}\n`;
}

export interface Parsed { note: Note; hadId: boolean }

export async function parseFile(path: string, text: string, mtime: string): Promise<Parsed> {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let fm: Record<string, unknown> = {};
  let body = text;
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (m) {
    try {
      const v = parse(m[1]);
      if (v && typeof v === 'object' && !Array.isArray(v)) { fm = v as Record<string, unknown>; body = text.slice(m[0].length); }
    } catch { /* not frontmatter: leave it in the body */ }
  }
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.(md|markdown|txt)$/i, '');
  const trashed = dir === TRASH;
  const str = (v: unknown) => (v == null ? undefined : String(v));
  const date = (v: unknown) => { const d = new Date(v instanceof Date ? v : String(v ?? '')); return isNaN(+d) ? undefined : d.toISOString(); };
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',') : []).map((s) => s.trim().replace(/^#/, '')).filter(Boolean);
  // A file renamed outside the app takes its new file name as title.
  const t = str(fm.title);
  const title = t !== undefined && matchesName(base, t) ? t : base;
  const id = str(fm.id);
  const extra = Object.fromEntries(Object.entries(fm).filter(([k]) => !KNOWN.includes(k) || (k === 'notebook' && !trashed)));
  return {
    hadId: !!id,
    note: {
      id: id ?? (await sha(path + '\0' + text)).slice(0, 32),
      title,
      notebook: trashed ? safePath(str(fm.notebook) ?? '') : dir,
      body: body.replace(/^\n/, '').trimEnd().replace(/(\]\(<?)(?:\.\.\/)*_attachments\//g, `$1${ATTACH}/`),
      tags: [...new Set(list(fm.tags))],
      created: date(fm.created) ?? mtime,
      updated: date(fm.updated) ?? mtime,
      pinned: fm.pinned === true,
      trashed,
      sent: list(fm.ifttt_sent),
      extra,
    },
  };
}

/** True when `base` is the file name for `title`, allowing a " (2)" suffix. */
export function matchesName(base: string, title: string): boolean {
  const want = safeName(title).toLowerCase();
  const b = base.normalize('NFC').toLowerCase();
  return b === want || (b.startsWith(want) && /^ \(\d+\)$/.test(b.slice(want.length)));
}

export const attachmentRefs = (body: string) => [...body.matchAll(/_attachments\/([A-Za-z0-9._-]+)/g)].map((m) => m[1]);
