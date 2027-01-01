// Calendar, daily notes, version history and the web clipper's receiving end in the real desktop app.
// Usage: npm run build && node test/features.mjs [screenshot folder]
import { _electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const shots = process.argv[2]; const tmp = mkdtempSync(path.join(tmpdir(), 'features-')); const nas = path.join(tmp, 'nas'); mkdirSync(nas);
const step = (s) => console.log('ok  ' + s); const running = [];
const launch = async (name) => {
  const data = path.join(tmp, name); mkdirSync(data); writeFileSync(path.join(data, 'desktop.json'), JSON.stringify({ folder: nas, clipper: { port: 42500 } }));
  const app = await _electron.launch({ ...(process.env.TANSU_APP ? { executablePath: process.env.TANSU_APP, args: [] } : { args: ['.'] }), env: { ...process.env, TANSU_DATA: data, TANSU_HIDDEN: '1' } }); running.push(app);
  const p = await app.firstWindow(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
  await p.setViewportSize({ width: 1280, height: 860 }); await p.waitForSelector('.home'); await nav(p, 'Settings'); await p.getByLabel('Connect using').selectOption('folder'); return p;
};
/** Waits for the empty note, or what is typed next could still land in the one that was open. */
const newNote = async (p) => { await p.keyboard.press('Control+n'); await p.waitForFunction(() => document.querySelector('.note .title')?.value === '' && !document.querySelector('.note .prose')?.textContent); };
const nav = (p, name) => p.locator('.sidebar').getByRole('button', { name, exact: true }).click();
const sync = async (p) => { await p.keyboard.press('Control+s'); await p.waitForTimeout(500); await p.locator('.sidebar .sync.idle').waitFor(); };
const shot = (p, n) => (shots ? p.screenshot({ path: path.join(shots, n + '.png') }) : undefined);
const d = new Date(); const two = (n) => String(n).padStart(2, '0'); const today = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const site = http.createServer((q, r) => { if (q.url === '/a.png') { r.setHeader('Content-Type', 'image/png'); r.end(png); } else { r.statusCode = 404; r.end(); } }); await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
try {
  const a = await launch('a'); await sync(a);
  await nav(a, 'Home'); await a.getByRole('button', { name: 'Today’s note' }).click();
  assert.equal(await a.getByLabel('Title').inputValue(), today); await a.locator('.prose').click(); await a.keyboard.type('Morning run'); await a.waitForTimeout(600); await sync(a);
  assert.match(readFileSync(path.join(nas, 'Daily', today + '.md'), 'utf8'), /id: daily-.*[\s\S]*Morning run/); step('today’s note is a dated file in Daily');
  await newNote(a); await a.getByLabel('Title').fill('Other note'); await a.waitForTimeout(300);
  await nav(a, 'Calendar'); const day = (p, x) => p.locator(`[data-day="${x}"]`);
  assert.match(await day(a, today).getAttribute('aria-label'), /daily note, 1 note/); await a.locator('.card', { hasText: 'Morning run' }).waitFor(); await a.locator('.card', { hasText: 'Other note' }).waitFor(); await shot(a, 'f1-calendar');
  await a.getByRole('button', { name: 'Next month' }).click(); await a.locator('.days [aria-pressed=true]').focus(); await a.keyboard.press('ArrowLeft'); const other = await a.locator('.days [aria-pressed=true]').getAttribute('data-day');
  assert.equal(await a.locator('.card').count(), 0); await a.getByRole('button', { name: 'Start a note for this day' }).click(); assert.equal(await a.getByLabel('Title').inputValue(), other);
  await nav(a, 'Calendar'); await a.keyboard.press('Control+d'); assert.equal(await a.getByLabel('Title').inputValue(), today); await a.locator('.prose', { hasText: 'Morning run' }).waitFor(); step('calendar: counts, keyboard, other days, no duplicates');
  // history
  const long = Array.from({ length: 12 }, (_, i) => `Line ${i} of something worth keeping`).join('\n');
  await newNote(a); await a.getByLabel('Title').fill('Precious'); await a.getByRole('button', { name: 'Note actions' }).click(); await a.getByRole('menuitem', { name: 'Edit as Markdown' }).click();
  const md = a.getByLabel('Markdown', { exact: true }); await md.fill('first'); await md.fill(long); await md.fill('oops'); await a.waitForTimeout(400); await sync(a);
  assert.equal(readdirSync(path.join(nas, '_attachments/_history')).length >= 2, true);
  const b = await launch('b'); await sync(b); await nav(b, 'All notes'); await b.locator('.card', { hasText: 'Precious' }).click(); await b.locator('.prose', { hasText: 'oops' }).waitFor();
  await b.getByRole('button', { name: 'Note actions' }).click(); await b.getByRole('menuitem', { name: 'Version history…' }).click(); await b.getByText('From another device').first().waitFor();
  await b.locator('.diff del', { hasText: 'Line 3 of' }).waitFor(); await b.locator('.diff ins', { hasText: 'oops' }).waitFor(); await shot(b, 'f2-history');
  await b.getByRole('button', { name: 'Restore this version' }).click(); await b.locator('.prose', { hasText: 'Line 3 of' }).waitFor(); await sync(b); await sync(a);
  assert.equal(await md.inputValue(), long); assert.equal(await b.locator('.card', { hasText: 'Precious' }).count(), 1); step('text deleted on one device comes back on the other');
  await b.getByRole('button', { name: 'Note actions' }).click(); await b.getByRole('menuitem', { name: 'Version history…' }).click(); await b.locator('.history .pick-list button').first().waitFor(); await b.getByRole('button', { name: 'Full text' }).click(); await b.locator('.history pre', { hasText: 'oops' }).waitFor(); await b.getByRole('button', { name: 'Close' }).click(); step('the replaced version is kept too');
  // clipper
  await nav(a, 'Settings'); await a.getByLabel('Accept clips from my browser').check(); const code = await a.locator('section', { hasText: 'Connection code' }).locator('code').innerText(); const [port, token] = code.split('-'); await shot(a, 'f3-clipper');
  const call = (p, o = {}) => new Promise((ok, no) => { const q = http.request({ host: '127.0.0.1', port, path: p, method: o.body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...o.headers } }, (r) => { let t = ''; r.on('data', (c) => { t += c; }); r.on('end', () => ok({ status: r.statusCode, body: t, headers: r.headers })); }); q.on('error', no); q.end(o.body && JSON.stringify(o.body)); });
  assert.equal((await call('/info')).status, 200); assert.equal((await call('/info', { headers: { Authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await call('/info', { headers: { Origin: 'https://evil.example' } })).status, 403); assert.equal((await call('/info', { headers: { Host: `evil.example:${port}` } })).status, 403); step('clipper refuses websites and wrong codes');
  const base = `http://127.0.0.1:${site.address().port}`;
  const r = await call('/clip', { headers: { Origin: 'moz-extension://abc-1' }, body: { url: base + '/p', title: 'A clip', markdown: `Hello\n\n![x](${base}/a.png) ![y](${base}/no.png)`, notebook: 'Web clips', tags: ['#read'] } });
  assert.equal(r.status, 200); assert.equal(JSON.parse(r.body).missed, 1);
  const s = await call('/clip', { body: { url: 'https://example.com/', title: 'Sneaky', markdown: `![x](${base}/a.png)`, notebook: '', tags: [] } }); assert.equal(JSON.parse(s.body).missed, 1); step('a page elsewhere cannot make the app fetch from this network');
  await nav(a, 'All notes'); await a.locator('.card', { hasText: 'A clip' }).click(); await a.locator('.prose img[src^="blob:"]').waitFor(); await a.locator('.tag', { hasText: 'read' }).waitFor(); await sync(a);
  assert.match(readFileSync(path.join(nas, 'Web clips/A clip.md'), 'utf8'), /source: http[\s\S]*\.\.\/_attachments\//); step('a clip becomes a note with its picture');
  await nav(a, 'Settings'); await a.getByLabel('Accept clips from my browser').uncheck(); await a.waitForTimeout(200); await assert.rejects(call('/info')); step('switched off means off');
  await a.setViewportSize({ width: 390, height: 800 }); await a.getByRole('button', { name: 'Open menu' }).click(); await nav(a, 'Calendar'); await a.waitForTimeout(300); await shot(a, 'f4-calendar-phone');
  assert.ok(existsSync(nas));
} catch (e) { console.error('FAILED', e); process.exitCode = 1; for (const [i, x] of running.entries()) await shot(await x.firstWindow(), 'f-fail-' + i); }
for (const x of running) await x.close(); site.close(); rmSync(tmp, { recursive: true, force: true }); process.exit();
