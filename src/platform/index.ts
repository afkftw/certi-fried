import { Capacitor, registerPlugin } from '@capacitor/core';
import { ChangedError, type Listing, type Remote } from '../core/remote';
import type { Http, HttpResponse } from '../core/webdav';

type FsReply<T> = { ok: T } | { changed: true } | { error: string };
export interface UpdateState { state: 'unavailable' | 'none' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error'; version: string; next?: string; percent?: number; message?: string }
interface DesktopBridge {
  update: { get(): Promise<UpdateState>; check(): Promise<void>; download(): Promise<void>; install(): Promise<void>; listen(f: (s: UpdateState) => void): void };
  http(r: { method: string; url: string; headers: Record<string, string>; body?: Uint8Array }): Promise<HttpResponse | { error: string }>;
  getSecret(k: string): Promise<string>;
  setSecret(k: string, v: string): Promise<boolean>;
  pickFolder(): Promise<string | null>;
  folder(): Promise<string | null>;
  fs<T>(op: string, ...args: unknown[]): Promise<FsReply<T>>;
}
interface NativePlugin {
  http(r: { method: string; url: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  getSecret(o: { key: string }): Promise<{ value: string }>;
  setSecret(o: { key: string; value: string }): Promise<void>;
}
declare global { interface Window { tansu?: DesktopBridge } }

const desktop = window.tansu;
const native = registerPlugin<NativePlugin>('TansuNative');
export const kind: 'desktop' | 'android' | 'web' = desktop ? 'desktop' : Capacitor.isNativePlatform() ? 'android' : 'web';

export function toBase64(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const http: Http = async (r) => {
  if (desktop) {
    const a = await desktop.http(r);
    if ('error' in a) throw new Error(a.error);
    return a;
  }
  if (kind === 'android') {
    const a = await native.http({ ...r, body: r.body && toBase64(r.body) });
    return { ...a, body: fromBase64(a.body) };
  }
  const a = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body as BodyInit | undefined });
  return { status: a.status, headers: Object.fromEntries(a.headers), body: new Uint8Array(await a.arrayBuffer()) };
};

export async function getSecret(key: string): Promise<string> {
  if (desktop) return desktop.getSecret(key);
  if (kind === 'android') return (await native.getSecret({ key })).value;
  return sessionStorage.getItem(key) ?? '';
}
/** Resolves to false when the value is only kept until the app closes. */
export async function setSecret(key: string, value: string): Promise<boolean> {
  if (desktop) return desktop.setSecret(key, value);
  if (kind === 'android') { await native.setSecret({ key, value }); return true; }
  sessionStorage.setItem(key, value);
  return false;
}

export const updates = desktop?.update;
export const pickFolder = () => desktop?.pickFolder() ?? Promise.resolve(null);
export const currentFolder = () => desktop?.folder() ?? Promise.resolve(null);

/** A folder on this computer, typically the NAS share mounted by the operating system. */
export class FolderRemote implements Remote {
  private async call<T>(op: string, ...args: unknown[]): Promise<T> {
    const r = await desktop!.fs<T>(op, ...args);
    if ('ok' in r) return r.ok;
    if ('changed' in r) throw new ChangedError(String(args[0]));
    throw new Error(r.error);
  }
  list() { return this.call<Listing>('list'); }
  read(p: string) { return this.call<Uint8Array | null>('read', p); }
  write(p: string, d: Uint8Array, expect: string | null) { return this.call<string>('write', p, d, expect); }
  remove(p: string, expect?: string) { return this.call<void>('remove', p, expect); }
  mkdir(p: string) { return this.call<void>('mkdir', p); }
  rmdir(p: string) { return this.call<void>('rmdir', p); }
}

export async function saveFile(name: string, data: Uint8Array, type: string) {
  if (kind === 'android') {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const { uri } = await Filesystem.writeFile({ path: name, data: toBase64(data), directory: Directory.Cache });
    await Share.share({ title: name, files: [uri] }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
