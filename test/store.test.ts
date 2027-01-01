import 'fake-indexeddb/auto';
import { beforeAll, expect, it, vi } from 'vitest';
import type { Store } from '../src/core/store';

let store: Store;
beforeAll(async () => {
  const at = new EventTarget();
  vi.stubGlobal('window', globalThis); vi.stubGlobal('document', at);
  vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('dispatchEvent', () => true);
  ({ store } = await import('../src/core/store') as unknown as { store: Store });
});
const long = 'A line worth keeping. '.repeat(20);
const texts = async (id: string) => Promise.all((await store.versions(id)).map(async (v) => (await store.version(id, v)).body));

it('keeps the text in between when edits arrive at the same moment', async () => {
  for (let i = 0; i < 20; i++) {
    const n = await store.create({ title: 'T', body: 'first' });
    await Promise.all([store.edit(n.id, { body: long }), store.edit(n.id, { body: 'oops' })]);
    expect(store.notes.get(n.id)!.body).toBe('oops');
    expect(await texts(n.id)).toEqual(expect.arrayContaining(['first', long]));
  }
});
it('never mixes up edits to different fields', async () => {
  const n = await store.create({ title: 'T', body: 'x' });
  await Promise.all([store.edit(n.id, { body: 'y' }), store.edit(n.id, { title: 'U' }), store.edit(n.id, { tags: ['a'] })]);
  expect(store.notes.get(n.id)).toMatchObject({ title: 'U', body: 'y', tags: ['a'] });
});
it('a note typed in while sync writes is not overwritten unseen', async () => {
  const n = await store.create({ title: 'T', body: long });
  const local = (store as unknown as { local: { put(n: unknown): Promise<void> } }).local;
  const writing = local.put({ ...n, body: 'from the NAS' });
  expect(store.notes.get(n.id)!.body).toBe('from the NAS'); // visible at once, so a later edit builds on it
  await Promise.all([writing, store.edit(n.id, { body: 'from the NAS, and more' })]);
  expect(store.notes.get(n.id)!.body).toBe('from the NAS, and more'); expect(await texts(n.id)).toContain(long);
});
it('a restore can be undone, and a purge leaves no versions', async () => {
  const n = await store.create({ title: 'T', body: long });
  await store.edit(n.id, { body: 'short' });
  const [v] = await store.versions(n.id);
  await store.restoreVersion(n.id, await store.version(n.id, v));
  expect(store.notes.get(n.id)!.body).toBe(long); expect(await texts(n.id)).toContain('short');
  void store.edit(n.id, { body: 'bye' }); await store.purge([n.id]); await new Promise((r) => setTimeout(r, 50));
  expect(await store.versions(n.id)).toEqual([]); expect(store.notes.has(n.id)).toBe(false);
});
