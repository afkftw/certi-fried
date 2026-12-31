import { useSyncExternalStore } from 'react';
import { updates, type UpdateState } from '../platform';

let now: UpdateState = { state: 'unavailable', version: '' };
const subs = new Set<() => void>();
const got = (s: UpdateState) => { now = s; subs.forEach((f) => f()); };
if (updates) { updates.listen(got); void updates.get().then(got); }
const useUpdate = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => now);

/** Blur first, so text still being typed is saved before the app closes. */
const install = () => { (document.activeElement as HTMLElement | null)?.blur(); setTimeout(() => void updates?.install(), 700); };

export function UpdateNotice() {
  const u = useUpdate();
  if (u.state === 'available') return <div className="update"><span>Version {u.next} is available</span><button type="button" className="btn primary" onClick={() => void updates!.download()}>Update</button></div>;
  if (u.state === 'downloading') return <div className="update" role="status"><span>Downloading update, {u.percent ?? 0}%</span></div>;
  if (u.state === 'ready') return <div className="update"><span>Version {u.next} is ready</span><button type="button" className="btn primary" onClick={install}>Restart</button></div>;
  return null;
}

export function UpdateSection() {
  const u = useUpdate();
  if (!updates) return null;
  const text = {
    unavailable: 'This copy cannot update itself.', none: 'Not checked yet.', checking: 'Checking…', latest: 'You have the latest version.',
    available: u.message ?? `Version ${u.next} is available.`, downloading: `Downloading, ${u.percent ?? 0}%`, ready: `Version ${u.next} is ready. Restart to finish. Your computer may ask for your password.`, error: u.message,
  }[u.state];
  return (
    <section className="widget"><h2>Updates</h2>
      <p>Certi-Fried {u.version}</p>
      <p className={u.state === 'error' ? 'warn' : 'muted'} role="status">{text}</p>
      {u.state !== 'unavailable' && <div className="row end">
        {u.state === 'available' || (u.state === 'error' && u.next) ? <button type="button" className="btn primary" onClick={() => void updates!.download()}>Download update</button>
          : u.state === 'ready' ? <button type="button" className="btn primary" onClick={install}>Restart and update</button>
          : <button type="button" className="btn" disabled={u.state === 'checking' || u.state === 'downloading'} onClick={() => void updates!.check()}>Check for updates</button>}
      </div>}
    </section>
  );
}
