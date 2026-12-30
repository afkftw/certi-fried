export interface Note {
  id: string;
  title: string;
  /** Folder path such as "Work/Projects". Empty string means unfiled. */
  notebook: string;
  /** Markdown. Attachments are referenced as `_attachments/<file>`. */
  body: string;
  tags: string[];
  created: string;
  updated: string;
  pinned: boolean;
  trashed: boolean;
  /** One-shot IFTTT rules that already fired for this note; synced so other devices don't repeat them. */
  sent: string[];
  /** Frontmatter keys written by other apps. Kept untouched. */
  extra: Record<string, unknown>;
}

export interface BaseEntry { path: string; sig: string; hash: string }

export const SCRATCH_ID = 'scratch-pad';
export const TEMPLATES = 'Templates';

export const newId = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

export function makeNote(p: Partial<Note> = {}): Note {
  const t = now();
  return { id: newId(), title: '', notebook: '', body: '', tags: [], created: t, updated: t, pinned: false, trashed: false, sent: [], extra: {}, ...p };
}

export const inNotebook = (path: string, parent: string) => path === parent || path.startsWith(parent + '/');
export const leaf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** A path plus every ancestor: "a/b/c" -> ["a","a/b","a/b/c"] */
export function withAncestors(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

export interface TreeNode { path: string; name: string; children: TreeNode[] }
export function buildTree(paths: Iterable<string>): TreeNode[] {
  const all = [...new Set([...paths].flatMap(withAncestors))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const map = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];
  for (const path of all.sort((a, b) => a.split('/').length - b.split('/').length)) {
    const node = { path, name: leaf(path), children: [] };
    map.set(path, node);
    (map.get(parentOf(path))?.children ?? roots).push(node);
  }
  return roots;
}

export interface Task { index: number; text: string; done: boolean }
const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]\s+(.*)$/;
/** Visits lines outside fenced code blocks. */
function eachLine(body: string, fn: (line: string, i: number) => void) {
  let fence = '';
  body.split('\n').forEach((line, i) => {
    const m = /^\s*(`{3,}|~{3,})/.exec(line);
    if (m) { if (!fence) fence = m[1][0]; else if (m[1][0] === fence) fence = ''; return; }
    if (!fence) fn(line, i);
  });
}
export function tasksOf(body: string): Task[] {
  const out: Task[] = [];
  eachLine(body, (line, index) => {
    const m = TASK.exec(line);
    if (m && m[3].trim()) out.push({ index, text: m[3], done: m[2] !== ' ' });
  });
  return out;
}
export function toggleTask(body: string, index: number): string {
  const lines = body.split('\n');
  const m = TASK.exec(lines[index] ?? '');
  if (m) lines[index] = `${m[1]}[${m[2] === ' ' ? 'x' : ' '}] ${m[3]}`;
  return lines.join('\n');
}

export function plainText(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*(#{1,6}|>)\s+/gm, '')
    .replace(/^\s*(```|~~~).*$/gm, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/^[ \t]*\|?[ \t:|-]*-{3}[ \t:|-]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row: string) => row.split('|').map((c) => c.trim()).filter(Boolean).join(', '))
    .replace(/(\*\*|__|~~|==|`)/g, '')
    .replace(/(^|[\s(])([*_])(\S(?:.*?\S)?)\2(?=$|[\s).,;:!?])/gm, '$1$3')
    .replace(/\s+/g, ' ')
    .trim();
}
