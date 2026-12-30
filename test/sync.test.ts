import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeNote, type Note } from '../src/core/model';
import { parseFile, serialize } from '../src/core/markdown';
import { emptyState, sync, type Local, type SyncState } from '../src/core/sync';
import { ChangedError, type Remote } from '../src/core/remote';
import { WebDav, type Http } from '../src/core/webdav';

const require = createRequire(import.meta.url);
const { makeFolder, CHANGED } = require('../electron/folder.cjs');
const dav = require('webdav-server').v2;

class Device implements Local {
  m = new Map<string, Note>(); nb: string[] = []; at = new Map<string, Uint8Array>(); st: SyncState = emptyState();
  constructor(public name: string, public remote: Remote) {}
  notes() { return [...this.m.values()]; }
  get(id: string) { return this.m.get(id); }
  async put(n: Note) { this.m.set(n.id, n); }
  async drop(id: string) { this.m.delete(id); }
  notebooks() { return this.nb; }
  async setNotebooks(l: string[]) { this.nb = l; }
  async attachments() { return [...this.at.keys()]; }
  async readAttachment(n: string) { return this.at.get(n); }
  async writeAttachment(n: string, d: Uint8Array) { this.at.set(n, d); }
  async loadState() { return structuredClone(this.st); }
  async saveState(s: SyncState) { this.st = structuredClone(s); }
  sync() { return sync(this, this.remote, this.name); }
  add(p: Partial<Note>) { const n = makeNote(p); this.m.set(n.id, n); return n.id; }
  edit(id: string, p: Partial<Note>) { this.m.set(id, { ...this.m.get(id)!, updated: new Date().toISOString(), ...p }); }
  titled(t: string) { return this.notes().find((n) => n.title === t); }
}

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

async function folder() {
  const root = await mkdtemp(path.join(tmpdir(), 'tansu-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const f = makeFolder(root);
  const wrap = (fn: any) => async (...a: any[]) => { try { return await fn(...a); } catch (e) { throw e === CHANGED ? new ChangedError() : e; } };
  return { root, remote: () => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, wrap(v)])) as unknown as Remote };
}
const nodeHttp: Http = async (r) => {
  const a = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body as BodyInit });
  return { status: a.status, headers: Object.fromEntries(a.headers), body: new Uint8Array(await a.arrayBuffer()) };
};
async function webdav() {
  const root = await mkdtemp(path.join(tmpdir(), 'tansu-dav-'));
  const users = new dav.SimpleUserManager();
  const user = users.addUser('me', 'p@ss word', false);
  const priv = new dav.SimplePathPrivilegeManager();
  priv.setRights(user, '/', ['all']);
  const server = new dav.WebDAVServer({ port: 0, httpAuthentication: new dav.HTTPBasicAuthentication(users), privilegeManager: priv, requireAuthentification: true });
  await new Promise<void>((ok) => server.setFileSystem('/', new dav.PhysicalFileSystem(root), () => ok()));
  const s: any = await new Promise((ok) => server.start((x: any) => ok(x)));
  cleanup.push(() => rm(root, { recursive: true, force: true }), () => new Promise((ok) => server.stop(ok)));
  const url = `http://127.0.0.1:${s.address().port}/My%20Notes`;
  return { root: path.join(root, 'My Notes'), url, remote: () => new WebDav(nodeHttp, url, 'me', 'p@ss word') };
}

describe('markdown files', () => {
  it('round-trips, keeping unknown header fields and relative attachment links', async () => {
    const n = makeNote({ title: 'Plan: "A/B"', notebook: 'Work/Deep', body: '# Hi\n\n![x](_attachments/a.png)', tags: ['z', 'a/b'], extra: { aliases: ['q'] } });
    const text = serialize(n);
    expect(text).toContain('](../../_attachments/a.png)');
    const { note } = await parseFile('Work/Deep/Plan- -A-B-.md', text, n.updated);
    expect(note).toEqual({ ...n, tags: ['a/b', 'z'] });
    expect(serialize(note)).toBe(text);
  });
  it('takes the file name as title after an outside rename', async () => {
    const { note } = await parseFile('New name.md', serialize(makeNote({ title: 'Old' })), '');
    expect(note.title).toBe('New name');
  });
});

