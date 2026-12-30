import { marked } from 'marked';
import { inNotebook, plainText, SCRATCH_ID, TEMPLATES, type Note } from './model';
import type { Http } from './webdav';

export interface Rule {
  id: string;
  enabled: boolean;
  when: 'created' | 'updated' | 'tag';
  /** For when = "tag". */
  tag: string;
  /** Limit to a notebook and everything nested in it. Empty means all. */
  notebook: string;
  event: string;
  format: 'html' | 'markdown' | 'text';
}
export interface Pending { at: number; created: boolean }
export interface Outgoing { noteId: string; title: string; event: string; format: Rule['format']; tries: number; next: number }
export interface LogLine { at: string; title: string; event: string; ok: boolean; message: string }

/** Notes are sent once typing has stopped for this long, so half-written text doesn't go out. */
export const QUIET_MS = 60_000;
export const validEvent = (e: string) => /^[A-Za-z0-9_]+$/.test(e);

export const eligible = (n: Note | undefined): n is Note =>
  !!n && !n.trashed && n.id !== SCRATCH_ID && !inNotebook(n.notebook, TEMPLATES) && !!(n.title.trim() || n.body.trim());

/** Which rules fire for this note now. `mark` is recorded on the note for rules that fire once. */
export function matches(rules: Rule[], n: Note, p: Pending): { rule: Rule; mark?: string }[] {
  return rules.flatMap((rule) => {
    if (!rule.enabled || !validEvent(rule.event) || (rule.notebook && !inNotebook(n.notebook, rule.notebook))) return [];
    if (rule.when === 'updated') return p.created ? [] : [{ rule }];
    const mark = `${rule.when}:${rule.event}`;
    if (n.sent.includes(mark)) return [];
    if (rule.when === 'created') return p.created ? [{ rule, mark }] : [];
    const want = rule.tag.toLowerCase();
    return want && n.tags.some((t) => inNotebook(t.toLowerCase(), want)) ? [{ rule, mark }] : [];
  });
}

export function payload(n: Note, format: Rule['format']) {
  const body = n.body.replace(/!\[([^\]]*)\]\(<?_attachments\/[^)]*\)/g, (_, alt) => `[image${alt ? ': ' + alt : ''}]`)
    .replace(/\[([^\]]*)\]\(<?(?:_attachments\/|note:)[^)]*\)/g, '$1');
  const value2 = format === 'markdown' ? body : format === 'text' ? body.split('\n').map(plainText).join('\n').trim() : (marked.parse(body, { async: false }) as string).trim();
  return { value1: n.title || 'Untitled', value2, value3: [n.notebook, ...n.tags.map((t) => '#' + t)].filter(Boolean).join(' ') };
}

export async function send(http: Http, key: string, event: string, data: object): Promise<{ ok: boolean; retry: boolean; message: string }> {
  if (!key) return { ok: false, retry: true, message: 'No Webhooks key is set' };
  try {
    const r = await http({
      method: 'POST', url: `https://maker.ifttt.com/trigger/${encodeURIComponent(event)}/with/key/${encodeURIComponent(key)}`,
      headers: { 'Content-Type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(data)),
    });
    if (r.status >= 200 && r.status < 300) return { ok: true, retry: false, message: 'Accepted by IFTTT' };
    if (r.status === 401 || r.status === 403) return { ok: false, retry: false, message: 'IFTTT rejected the Webhooks key' };
    return { ok: false, retry: r.status === 429 || r.status >= 500, message: `IFTTT answered ${r.status}` };
  } catch (e) {
    return { ok: false, retry: true, message: (e as Error).message };
  }
}

/** Accepts the bare key or the whole address shown on IFTTT's Webhooks page. */
export const cleanKey = (s: string) => s.trim().replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? '';
