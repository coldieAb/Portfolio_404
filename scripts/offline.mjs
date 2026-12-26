// An Astro integration that writes a service worker after each build. After one visit the
// whole site, networks included, opens without a connection.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP = /(^404\.html|\.map|^robots\.txt|^sitemap\.xml|^og\.png|^_headers|^peek\/)/;

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) out.push(...(e.isDirectory() ? await walk(join(dir, e.name)) : [join(dir, e.name)]));
  return out;
}

export default function offline() {
  let base = '/';
  return {
    name: 'offline',
    hooks: {
      'astro:config:done': ({ config }) => void (base = config.base.replace(/\/?$/, '/')),
      'astro:build:done': async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const hash = createHash('sha256');
        const files = [];
        for (const f of (await walk(root)).sort()) {
          const name = relative(root, f).split(sep).join('/');
          if (SKIP.test(name) || name === 'sw.js') continue;
          hash.update(name).update(await readFile(f));
          files.push(name === 'index.html' ? '' : name);
        }
        const version = hash.digest('hex').slice(0, 10);
        await writeFile(join(root, 'sw.js'), worker(version, base, files));
        logger.info(`${files.length} files available offline (${version})`);
      },
    },
  };
}

const worker = (version, base, files) => `// Written by scripts/offline.mjs
const CACHE = 'site-${version}';
const BASE = '${base}';
const FILES = ${JSON.stringify(files)};
// Some servers send "Vary: Origin", which would make scripts and fonts miss their saved copies
const SAVED = { ignoreSearch: true, ignoreVary: true };
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(BASE + f, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('site-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  // Pages: newest first, saved copy when offline. Everything else is fingerprinted or versioned: saved copy first.
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match(BASE, SAVED)) ?? Response.error()));
    return;
  }
  e.respondWith(caches.match(e.request, SAVED).then((hit) => hit ?? fetch(e.request)));
});
`;
