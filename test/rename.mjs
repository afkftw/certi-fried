// Notes written before the rename must still open. Usage: node test/rename.mjs <old executable> <new executable>
import { _electron } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const cfg = mkdtempSync(path.join(tmpdir(), 'rename-'));
const env = { ...process.env, XDG_CONFIG_HOME: cfg, TANSU_HIDDEN: '1' }; delete env.TANSU_DATA;
const open = async (executablePath) => { const app = await _electron.launch({ executablePath, args: [], env }); const page = await app.firstWindow(); page.setDefaultTimeout(8000); await page.waitForSelector('.home'); return { app, page }; };
const [, , before, after] = process.argv;
try {
  const a = await open(before); await a.page.keyboard.press('Control+n'); await a.page.getByLabel('Title').fill('Written before the rename'); await a.page.waitForTimeout(800); await a.app.close();
  const b = await open(after); await b.page.locator('.card', { hasText: 'Written before the rename' }).first().waitFor();
  console.log('ok  old notes open;', await b.page.title(), await b.app.evaluate(({ app }) => app.getPath('userData')).then((p) => path.basename(p))); await b.app.close();
} catch (e) { console.error('FAILED', e); process.exitCode = 1; }
rmSync(cfg, { recursive: true, force: true });
