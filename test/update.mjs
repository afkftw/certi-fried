// Real in-app update between two .deb versions built against a local server.
// The last step needs an administrator, so a stand-in pkexec records the install command instead of running it.
// Usage: node test/update.mjs <old .deb> <folder with the new release> <port>
import { chromium } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const [, , old, dir, port] = process.argv;
const tmp = mkdtempSync(path.join(tmpdir(), 'update-'));
execFileSync('dpkg-deb', ['-x', old, path.join(tmp, 'root')]);
const exe = path.join(tmp, 'root/opt/Certi-Fried/certi-fried');
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const wanted = sha(path.join(dir, readdirSync(dir).find((f) => f.endsWith('.deb'))));
const asked = path.join(tmp, 'asked.txt'); mkdirSync(path.join(tmp, 'bin'));
for (const n of ['pkexec', 'sudo']) writeFileSync(path.join(tmp, 'bin', n), `#!/bin/sh\necho "${n} $*" >> '${asked}'\n`, { mode: 0o755 });
const server = createServer((q, r) => { const f = path.join(dir, path.basename(new URL(q.url, 'http://x').pathname)); if (!existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Length': statSync(f).size }); createReadStream(f).pipe(r); }).listen(+port, '127.0.0.1');
const env = { ...process.env, TANSU_DATA: path.join(tmp, 'data'), TANSU_HIDDEN: '1', PATH: path.join(tmp, 'bin') + ':' + process.env.PATH, XDG_CACHE_HOME: path.join(tmp, 'cache') };
// Only processes running from this test's own copy of the app. (Chromium rewrites its environment, so match the path.)
const cmd = (p) => { try { return readFileSync(`/proc/${p}/cmdline`, 'utf8'); } catch { return ''; } };
const mine = () => readdirSync('/proc').filter((p) => /^\d+$/.test(p) && cmd(p).startsWith(exe)).map(Number);
// Started on its own rather than by Playwright, which would also kill the copy that restarts itself.
const debug = +port + 1;
const attach = async () => {
  for (let i = 0; i < 100; i++) {
    const b = await chromium.connectOverCDP(`http://127.0.0.1:${debug}`).catch(() => null);
    const page = b?.contexts()[0]?.pages()[0];
    if (page) { page.setDefaultTimeout(15000); await page.waitForSelector('.home'); return page; }
    await b?.close(); await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('The app did not open');
};
const main = () => mine().filter((p) => !cmd(p).includes('--type='));
const settle = async () => { for (const p of mine()) try { process.kill(p); } catch {} for (let i = 0; i < 40 && mine().length; i++) await new Promise((r) => setTimeout(r, 100)); };
try {
  spawn(exe, ['--no-sandbox', `--remote-debugging-port=${debug}`], { env, detached: true, stdio: 'ignore' }).unref();
  const a = { page: await attach() }; const first = main();
  await a.page.keyboard.press('Control+n'); await a.page.getByLabel('Title').fill('Kept through the update');
  await a.page.locator('.update', { hasText: 'is available' }).waitFor(); console.log('ok  notices the new version');
  await a.page.locator('.update button').click();
  await a.page.locator('.update', { hasText: 'is ready' }).waitFor(); console.log('ok  downloads it');
  await a.page.locator('.update button').click();
  for (let i = 0; i < 100 && !existsSync(asked); i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 500)); const line = readFileSync(asked, 'utf8').trim(); console.log('    ' + line.replaceAll(tmp, '<tmp>'));
  const deb = /dpkg -i '?(\/.*?\.deb)/.exec(line.replaceAll('\\', ''))[1];
  assert.equal(sha(deb), wanted); console.log('ok  asks to install exactly the published package');
  for (let i = 0; i < 80 && first.some((p) => main().includes(p)); i++) await new Promise((r) => setTimeout(r, 100));
  const page = await attach(); assert(main().length && !main().some((p) => first.includes(p))); console.log('ok  restarts by itself');
  await page.locator('.card', { hasText: 'Kept through the update' }).first().waitFor(); console.log('ok  the note typed just before updating is kept');
} catch (e) { console.error('FAILED', e); process.exitCode = 1; }
await settle(); server.close(); server.closeAllConnections(); rmSync(tmp, { recursive: true, force: true });
process.exit();
