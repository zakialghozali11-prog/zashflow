import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WWW = path.join(ROOT, 'www');

const FILES = [
  'index.html',
  'niza.html',
  'styles.css',
  'app.js',
  'reminder-worker.js',
  'manifest.json',
  'manifest-niza.json',
  'icon.svg',
  'icon-pink.svg',
  'icon-light.svg',
  'icon-dark.svg',
  'icon-pink-light.svg',
  'icon-pink-dark.svg',
  'icon-blue.png',
  'icon-pink.png',
  'icon-blue-any.png',
  'icon-pink-any.png',
  'badge.png',
  'blank.png'
];

function copyDirRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.rmSync(WWW, { recursive: true, force: true });
fs.mkdirSync(WWW, { recursive: true });

let count = 0;
for (const rel of FILES) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required web asset: ${rel}`);
  }
  fs.copyFileSync(src, path.join(WWW, rel));
  count++;
}

// Copy modular frontend services (e.g., src/services/notificationManager.js)
copyDirRecursive(path.join(ROOT, 'src'), path.join(WWW, 'src'));

console.log(`Built ZashFlow web bundle -> ${WWW} (${count} root assets + src/)`);
