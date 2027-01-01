// The browser extension in a real browser, saving into the real desktop app.
// Usage: npm run build && node scripts/clipper.mjs --zip && node test/clipper.mjs firefox|chromium [screenshot folder]
import { _electron, chromium } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const [, , which = 'firefox', shots] = process.argv; const tmp = mkdtempSync(path.join(tmpdir(), 'clip-')); const nas = path.join(tmp, 'nas'); mkdirSync(nas);
const step = (s) => console.log(`ok  ${which}: ${s}`); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { let last; for (let i = 0; i < 40; i++) { try { const v = await f(); if (v) return v; } catch (e) { last = e; } await wait(250); } throw new Error(`Timed out: ${what} ${last ?? ''}`); };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const para = 'A long paragraph about baking bread, with enough words, commas, and detail that it reads like an article. '.repeat(6);
const html = `<!doctype html><title>Bread at home</title><nav><a href="/x">Menu junk</a></nav><main><article><h1>Bread at home</h1><p id="one">${para}</p><h2>Steps</h2><ul><li>Mix <b>well</b></li><li>Wait (<a href="/wiki/Dough_(bread)">dough</a>)</li></ul><p>${para}</p><img src="/a.png" alt="Loaf"><table><thead><tr><th>Flour</th><th>Water</th></tr></thead><tbody><tr><td>500</td><td>350</td></tr></tbody></table><pre><code>bake(220)</code></pre><p>${para}</p></article></main><footer>Footer junk</footer>`;
const site = http.createServer((q, r) => { if (q.url === '/a.png') { r.setHeader('Content-Type', 'image/png'); r.end(png); } else { r.setHeader('Content-Type', 'text/html'); r.setHeader('Content-Security-Policy', "default-src 'self'"); r.end(html); } });
await new Promise((ok) => site.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${site.address().port}/bread`;

async function firefox() {
  const uuid = '3b0c1e9a-5d0f-4a53-9c55-0c0c0c0c0c0c'; const port = 4700 + Math.floor(Math.random() * 200);
  const snap = (() => { try { return execFileSync('which', ['firefox.geckodriver'], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
  const driver = spawn(snap || 'geckodriver', ['--port', String(port), '--allow-system-access'], { stdio: 'ignore' }); 
  // The Snap package only accepts signals from inside itself.
  const stop = () => { try { if (snap) execFileSync('snap', ['run', '--shell', 'firefox.geckodriver', '-c', `kill ${driver.pid}`], { stdio: 'ignore' }); else driver.kill(); } catch { /* already gone */ } };
  let id = ''; const wd = async (m, p, body) => { const r = await fetch(`http://127.0.0.1:${port}${id ? '/session/' + id : ''}${p}`, { method: m, headers: { 'Content-Type': 'application/json' }, body: m === 'POST' ? JSON.stringify(body ?? {}) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(`${m} ${p}: ${j.value?.message}`); return j.value; };
  await until(() => wd('GET', '/status'), 'geckodriver');
  let s; try { s = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'], prefs: { 'extensions.webextensions.uuids': JSON.stringify({ 'clipper@certi-fried.app': uuid }) } } } } }); } catch (e) { stop(); throw e; } id = s.sessionId;
  await wd('POST', '/moz/addon/install', { addon: readFileSync(`release/${readdirSync('release').filter((f) => /^certi-fried-clipper-.*\.zip$/.test(f)).sort().at(-1)}`).toString('base64'), temporary: true });
  const js = (script, ...args) => wd('POST', '/execute/sync', { script, args });
  let page;
  return {
    version: s.capabilities.browserVersion, js,
    open: async () => { await wd('POST', '/url', { url }); page = await wd('GET', '/window'); },
    popup: async () => {
      const before = await wd('GET', '/window/handles');
      await wd('POST', '/moz/context', { context: 'chrome' });
      await js('gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); return 1', `moz-extension://${uuid}/popup.html`);
      await wd('POST', '/moz/context', { context: 'content' });
      const handle = await until(async () => (await wd('GET', '/window/handles')).find((h) => !before.includes(h)), 'popup tab'); await wd('POST', '/window', { handle });
      await until(() => js('return !!document.getElementById("clip") && document.readyState === "complete"'), 'popup page');
    },
    back: async () => { await wd('DELETE', '/window'); await wd('POST', '/window', { handle: page }); },
    shot: async (f) => writeFileSync(f, Buffer.from(await wd('GET', '/screenshot'), 'base64')),
    close: async () => { await wd('DELETE', '').catch(() => {}); stop(); },
  };
}
async function chrome() {
  const dir = path.resolve('clipper-dist');
  const c = await chromium.launchPersistentContext(path.join(tmp, 'chrome'), { channel: 'chromium', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`] });
  const page = c.pages()[0] ?? (await c.newPage()); let pop; let cur = page;
  const found = await c.newPage(); await found.goto('chrome://extensions'); const ext = await until(() => found.evaluate(() => new Promise((ok) => chrome.developerPrivate.getExtensionsInfo((l) => ok(l[0]?.id)))), 'extension'); await found.close();
  return {
    version: c.browser()?.version() ?? '', js: (script, ...args) => cur.evaluate(([s, a]) => new Function(s)(...a), [script, args]),
    open: async () => { await page.goto(url); cur = page; await page.bringToFront(); }, popup: async () => { pop = await c.newPage(); cur = pop; await pop.goto(`chrome-extension://${ext}/popup.html`); },
    back: async () => { await pop.close(); cur = page; await page.bringToFront(); }, shot: (f) => cur.screenshot({ path: f }), close: () => c.close(),
  };
}
let app; let b;
try {
  const data = path.join(tmp, 'data'); mkdirSync(data); writeFileSync(path.join(data, 'desktop.json'), JSON.stringify({ folder: nas, clipper: { port: which === 'firefox' ? 42600 : 42620 } }));
  const start = async () => { app = await _electron.launch({ args: ['.'], env: { ...process.env, TANSU_DATA: data, TANSU_HIDDEN: '1' } }); const p = await app.firstWindow(); p.setDefaultTimeout(7000); await p.waitForSelector('.home'); await p.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click(); return p; };
  const p = await start(); await p.getByLabel('Connect using').selectOption('folder'); await p.getByLabel('Accept clips from my browser').check();
  const code = await p.locator('section', { hasText: 'Connection code' }).locator('code').innerText();
  b = await (which === 'firefox' ? firefox() : chrome()); await b.open(); step(`starts (${b.version})`);
  const set = (i, v) => b.js('document.getElementById(arguments[0]).value=arguments[1]', i, v); const shown = (i) => until(() => b.js('return !document.getElementById(arguments[0]).hidden', i), `#${i}: ${''}`);
  const submit = (f) => b.js('document.getElementById(arguments[0]).requestSubmit()', f); const status = () => b.js('return document.getElementById("status").textContent');
  const saved = () => until(async () => { const t = await status(); if (/^Saved/.test(t)) return t; if (t && t !== 'Saving…') console.log('   status:', t); return ''; }, 'saving');
  await b.popup(); await shown('pair'); if (shots) await b.shot(path.join(shots, `c1-${which}-pair.png`));
  await set('code', '42600-' + '0'.repeat(32)); await submit('pair'); await until(async () => /does not know|not answering/.test(await status()), 'refusal');
  await set('code', code); await submit('pair'); await shown('clip').catch(async (e) => { throw new Error(`${e.message} status: ${await status()}`); }); step('connects with the code');
  assert.equal(await b.js('return document.querySelector("[name=what]:checked").value'), 'article'); assert.equal(await b.js('return document.getElementById("title").value'), 'Bread at home'); if (shots) await b.shot(path.join(shots, `c2-${which}-clip.png`));
  await set('tags', 'food, bread'); await submit('clip'); assert.equal(await saved(), 'Saved to Certi-Fried.'); await b.back();
  await b.js('getSelection().selectAllChildren(document.querySelector("ul"))'); await b.popup(); await shown('clip'); assert.equal(await b.js('return document.querySelector("[name=what]:checked").value'), 'selection');
  await set('title', 'Just steps'); await submit('clip'); await saved(); await b.back(); await b.popup(); await shown('clip'); await b.js('document.querySelector("[value=link]").click()'); await set('title', 'Only a link'); await submit('clip'); await saved(); step('article, selection and link saved');
  await p.keyboard.press('Control+s'); const read = (n) => until(() => readFileSync(path.join(nas, 'Web clips', n + '.md'), 'utf8'), n);
  const art = await read('Bread at home'); if (process.env.SHOW) console.log(art);
  assert.match(art, /^## Steps$/m); assert.match(art, /^-\s+Mix \*\*well\*\*$/m); assert.match(art, /Dough_%28bread%29\)/); assert.match(art, /!\[Loaf\]\(\.\.\/_attachments\//); assert.match(art, /\| 500 \| 350 \|/); assert.match(art, /^```[\s\S]*bake\(220\)/m); assert.match(art, /- food/); assert.doesNotMatch(art, /junk/);
  const sel = await read('Just steps'); assert.match(sel, /Mix \*\*well\*\*/); assert.doesNotMatch(sel, /baking/); assert.match(await read('Only a link'), /Saved from \[127\.0\.0\.1/); step('notes are clean Markdown with the picture');
  await app.close(); app = undefined; await b.back(); await b.popup(); await until(async () => /not answering/.test(await status()), 'offline message'); step('says so when Certi-Fried is closed');
} catch (e) { console.error('FAILED', e); process.exitCode = 1; if (shots && b) await b.shot(path.join(shots, `c-fail-${which}.png`)).catch(() => {}); }
await b?.close(); await app?.close(); site.close(); rmSync(tmp, { recursive: true, force: true }); process.exit();
