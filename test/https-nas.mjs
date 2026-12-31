// A WebDAV server with a certificate it made itself, like most NAS boxes. Used by the desktop and phone tests.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dav = createRequire(import.meta.url)('webdav-server').v2;

export function makeCertificate() {
  const d = mkdtempSync(path.join(tmpdir(), 'nas-cert-')); const [key, cert] = [path.join(d, 'k.pem'), path.join(d, 'c.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '300', '-subj', '/O=TestNAS/CN=TestNAS', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const fingerprint = execFileSync('openssl', ['x509', '-in', cert, '-noout', '-fingerprint', '-sha256'], { encoding: 'utf8' }).split('=')[1].trim();
  return { key: readFileSync(key), cert: readFileSync(cert), fingerprint };
}
export async function startNas(folder, certificate, port = 0) {
  const users = new dav.SimpleUserManager(); const user = users.addUser('me', 'testpass1', false);
  const priv = new dav.SimplePathPrivilegeManager(); priv.setRights(user, '/', ['all']);
  const server = new dav.WebDAVServer({ port, https: certificate, httpAuthentication: new dav.HTTPBasicAuthentication(users), privilegeManager: priv, requireAuthentification: true });
  const nas = { requests: 0, port: 0, stop: async () => {} };
  server.beforeRequest((_ctx, next) => { nas.requests++; next(); });
  await new Promise((ok) => server.setFileSystem('/', new dav.PhysicalFileSystem(folder), ok));
  const s = await new Promise((ok) => server.start(ok));
  nas.port = s.address().port;
  nas.stop = () => new Promise((ok) => { s.closeAllConnections?.(); server.stop(ok); });
  return nas;
}
