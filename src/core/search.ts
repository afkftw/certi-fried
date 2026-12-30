import { inNotebook, tasksOf, type Note } from './model';

/** Words are ANDed. Supports "quoted phrases", tag:, notebook:, intitle:, todo:open|done and a leading - to exclude. */
export function search(notes: Note[], query: string): Note[] {
  const terms = [...query.matchAll(/(-?)(?:(tag|notebook|intitle|todo):)?(?:"([^"]*)"|(\S+))/gi)]
    .map((m) => ({ not: !!m[1], op: m[2]?.toLowerCase(), v: (m[3] ?? m[4] ?? '').toLowerCase() }))
    .filter((t) => t.v);
  if (!terms.length) return notes;
  const hit = (n: Note, t: (typeof terms)[number]) => {
    switch (t.op) {
      case 'tag': return n.tags.some((g) => inNotebook(g.toLowerCase(), t.v));
      case 'notebook': return inNotebook(n.notebook.toLowerCase(), t.v) || n.notebook.toLowerCase().split('/').includes(t.v);
      case 'intitle': return n.title.toLowerCase().includes(t.v);
      case 'todo': return tasksOf(n.body).some((k) => (t.v === 'done' ? k.done : !k.done));
      default: return n.title.toLowerCase().includes(t.v) || n.body.toLowerCase().includes(t.v) || n.tags.some((g) => g.toLowerCase().includes(t.v));
    }
  };
  return notes.filter((n) => terms.every((t) => hit(n, t) !== t.not));
}
