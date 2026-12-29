import { appFetch } from '../_test-fetch';
import { bodyParser } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { compression } from '@nextrush/compression';

describe('HTTP QUERY response compression & 304 handling in @nextrush/compression', () => {
  it('compresses large QUERY responses and leaves 304 Not Modified bodyless', async () => {
    const app = createApp();
    const router = createRouter();

    router.query('/search', (ctx) => {
      if (ctx.get('if-none-match') === '"q-1"') {
        ctx.status = 304;
        return;
      }
      ctx.set('ETag', '"q-1"');
      ctx.set('Content-Location', '/search?id=1');
      ctx.json({ received: ctx.body, pad: 'a'.repeat(4096) });
    });

    app.use(bodyParser());
    app.use(compression({ threshold: 128 }));
    app.route('/', router);

    const res200 = await appFetch(app, 
      new Request('http://localhost/search', {
        method: 'QUERY',
        headers: {
          'content-type': 'application/json',
          'accept-encoding': 'gzip',
        },
        body: JSON.stringify({ q: 'compressed' }),
      })
    );
    expect(res200.status).toBe(200);
    expect(res200.headers.get('content-encoding')).toBe('gzip');
    expect(res200.headers.get('content-location')).toBe('/search?id=1');
    const decompressed = gunzipSync(new Uint8Array(await res200.arrayBuffer())).toString('utf8');
    const parsed = JSON.parse(decompressed) as { received: unknown; pad: string };
    expect(parsed.received).toEqual({ q: 'compressed' });

    const res304 = await appFetch(app, 
      new Request('http://localhost/search', {
        method: 'QUERY',
        headers: {
          'content-type': 'application/json',
          'accept-encoding': 'gzip',
          'if-none-match': '"q-1"',
        },
        body: JSON.stringify({ q: 'compressed' }),
      })
    );
    expect(res304.status).toBe(304);
    expect(await res304.text()).toBe('');
  });
});
