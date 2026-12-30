// File operations confined to the notes folder the user picked.
const fs = require('node:fs/promises');
const path = require('node:path');

const sigOf = (st) => `${Math.round(st.mtimeMs)}-${st.size}`;
const CHANGED = Symbol('changed');

function makeFolder(root) {
  const at = (p) => {
    const full = path.resolve(root, ...String(p).split('/'));
    if (full !== root && !full.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) throw new Error('Path is outside the notes folder.');
    return full;
  };
  const stat = (p) => fs.stat(at(p)).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
  return {
    async list() {
      const out = { files: [], dirs: [] };
      const walk = async (rel) => {
        for (const e of await fs.readdir(at(rel), { withFileTypes: true })) {
          if (/^[.@#]/.test(e.name)) continue;
          const p = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) { out.dirs.push(p); await walk(p); }
          else if (e.isFile()) {
            const st = await stat(p);
            if (st) out.files.push({ path: p, sig: sigOf(st), mtime: st.mtime.toISOString() });
          }
        }
      };
      await walk('');
      return out;
    },
    read: (p) => fs.readFile(at(p)).then((b) => new Uint8Array(b), (e) => { if (e.code === 'ENOENT') return null; throw e; }),
    async write(p, data, expect) {
      const cur = await stat(p);
      if ((cur ? sigOf(cur) : null) !== expect) throw CHANGED;
      const full = at(p);
      const tmp = path.join(path.dirname(full), `.tansu-${process.pid}-${Date.now()}.tmp`);
      try {
        await fs.writeFile(tmp, data);
        await fs.rename(tmp, full);
      } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
      return sigOf(await fs.stat(full));
    },
    async remove(p, expect) {
      const cur = await stat(p);
      if (!cur) return;
      if (expect !== undefined && sigOf(cur) !== expect) throw CHANGED;
      await fs.unlink(at(p));
    },
    mkdir: async (p) => { await fs.mkdir(at(p), { recursive: true }); },
    // rmdir refuses to remove a folder that still has something in it.
    rmdir: (p) => fs.rmdir(at(p)).catch((e) => { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e; }),
  };
}
module.exports = { makeFolder, CHANGED };
