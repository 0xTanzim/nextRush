import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const SITE_URL =
  process.env['NEXT_PUBLIC_SITE_URL'] ?? 'https://nextrush.dev';

const apiCatalog = {
  linkset: [
    {
      anchor: SITE_URL,
      'service-desc': [
        {
          href: `${SITE_URL}/openapi.json`,
          type: 'application/json',
        },
      ],
      'service-doc': [
        {
          href: `${SITE_URL}/docs`,
          type: 'text/html',
        },
      ],
      status: [
        {
          href: `${SITE_URL}/health`,
          type: 'application/json',
        },
      ],
    },
  ],
};

const OUT_DIR = path.resolve(here, '../public/.well-known');
const OUT = path.resolve(OUT_DIR, 'api-catalog');

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT, `${JSON.stringify(apiCatalog, null, 2)}\n`);

console.log(`[api-catalog] wrote ${OUT} — 1 catalog entry, ${SITE_URL}`);
