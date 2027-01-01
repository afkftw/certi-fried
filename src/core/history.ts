import { ATTACH, sha } from './markdown';

/** An earlier state of a note. `hash` covers title and text, so the same state is never kept twice. */
export interface Version { at: string; title: string; body: string; hash?: string }
export interface VersionRef { id: string; at: string; hash: string }

// Inside _attachments on purpose: Certi-Fried 0.5 and older leave everything in there alone.
export const HISTORY = `${ATTACH}/_history`;
export const KEEP = 50;
const QUIET = 10 * 60_000;

export const versionHash = async (v: Pick<Version, 'title' | 'body'>) => (await sha(v.title + '\0' + v.body)).slice(0, 12);
export const historyKey = async (id: string) => (/^[\w-]{1,64}$/.test(id) ? id : (await sha(id)).slice(0, 32));
export const historyFile = (key: string, v: { at: string; hash: string }) => `${key}~${v.at.replace(/[-:.]/g, '')}~${v.hash}.md`;
export function parseHistoryFile(name: string) {
  const m = /^([\w-]{1,64})~(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z~([0-9a-f]{12})\.md$/.exec(name);
  return m && { key: m[1], at: `${m[2]}-${m[3]}-${m[4]}T${m[5]}:${m[6]}:${m[7]}.${m[8]}Z`, hash: m[9] };
}
export const writeVersion = (v: Version) => `---\ntitle: ${JSON.stringify(v.title)}\nversion: ${v.at}\n---\n\n${v.body}\n`;
export function readVersion(at: string, text: string): Version {
  const m = /^---\ntitle: (".*")\nversion: .*\n---\n\n([\s\S]*?)\n?$/.exec(text.replace(/\r\n/g, '\n'));
  return m ? { at, title: JSON.parse(m[1]), body: m[2] } : { at, title: '', body: text };
}

/** At most one version every ten minutes, except when a lot of text is about to disappear. */
export function worthKeeping(old: { title: string; body: string }, next: string, last: Version | undefined, now = Date.now()) {
  if (!old.body.trim() || (last && last.body === old.body && last.title === old.title)) return false;
  return !last || now - +new Date(last.at) >= QUIET || (old.body.length >= 200 && next.length < old.body.length / 2);
}

export interface DiffLine { kind: 'same' | 'add' | 'del'; text: string }
/** Line by line, what has to happen to `a` to become `b`. Null when the texts are too large to compare. */
export function diff(a: string, b: string): DiffLine[] | null {
  const x = a.split('\n'), y = b.split('\n');
  let s = 0; while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0; while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const p = x.slice(s, x.length - e), q = y.slice(s, y.length - e);
  const w = q.length + 1;
  if ((p.length + 1) * w > 4_000_000) return null;
  const t = new Uint32Array((p.length + 1) * w);
  for (let i = p.length - 1; i >= 0; i--) for (let j = q.length - 1; j >= 0; j--) t[i * w + j] = p[i] === q[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const out: DiffLine[] = x.slice(0, s).map((text) => ({ kind: 'same', text }));
  let i = 0, j = 0;
  while (i < p.length || j < q.length) {
    if (i < p.length && j < q.length && p[i] === q[j]) { out.push({ kind: 'same', text: p[i] }); i++; j++; }
    else if (i < p.length && (j >= q.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) out.push({ kind: 'del', text: p[i++] });
    else out.push({ kind: 'add', text: q[j++] });
  }
  return [...out, ...x.slice(x.length - e).map((text) => ({ kind: 'same' as const, text }))];
}
