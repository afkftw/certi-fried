import { useEffect, useState } from 'react';
import { store, useStore } from '../core/store';
import { trust, type Certificate } from '../platform';
import { confirm, toast } from './bits';

const day = (iso: string) => new Date(iso).toLocaleDateString([], { dateStyle: 'medium' });

/** Shown when the NAS presents a certificate nobody vouches for. */
export function AskTrust({ c }: { c: Certificate }) {
  const accept = async () => {
    if (c.changed && !(await confirm('Trust the new certificate?', `Only do this if you know why the certificate of ${c.host} changed, for example after a NAS update or reset.`, 'Trust new certificate'))) return;
    if (!(await trust?.accept(c.host, c.fingerprint))) toast('The certificate changed in the meantime. Check the new one.');
    await store.syncNow();
  };
  return (
    <div className={`trust ${c.changed ? 'changed' : ''}`} role="group" aria-label="Certificate">
      <h3>{c.changed ? 'The certificate of your NAS has changed' : 'Is this your NAS?'}</h3>
      <p>{c.changed
        ? 'It is not the one you trusted before. That happens after a NAS update or reset, but it can also mean another device is posing as your NAS. Your password was not sent.'
        : 'It uses a certificate it made itself, so nobody else can vouch for it. That is normal for a NAS at home. Do this the first time on your own network. Your password has not been sent yet.'}</p>
      <dl className="info"><dt>Address</dt><dd>{c.host}</dd><dt>Name</dt><dd>{c.name || 'Not given'}</dd><dt>Valid until</dt><dd>{day(c.expires)}</dd></dl>
      <span className="muted">SHA-256 fingerprint</span><code>{c.fingerprint}</code>
      <div className="row end"><button type="button" className={`btn ${c.changed ? 'danger' : 'primary'}`} onClick={() => void accept()}>{c.changed ? 'Trust new certificate…' : 'Trust this NAS'}</button></div>
    </div>
  );
}

export function TrustedList() {
  const { status } = useStore();
  const [list, setList] = useState<Certificate[]>([]);
  const load = () => void trust?.list().then(setList);
  useEffect(load, [status.state]);
  if (!list.length) return null;
  return <div className="trusted">{list.map((c) => (
    <div key={c.host} className="row"><span className="muted grow" title={c.fingerprint}>Trusted certificate for {c.host}</span>
      <button type="button" className="mini" onClick={async () => { await trust!.forget(c.host); load(); toast(`${c.host} is no longer trusted.`); }}>Stop trusting</button></div>
  ))}</div>;
}
