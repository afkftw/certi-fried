import { _electron } from 'playwright';

const within = (ms, p, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what)), ms).unref())]);
/**
 * Opens the desktop app with its own data folder and an invisible window. On machines without a screen that window now and
 * then never draws, although the page works; then it is opened again. A page that does not answer is a failure of the app.
 */
export async function launch(data) {
  for (let i = 1; ; i++) {
    const app = await _electron.launch({ ...(process.env.TANSU_APP ? { executablePath: process.env.TANSU_APP, args: [] } : { args: ['.'] }), env: { ...process.env, TANSU_DATA: data, TANSU_HIDDEN: '1' } });
    const page = await app.firstWindow();
    page.on('pageerror', (e) => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
    await page.waitForSelector('.home', { state: 'attached', timeout: 15000 });
    const draws = await within(10000, page.evaluate(() => new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(() => ok(true))); setTimeout(() => ok(false), 5000); })), 'The app does not answer');
    if (draws) return { app, page };
    console.log('    the invisible window does not draw, opening it again'); await app.close();
    if (i === 4) throw new Error('The invisible window never drew anything');
  }
}
