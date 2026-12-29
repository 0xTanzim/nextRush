import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';

import { createApp } from '@nextrush/core';
import { trace } from '../runtime';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

describe('AX trace() parity with appFetch(app, )', () => {
  it('preserves async handler return values and records settled status/headers for sync return values', async () => {
    const app = createApp({ router: createCompilableTestRouter() });

    app.get('/async-json', (async () => ({ ok: true, mode: 'async' })) as never);
    app.get('/sync-json', (() => ({ ok: true, mode: 'sync' })) as never);

    const asyncFetch = await appFetch(app, new Request('http://localhost/async-json'));
    expect(asyncFetch.status).toBe(200);
    expect(await asyncFetch.json()).toEqual({ ok: true, mode: 'async' });

    const asyncTrace = await trace(app, '/async-json', { method: 'GET' });
    expect(asyncTrace.status).toBe(200);
    expect(asyncTrace.body).toEqual({ ok: true, mode: 'async' });
    expect(asyncTrace.hops.some((h) => h.responded)).toBe(true);

    const syncTrace = await trace(app, '/sync-json', { method: 'GET' });
    expect(syncTrace.status).toBe(200);
    expect(syncTrace.body).toEqual({ ok: true, mode: 'sync' });
    expect(syncTrace.hops.some((h) => h.responded)).toBe(true);
  });
});
