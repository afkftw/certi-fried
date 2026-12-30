import { ChangedError, type Listing, type Remote } from './remote';

export interface HttpRequest { method: string; url: string; headers: Record<string, string>; body?: Uint8Array }
export interface HttpResponse { status: number; headers: Record<string, string>; body: Uint8Array }
export type Http = (r: HttpRequest) => Promise<HttpResponse>;

const PROPS = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getetag/><d:getlastmodified/><d:getcontentlength/></d:prop></d:propfind>';
const unxml = (s: string) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'i').exec(xml);
  return m ? unxml(m[1].trim()) : '';
};
const hidden = (name: string) => /^[.@#]/.test(name);

interface Entry { path: string; dir: boolean; sig: string; etag: string; mtime: string }

export class WebDav implements Remote {
  private root: URL;
  private auth: Record<string, string>;
  constructor(private http: Http, url: string, user: string, password: string) {
    this.root = new URL(url.replace(/\/*$/, '/'));
    if (!/^https?:$/.test(this.root.protocol)) throw new Error('The address must start with http:// or https://');
    this.auth = user ? { Authorization: 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`))) } : {};
  }
  private url(path: string, dir = false) {
    const p = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    return this.root.href + p + (dir && p ? '/' : '');
  }
  private async req(method: string, path: string, o: { headers?: Record<string, string>; body?: Uint8Array; ok?: number[]; dir?: boolean } = {}) {
    const r = await this.http({ method, url: this.url(path, o.dir), headers: { ...this.auth, ...o.headers }, body: o.body });
    if ((r.status >= 200 && r.status < 300) || o.ok?.includes(r.status)) return r;
    if (r.status === 412 || r.status === 423) throw new ChangedError(path);
    if (r.status === 401) throw new Error('The NAS rejected the user name or password.');
    if (r.status === 403) throw new Error(`The NAS does not allow this account to access "${path || '/'}".`);
    if (r.status === 507) throw new Error('The NAS is out of space.');
    throw new Error(`The NAS answered ${r.status} to ${method} "${path || '/'}".`);
  }
  private async propfind(path: string, depth: '0' | '1', dir: boolean): Promise<Entry[] | null> {
    const r = await this.req('PROPFIND', path, { dir, headers: { Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' }, body: new TextEncoder().encode(PROPS), ok: [404] });
    if (r.status === 404) return null;
    if (r.status !== 207) throw new Error('That address does not answer as a WebDAV folder.');
    const xml = new TextDecoder().decode(r.body);
    const out: Entry[] = [];
    for (const m of xml.matchAll(/<(?:[\w-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
      const x = m[1];
      const rel = this.relative(tag(x, 'href'));
      if (rel === null) continue;
      const etag = tag(x, 'getetag');
      const mod = tag(x, 'getlastmodified');
      const d = new Date(mod);
      out.push({
        path: rel, etag, dir: /<(?:[\w-]+:)?collection[\s/>]/i.test(x),
        // Servers often mark an ETag weak for a second after a write; the value itself stays the same.
        sig: etag.replace(/^W\//, '') || `${mod}|${tag(x, 'getcontentlength')}`,
        mtime: isNaN(+d) ? new Date(0).toISOString() : d.toISOString(),
      });
    }
    return out;
  }
  private relative(href: string): string | null {
    const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
    // Some servers forget to escape these two.
    href = href.replace(/#/g, '%23').replace(/\?/g, '%3F');
    const p = decode(new URL(href, this.root).pathname).replace(/\/+$/, '');
    const base = decode(this.root.pathname).replace(/\/+$/, '');
    if (p === base) return '';
    return p.startsWith(base + '/') ? p.slice(base.length + 1) : null;
  }
  async list(): Promise<Listing> {
    const out: Listing = { files: [], dirs: [] };
    const top = await this.propfind('', '1', true);
    if (!top) {
      const r = await this.req('MKCOL', '', { dir: true, ok: [409] });
      if (r.status === 409) throw new Error('The folder in that address does not exist on the NAS, and neither does its parent.');
      return out;
    }
    let level = [top];
    while (level.length) {
      const dirs: string[] = [];
      for (const entries of level) for (const e of entries) {
        if (!e.path || e.path.split('/').some(hidden) || out.dirs.includes(e.path)) continue;
        if (e.dir) { out.dirs.push(e.path); dirs.push(e.path); } else out.files.push({ path: e.path, sig: e.sig, mtime: e.mtime });
      }
      level = [];
      for (let i = 0; i < dirs.length; i += 6) {
        const got = await Promise.all(dirs.slice(i, i + 6).map(async (d) => {
          const e = await this.propfind(d, '1', true);
          // A folder vanishing mid-listing must not read as "its notes were deleted".
          if (!e) throw new Error('The notes folder changed while it was being read. Try again.');
          return e.filter((x) => x.path !== d);
        }));
        level.push(...got);
      }
    }
    return out;
  }
  private async stat(path: string) {
    return (await this.propfind(path, '0', false))?.[0] ?? null;
  }
  async read(path: string) {
    const r = await this.req('GET', path, { ok: [404], headers: { 'Cache-Control': 'no-cache' } });
    return r.status === 404 ? null : r.body;
  }
  async write(path: string, data: Uint8Array, expect: string | null) {
    const cur = await this.stat(path);
    if ((cur?.sig ?? null) !== expect) throw new ChangedError(path);
    const guard: Record<string, string> = !cur ? { 'If-None-Match': '*' } : cur.etag && !cur.etag.startsWith('W/') ? { 'If-Match': cur.etag } : {};
    await this.req('PUT', path, { body: data, headers: { 'Content-Type': path.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'application/octet-stream', ...guard } });
    const after = await this.stat(path);
    if (!after) throw new Error(`The NAS did not keep "${path}".`);
    return after.sig;
  }
  async remove(path: string, expect?: string) {
    const cur = await this.stat(path);
    if (!cur) return;
    if (expect !== undefined && cur.sig !== expect) throw new ChangedError(path);
    await this.req('DELETE', path, { ok: [404] });
  }
  async mkdir(path: string) { await this.req('MKCOL', path, { dir: true, ok: [405] }); }
  async rmdir(path: string) {
    // DELETE is recursive in WebDAV, so look inside first.
    const inside = await this.propfind(path, '1', true);
    if (!inside || inside.some((e) => e.path !== path)) return;
    await this.req('DELETE', path, { dir: true, ok: [404] });
  }
}
