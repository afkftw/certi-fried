// Receives pages from the browser extension. Listens on this computer only, and only for holders of the connection code.
const http = require('node:http');
const crypto = require('node:crypto');
const dns = require('node:dns/promises');
const net = require('node:net');

const MAX_BODY = 20 * 1024 * 1024;
const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_IMAGES = 60;
const MAX_TOTAL = 80 * 1024 * 1024;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg' };

const inside = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) inside.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) inside.addSubnet(a, n, 'ipv6');
const isInside = (ip) => { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); return v4 ? inside.check(v4[1], 'ipv4') : inside.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4'); };

/** A page must not make us fetch things from the home network, unless the page itself lives there. */
async function reachable(url, pageHost) {
  if (!/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.hostname === pageHost) return true;
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  return ips.length > 0 && !ips.some(isInside);
}
async function image(address, pageHost) {
  let url = new URL(address);
  const signal = AbortSignal.timeout(15000);
  for (let hop = 0; hop < 5; hop++) {
    if (!(await reachable(url, pageHost))) return null;
    const r = await fetch(url, { redirect: 'manual', signal, headers: { Accept: 'image/*' } });
    const to = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && to) { await r.body?.cancel(); url = new URL(to, url); continue; }
    const ext = EXT[(r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()];
    if (!r.ok || !ext || !r.body) { await r.body?.cancel(); return null; }
    const parts = []; let size = 0;
    for await (const c of r.body) { size += c.length; if (size > MAX_IMAGE) return null; parts.push(c); }
    return { ext, data: new Uint8Array(Buffer.concat(parts)) };
  }
  return null;
}
async function images(markdown, pageHost) {
  const urls = [...new Set([...markdown.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]))];
  const out = []; let total = 0;
  const todo = urls.slice(0, MAX_IMAGES);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let u; (u = todo.shift());) {
      const got = total < MAX_TOTAL ? await image(u, pageHost).catch(() => null) : null;
      if (got) { total += got.data.length; out.push({ url: u, ...got }); }
    }
  }));
  return { files: out, missed: urls.length - out.length };
}

/** `ask(type, data)` puts a question to the app window and resolves with its answer. */
function makeClipper(read, write, ask) {
  let server; let error = '';
  const conf = () => ({ on: false, port: 41837, token: '', ...read() });
  const state = () => { const c = conf(); return { on: c.on, code: c.on && !error ? `${c.port}-${c.token}` : '', error }; };
  const ours = (given, token) => { const [a, b] = [given, `Bearer ${token}`].map((s) => crypto.createHash('sha256').update(String(s)).digest()); return !!token && crypto.timingSafeEqual(a, b); };

  async function answer(req, res) {
    const { port, token } = conf();
    const origin = req.headers.origin;
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    // Websites may not talk to us at all, whatever they know.
    if (req.headers.host !== `127.0.0.1:${port}` || (origin && !/^(chrome|moz)-extension:\/\/[\w-]+$/.test(origin))) return send(403, { error: 'Not allowed.' });
    if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
      return send(204);
    }
    if (!ours(req.headers.authorization, token)) return send(401, { error: 'Certi-Fried does not know this connection code. Copy the current one from Settings.' });
    if (req.method === 'GET' && req.url === '/info') return send(200, { notebooks: await ask('notebooks') });
    if (req.method !== 'POST' || req.url !== '/clip') return send(404, { error: 'Unknown request.' });
    const parts = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) { send(413, { error: 'This page is too large to save. Select the part you need instead.' }); req.destroy(); return; } parts.push(c); }
    let c; let page;
    try { c = JSON.parse(Buffer.concat(parts).toString('utf8')); page = new URL(c.url); } catch { return send(400, { error: 'The page could not be read.' }); }
    const text = (v, max) => String(v ?? '').slice(0, max);
    const markdown = text(c.markdown, MAX_BODY);
    const pics = await images(markdown, page.hostname);
    await ask('clip', { url: /^https?:$/.test(page.protocol) ? page.href : '', title: text(c.title, 300).replace(/\s+/g, ' ').trim(), markdown, notebook: text(c.notebook, 300), tags: (Array.isArray(c.tags) ? c.tags : []).slice(0, 20).map((t) => text(t, 100)), files: pics.files });
    return send(200, { ok: true, missed: pics.missed });
  }
  const stop = () => new Promise((ok) => { if (!server) return ok(); const s = server; server = undefined; s.closeAllConnections(); s.close(() => ok()); });
  async function start() {
    await stop(); error = '';
    const c = conf();
    if (!c.on) return;
    if (!c.token) write({ ...c, token: crypto.randomBytes(16).toString('hex') });
    for (let port = c.port; port < c.port + 10; port++) {
      const s = http.createServer((req, res) => { answer(req, res).catch((e) => { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: String(e?.message ?? e) })); } else res.destroy(); }); });
      const fail = await new Promise((ok) => { s.once('error', ok); s.listen(port, '127.0.0.1', () => ok(null)); });
      if (!fail) { server = s; if (port !== c.port) write({ ...conf(), port }); return; }
      if (fail.code !== 'EADDRINUSE' && fail.code !== 'EACCES') { error = fail.message; return; }
    }
    error = 'The web clipper could not start because its ports are in use by another program.';
  }
  return {
    start, stop, state,
    async set(on) { write({ ...conf(), on: !!on }); await start(); return state(); },
    async renew() { write({ ...conf(), token: '' }); await start(); return state(); },
  };
}
module.exports = { makeClipper, isInside };
