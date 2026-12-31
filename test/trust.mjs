// "Trust this NAS" in the real desktop app. Usage: npm run build && node test/trust.mjs [screenshot folder]
import { _electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { makeCertificate, startNas } from './https-nas.mjs';
const shots = process.argv[2];
const tmp = mkdtempSync(path.join(tmpdir(), 'trust-')); const folder = path.join(tmp, 'nas'); mkdirSync(folder);
const [one, two] = [makeCertificate(), makeCertificate()];
let nas = await startNas(folder, one);
const step = (s) => console.log('ok  ' + s);
let app; let p;
const open = async () => {
  app = await _electron.launch({ ...(process.env.TANSU_APP ? { executablePath: process.env.TANSU_APP, args: [] } : { args: ['.'] }), env: { ...process.env, TANSU_DATA: path.join(tmp, 'data'), TANSU_HIDDEN: '1' } });
  p = await app.firstWindow(); p.setDefaultTimeout(7000); p.on('pageerror', (e) => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
  await p.setViewportSize({ width: 1200, height: 860 }); await p.waitForSelector('.home');
  await p.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
};
const ask = () => p.getByRole('group', { name: 'Certificate' });
const synced = () => p.locator('.settings p[role=status]', { hasText: /Synced|Up to date/ }).first().waitFor();
const shot = (n) => (shots ? p.screenshot({ path: path.join(shots, n + '.png') }) : undefined);
try {
  await open();
  await p.getByLabel('Connect using').selectOption('webdav');
  await p.getByLabel('Address', { exact: true }).fill(`https://127.0.0.1:${nas.port}/Notes`);
  await p.getByLabel('User name').fill('me'); await p.getByLabel('Password', { exact: true }).fill('testpass1');
  await p.getByRole('button', { name: 'Save and sync' }).click();
  await ask().getByText('Is this your NAS?').waitFor();
  assert.equal(await ask().locator('code').innerText(), one.fingerprint); assert.equal(nas.requests, 0); assert(!existsSync(path.join(folder, 'Notes')));
  await shot('t1-ask'); step('unknown certificate: asks, shows the real fingerprint, sends nothing');
  await ask().getByRole('button', { name: 'Trust this NAS' }).click(); await synced(); assert.equal(await ask().count(), 0); assert(existsSync(path.join(folder, 'Notes/_tansu.json')));
  await p.getByText('Trusted certificate for 127.0.0.1').waitFor(); await shot('t2-trusted'); step('trusted: syncs');
  await app.close(); await open(); await synced(); assert.equal(await ask().count(), 0); step('still trusted after a restart');
  const { port } = nas; await nas.stop(); nas = await startNas(folder, two, port);
  await p.getByRole('button', { name: 'Sync now' }).click(); await ask().getByText('The certificate of your NAS has changed').waitFor();
  assert.equal(await ask().locator('code').innerText(), two.fingerprint); assert.equal(nas.requests, 0);
  await shot('t3-changed'); step('changed certificate: stops, warns, sends nothing');
  await ask().getByRole('button', { name: 'Trust new certificate…' }).click(); await p.locator('dialog').getByRole('button', { name: 'Cancel' }).click(); assert.equal(nas.requests, 0);
  await ask().getByRole('button', { name: 'Trust new certificate…' }).click(); await p.locator('dialog').getByRole('button', { name: 'Trust new certificate' }).click(); await synced(); step('new certificate needs a second confirmation, then syncs');
  await p.getByRole('button', { name: 'Stop trusting' }).click(); const before = nas.requests; await p.getByRole('button', { name: 'Sync now' }).click(); await ask().getByText('Is this your NAS?').waitFor(); assert.equal(nas.requests, before); step('stop trusting takes effect at once');
} catch (e) { console.error('FAILED', e); process.exitCode = 1; await shot('t-fail'); }
await app?.close(); await nas.stop(); rmSync(tmp, { recursive: true, force: true }); process.exit();
