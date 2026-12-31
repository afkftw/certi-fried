import { useSyncExternalStore } from 'react';
import { CertificateError, currentFolder, FolderRemote, getSecret, http, kind, type Certificate } from '../platform';
import { db } from './db';
import { eligible, matches, payload, QUIET_MS, send, type LogLine, type Outgoing, type Pending, type Rule } from './ifttt';
import { inNotebook, leaf, makeNote, newId, now, SCRATCH_ID, type Note } from './model';
import { safePath } from './markdown';
import type { Remote } from './remote';
import { emptyState, sync, type Local, type SyncResult, type SyncState } from './sync';
import { WebDav } from './webdav';

export type WidgetId = 'recent' | 'scratch' | 'tasks' | 'pinned' | 'notebooks' | 'tags';
export interface Settings {
  device: string;
  theme: 'system' | 'light' | 'dark';
  name: string;
  sync: { mode: 'off' | 'webdav' | 'folder'; url: string; user: string; minutes: number };
  rules: Rule[];
  widgets: { id: WidgetId; on: boolean }[];
  sort: 'updated' | 'created' | 'title';
  shortcuts: string[];
}
const DEFAULTS: Settings = {
  device: { desktop: 'computer', android: 'phone', web: 'browser' }[kind], theme: 'system', name: '',
  sync: { mode: 'off', url: '', user: '', minutes: 5 }, rules: [], sort: 'updated', shortcuts: [],
  widgets: (['recent', 'scratch', 'tasks', 'pinned', 'notebooks', 'tags'] as const).map((id) => ({ id, on: true })),
};
export interface Version { at: string; title: string; body: string }
export interface SyncStatus { state: 'off' | 'idle' | 'busy' | 'error'; message: string; at?: string; certificate?: Certificate }

class Store {
  notes = new Map<string, Note>();
  notebooks: string[] = [];
  settings: Settings = DEFAULTS;
  status: SyncStatus = { state: 'off', message: 'Sync is not set up' };
  iftttLog: LogLine[] = [];
  outbox: Outgoing[] = [];
  private pending: Record<string, Pending> = {};
  private rev = 0;
  private subs = new Set<() => void>();
  private syncTimer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private sending = false;

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  snapshot = () => this.rev;
  private changed() { this.rev++; this.subs.forEach((f) => f()); }

