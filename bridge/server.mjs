// Optional: lets IFTTT's "Make a web request" action create notes.
// Writes each request as a Markdown file into <notes folder>/_inbox, where Certi-Fried picks it up.
//   TANSU_TOKEN=<long random text> TANSU_NOTES=/path/to/Notes node server.mjs
import { createServer } from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const { TANSU_TOKEN: token = '', TANSU_NOTES: notes, PORT = '8787' } = process.env;
if (token.length < 20 || !notes) { console.error('Set TANSU_TOKEN (20 characters or more) and TANSU_NOTES.'); process.exit(1); }
const digest = (s) => createHash('sha256').update(s).digest();
const inbox = path.join(notes, '_inbox');
const LIMIT = 1024 * 1024;

const server = createServer(async (req, res) => {
  const end = (code, text) => { res.writeHead(code, { 'Content-Type': 'text/plain', Connection: 'close' }); res.end(text + '\n'); };
  try {
    const given = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!timingSafeEqual(digest(given), digest(token))) return end(401, 'Wrong token');
    if (req.method !== 'POST') return end(405, 'Use POST');
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > LIMIT) return end(413, 'Too large'); chunks.push(c); }
    const raw = Buffer.concat(chunks).toString('utf8');
    let note = { body: raw };
    if (/json/.test(req.headers['content-type'] ?? '')) try { note = JSON.parse(raw); } catch { return end(400, 'Not valid JSON'); }
    const text = (v) => (v == null ? '' : String(v));
    const body = text(note?.body); const title = text(note?.title).replace(/\s+/g, ' ').trim() || body.trim().split('\n')[0].slice(0, 80) || 'Untitled';
    const tags = (Array.isArray(note?.tags) ? note.tags.map(text) : text(note?.tags).split(',')).map((t) => t.trim()).filter(Boolean);
    // JSON strings are valid YAML, so nothing in a value can break out of the header.
    const head = [`title: ${JSON.stringify(title)}`, `created: ${JSON.stringify(new Date().toISOString())}`, tags.length && `tags: ${JSON.stringify(tags)}`, note?.notebook && `notebook: ${JSON.stringify(text(note.notebook))}`].filter(Boolean).join('\n');
    await mkdir(inbox, { recursive: true });
    const name = title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'note';
    const tmp = path.join(inbox, `.${randomUUID()}.tmp`);
    await writeFile(tmp, `---\n${head}\n---\n\n${body}\n`);
    await rename(tmp, path.join(inbox, `${name} ${randomUUID().slice(0, 8)}.md`));
    end(201, 'Saved');
  } catch (e) { console.error(e); if (!res.headersSent) end(500, 'Could not save'); }
});
server.requestTimeout = 15000;
server.listen(+PORT, () => console.log(`Listening on ${server.address().port}`));
