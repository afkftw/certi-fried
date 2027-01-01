import { inNotebook, newId, now, withAncestors, type BaseEntry, type Note } from './model';
import { ATTACH, INBOX, META, TRASH, attachmentRefs, dirOf, matchesName, parseFile, safeName, safePath, serialize, sha } from './markdown';
import { ChangedError, type Remote } from './remote';
import { HISTORY, historyFile, historyKey, KEEP, parseHistoryFile, writeVersion, type Version, type VersionRef } from './history';

export interface SyncState {
  /** Identifies the remote folder these entries belong to. */
  vault: string;
  base: Record<string, BaseEntry>;
  dirs: string[];
  /** History on the NAS whose note was missing last time. Removed when it still is. */
  orphans?: string[];
}
export const emptyState = (): SyncState => ({ vault: '', base: {}, dirs: [] });

/** What the engine needs from local storage. */
export interface Local {
  notes(): Note[];
  get(id: string): Note | undefined;
  /** Write a note that came from sync (must not count as a user edit). */
  put(n: Note): Promise<void>;
  drop(id: string): Promise<void>;
  notebooks(): string[];
  setNotebooks(list: string[]): Promise<void>;
  attachments(): Promise<string[]>;
  readAttachment(name: string): Promise<Uint8Array | undefined>;
  writeAttachment(name: string, data: Uint8Array): Promise<void>;
  loadState(): Promise<SyncState>;
  saveState(s: SyncState): Promise<void>;
  /** Earlier versions of notes. Every version is one file that never changes, so they cannot conflict. */
  history?: {
    refs(): Promise<VersionRef[]>;
    read(id: string, at: string): Promise<Version | undefined>;
    /** File names now on the NAS. Their text is only fetched when someone looks at it. */
    there(files: string[]): Promise<void>;
  };
}

export interface SyncResult { up: number; down: number; removed: number; conflicts: number; imported: number }
export class SyncError extends Error {}

