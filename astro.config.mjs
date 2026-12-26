import { defineConfig } from 'astro/config';
import offline from './scripts/offline.mjs';

// The page that captures training data for the cell classifier. Only in development.
const lab = {
  name: 'lab',
  hooks: {
    'astro:config:setup': ({ command, injectRoute }) => {
      if (command === 'dev') injectRoute({ pattern: '/lab', entrypoint: './ml/cells/lab.astro' });
    },
  },
};

// SITE_URL is the public address, used for links that must be absolute (sharing image,
// canonical link). BASE_PATH is only needed when the site lives in a subfolder.
export default defineConfig({
  site: process.env.SITE_URL ?? 'https://coldieab.github.io',
  base: process.env.BASE_PATH ?? '/',
  devToolbar: { enabled: false },
  integrations: [offline(), lab],
  build: { inlineStylesheets: 'always' },
  vite: { build: { target: 'es2022', assetsInlineLimit: 0 }, worker: { format: 'es' } },
});
