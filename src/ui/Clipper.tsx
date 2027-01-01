import { useEffect, useState } from 'react';
import { clipper, type ClipperState } from '../platform';
import { toast } from './bits';

const PAGE = 'https://github.com/afkftw/certi-fried/releases/latest';
export function ClipperSection() {
  const [s, setS] = useState<ClipperState | null>(null);
  useEffect(() => { void clipper?.get().then(setS); }, []);
  if (!clipper || !s) return null;
  return (
    <section className="widget"><h2>Web clipper</h2>
      <p className="muted">Save articles, selections and links from your browser as notes. It works while Certi-Fried is open on this computer.</p>
      <label className="check"><input type="checkbox" checked={s.on} onChange={async (e) => { const on = e.target.checked; setS({ on, code: '', error: '' }); setS(await clipper!.set(on)); }} />Accept clips from my browser</label>
      {s.error && <p className="warn">{s.error}</p>}
      {s.code && <>
        <div className="field"><span>Connection code</span><div className="row"><code>{s.code}</code><button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(s.code).then(() => toast('Copied. Paste it in the clipper.'), () => toast('Could not copy. Select the code instead.'))}>Copy</button></div></div>
        <p className="muted">1. Get <b>certi-fried-clipper</b> from the <a className="link" href={PAGE} target="_blank" rel="noreferrer">download page</a> and add it to your browser. 2. Click its button and paste this code once. Treat the code like a password.</p>
        <p className="muted">Firefox forgets the clipper when it closes, because it only keeps add-ons signed by Mozilla.</p>
        <div className="row end"><button type="button" className="btn" onClick={async () => { setS(await clipper!.renew()); toast('The old code no longer works.'); }}>New code</button></div>
      </>}
    </section>
  );
}
