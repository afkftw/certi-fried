import { Capacitor, registerPlugin } from '@capacitor/core';
import { ChangedError, type Listing, type Remote } from '../core/remote';
import type { Http, HttpResponse } from '../core/webdav';

type FsReply<T> = { ok: T } | { changed: true } | { error: string };
export interface UpdateState { state: 'unavailable' | 'none' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error'; version: string; next?: string; percent?: number; message?: string }
export interface Certificate { host: string; fingerprint: string; name: string; expires: string; changed?: boolean }
/** The server's certificate is not trusted. The user may approve exactly this one. */
export class CertificateError extends Error { constructor(message: string, public certificate: Certificate) { super(message); } }
interface Trust { accept(host: string, fingerprint: string): Promise<boolean>; list(): Promise<Certificate[]>; forget(host: string): Promise<void> }
export interface Clip { url: string; title: string; markdown: string; notebook: string; tags: string[]; files: { url: string; ext: string; data: Uint8Array }[] }
export interface ClipperState { on: boolean; code: string; error: string }
export interface Shared { title: string; text: string; files: { name: string; type: string }[] }
interface DesktopBridge {
  clipper: { get(): Promise<ClipperState>; set(on: boolean): Promise<ClipperState>; renew(): Promise<ClipperState> };
  onAsk(f: (type: string, data: unknown) => Promise<unknown>): void;
  trust: Trust;
  update: { get(): Promise<UpdateState>; check(): Promise<void>; download(): Promise<void>; install(): Promise<void>; listen(f: (s: UpdateState) => void): void };
  http(r: { method: string; url: string; headers: Record<string, string>; body?: Uint8Array }): Promise<HttpResponse | { error: string; certificate?: Certificate }>;
  getSecret(k: string): Promise<string>;
  setSecret(k: string, v: string): Promise<boolean>;
  pickFolder(): Promise<string | null>;
  folder(): Promise<string | null>;
  fs<T>(op: string, ...args: unknown[]): Promise<FsReply<T>>;
}
interface NativePlugin {
  takeShared(): Promise<{ shared?: Shared }>;
  readShared(o: { index: number }): Promise<{ data: string }>;
  addListener(event: 'shared', f: () => void): Promise<{ remove(): Promise<void> }>;
  http(r: { method: string; url: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  trustAccept(o: { host: string; fingerprint: string }): Promise<{ ok: boolean }>;
  trustList(): Promise<{ list: Certificate[] }>;
  trustForget(o: { host: string }): Promise<void>;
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
    if ('error' in a) throw a.certificate ? new CertificateError(a.error, a.certificate) : new Error(a.error);
    return a;
  }
  if (kind === 'android') {
    const a = await native.http({ ...r, body: r.body && toBase64(r.body) }).catch((e: Error & { code?: string; data?: Certificate }) => {
      throw e.code === 'CERTIFICATE' && e.data ? new CertificateError(e.message, e.data) : e;
    });
    return { ...a, body: fromBase64(a.body) };
  }
  const a = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body as BodyInit | undefined });
  return { status: a.status, headers: Object.fromEntries(a.headers), body: new Uint8Array(await a.arrayBuffer()) };
};

export const trust: Trust | undefined = desktop?.trust ?? (kind === 'android' ? {
  accept: async (host, fingerprint) => (await native.trustAccept({ host, fingerprint })).ok,
  list: async () => (await native.trustList()).list,
  forget: (host) => native.trustForget({ host }),
} : undefined);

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

const REPO = 'afkftw/certi-fried';
const newer = (a: string, b: string) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

/** Android only installs what the user opens, so an update is offered as a download in the browser. */
function androidUpdates(): DesktopBridge['update'] {
  let state: UpdateState = { state: 'none', version: '' };
  let tell: (s: UpdateState) => void = () => {};
  let url = '';
  const set = (s: Omit<UpdateState, 'version'>) => { state = { ...s, version: state.version }; tell(state); };
  const ready = import('@capacitor/app').then(({ App }) => App.getInfo()).then((i) => { state.version = i.version; });
  const api = {
    get: async () => { await ready; return state; },
    listen: (f: typeof tell) => { tell = f; },
    install: async () => {},
    download: async () => { if (url) window.open(url, '_blank', 'noopener'); },
    check: async () => {
      if (state.state === 'checking') return;
      await ready;
      set({ state: 'checking' });
      try {
        const r = await http({ method: 'GET', url: `https://api.github.com/repos/${REPO}/releases/latest`, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'certi-fried' } });
        if (r.status !== 200) throw new Error(String(r.status));
        const rel = JSON.parse(new TextDecoder().decode(r.body)) as { tag_name: string; assets: { browser_download_url: string }[] };
        const next = rel.tag_name.replace(/^v/, '');
        const apk = rel.assets.map((a) => a.browser_download_url).find((u) => u.startsWith(`https://github.com/${REPO}/releases/download/`) && u.endsWith('.apk'));
        if (apk && /^\d+\.\d+\.\d+$/.test(next) && newer(next, state.version)) { url = apk; set({ state: 'available', next, message: `Version ${next} is available. It downloads in your browser. Open the file to install it over this one.` }); }
        else set({ state: 'latest' });
      } catch { set({ state: 'error', message: 'Could not check for updates.' }); }
    },
  };
  setTimeout(() => void api.check(), 5000);
  setInterval(() => { if (state.state !== 'available') void api.check(); }, 6 * 3600_000);
  return api;
}
export const updates = desktop?.update ?? (kind === 'android' ? androidUpdates() : undefined);
export const clipper = desktop?.clipper;
/** Answers the web clipper. */
export function onClipper(h: { notebooks: () => string[]; clip: (c: Clip) => Promise<void> }) {
  desktop?.onAsk(async (type, data) => { if (type === 'notebooks') return h.notebooks(); if (type === 'clip') return h.clip(data as Clip); throw new Error('Unknown request'); });
}
/** Calls back with whatever other Android apps share with this one, also when that is what started the app. */
export function onShared(f: (s: Shared, read: (index: number) => Promise<Uint8Array>) => Promise<void>) {
  if (kind !== 'android') return;
  let busy = Promise.resolve();
  const take = () => { busy = busy.then(async () => {
    const { shared } = await native.takeShared();
    if (shared) await f(shared, async (index) => fromBase64((await native.readShared({ index })).data));
  }).catch(() => {}); };
  void native.addListener('shared', take); take();
}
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
