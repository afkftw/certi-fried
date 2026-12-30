/** Minimal promise wrapper over IndexedDB. */
const STORES = ['notes', 'attachments', 'kv', 'versions'] as const;
type StoreName = (typeof STORES)[number];
let opening: Promise<IDBDatabase> | undefined;

function open() {
  return (opening ??= new Promise((ok, no) => {
    const r = indexedDB.open('tansu', 1);
    r.onupgradeneeded = () => STORES.forEach((s) => r.result.createObjectStore(s));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
}
async function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((ok, no) => {
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => no(tx.error ?? req.error);
  });
}
export const db = {
  get: <T>(s: StoreName, k: string) => run<T | undefined>(s, 'readonly', (o) => o.get(k)),
  all: <T>(s: StoreName) => run<T[]>(s, 'readonly', (o) => o.getAll()),
  keys: (s: StoreName) => run(s, 'readonly', (o) => o.getAllKeys()) as Promise<string[]>,
  put: (s: StoreName, k: string, v: unknown) => run(s, 'readwrite', (o) => o.put(v, k)),
  del: (s: StoreName, k: string) => run(s, 'readwrite', (o) => o.delete(k)),
};