  async load() {
    for (const n of await db.all<Note>('notes')) this.notes.set(n.id, n);
    this.notebooks = (await db.get<string[]>('kv', 'notebooks')) ?? [];
    this.settings = { ...DEFAULTS, ...(await db.get<Settings>('kv', 'settings')) };
    this.pending = (await db.get<typeof this.pending>('kv', 'iftttPending')) ?? {};
    this.outbox = (await db.get<Outgoing[]>('kv', 'iftttOutbox')) ?? [];
    this.iftttLog = (await db.get<LogLine[]>('kv', 'iftttLog')) ?? [];
    this.resetStatus();
    this.changed();
    navigator.storage?.persist?.().catch(() => {});
    setInterval(() => void this.runIfttt(), 15_000);
    setInterval(() => {
      const last = this.status.at ? +new Date(this.status.at) : 0;
      if (Date.now() - last >= this.settings.sync.minutes * 60_000) void this.syncNow();
    }, 30_000);
    addEventListener('focus', () => this.syncSoon(500));
    addEventListener('online', () => this.syncSoon(500));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.syncSoon(500); });
    void this.syncNow();
  }

  // --- notes -------------------------------------------------------------
  private async write(n: Note) { this.notes.set(n.id, n); this.changed(); await db.put('notes', n.id, n); }

  async create(p: Partial<Note> = {}) {
    const n = makeNote(p);
    await this.write(n);
    if (n.notebook) await this.addNotebook(n.notebook);
    this.touched(n.id, true);
    return n;
  }
  async edit(id: string, patch: Partial<Note>) {
    const old = this.notes.get(id);
    if (!old || Object.entries(patch).every(([k, v]) => JSON.stringify(old[k as keyof Note]) === JSON.stringify(v))) return;
    if (patch.body !== undefined && patch.body !== old.body) await this.keepVersion(old);
    const current = this.notes.get(id);
    if (!current) return;
    await this.write({ ...current, ...patch, updated: now() });
    if (patch.notebook) await this.addNotebook(patch.notebook);
    this.touched(id, false);
  }
  /** Flags, not content: does not bump the date or trigger IFTTT. */
  async mark(id: string, patch: Partial<Pick<Note, 'pinned' | 'sent'>>) {
    const n = this.notes.get(id);
    if (n) { await this.write({ ...n, ...patch }); this.syncSoon(); }
  }
  trash(id: string) { return this.edit(id, { trashed: true, pinned: false }); }
  restore(id: string) { return this.edit(id, { trashed: false }); }
  async purge(ids: string[]) {
    for (const id of ids) { this.notes.delete(id); delete this.pending[id]; await db.del('notes', id); await db.del('versions', id); }
    this.changed();
    this.syncSoon();
  }
  private touched(id: string, created: boolean) {
    this.pending[id] = { at: Date.now(), created: created || !!this.pending[id]?.created };
    void db.put('kv', 'iftttPending', this.pending);
    this.syncSoon();
  }

  // --- history -----------------------------------------------------------
  private async keepVersion(n: Note) {
    if (!n.body.trim()) return;
    const list = (await db.get<Version[]>('versions', n.id)) ?? [];
    const last = list.at(-1);
    if (last && Date.now() - +new Date(last.at) < 10 * 60_000) return;
    list.push({ at: now(), title: n.title, body: n.body });
    await db.put('versions', n.id, list.slice(-50));
  }
  versions(id: string) { return db.get<Version[]>('versions', id).then((v) => (v ?? []).reverse()); }

  // --- notebooks and tags ------------------------------------------------
  private async saveNotebooks(list: string[]) { this.notebooks = [...new Set(list)].sort(); this.changed(); await db.put('kv', 'notebooks', this.notebooks); }
  async addNotebook(path: string) {
    const p = safePath(path);
    if (p && !this.notebooks.includes(p)) { await this.saveNotebooks([...this.notebooks, p]); this.syncSoon(); }
    return p;
  }
  /** Renames or moves a notebook with everything nested in it. */
  async moveNotebook(from: string, to: string) {
    to = safePath(to);
    if (!to || to === from) return;
    if (inNotebook(to, from)) throw new Error('A notebook cannot be moved into itself.');
    if (this.notebooks.some((n) => n.toLowerCase() === to.toLowerCase() && n !== from)) throw new Error(`There is already a notebook called "${leaf(to)}" there.`);
    const swap = (p: string) => (inNotebook(p, from) ? to + p.slice(from.length) : p);
    for (const n of [...this.notes.values()]) if (inNotebook(n.notebook, from)) await this.edit(n.id, { notebook: swap(n.notebook) });
    await this.saveNotebooks([...this.notebooks.map(swap), to]);
    await this.set({ shortcuts: this.settings.shortcuts.map((s) => (s.startsWith('nb:') ? 'nb:' + swap(s.slice(3)) : s)), rules: this.settings.rules.map((r) => ({ ...r, notebook: swap(r.notebook) })) });
    this.syncSoon();
  }
  /** Notes inside go to the trash, not away. */
  async deleteNotebook(path: string) {
    for (const n of [...this.notes.values()]) if (inNotebook(n.notebook, path) && !n.trashed) await this.trash(n.id);
    await this.saveNotebooks(this.notebooks.filter((n) => !inNotebook(n, path)));
    this.syncSoon();
  }
  async renameTag(from: string, to: string | null) {
    for (const n of [...this.notes.values()]) if (n.tags.some((t) => inNotebook(t, from))) {
      await this.edit(n.id, { tags: [...new Set(n.tags.flatMap((t) => (!inNotebook(t, from) ? [t] : to ? [to + t.slice(from.length)] : [])))] });
    }
  }

  // --- scratch pad -------------------------------------------------------
  async setScratch(body: string) {
    if (this.notes.has(SCRATCH_ID)) await this.edit(SCRATCH_ID, { body });
    else if (body) await this.create({ id: SCRATCH_ID, title: 'Scratch pad', body });
  }

  // --- attachments -------------------------------------------------------
  async attach(name: string, data: Uint8Array) {
    const ext = /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1].toLowerCase() ?? 'bin';
    const file = `${newId()}.${ext}`;
    await db.put('attachments', file, data);
    return file;
  }
  attachment(name: string) { return db.get<Uint8Array>('attachments', name); }

  // --- settings ----------------------------------------------------------
  async set(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    this.changed();
    await db.put('kv', 'settings', this.settings);
  }
  toggleShortcut(key: string) {
    const s = this.settings.shortcuts;
    return this.set({ shortcuts: s.includes(key) ? s.filter((k) => k !== key) : [...s, key] });
  }

  // --- sync --------------------------------------------------------------
  resetStatus() {
    this.status = this.settings.sync.mode === 'off' ? { state: 'off', message: 'Sync is not set up' } : { state: 'idle', message: 'Waiting to sync' };
    this.changed();
  }
  syncSoon(ms = 4000) {
    if (this.settings.sync.mode === 'off') return;
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.syncNow(), ms);
  }
  private async remote(): Promise<Remote> {
    const s = this.settings.sync;
    if (s.mode === 'webdav') {
      if (!s.url) throw new Error('Enter the WebDAV address of your NAS in Settings.');
      return new WebDav(http, s.url, s.user, await getSecret('webdav'));
    }
    if (kind !== 'desktop' || !(await currentFolder())) throw new Error('Choose the notes folder in Settings.');
    return new FolderRemote();
  }
  private local: Local = {
    notes: () => [...this.notes.values()],
    get: (id) => this.notes.get(id),
    put: async (n) => { const old = this.notes.get(n.id); if (old && old.body !== n.body) await this.keepVersion(old); await this.write(n); },
    drop: async (id) => { this.notes.delete(id); this.changed(); await db.del('notes', id); },
    notebooks: () => this.notebooks,
    setNotebooks: (l) => this.saveNotebooks(l),
    attachments: () => db.keys('attachments'),
    readAttachment: (n) => db.get('attachments', n),
    writeAttachment: async (n, d) => { await db.put('attachments', n, d); dispatchEvent(new CustomEvent('tansu:attachment', { detail: n })); },
    loadState: async () => (await db.get<SyncState>('kv', 'sync')) ?? emptyState(),
    saveState: async (s) => { await db.put('kv', 'sync', s); },
  };
  forgetSync() { return db.put('kv', 'sync', emptyState()); }

  syncNow(): Promise<void> {
    if (this.settings.sync.mode === 'off') return Promise.resolve();
    return (this.running ??= this.doSync().finally(() => { this.running = undefined; }));
  }
  private async doSync() {
    this.status = { ...this.status, state: 'busy', message: 'Syncing…', certificate: undefined };
    this.changed();
    try {
      const r = await sync(this.local, await this.remote(), this.settings.device);
      this.status = { state: 'idle', message: describe(r), at: now() };
    } catch (e) {
      this.status = { state: 'error', message: (e as Error).message, at: now(), ...(e instanceof CertificateError && { certificate: e.certificate }) };
    }
    this.changed();
  }

  // --- IFTTT -------------------------------------------------------------
  async runIfttt(only?: string) {
    if (this.sending) return;
    this.sending = true;
    try {
      const { rules } = this.settings;
      for (const [id, p] of Object.entries(this.pending)) {
        if (Date.now() - p.at < QUIET_MS && only !== id) continue;
        const n = this.notes.get(id);
        if (n && p.created && !n.trashed && !n.title.trim() && !n.body.trim()) continue; // still blank
        delete this.pending[id];
        if (!eligible(n)) continue;
        const hits = matches(rules, n, p);
        for (const { rule } of hits) this.queue(n, rule.event, rule.format);
        const marks = hits.flatMap((h) => h.mark ?? []);
        if (marks.length) await this.mark(id, { sent: [...new Set([...n.sent, ...marks])] });
      }
      await db.put('kv', 'iftttPending', this.pending);
      const due = this.outbox.filter((o) => o.next <= Date.now());
      if (!due.length) return;
      const key = await getSecret('ifttt');
      for (const o of due) {
        const n = this.notes.get(o.noteId);
        if (!n) { this.outbox = this.outbox.filter((x) => x !== o); continue; }
        const r = await send(http, key, o.event, payload(n, o.format));
        if (r.ok || !r.retry || o.tries >= 8) this.outbox = this.outbox.filter((x) => x !== o);
        else { o.tries++; o.next = Date.now() + Math.min(3600_000, 30_000 * 2 ** o.tries); }
        this.log({ at: now(), title: n.title || 'Untitled', event: o.event, ok: r.ok, message: r.message + (this.outbox.includes(o) ? ', will try again' : '') });
      }
      await db.put('kv', 'iftttOutbox', this.outbox);
    } finally { this.sending = false; }
  }
  private queue(n: Note, event: string, format: Rule['format']) {
    this.outbox = [...this.outbox.filter((o) => o.noteId !== n.id || o.event !== event), { noteId: n.id, title: n.title, event, format, tries: 0, next: 0 }];
    void db.put('kv', 'iftttOutbox', this.outbox);
  }
  async sendNow(id: string, event: string, format: Rule['format']) {
    const n = this.notes.get(id);
    if (!n) return;
    this.queue(n, event, format);
    await this.runIfttt();
    return this.iftttLog[0];
  }
  async testIfttt(event: string) {
    const r = await send(http, await getSecret('ifttt'), event, { value1: 'Test from Certi-Fried', value2: 'If you can read this, the connection works.', value3: '' });
    this.log({ at: now(), title: 'Test', event, ok: r.ok, message: r.message });
    return r;
  }
  private log(l: LogLine) { this.iftttLog = [l, ...this.iftttLog].slice(0, 30); this.changed(); void db.put('kv', 'iftttLog', this.iftttLog); }
}

function describe(r: SyncResult) {
  const parts = [r.up && `${r.up} sent`, r.down && `${r.down} received`, r.imported && `${r.imported} imported`, r.removed && `${r.removed} removed`, r.conflicts && `${r.conflicts} kept as conflict copies`].filter(Boolean);
  return parts.length ? 'Synced: ' + parts.join(', ') : 'Up to date';
}
export const store = new Store();
export function useStore() { useSyncExternalStore(store.subscribe, store.snapshot); return store; }
