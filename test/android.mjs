// Drives the debug build on a connected phone or emulator, syncing with a WebDAV server on this computer.
// Usage: node test/android.mjs <debug.apk> <screenshot folder>
import { _android } from 'playwright';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { makeCertificate, startNas } from './https-nas.mjs';
const dav = createRequire(import.meta.url)('webdav-server').v2;
const [, , apk, shots] = process.argv; mkdirSync(shots, { recursive: true });
const PKG = 'app.tansu.notes';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', timeout: 120000 });
// Leaves this program free to answer as the NAS in the meantime, which the plain version does not.
const adbLater = async (...a) => (await promisify(execFile)('adb', a, { encoding: 'utf8', timeout: 10000 })).stdout;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nas = mkdtempSync(path.join(tmpdir(), 'phone-nas-'));
const users = new dav.SimpleUserManager(); const user = users.addUser('me', 'testpass1', false);
const priv = new dav.SimplePathPrivilegeManager(); priv.setRights(user, '/', ['all']);
const server = new dav.WebDAVServer({ port: 0, httpAuthentication: new dav.HTTPBasicAuthentication(users), privilegeManager: priv, requireAuthentification: true });
await new Promise((ok) => server.setFileSystem('/', new dav.PhysicalFileSystem(nas), ok));
const port = (await new Promise((ok) => server.start(ok))).address().port;
const step = (s) => console.log('ok  ' + s);
let device;
const stuck = (windows) => [...new Set([...windows.matchAll(/Application (?:Not Responding|Error): ([\w.]+)/g)].map((m) => m[1]))];
/** Closes messages about other apps that stopped. One about this app is a failure. */
const clearScreen = async () => {
  for (let i = 0; i < 8; i++) {
    const apps = stuck(adb('shell', 'dumpsys', 'window', 'windows')); if (!apps.length) return;
    assert(!apps.includes(PKG), 'Android says that Certi-Fried stopped responding'); console.log('    closing a message about', apps.join(', '));
    for (const a of apps) adb('shell', 'am', 'force-stop', a);
    adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS'); await wait(700);
  }
  throw new Error('A message from Android could not be closed');
};
const press = async (key) => { await clearScreen(); adb('shell', 'input', 'keyevent', key); };
try {
  // The emulator's own home screen sometimes hangs, and Android's message about it swallows the next key press.
  // Android reads this setting when its configuration changes, so change something.
  adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1');
  adb('shell', 'cmd', 'uimode', 'night', 'yes'); adb('shell', 'cmd', 'uimode', 'night', 'no');
  adb('install', '-r', apk);
  // A phone that has just started may still be joining Wi-Fi, and cannot reach this computer until it has.
  const online = async () => { try { return /Wifi is connected/i.test(await adbLater('shell', 'cmd wifi status')) && /^HTTP/.test(await adbLater('shell', `printf 'GET / HTTP/1.0\\r\\n\\r\\n' | timeout 5 nc 10.0.2.2 ${port}`)); } catch { return false; } };
  const since = Date.now(); while (!(await online())) { if (Date.now() - since > 90000) throw new Error('The phone never reached this computer over Wi-Fi: ' + adb('shell', 'cmd wifi status').slice(0, 300)); await wait(1000); }
  console.log(`    phone online after ${Math.round((Date.now() - since) / 1000)} s`);
  [device] = await _android.devices(); device.setDefaultTimeout(60000);
  const shot = async (n) => { await clearScreen(); await device.screenshot({ path: path.join(shots, n + '.png') }); };
  const attach = async () => {
    // Name this exact process: right after a restart the stopped one is still listed under the same package.
    const pid = adb('shell', 'pidof', PKG).trim();
    const page = await (await device.webView({ socketName: `webview_devtools_remote_${pid}` })).page(); page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
    await page.waitForSelector('.app'); return page;
  };
  const start = async () => { adb('shell', 'am', 'force-stop', PKG); adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`); const page = await attach(); await page.waitForSelector('.home'); return page; };
  let p = await start(); await wait(1500); await shot('1-home'); step('starts');
  const menu = async (name) => { await p.getByRole('button', { name: 'Open menu' }).click(); await p.locator('.sidebar').getByRole('button', { name, exact: true }).click(); };
  await menu('Settings');
  await p.getByLabel('Connect using').selectOption('webdav');
  await p.getByLabel('Address', { exact: true }).fill(`http://10.0.2.2:${port}/Notes`);
  await p.getByLabel('User name').fill('me'); await p.getByLabel('Password', { exact: true }).fill('testpass1');
  await p.getByRole('button', { name: 'Save and sync' }).click();
  const synced = () => p.locator('.settings p[role=status]', { hasText: /Synced|Up to date/ }).first().waitFor();
  await synced(); await shot('2-settings'); step('connects to WebDAV');
  await menu('All notes'); await p.locator('.fab').click();
  await p.getByLabel('Title').fill('From the phone'); await p.locator('.prose').click(); await p.keyboard.type('Typed **on** Android'); await wait(1200); await shot('3-note');
  const file = path.join(nas, 'Notes', 'From the phone.md');
  for (let i = 0; i < 40; i++) { try { if (/Typed/.test(readFileSync(file, 'utf8'))) break; } catch {} await wait(500); }
  assert.match(readFileSync(file, 'utf8'), /Typed/); step('note reaches the NAS as Markdown: ' + readdirSync(path.join(nas, 'Notes')).join(', '));
  await press('4'); await wait(500); await press('4'); await wait(800);
  await p.locator('.list').waitFor(); step('back button returns to the list');
  mkdirSync(path.join(nas, 'Notes/Work/Deep'), { recursive: true }); writeFileSync(path.join(nas, 'Notes/Work/Deep/From the NAS.md'), 'hello phone');
  p = await start(); // password must come back from the keystore
  await p.locator('.card', { hasText: 'From the NAS' }).first().waitFor(); await wait(500); await shot('4-home-synced'); step('password survives a restart, nested note arrives');
  await menu('Settings');
  const updates = p.locator('section', { has: p.getByRole('heading', { name: 'Updates' }) }); const good = updates.getByText(/latest version|is available/);
  for (let i = 0; i < 4 && !(await good.waitFor({ timeout: 10000 }).then(() => true, () => false)); i++) { console.log('    updates:', await updates.locator('p').last().innerText()); await updates.getByRole('button', { name: 'Check for updates' }).click({ timeout: 2000 }).catch(() => {}); }
  // GitHub limits how often one address may ask, and its own test machines share addresses. Only that excuses a missing answer.
  const github = await fetch('https://api.github.com/repos/afkftw/certi-fried/releases/latest'); const limited = [403, 429].includes(github.status); console.log('    GitHub answers this machine with', github.status);
  if (await good.count()) await good.waitFor(); else { assert(limited, 'the update check failed although GitHub answers'); await updates.getByText('Could not check for updates.').waitFor(); console.log('    SKIPPED: GitHub is limiting this machine, so the app could only say that it could not check'); }
  step('update check: ' + await p.locator('section', { has: p.getByRole('heading', { name: 'Updates' }) }).locator('p').allInnerTexts().then((t) => t.join(' | ')));
  // The same notes folder over https, with a certificate the server made itself.
  const [one, two] = [makeCertificate(), makeCertificate()]; let secure = await startNas(nas, one);
  const ask = () => p.getByRole('group', { name: 'Certificate' });
  await p.getByLabel('Address', { exact: true }).fill(`https://10.0.2.2:${secure.port}/Notes`); await p.getByRole('button', { name: 'Save and sync' }).click();
  await ask().getByText('Is this your NAS?').waitFor(); assert.equal(await ask().locator('code').innerText(), one.fingerprint); assert.equal(secure.requests, 0); await shot('6-trust'); step('https: asks about an unknown certificate, sends nothing');
  await ask().getByRole('button', { name: 'Trust this NAS' }).click(); await synced(); assert(secure.requests > 0); step('https: syncs once trusted');
  p = await start(); await menu('Settings'); await synced(); assert.equal(await ask().count(), 0); step('https: still trusted after a restart');
  const { port: same } = secure; await secure.stop(); secure = await startNas(nas, two, same);
  await p.getByRole('button', { name: 'Sync now' }).click(); await ask().getByText('The certificate of your NAS has changed').waitFor(); assert.equal(await ask().locator('code').innerText(), two.fingerprint); assert.equal(secure.requests, 0); await shot('7-changed'); step('https: stops when the certificate changes');
  // Share from other apps: into the running app, then a picture that starts it.
  const title = () => p.getByLabel('Title').inputValue(); const until = async (f, what) => { for (let i = 0; i < 40; i++) { if (await f().catch(() => false)) return; await wait(300); } throw new Error('Timed out: ' + what); };
  adb('shell', `am start -W -a android.intent.action.SEND -t text/plain --es android.intent.extra.SUBJECT 'Good read' --es android.intent.extra.TEXT 'https://example.com/a_(b)' -n ${PKG}/.MainActivity`);
  await until(async () => (await title()) === 'Good read', 'shared link'); await p.locator('.prose a', { hasText: 'Good read' }).waitFor(); await shot('8-shared-link'); step('share: a link becomes a note');
  writeFileSync(path.join(shots, 'pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  adb('push', path.join(shots, 'pic.png'), '/sdcard/Pictures/holiday.png'); adb('shell', 'content', 'call', '--uri', 'content://media', '--method', 'scan_file', '--arg', '/sdcard/Pictures/holiday.png');
  const row = adb('shell', `content query --uri content://media/external/images/media --projection _id:_display_name`).split('\n').find((l) => l.includes('holiday.png')) ?? ''; const uri = `content://media/external/images/media/${/_id=(\d+)/.exec(row)?.[1]}`; console.log('   ', uri);
  adb('shell', 'am', 'force-stop', PKG);
  // The data address is only there to carry the read permission, which a real share sheet adds by itself.
  adb('shell', `am start -W -a android.intent.action.SEND -d ${uri} -t image/png --eu android.intent.extra.STREAM ${uri} --grant-read-uri-permission -n ${PKG}/.MainActivity`);
  p = await attach(); await until(async () => (await title()) === 'holiday', 'shared picture'); await p.locator('.prose img[src^="blob:"]').waitFor(); await shot('9-shared-picture'); step('share: a picture starts the app and becomes a note');
  await press('3'); await wait(800); adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`); await wait(1500); await menu('All notes').catch(() => {}); assert.equal(await p.locator('.card', { hasText: 'holiday' }).count(), 1); step('share: reopening the app does not repeat it');
  await p.evaluate(() => dispatchEvent(new PopStateEvent('popstate', { state: { view: 'calendar' } }))); await p.locator('.days [aria-current=date]').waitFor(); await shot('10-calendar'); step('calendar opens');
  await p.evaluate(() => window.open('https://example.com/', '_blank', 'noopener')); await wait(4000);
  const top = adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((l) => /ResumedActivity/.test(l)) ?? ''; console.log('   ', top.trim());
  assert(!top.includes(PKG)); step('links open outside the app');
} catch (e) {
  console.error('FAILED', e); process.exitCode = 1;
  await device?.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {});
  console.log('messages on screen:', (() => { try { return stuck(adb('shell', 'dumpsys', 'window', 'windows')).join(', ') || 'none'; } catch { return 'unknown'; } })());
  console.log('app process:', (() => { try { return adb('shell', 'pidof', PKG).trim(); } catch { return 'not running'; } })());
  console.log(adb('logcat', '-d', '-t', '2000').split('\n').filter((l) => /Capacitor|AndroidRuntime|chromium|tansu/i.test(l)).slice(-60).join('\n'));
}
await device?.close(); server.stop(() => process.exit());
