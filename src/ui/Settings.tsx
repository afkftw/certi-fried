import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { store, useStore, type Settings as Prefs } from '../core/store';
import { newId } from '../core/model';
import { safePath } from '../core/markdown';
import { cleanKey, validEvent, type Rule } from '../core/ifttt';
import { currentFolder, getSecret, kind, pickFolder, setSecret } from '../platform';
import { confirm, toast, when } from './bits';
import { UpdateSection } from './Update';
import { AskTrust, TrustedList } from './Trust';
import { ClipperSection } from './Clipper';

const NOT_KEPT = 'No system keyring was found, so this is only remembered until Certi-Fried closes.';

export function Settings() {
  const { settings: s, status, iftttLog, outbox } = useStore();
  const [url, setUrl] = useState(s.sync.url);
  const [user, setUser] = useState(s.sync.user);
  const [pass, setPass] = useState('');
  const [hasPass, setHasPass] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  useEffect(() => { void getSecret('webdav').then((v) => setHasPass(!!v)); void getSecret('ifttt').then((v) => setHasKey(!!v)); void currentFolder().then(setFolder); }, []);
  const setSync = (p: Partial<Prefs['sync']>) => store.set({ sync: { ...s.sync, ...p } });
  const setRule = (id: string, p: Partial<Rule>) => store.set({ rules: s.rules.map((r) => (r.id === id ? { ...r, ...p } : r)) });

  const connect = async () => {
    try {
      const u = new URL(url.trim());
      if (u.username || u.password) throw new Error('Put the user name and password in their own fields, not in the address.');
      if (pass) { if (!(await setSecret('webdav', pass))) toast(NOT_KEPT); setPass(''); setHasPass(true); }
      await setSync({ url: url.trim(), user: user.trim() });
      await store.syncNow(); // waits for one already running with the old details
      await store.syncNow();
    } catch (e) { toast((e as Error).message.replace(/^Failed to construct 'URL'.*/, 'Enter a full address, starting with http:// or https://')); }
  };
  return (
    <div className="home narrow settings">
      <header><h1>Settings</h1></header>

      <section className="widget"><h2>Sync with your NAS</h2>
        <p className="muted">Every note is a Markdown file in a normal folder on your NAS. Use the same folder on each device.</p>
        <label className="field"><span>Connect using</span><select value={s.sync.mode} onChange={async (e) => { await setSync({ mode: e.target.value as Prefs['sync']['mode'] }); store.resetStatus(); }}>
          <option value="off">Not syncing</option><option value="webdav">WebDAV</option>{kind === 'desktop' && <option value="folder">Folder or mounted share</option>}</select></label>
        {s.sync.mode === 'webdav' && <form onSubmit={(e) => { e.preventDefault(); void connect(); }}>
          <label className="field"><span>Address</span><input type="url" inputMode="url" required placeholder="https://nas.local:5006/home/Notes" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <label className="field"><span>User name</span><input autoComplete="off" autoCapitalize="none" value={user} onChange={(e) => setUser(e.target.value)} /></label>
          <label className="field"><span>Password</span><input type="password" autoComplete="off" placeholder={hasPass ? 'Saved. Type to replace it' : ''} value={pass} onChange={(e) => setPass(e.target.value)} /></label>
          {/^http:/i.test(url.trim()) && <p className="warn">With http:// your password and notes travel unencrypted. That is only reasonable inside your home network or a VPN.</p>}
          {kind === 'web' && <p className="warn">In a browser, most NAS devices refuse WebDAV requests. Use the desktop or Android app to sync.</p>}
          <div className="row end"><button className="btn primary">Save and sync</button></div>
        </form>}
        {s.sync.mode === 'folder' && <div className="field"><span>Folder</span><div className="row"><code>{folder ?? 'None chosen'}</code><button type="button" className="btn" onClick={async () => { const f = await pickFolder(); if (f) { setFolder(f); await store.syncNow(); await store.syncNow(); } }}>Choose…</button></div></div>}
        {s.sync.mode !== 'off' && <>
          <label className="field"><span>Check for changes every</span><select value={s.sync.minutes} onChange={(e) => void setSync({ minutes: +e.target.value })}>{[1, 5, 15, 60].map((m) => <option key={m} value={m}>{m} {m === 1 ? 'minute' : 'minutes'}</option>)}</select></label>
          {s.sync.mode === 'webdav' && status.certificate && <AskTrust c={status.certificate} />}
          <p className={status.state === 'error' ? 'warn' : 'muted'} role="status">{status.message}{status.at && status.state !== 'busy' ? ` (${when(status.at)})` : ''}</p>
          <div className="row end"><button type="button" className="btn" onClick={async () => { if (await confirm('Forget sync history?', 'Use this after switching to another notes folder. The next sync merges both sides, and nothing is deleted. Notes that differ are kept twice.', 'Forget history')) { await store.forgetSync(); await store.syncNow(); } }}>Forget sync history</button><button type="button" className="btn" onClick={() => void store.syncNow()}>Sync now</button></div>
          {s.sync.mode === 'webdav' && <TrustedList />}
        </>}
      </section>

      <section className="widget"><h2>IFTTT</h2>
        <p className="muted">Send notes to other apps through IFTTT’s Webhooks service, which needs a paid IFTTT plan. In IFTTT, create an applet with the trigger “Receive a web request” and the same event name as the rule here. It receives the title as Value1, the text as Value2, and the notebook and tags as Value3.</p>
        <form className="field" onSubmit={async (e) => { e.preventDefault(); try { const kept = await setSecret('ifttt', cleanKey(key)); setHasKey(!!cleanKey(key)); setKey(''); toast(kept ? 'Key saved on this device.' : NOT_KEPT); } catch (x) { toast((x as Error).message); } }}>
          <span>Webhooks key</span><div className="row"><input type="password" autoComplete="off" aria-label="Webhooks key" placeholder={hasKey ? 'Saved. Paste to replace it' : 'From ifttt.com/maker_webhooks, Documentation'} value={key} onChange={(e) => setKey(e.target.value)} /><button className="btn" disabled={!key.trim()}>Save</button></div>
        </form>
        {s.rules.map((r) => <fieldset key={r.id} className="rule">
          <div className="row"><label className="check"><input type="checkbox" checked={r.enabled} onChange={(e) => void setRule(r.id, { enabled: e.target.checked })} />On</label><span className="grow" />
            <button type="button" className="mini" disabled={!hasKey || !validEvent(r.event)} onClick={async () => { const x = await store.testIfttt(r.event); toast(x.ok ? 'IFTTT accepted the test. Check the app your applet writes to.' : x.message); }}>Send test</button>
            <button type="button" className="icon-btn" aria-label="Delete rule" onClick={() => void store.set({ rules: s.rules.filter((x) => x.id !== r.id) })}><Trash2 size={16} /></button></div>
          <label className="field"><span>When a note</span><select value={r.when} onChange={(e) => void setRule(r.id, { when: e.target.value as Rule['when'] })}><option value="tag">gets a tag</option><option value="created">is created</option><option value="updated">is edited</option></select></label>
          {r.when === 'tag' && <label className="field"><span>Tag</span><input value={r.tag} onChange={(e) => void setRule(r.id, { tag: e.target.value.trim().replace(/^#/, '') })} /></label>}
          <label className="field"><span>In notebook</span><select value={r.notebook} onChange={(e) => void setRule(r.id, { notebook: e.target.value })}><option value="">Any</option>{[...new Set([...store.notebooks, r.notebook].filter(Boolean))].map((n) => <option key={n}>{n}</option>)}</select></label>
          <label className="field"><span>Event name</span><input value={r.event} aria-invalid={!validEvent(r.event)} onChange={(e) => void setRule(r.id, { event: e.target.value.trim() })} /></label>
          {!validEvent(r.event) && <p className="warn">Use only letters, numbers and underscores.</p>}
          <label className="field"><span>Send text as</span><select value={r.format} onChange={(e) => void setRule(r.id, { format: e.target.value as Rule['format'] })}><option value="html">Formatted (HTML)</option><option value="markdown">Markdown</option><option value="text">Plain text</option></select></label>
        </fieldset>)}
        <div className="row"><button type="button" className="btn" onClick={() => void store.set({ rules: [...s.rules, { id: newId(), enabled: true, when: 'tag', tag: 'share', notebook: '', event: 'certifried_note', format: 'html' }] })}><Plus size={16} />Add rule</button></div>
        <p className="muted">Notes go out about a minute after you stop typing. The key and rules stay on this device, so set them up on each device you write on. Images are not sent.</p>
        <p className="muted">To bring notes in, have a service save .txt or .md files to the <code>_inbox</code> folder next to your notes. They become notes in “Inbox”.</p>
        {!!outbox.length && <p className="warn">{outbox.length} waiting to be sent.</p>}
        {!!iftttLog.length && <details><summary>Recent activity</summary><ul className="log">{iftttLog.map((l, i) => <li key={i} className={l.ok ? '' : 'bad'}><span>{l.title} → {l.event}</span><small>{l.message}, {when(l.at)}</small></li>)}</ul></details>}
      </section>

      <ClipperSection />

      <section className="widget"><h2>This device</h2>
        <label className="field"><span>Your name, for the greeting</span><input value={s.name} onChange={(e) => void store.set({ name: e.target.value })} /></label>
        <label className="field"><span>Device name, for conflict copies</span><input value={s.device} onChange={(e) => void store.set({ device: e.target.value.replace(/[\\/]/g, '-') })} /></label>
        <label className="field"><span>Appearance</span><select value={s.theme} onChange={(e) => void store.set({ theme: e.target.value as Prefs['theme'] })}><option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
        <label className="field"><span>Notebook for daily notes</span><input defaultValue={s.daily} key={s.daily} onBlur={(e) => void store.set({ daily: safePath(e.target.value) || 'Daily' })} /></label>
        <p className="muted">A note called “Daily note” in the “Templates” notebook becomes the starting point for each day.</p>
        <p className="muted">Keyboard: Ctrl+N new note, Ctrl+D today’s note, Ctrl+K search, Ctrl+S sync now.</p>
      </section>
      <UpdateSection />
    </div>
  );
}
