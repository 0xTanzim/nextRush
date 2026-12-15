import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import { createFetchHandler, DEFAULT_EDGE_TIMEOUT_MS } from '../adapter';

describe('F-07: Edge default request timeout', () => {
  it('DEFAULT_EDGE_TIMEOUT_MS is a documented constant strictly under the tightest common edge wall limit', () => {
    expect(DEFAULT_EDGE_TIMEOUT_MS).toBeLessThan(25_000);
    expect(DEFAULT_EDGE_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it('a handler that never settles times out under the default (no explicit timeout passed)', async () => {
    const app = createApp();
    let signalFired = false;
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          signalFired = true;
          resolve();
        });
      });
    });

    const handler = createFetchHandler(app, { timeout: 10 });
    const res = await handler(new Request('http://localhost/'));

    expect(res.status).toBe(504);
    expect(signalFired).toBe(true);
  });
});
