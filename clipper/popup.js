const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
let tab; let page; let code = '';

const say = (text, bad = false) => { $('status').textContent = text; $('status').className = bad ? 'bad' : ''; };
function show(id) { for (const f of ['pair', 'clip']) $(f).hidden = f !== id; }

async function call(path, body) {
  const [, port, token] = /^(\d{4,5})-([0-9a-f]{32})$/.exec(code) ?? [];
  if (!port) throw new Error('That is not a connection code. Copy it from Settings in Certi-Fried.');
  let r;
  try {
    r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'omit', headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  } catch { throw Object.assign(new Error('Certi-Fried is not answering. Open it on this computer and check that the web clipper is on in Settings.'), { offline: true }); }
  const a = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(a.error || 'Certi-Fried did not accept this.'), { refused: r.status === 401 });
  return a;
}
function failed(e) {
  say(e.message, true);
  $('again').hidden = !e.offline; $('unpair').hidden = !e.refused;
}
const inPage = async (func, ...args) => {
  await api.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract.js'] });
  const [r] = await api.scripting.executeScript({ target: { tabId: tab.id }, func, args });
  if (!r || r.error || !r.result) throw new Error('This page could not be read.');
  return r.result;
};
async function findTab() {
  const [t] = await api.tabs.query({ active: true, currentWindow: true });
  if (t && t.url !== location.href && !(t.url ?? '').startsWith(location.origin)) return t;
  // Opened as a page of its own instead of as a popup.
  const rest = (await api.tabs.query({ currentWindow: true })).filter((x) => x.id !== t?.id);
  return rest.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
}

async function start() {
  say(''); $('again').hidden = $('unpair').hidden = true;
  const saved = await api.storage.local.get(['code', 'notebook']);
  code = saved.code ?? '';
  if (!code) { show('pair'); $('code').focus(); return; }
  show('');
  let app;
  try { app = await call('/info'); } catch (e) { failed(e); return; }
  tab = await findTab();
  try { page = await inPage(() => globalThis.certiFriedClip.info()); } catch {
    page = tab && /^https?:/.test(tab.url ?? '') ? { title: tab.title, url: tab.url, unreadable: true } : null;
    if (!page) { say('The browser does not let extensions read this page.', true); return; }
  }
  $('title').value = page.title || page.url;
  $('notebook').value = saved.notebook ?? 'Web clips';
  $('notebooks').replaceChildren(...app.notebooks.map((n) => Object.assign(document.createElement('option'), { value: n })));
  const radio = (v) => document.querySelector(`[value=${v}]`);
  radio('selection').disabled = !page.selection; radio('article').disabled = !!page.unreadable;
  radio(page.selection ? 'selection' : page.unreadable ? 'link' : 'article').checked = true;
  show('clip'); $('save').focus();
}

$('pair').addEventListener('submit', async (e) => {
  e.preventDefault(); code = $('code').value.trim();
  try { await call('/info'); await api.storage.local.set({ code }); await start(); } catch (x) { say(x.message, true); }
});
$('clip').addEventListener('submit', async (e) => {
  e.preventDefault(); $('save').disabled = true; say('Saving…');
  try {
    const what = document.querySelector('[name=what]:checked').value;
    const { markdown } = what === 'link' ? { markdown: '' } : await inPage((w) => globalThis.certiFriedClip.extract(w), what);
    const notebook = $('notebook').value.trim();
    const r = await call('/clip', { url: page.url, title: $('title').value.trim() || page.url, markdown, notebook, tags: $('tags').value.split(',').map((t) => t.trim()).filter(Boolean) });
    await api.storage.local.set({ notebook });
    show(''); say(r.missed ? `Saved. ${r.missed} ${r.missed === 1 ? 'picture' : 'pictures'} could not be copied and will load from the website.` : 'Saved to Certi-Fried.');
  } catch (x) { failed(x); } finally { $('save').disabled = false; }
});
$('again').addEventListener('click', () => void start());
$('unpair').addEventListener('click', async () => { await api.storage.local.remove('code'); void start(); });
void start();
