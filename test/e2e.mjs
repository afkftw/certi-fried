// Drives the real desktop app against a real WebDAV server. Run: npm run build && node test/e2e.mjs [screenshot folder]
import { _electron } from 'playwright';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const dav = createRequire(import.meta.url)('webdav-server').v2;
const shots = process.argv[2];
const tmp = mkdtempSync(path.join(tmpdir(), 'tansu-e2e-'));
const nas = path.join(tmp, 'nas'); mkdirSync(nas);
const users = new dav.SimpleUserManager(); const user = users.addUser('me', 'testpass1', false);
const priv = new dav.SimplePathPrivilegeManager(); priv.setRights(user, '/', ['all']);
const server = new dav.WebDAVServer({ port: 0, httpAuthentication: new dav.HTTPBasicAuthentication(users), privilegeManager: priv, requireAuthentification: true });
await new Promise((ok) => server.setFileSystem('/', new dav.PhysicalFileSystem(nas), ok));
const port = (await new Promise((ok) => server.start(ok))).address().port;
const files = (d = path.join(nas, 'Notes')) => readdirSync(d, { recursive: true }).map(String).filter((f) => /\.\w+$/.test(f)).sort();
const launch = async (name) => {
  const app = await _electron.launch({ ...(process.env.TANSU_APP ? { executablePath: process.env.TANSU_APP, args: [] } : { args: ['.'] }), env: { ...process.env, TANSU_DATA: path.join(tmp, name), TANSU_HIDDEN: '1' } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(name, m.type(), m.text(), m.location().url); });
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.waitForSelector('.home');
  return { app, page };
};
const shot = async (page, n) => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
/** Waits for the empty note, or what is typed next could still land in the one that was open. */
const newNote = async (p) => { await p.keyboard.press('Control+n'); await p.waitForFunction(() => document.querySelector('.note .title')?.value === '' && !document.querySelector('.note .prose')?.textContent); };
const nav = (page, name) => page.locator('.sidebar').getByRole('button', { name, exact: true }).click();
const connect = async (page) => {
  await nav(page, 'Settings');
  await page.getByLabel('Connect using').selectOption('webdav');
  await page.getByLabel('Address', { exact: true }).fill(`http://127.0.0.1:${port}/Notes`);
  await page.getByLabel('User name').fill('me');
  await page.getByLabel('Password', { exact: true }).fill('testpass1');
  await page.getByRole('button', { name: 'Save and sync' }).click();
  await page.locator('.settings p[role=status]', { hasText: /Synced|Up to date/ }).waitFor({ timeout: 10000 });
};
const syncNow = async (page) => { await page.keyboard.press('Control+s'); await page.waitForTimeout(700); await page.locator('.sidebar .sync.idle').waitFor(); };
const step = (s) => console.log('ok  ' + s);
const running = [];
try {
  const a = await launch('a'); running.push(a.app); const p = a.page;
  await shot(p, '0-first-run');
  // nested notebooks
  await p.getByRole('button', { name: 'New notebook', exact: true }).click();
  await p.locator('dialog input').fill('Work'); await p.keyboard.press('Enter');
  await p.getByRole('button', { name: 'Actions for Work' }).click();
  await p.getByRole('menuitem', { name: 'New notebook inside…' }).click();
  await p.locator('dialog input').fill('Projects/Garden shed'); await p.keyboard.press('Enter');
  await p.locator('.list h1', { hasText: 'Garden shed' }).waitFor();
  step('nested notebooks');
  // write a note with every kind of formatting through the editor
  await newNote(p);
  await p.getByLabel('Title').fill('Shed plan: phase 1/2');
  await p.keyboard.press('Enter');
  await p.keyboard.type('# Materials\nSome **bold** and *slanted* text\n[ ] Buy timber\nOrder roof felt\n');
  await p.keyboard.press('Enter');
  await p.keyboard.type('- plain bullet\n');
  await p.keyboard.press('Enter');
  await p.getByRole('button', { name: 'Insert table' }).click();
  await p.keyboard.type('Item'); await p.keyboard.press('Tab'); await p.keyboard.type('Cost');
  await p.locator('.toolbar input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await p.locator('.prose img[src^="blob:"]').waitFor();
  await p.getByLabel('Add tag').fill('home/build'); await p.keyboard.press('Enter');
  await p.waitForTimeout(600);
  await p.getByRole('button', { name: 'Pin to Home' }).click();
  await shot(p, '1-note');
  await nav(p, 'Home');
  await p.getByLabel('Scratch pad', { exact: true }).last().fill('call the timber yard');
  await p.locator('h1').click(); await p.waitForTimeout(300);
  await shot(p, '2-home');
  step('note, formatting, picture, tag, pin, scratch pad');
  await connect(p); step('WebDAV sync');
  await shot(p, '3-settings');
  const f = files(); console.log(f);
  const md = readFileSync(path.join(nas, 'Notes', f.find((x) => x.includes('Shed plan'))), 'utf8');
  console.log(md);
  assert(f.some((x) => x === 'Work/Projects/Garden shed/Shed plan- phase 1-2.md'));
  assert.match(md, /^# Materials$/m); assert.match(md, /\*\*bold\*\*/); assert.match(md, /^- \[ \] Buy timber$/m); assert.match(md, /^- plain bullet$/m); assert.match(md, /\| Item/); assert.match(md, /\]\(\.\.\/\.\.\/\.\.\/_attachments\//);
  // a second computer
  const b = await launch('b'); running.push(b.app); const q = b.page;
  await connect(q); await nav(q, 'All notes');
  await q.locator('.card', { hasText: 'Shed plan' }).click();
  await q.locator('.prose img[src^="blob:"]').waitFor();
  assert.equal(await q.locator('.prose ul[data-type=taskList] li').count(), 2);
  step('second device receives the note with its picture');
  // opening must not rewrite anything
  const before = readFileSync(path.join(nas, 'Notes', 'Work/Projects/Garden shed/Shed plan- phase 1-2.md'), 'utf8');
  await q.locator('.prose h1').click(); await syncNow(q);
  assert.equal(readFileSync(path.join(nas, 'Notes', 'Work/Projects/Garden shed/Shed plan- phase 1-2.md'), 'utf8'), before);
  step('opening a note changes nothing');
  // tick a task on B, see it on A in the open editor
  await nav(q, 'Tasks'); await q.getByRole('checkbox', { name: 'Buy timber' }).click(); await syncNow(q);
  await nav(p, 'All notes'); await p.locator('.card', { hasText: 'Shed plan' }).click(); await syncNow(p);
  await p.locator('.prose li[data-checked=true]', { hasText: 'Buy timber' }).waitFor({ timeout: 5000 });
  step('ticked task reaches the open editor on the other device');
  // conflict
  for (const [w, t] of [[p, 'laptop line'], [q, 'desk line']]) { await nav(w, 'All notes'); await w.locator('.card', { hasText: 'Shed plan' }).first().click(); await w.locator('.prose h1').click(); await w.keyboard.press('End'); await w.keyboard.type(' ' + t); await w.waitForTimeout(500); }
  await syncNow(p); await syncNow(q); await syncNow(p);
  assert.equal(await p.locator('.card', { hasText: 'conflict' }).count(), 1);
  step('conflict keeps both versions');
  // move notebook, restart, search
  await p.getByRole('button', { name: 'Actions for Projects' }).click(); await p.getByRole('menuitem', { name: 'Rename…' }).click();
  await p.locator('dialog input').fill('Builds'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await syncNow(p);
  assert(files().some((x) => x.startsWith('Work/Builds/Garden shed/'))); assert(!readdirSync(path.join(nas, 'Notes/Work')).includes('Projects'));
  step('notebook rename moves the folder on the NAS');
  // inbox (what the IFTTT bridge or a cloud-sync job drops)
  mkdirSync(path.join(nas, 'Notes/_inbox')); writeFileSync(path.join(nas, 'Notes/_inbox/Saved article.txt'), 'https://example.com'); await syncNow(p);
  await p.locator('.card', { hasText: 'Saved article' }).waitFor(); step('inbox import');
  await a.app.close(); running.shift();
  const a2 = await launch('a'); running.push(a2.app); const r = a2.page;
  await r.locator('.card', { hasText: 'Shed plan' }).first().waitFor();
  await r.waitForTimeout(800); assert.equal(await r.locator('.sidebar .sync.idle').count(), 1); // password survived
  step('notes and password survive a restart');
  await r.getByRole('searchbox').fill('tag:home timber'); await r.locator('.list small', { hasText: '2 notes' }).first().waitFor(); step('search');
  await r.getByRole('searchbox').fill('');
  // unmounted share
  rmSync(path.join(nas, 'Notes'), { recursive: true }); mkdirSync(path.join(nas, 'Notes'));
  await r.keyboard.press('Control+s'); await r.locator('.sidebar .sync.error', { hasText: 'Nothing was changed' }).waitFor();
  assert.ok(await r.locator('.card').count() >= 3); step('empty NAS folder does not wipe notes');
  await r.setViewportSize({ width: 390, height: 800 }); await r.waitForTimeout(200);
  await shot(r, '4-phone-list'); await r.locator('.card', { hasText: 'Shed plan' }).first().click(); await shot(r, '5-phone-note');
  await r.getByRole('button', { name: 'Back' }).click(); await r.getByRole('button', { name: 'Open menu' }).click(); await r.waitForTimeout(300); await shot(r, '6-phone-menu');
  await r.locator('.sidebar').getByRole('button', { name: 'Home', exact: true }).click(); await r.waitForTimeout(300); await shot(r, '7-phone-home');
  await r.setViewportSize({ width: 1360, height: 860 }); await r.emulateMedia({ colorScheme: 'dark' }); await shot(r, '8-dark');
} catch (e) { console.error('FAILED', e); process.exitCode = 1; for (const x of running) await shot(await x.firstWindow(), 'fail-' + running.indexOf(x)).catch(() => {}); }
for (const x of running) await x.close();
await new Promise((ok) => server.stop(ok));
rmSync(tmp, { recursive: true, force: true });
