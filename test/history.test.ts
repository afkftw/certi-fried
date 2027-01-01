import { createRequire } from 'node:module';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addDays, addMonths, dailyDay, monthGrid } from '../src/core/daily';
import { diff, historyFile, KEEP, parseHistoryFile, readVersion, versionHash, worthKeeping, writeVersion, type Version } from '../src/core/history';
import { makeNote, type Note } from '../src/core/model';
import { ChangedError, type Remote } from '../src/core/remote';
import { emptyState, sync, type Local, type SyncState } from '../src/core/sync';
const require = createRequire(import.meta.url);
const { makeFolder, CHANGED } = require('../electron/folder.cjs');
const { isInside } = require('../electron/clipper.cjs');

class Device implements Local {
  m = new Map<string, Note>(); st: SyncState = emptyState(); v = new Map<string, Version[]>(); files: string[] = [];
  history: Local['history'] = {
    refs: async () => (await Promise.all([...this.v].map(([id, l]) => Promise.all(l.map(async (x) => ({ id, at: x.at, hash: await versionHash(x) })))))).flat(),
    read: async (id, at) => this.v.get(id)?.find((x) => x.at === at),
    there: async (f) => { this.files = f; },
  };
  constructor(public remote: Remote, old = false) { if (old) this.history = undefined; }
  notes() { return [...this.m.values()]; } get(id: string) { return this.m.get(id); }
  async put(n: Note) { this.m.set(n.id, n); } async drop(id: string) { this.m.delete(id); this.v.delete(id); }
  notebooks() { return []; } async setNotebooks() {} async attachments() { return []; } async readAttachment() { return undefined; } async writeAttachment() {}
  async loadState() { return structuredClone(this.st); } async saveState(s: SyncState) { this.st = structuredClone(s); }
  sync() { return sync(this, this.remote, 'x'); }
}
const roots: string[] = [];
afterEach(async () => { for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true }); });
async function nas() {
  const root = await mkdtemp(path.join(tmpdir(), 'hist-')); roots.push(root);
  const wrap = (fn: any) => async (...a: any[]) => { try { return await fn(...a); } catch (e) { throw e === CHANGED ? new ChangedError() : e; } };
  const remote = Object.fromEntries(Object.entries(makeFolder(root)).map(([k, v]) => [k, wrap(v)])) as unknown as Remote;
  return { remote, files: () => readdir(path.join(root, '_attachments/_history')).catch(() => [] as string[]) };
}
const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i * 10)).toISOString();
const list = (n: number, tag = '') => Array.from({ length: n }, (_, i) => ({ at: at(i), title: 'T', body: `${tag}text ${i}` }));

