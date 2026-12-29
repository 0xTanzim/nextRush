import { appFetch } from '../_test-fetch';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';

describe('root-mounted option-differing child routers', () => {
  it('preserves request case for a case-sensitive child mounted at / under a case-insensitive parent', async () => {
    const parent = createRouter({ caseSensitive: false });
    const child = createRouter({ caseSensitive: true });
    child.get('/Item', (ctx) => ctx.json({ path: ctx.path, originalPath: ctx.originalPath }));

    const app = createApp({ router: parent });
    app.route('/', child);
    await app.ready();

    const hit = await appFetch(app, new Request('http://localhost/Item'));
    expect(hit.status).toBe(200);
    await expect(hit.json()).resolves.toEqual({ path: '/Item', originalPath: '/Item' });

    const miss = await appFetch(app, new Request('http://localhost/item'));
    expect(miss.status).toBe(404);

    await app.close();
  });
});