const enc = new TextEncoder();
const dec = new TextDecoder();
const isNote = (p: string) => /\.(md|markdown)$/i.test(p);
const special = (p: string) => p.split('/').some((s) => /^[.@#]/.test(s)) || /^_(attachments|trash|inbox)(\/|$)/.test(p);

interface RemoteNote { path: string; sig: string; hash: string; note?: Note }

export async function sync(local: Local, remote: Remote, device: string): Promise<SyncResult> {
  const res: SyncResult = { up: 0, down: 0, removed: 0, conflicts: 0, imported: 0 };
  let state = await local.loadState();
  const listing = await remote.list();
  const files = new Map(listing.files.map((f) => [f.path, f]));

  // The marker file tells a real notes folder from an unmounted or wrong one.
  // Without it, "every file is missing" would look like "every note was deleted".
  const metaRaw = files.has(META) ? await remote.read(META) : null;
  let vault = '';
  if (metaRaw) try { vault = String(JSON.parse(dec.decode(metaRaw)).vault ?? ''); } catch { /* handled below */ }
  if (!vault) {
    if (state.vault) throw new SyncError('The notes folder looks empty or is not the one used before. Is the NAS share mounted? Nothing was changed.');
    vault = newId();
    await remote.write(META, enc.encode(JSON.stringify({ app: 'Certi-Fried', vault }, null, 2) + '\n'), files.get(META)?.sig ?? null);
  } else if (state.vault && state.vault !== vault) {
    throw new SyncError('This is a different notes folder from the one used before. Use "Forget sync history" in Settings to merge with it.');
  }
  if (!state.vault) state = { vault, base: {}, dirs: [] };
  const { base } = state;
  await local.saveState(state);

  const read = async (path: string) => {
    const d = await remote.read(path);
    if (!d) throw new ChangedError(path);
    return dec.decode(d);
  };
  /** Runs one item; a file that moved underneath us is simply left for the next sync. */
  const attempt = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { if (!(e instanceof ChangedError)) throw e; } };

  const dirsThere = new Set(listing.dirs);
  const ensureDir = async (dir: string) => {
    for (const d of withAncestors(dir)) if (!dirsThere.has(d)) { await remote.mkdir(d); dirsThere.add(d); }
  };

  // Attachments first, so a note never arrives before its pictures.
  const have = new Set(await local.attachments());
  if (have.size) await ensureDir(ATTACH);
  for (const name of have) {
    const path = `${ATTACH}/${name}`;
    if (files.has(path)) continue;
    const data = await local.readAttachment(name);
    if (data) await attempt(async () => { await remote.write(path, data, null); });
  }

  // What is on the NAS?
  const byPath = new Map(Object.entries(base).map(([id, b]) => [b.path, id]));
  const there = new Map<string, RemoteNote>();
  const noteFiles = listing.files.filter((f) => isNote(f.path) && (!special(f.path) || f.path.startsWith(TRASH + '/')));
  // Known paths go first, so a copied file (same id twice) is the one that gets a new id.
  noteFiles.sort((a, b) => Number(byPath.has(b.path)) - Number(byPath.has(a.path)) || a.path.localeCompare(b.path));
  for (const f of noteFiles) await attempt(async () => {
    const known = byPath.get(f.path);
    if (known && base[known].sig === f.sig) { there.set(known, { ...f, hash: base[known].hash }); return; }
    const text = await read(f.path);
    const { note, hadId } = await parseFile(f.path, text, f.mtime);
    if (!hadId && known) note.id = known; // another editor stripped the header
    if (there.has(note.id)) note.id = (await sha(note.id + '\0' + f.path)).slice(0, 32);
    there.set(note.id, { ...f, hash: await sha(text), note });
  });
  const load = async (r: RemoteNote, id: string) => {
    if (!r.note) { r.note = (await parseFile(r.path, await read(r.path), now())).note; r.note.id = id; }
    return r.note;
  };

  const deleted = new Set<string>();
  const taken = new Set(listing.files.map((f) => f.path.toLowerCase()));

  const pathFor = (n: Note, current?: string) => {
    const dir = dirOf(n);
    const pre = dir ? dir + '/' : '';
    if (current) {
      const cut = current.lastIndexOf('/');
      if (current.slice(0, Math.max(cut, 0)) === dir && isNote(current) && matchesName(current.slice(cut + 1).replace(/\.[^.]+$/, ''), n.title)) return current;
    }
    const name = safeName(n.title);
    for (let i = 1; ; i++) {
      const p = `${pre}${name}${i > 1 ? ` (${i})` : ''}.md`;
      if (!taken.has(p.toLowerCase())) return p;
    }
  };

  const push = async (n: Note, r?: RemoteNote) => {
    const text = serialize(n);
    const path = pathFor(n, r?.path);
    await ensureDir(dirOf(n));
    const sig = await remote.write(path, enc.encode(text), r && r.path === path ? r.sig : null);
    taken.add(path.toLowerCase());
    base[n.id] = { path, sig, hash: await sha(text) };
    await local.saveState(state);
    if (r && r.path !== path) { await remote.remove(r.path, r.sig); taken.delete(r.path.toLowerCase()); }
    res.up++;
  };
  /** Accept the remote version, unless the user typed something since `seen` was read. */
  const pull = async (r: RemoteNote, id: string, seen?: Note) => {
    const n = await load(r, id);
    if (local.get(id) !== seen) return false;
    await local.put(n);
    base[id] = { path: r.path, sig: r.sig, hash: r.hash };
    res.down++;
    return true;
  };

  const ids = new Set([...local.notes().map((n) => n.id), ...there.keys(), ...Object.keys(base)]);
  for (const id of ids) await attempt(async () => {
    const l = local.get(id);
    const r = there.get(id);
    const b = base[id];
    if (l && !b && !r) return push(l);
    if (!l && !r) { delete base[id]; return; }
    if (!l && r) {
      if (b && r.hash === b.hash && r.path === b.path) { // deleted for good here
        await remote.remove(r.path, r.sig); delete base[id]; deleted.add(id); res.removed++;
      } else await pull(r, id);
      return;
    }
    const mine = l!;
    const myHash = await sha(serialize(mine));
    const localChanged = !b || myHash !== b.hash;
    if (!r) {
      // If listing raced with a write we only skip; a truly missing file has no entry at all.
      if (files.has(b!.path)) return;
      if (localChanged) return push(mine); // an edit beats a delete
      if (local.get(id) !== mine) return;
      await local.drop(id); delete base[id]; res.removed++;
      return;
    }
    if (myHash === r.hash && pathFor(mine, r.path) === r.path) { base[id] = { path: r.path, sig: r.sig, hash: r.hash }; return; }
    const remoteChanged = !b || r.hash !== b.hash || r.path !== b.path;
    if (!remoteChanged) return push(mine, r);
    if (!localChanged) {
      await pull(r, id, mine);
      return;
    }
    // Both sides changed.
    const theirs = await load(r, id);
    if (theirs.body === mine.body && theirs.title === mine.title) {
      if (theirs.updated >= mine.updated) { await pull(r, id, mine); return; }
      return push(mine, r);
    }
    if (!(await pull(r, id, mine))) return;
    const stamp = new Date().toLocaleString('sv-SE').slice(0, 16).replace(':', '.');
    const copy: Note = { ...mine, id: newId(), title: `${mine.title || 'Untitled'} (conflict, ${device} ${stamp})` };
    await local.put(copy);
    res.conflicts++;
    await push(copy);
  });
  await local.saveState(state);

  // Files dropped into _inbox by IFTTT, a cloud-sync job or anything else become notes.
  for (const f of listing.files.filter((f) => f.path.startsWith(INBOX + '/') && /\.(md|markdown|txt|text)$/i.test(f.path))) await attempt(async () => {
    const text = await read(f.path);
    const { note } = await parseFile(f.path, text, f.mtime);
    // Derived from the content, so two devices importing at once agree on one note.
    note.id = (await sha(f.path + '\0' + text)).slice(0, 32);
    const wanted = typeof note.extra.notebook === 'string' ? safePath(note.extra.notebook) : '';
    delete note.extra.notebook;
    note.notebook = wanted || 'Inbox';
    const head = /^---\n[\s\S]*?^title: *(".*") *$/m.exec(text.replace(/\r\n/g, '\n'));
    if (head) try { note.title = JSON.parse(head[1]); } catch { /* keep the file name */ }
    if (!local.get(note.id) && !there.has(note.id)) { await local.put(note); await push(note); res.imported++; }
    await remote.remove(f.path, f.sig);
  });

  await syncFolders();
  await fetchAttachments();
  await syncHistory();
  await local.saveState(state);
  return res;

  async function syncFolders() {
    const known = new Set(state.dirs);
    const there = new Set(listing.dirs.filter((d) => !special(d)));
    const before = new Set(local.notebooks());
    const mine = new Set([...before].flatMap(withAncestors));
    const used = new Set(local.notes().filter((n) => !n.trashed).flatMap((n) => withAncestors(n.notebook)));
    for (const d of [...mine]) if (!there.has(d)) {
      if (known.has(d) && !used.has(d)) mine.delete(d);
      else await ensureDir(d);
    }
    const goneFirst = [...there].filter((d) => !mine.has(d)).sort((a, b) => b.length - a.length);
    for (const d of goneFirst) {
      if (!known.has(d) || used.has(d)) { mine.add(d); continue; }
      const now = await remote.list();
      const busy = [...now.files.map((f) => f.path), ...now.dirs].some((p) => p !== d && inNotebook(p, d));
      if (busy) mine.add(d); else await remote.rmdir(d);
    }
    for (const d of used) mine.add(d);
    // Apply as a difference: the user may have added a notebook while we were busy.
    const after = [...mine].sort();
    const added = after.filter((d) => !before.has(d));
    const gone = new Set([...before].filter((d) => !mine.has(d)));
    if (added.length || gone.size) await local.setNotebooks([...new Set([...local.notebooks().filter((d) => !gone.has(d)), ...added])].sort());
    state.dirs = after;
  }

  async function syncHistory() {
    if (!local.history) return;
    const keys = new Map<string, string>();
    for (const n of local.notes()) keys.set(n.id, await historyKey(n.id));
    const live = new Set(keys.values());
    const gone = new Set(await Promise.all([...deleted].map(historyKey)));
    const sigs = new Map(listing.files.filter((f) => f.path.startsWith(HISTORY + '/')).map((f) => [f.path.slice(HISTORY.length + 1), f.sig]));
    const byKey = new Map<string, Set<string>>();
    const add = (key: string, name: string) => { const s = byKey.get(key) ?? new Set(); s.add(name); byKey.set(key, s); };
    for (const name of sigs.keys()) { const p = parseHistoryFile(name); if (p) add(p.key, name); }

    let budget = 200; // the rest follows with the next sync
    const mine = new Map<string, VersionRef[]>();
    for (const v of await local.history.refs()) if (keys.has(v.id)) mine.set(v.id, [...(mine.get(v.id) ?? []), v]);
    for (const [id, refs] of mine) {
      const key = keys.get(id)!;
      const known = [...(byKey.get(key) ?? [])].map((n) => parseHistoryFile(n)!);
      const hashes = new Set(known.map((k) => k.hash));
      const oldest = known.length >= KEEP ? known.map((k) => k.at).sort().at(-KEEP)! : '';
      for (const v of refs) {
        if (hashes.has(v.hash) || v.at < oldest || budget <= 0) continue;
        const full = await local.history.read(id, v.at);
        if (!full) continue;
        const name = historyFile(key, v);
        await ensureDir(HISTORY);
        await attempt(async () => { sigs.set(name, await remote.write(`${HISTORY}/${name}`, enc.encode(writeVersion(full)), null)); add(key, name); hashes.add(v.hash); budget--; });
      }
    }
    const orphans: string[] = [];
    const drop = async (key: string, name: string) => { await attempt(async () => { await remote.remove(`${HISTORY}/${name}`, sigs.get(name)); byKey.get(key)!.delete(name); }); };
    for (const [key, names] of byKey) {
      if (live.has(key)) for (const n of [...names].sort().slice(0, -KEEP)) await drop(key, n);
      // Another device may be adding this very note, so only act when it is missing twice in a row.
      else if (gone.has(key) || state.orphans?.includes(key)) for (const n of [...names]) await drop(key, n);
      else orphans.push(key);
    }
    state.orphans = orphans;
    await local.history.there([...byKey.values()].flatMap((s) => [...s]));
  }

  async function fetchAttachments() {
    const want = new Set(local.notes().flatMap((n) => attachmentRefs(n.body)));
    for (const name of want) if (!have.has(name) && files.has(`${ATTACH}/${name}`)) {
      const data = await remote.read(`${ATTACH}/${name}`);
      if (data) await local.writeAttachment(name, data);
    }
  }
}