describe('version history on the NAS', () => {
  it('reaches other devices once, and survives a round trip', async () => {
    const { remote, files } = await nas(); const a = new Device(remote); const b = new Device(remote);
    const n = makeNote({ title: 'T', body: 'now' }); a.m.set(n.id, n);
    const v = { at: at(1), title: 'Old "title"', body: '---\nodd: body\n---\n\nümlaut\n' }; a.v.set(n.id, [v]);
    await a.sync(); await b.sync();
    expect(b.files).toHaveLength(1); expect(parseHistoryFile(b.files[0])).toMatchObject({ key: n.id, at: v.at });
    expect(readVersion(v.at, writeVersion(v))).toEqual(v);
    b.v.set(n.id, [{ ...v, at: at(3) }]); await b.sync(); await a.sync();
    expect(await files()).toHaveLength(1); expect(a.notes()).toHaveLength(1); expect(b.notes()).toHaveLength(1);
  });
  it('keeps the newest ones and settles', async () => {
    const { remote, files } = await nas(); const a = new Device(remote); const b = new Device(remote);
    const n = makeNote({ title: 'T', body: 'now' }); a.m.set(n.id, n); a.v.set(n.id, list(KEEP, 'a')); await a.sync();
    await b.sync(); b.v.set(n.id, list(KEEP + 5, 'b').slice(-10)); await b.sync();
    const after = await files(); expect(after).toHaveLength(KEEP);
    await a.sync(); await b.sync(); expect((await files()).sort()).toEqual(after.sort());
  });
  it('goes when the note is deleted for good, on every device', async () => {
    const { remote, files } = await nas(); const a = new Device(remote); const b = new Device(remote);
    const n = makeNote({ title: 'T', body: 'now' }); const keep = makeNote({ title: 'K', body: 'k' });
    for (const x of [n, keep]) { a.m.set(x.id, x); a.v.set(x.id, list(2, x.title)); }
    await a.sync(); await b.sync(); b.v.set(n.id, list(1, 'b')); await b.sync();
    a.m.delete(n.id); a.v.delete(n.id); await a.sync();
    expect((await files()).every((f) => f.startsWith(keep.id))).toBe(true);
    await b.sync(); await a.sync(); expect(await files()).toHaveLength(2); expect(b.v.has(n.id)).toBe(false);
  });
  it('does not remove history whose note it has not seen yet, at first', async () => {
    const { remote, files } = await nas(); const a = new Device(remote); await a.sync();
    await remote.mkdir('_attachments'); await remote.mkdir('_attachments/_history');
    await remote.write(`_attachments/_history/${historyFile('someone-else', { at: at(1), hash: '0123456789ab' })}`, new TextEncoder().encode('x'), null);
    await a.sync(); expect(await files()).toHaveLength(1); await a.sync(); expect(await files()).toHaveLength(0);
  });
  it('is left alone by versions of the app that do not know it', async () => {
    const { remote, files } = await nas(); const a = new Device(remote); const old = new Device(remote, true);
    const n = makeNote({ title: 'T', body: 'now' }); a.m.set(n.id, n); a.v.set(n.id, list(3)); await a.sync();
    await old.sync(); await old.sync(); expect(old.notes()).toHaveLength(1); expect(await files()).toHaveLength(3);
  });
});
describe('history helpers', () => {
  it('keeps a version before much text disappears', () => {
    const t = Date.parse(at(1)); const last = { at: at(1), title: 'T', body: 'x' }; const old = { title: 'T', body: 'y'.repeat(400) };
    expect(worthKeeping(old, old.body + 'z', last, t + 60_000)).toBe(false); expect(worthKeeping(old, '', last, t + 60_000)).toBe(true);
    expect(worthKeeping(old, old.body + 'z', last, t + 600_000)).toBe(true); expect(worthKeeping({ title: 'T', body: 'x' }, '', last, t + 9e6)).toBe(false);
  });
  it('compares line by line', () => {
    const k = (a: string, b: string) => diff(a, b)!.map((l) => l.kind[0] + l.text).join('|');
    expect(k('a\nb\nc', 'a\nx\nc\nd')).toBe('sa|db|ax|sc|ad'); expect(k('a', 'a')).toBe('sa'); expect(k('', 'a')).toBe('d|aa'); expect(k('a\na', 'a')).toBe('sa|da');
    const big = Array.from({ length: 3000 }, (_, i) => `l${i}`); expect(diff(big.join('\n'), big.map((l) => l + '!').join('\n'))).toBeNull();
  });
});
describe('calendar', () => {
  it('covers whole weeks', () => {
    const g = monthGrid('2026-12-31', 1); expect(g[0]).toBe('2026-11-30'); expect(g.at(-1)).toBe('2027-01-03'); expect(g).toHaveLength(35);
    expect(monthGrid('2026-12-31', 7)[0]).toBe('2026-11-29'); expect(monthGrid('2026-02-10', 7)).toHaveLength(28);
  });
  it('steps over month ends and clock changes', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28'); expect(addMonths('2026-12-31', 1)).toBe('2027-01-31'); expect(addDays('2026-03-29', 1)).toBe('2026-03-30'); expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });
  it('knows daily notes from here and from other apps', () => {
    expect(dailyDay(makeNote({ id: 'daily-2026-12-31', title: 'renamed' }), 'Daily')).toBe('2026-12-31');
    expect(dailyDay(makeNote({ title: '2026-12-30', notebook: 'Daily/2026' }), 'Daily')).toBe('2026-12-30'); expect(dailyDay(makeNote({ title: '2026-12-30', notebook: 'Work' }), 'Daily')).toBeNull();
  });
});
it('the clipper treats home network addresses as private', () => {
  for (const ip of ['127.0.0.1', '192.168.1.5', '10.0.0.1', '172.20.1.1', '169.254.1.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1']) expect(isInside(ip), ip).toBe(true);
  for (const ip of ['1.1.1.1', '172.32.0.1', '2606:4700::1111']) expect(isInside(ip), ip).toBe(false);
});
