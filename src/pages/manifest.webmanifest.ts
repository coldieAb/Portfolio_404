import type { APIRoute } from 'astro';
import { person, seo } from '../content/site';
const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
export const GET: APIRoute = () =>
  new Response(
    JSON.stringify({
      name: `${person.name}, ${person.role}`,
      short_name: person.shortName,
      description: seo.description,
      start_url: base,
      scope: base,
      display: 'standalone',
      background_color: '#06070f',
      theme_color: '#06070f',
      icons: [
        { src: `${base}icon-192.png`, sizes: '192x192', type: 'image/png' },
        { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png' },
        { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    }),
    { headers: { 'Content-Type': 'application/manifest+json' } },
  );
