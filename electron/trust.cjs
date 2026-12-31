// Lets the user approve one exact certificate for one host, for devices that make their own (most NAS boxes do).
// Everything else still needs a certificate this computer trusts.
const { session } = require('electron');

/** Electron gives "sha256/<base64>"; people compare the hex form their NAS or browser shows. */
const hex = (fp) => Buffer.from(String(fp).replace(/^sha256\//, ''), 'base64').toString('hex').toUpperCase().replace(/(..)(?=.)/g, '$1:');

function makeTrust(read, write) {
  const seen = new Map(); // host -> the certificate that was just refused
  let count = 0;
  let ses;
  const fresh = () => {
    // Chromium caches verdicts per session, so a changed decision needs a new one. It lives in memory only.
    ses = session.fromPartition(`net-${++count}`);
    ses.setCertificateVerifyProc((req, done) => {
      if (req.errorCode === 0) return done(-3);
      const c = req.certificate;
      const fingerprint = hex(c.fingerprint);
      const pin = read()[req.hostname];
      if (pin && pin.fingerprint === fingerprint) return done(0);
      seen.set(req.hostname, { host: req.hostname, fingerprint, name: c.subjectName || c.issuerName || '', expires: new Date(c.validExpiry * 1000).toISOString(), changed: !!pin });
      done(-3); // keep Chromium's own refusal
    });
  };
  fresh();
  return {
    fetch: (url, init) => ses.fetch(url, init),
    refused: (host) => seen.get(host),
    list: () => Object.entries(read()).map(([host, p]) => ({ host, ...p })),
    /** Only a certificate this app itself just met can be approved, and only by the fingerprint that was shown. */
    accept(host, fingerprint) {
      const c = seen.get(host);
      if (!c || c.fingerprint !== fingerprint) return false;
      write({ ...read(), [host]: { fingerprint: c.fingerprint, name: c.name, expires: c.expires } });
      seen.delete(host);
      fresh();
      return true;
    },
    forget(host) { const p = { ...read() }; delete p[host]; write(p); fresh(); },
  };
}
module.exports = { makeTrust };
