import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createTelemetry } from '@nextrush/telemetry';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Next.js mount-mismatch diagnostics stay read-only under telemetry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs onRequestStart/onRequestEnd once for a mount-mismatched 404 and never executes the stripped-path handler', async () => {
    let handlerHits = 0;
    let requestStarts = 0;
    let requestEnds = 0;

    const tel = createTelemetry({
      serviceName: 'nextjs-mount-mismatch',
      sampling: { ratio: 1 },
    });
    const baseStart = tel.observer.onRequestStart.bind(tel.observer);
    const baseEnd = tel.observer.onRequestEnd.bind(tel.observer);
    tel.observer.onRequestStart = ((ctx, startNs) => {
      requestStarts += 1;
      return baseStart(ctx, startNs);
    }) as typeof tel.observer.onRequestStart;
    tel.observer.onRequestEnd = ((token, status, reqBytes, resBytes, aborted, error) => {
      requestEnds += 1;
      return baseEnd(token, status, reqBytes, resBytes, aborted, error);
    }) as typeof tel.observer.onRequestEnd;

    const router = createRouter();
    router.get('/items', (ctx) => {
      handlerHits += 1;
      ctx.json({ items: [] });
    });
    const app = createApp({ router, telemetry: tel, env: 'development' });
    const warn = vi.fn();
    (app as unknown as { logger: { warn: typeof warn } }).logger = {
      ...(app as unknown as { logger: Record<string, unknown> }).logger,
      warn,
    };

    const { handle } = await import('../index');
    const { GET } = handle(app);
    const response = await GET(new Request('http://localhost/api/items'), {
      params: Promise.resolve({ route: ['items'] }),
    });

    expect(response.status).toBe(404);
    expect(handlerHits).toBe(0);
    expect(requestStarts).toBe(1);
    expect(requestEnds).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('stays silent when the compiled app has no matcher instead of claiming the stripped route exists', async () => {
    const router = createRouter();
    router.get('/items', (ctx) => {
      ctx.json({ items: [] });
    });
    const app = createApp({ router, env: 'development' });
    await app.ready();
    (app.compile() as unknown as { matcher: unknown }).matcher = null;
    const warn = vi.fn();
    (app as unknown as { logger: { warn: typeof warn } }).logger = {
      ...(app as unknown as { logger: Record<string, unknown> }).logger,
      warn,
    };
    const { handle } = await import('../index');
    const { GET } = handle(app);
    const response = await GET(new Request('http://localhost/api/items'), {
      params: Promise.resolve({ route: ['items'] }),
    });
    expect(response.status).toBe(404);
    expect(warn).not.toHaveBeenCalled();
    await app.close();
  });
});