for (const [kind, make] of [['mounted folder', folder], ['WebDAV', webdav]] as const) describe(`sync over ${kind}`, () => {
  const two = async () => { const r = await make(); return { ...r, a: new Device('laptop', r.remote()), b: new Device('phone', r.remote()) }; };

  it('carries nested notes, empty notebooks, tags and attachments', async () => {
    const { root, a, b } = await two();
    a.add({ title: 'Ünï & 50% #1', notebook: 'Work/Client A/2026', body: 'see ![p](_attachments/p.png)', tags: ['x/y'] });
    a.nb = ['Work', 'Work/Client A', 'Work/Client A/2026', 'Empty/Inside'];
    a.at.set('p.png', new Uint8Array([1, 2, 3, 255]));
    await a.sync(); await b.sync();
    expect(b.notes()).toEqual(a.notes());
    expect(b.nb).toContain('Empty/Inside');
    expect([...b.at.get('p.png')!]).toEqual([1, 2, 3, 255]);
    expect(await readdir(path.join(root, 'Work/Client A/2026'))).toEqual(['Ünï & 50% #1.md']);
    for (const d of [a, b]) expect(await d.sync()).toEqual({ up: 0, down: 0, removed: 0, conflicts: 0, imported: 0 });
  });

  it('moves, renames, trashes and deletes', async () => {
    const { root, a, b } = await two();
    const id = a.add({ title: 'One', notebook: 'A', body: 'text' }); const id2 = a.add({ title: 'One', notebook: 'A', body: 'same title' });
    await a.sync(); await b.sync();
    expect((await readdir(path.join(root, 'A'))).sort()).toEqual(['One (2).md', 'One.md']);
    b.edit(id, { title: 'Two', notebook: 'B/C' }); await b.sync(); await a.sync();
    expect(a.get(id)).toMatchObject({ title: 'Two', notebook: 'B/C', body: 'text' });
    a.edit(id, { trashed: true }); await a.sync(); await b.sync();
    expect(b.get(id)).toMatchObject({ trashed: true, notebook: 'B/C' });
    b.m.delete(id); await b.sync(); await a.sync();
    expect(a.get(id)).toBeUndefined();
    expect(a.get(id2)!.title).toBe('One');
    expect(await readdir(path.join(root, '_trash'))).toEqual([]);
  });

  it('keeps both versions when two devices edit the same note', async () => {
    const { a, b } = await two();
    const id = a.add({ title: 'N', body: 'base' }); await a.sync(); await b.sync();
    a.edit(id, { body: 'from laptop' }); b.edit(id, { body: 'from phone' });
    await a.sync(); expect((await b.sync()).conflicts).toBe(1); await a.sync();
    for (const d of [a, b]) expect(d.notes().map((n) => n.body).sort()).toEqual(['from laptop', 'from phone']);
  });

  it('lets an edit win over a delete', async () => {
    const { a, b } = await two();
    const id = a.add({ title: 'N', body: 'base' }); await a.sync(); await b.sync();
    a.m.delete(id); b.edit(id, { body: 'still needed' });
    await a.sync(); await b.sync(); await a.sync();
    expect(a.get(id)?.body).toBe('still needed');
  });

  it('refuses to sync when the folder is suddenly empty', async () => {
    const { root, a } = await two();
    a.add({ title: 'Precious', body: 'x' }); await a.sync();
    await rm(root, { recursive: true }); await mkdir(root);
    await expect(a.sync()).rejects.toThrow(/mounted/);
    expect(a.notes()).toHaveLength(1);
  });

  it('adopts files from other editors and copies of files', async () => {
    const { root, a, b } = await two();
    const id = a.add({ title: 'Orig', notebook: 'A', body: 'x' }); await a.sync();
    await writeFile(path.join(root, 'A', 'Plain.md'), '# hello\n');
    await writeFile(path.join(root, 'A', 'Copy.md'), await readFile(path.join(root, 'A', 'Orig.md')));
    await a.sync(); await b.sync(); await a.sync();
    for (const d of [a, b]) expect(d.notes().map((n) => n.title).sort()).toEqual(['Copy', 'Orig', 'Plain']);
    expect(a.get(id)!.title).toBe('Orig');
  });

  it('imports the inbox once even when two devices race', async () => {
    const { root, a, b } = await two();
    await a.sync(); await mkdir(path.join(root, '_inbox'), { recursive: true });
    await writeFile(path.join(root, '_inbox', 'Idea.txt'), 'from ifttt');
    await writeFile(path.join(root, '_inbox', 'Other.md'), '---\nnotebook: ../Web/Clips\ntags: [ifttt]\n---\nhey');
    await Promise.all([a.sync(), b.sync()].map((p) => p.catch(() => {})));
    await a.sync(); await b.sync(); await a.sync();
    for (const d of [a, b]) {
      expect(d.notes().map((n) => n.title).sort()).toEqual(['Idea', 'Other']);
      expect(d.titled('Idea')!.notebook).toBe('Inbox');
      expect(d.titled('Other')!.notebook.endsWith('Web/Clips')).toBe(true);
    }
    expect(await readdir(path.join(root, '_inbox'))).toEqual([]);
  });

  it('never removes a notebook folder that holds other files', async () => {
    const { root, a, b } = await two();
    a.nb = ['Gone', 'Kept']; await a.sync(); await b.sync();
    await writeFile(path.join(root, 'Kept', 'photo.raw'), 'x');
    a.nb = []; await a.sync(); await b.sync();
    expect(await readdir(path.join(root, 'Kept'))).toEqual(['photo.raw']);
    expect(await readdir(root)).not.toContain('Gone');
    expect(b.nb).toEqual(['Kept']);
  });

  it('does not lose typing that happens during a sync', async () => {
    const { a, b } = await two();
    const id = a.add({ title: 'N', body: 'base' }); await a.sync(); await b.sync();
    b.edit(id, { body: 'remote edit' }); await b.sync();
    const read = a.remote.read.bind(a.remote);
    a.remote.read = async (p) => { const d = await read(p); if (p === 'N.md') a.edit(id, { body: 'typed just now' }); return d; };
    await a.sync(); a.remote.read = read; await a.sync();
    expect(a.notes().map((n) => n.body).sort()).toEqual(['remote edit', 'typed just now']);
  });
});

it('explains a wrong password', async () => {
  const { url } = await webdav();
  await expect(new Device('x', new WebDav(nodeHttp, url, 'me', 'no')).sync()).rejects.toThrow(/password/);
});
