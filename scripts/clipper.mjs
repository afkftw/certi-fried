// Builds the browser extension into clipper-dist and, where zip exists, release/certi-fried-clipper-<version>.zip
import { build } from 'vite';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
await build({ configFile: false, logLevel: 'warn', publicDir: false, build: { outDir: 'clipper-dist', emptyOutDir: true, target: 'es2022', lib: { entry: 'clipper/extract.js', formats: ['iife'], name: 'certiFriedClip', fileName: () => 'extract.js' } } });
// A page script must put its name on the global object itself to be found by the next call.
writeFileSync('clipper-dist/extract.js', readFileSync('clipper-dist/extract.js', 'utf8') + '\nglobalThis.certiFriedClip=certiFriedClip;\n');
for (const f of ['popup.html', 'popup.css', 'popup.js']) copyFileSync(`clipper/${f}`, `clipper-dist/${f}`);
copyFileSync('public/icon.png', 'clipper-dist/icon.png');
writeFileSync('clipper-dist/manifest.json', JSON.stringify({ ...JSON.parse(readFileSync('clipper/manifest.json', 'utf8')), version }, null, 2));
if (process.argv.includes('--zip')) {
  mkdirSync('release', { recursive: true });
  const out = `release/certi-fried-clipper-${version}.zip`;
  rmSync(out, { force: true });
  execFileSync('zip', ['-qr', `../${out}`, '.'], { cwd: 'clipper-dist' });
  console.log(out);
}
