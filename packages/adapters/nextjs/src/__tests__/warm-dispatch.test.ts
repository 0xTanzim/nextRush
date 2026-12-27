import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handle, type NextRouteContext } from '../index';

afterEach(() => {
  vi.restoreAllMocks();
});

function mismatchedApp(env: 'development' | 'production' = 'development') {
  const router = createRouter();
  router.get('/hello', (ctx) => {
    ctx.json({ message: 'hello' });
  });
  const app = createApp({ router, env });
  const warn = vi.fn();
  (app as unknown as { logger: { warn: typeof warn } }).logger = {
    ...(app as unknown as { logger: Record<string, unknown> }).logger,
    warn,
  };
  return { app, warn };
}

const catchAll: NextRouteContext = { params: Promise.resolve({ route: ['hello'] }) };

describe('warm dispatch path', () => {
  it('serves a non-404 warm response without diagnosing', async () => {
    const { app, warn } = mismatchedApp();
    const { GET } = handle(app);

    await GET(new Request('http://localhost/hello'), catchAll);
    const response = await GET(new Request('http://localhost/hello'), catchAll);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ message: 'hello' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('diagnoses a warm 404 across query and hash URL variants', async () => {
    const { app, warn } = mismatchedApp();
    const { GET } = handle(app);

    await GET(new Request('http://localhost/api/hello'), catchAll);

    const query = await GET(new Request('http://localhost/api/hello?x=1'), catchAll);
    const hash = await GET(new Request('http://localhost/api/hello#frag'), catchAll);
    const both = await GET(new Request('http://localhost/api/hello?x=1#frag'), catchAll);

    for (const response of [query, hash, both]) {
      expect(response.status).toBe(404);
    }
    expect(warn).toHaveBeenCalledTimes(4);
    expect(warn.mock.calls[0]?.[0]).toContain('/api');
  });

  it('skips the diagnostic when a warm 404 arrives without route params', async () => {
    const { app, warn } = mismatchedApp();
    const { GET } = handle(app);

    await GET(new Request('http://localhost/api/hello'), catchAll);
    warn.mockClear();

    const response = await GET(new Request('http://localhost/api/hello'), undefined as unknown as NextRouteContext);

    expect(response.status).toBe(404);
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns the warm response untouched for a production app', async () => {
    const { app, warn } = mismatchedApp('production');
    const { GET } = handle(app);

    await GET(new Request('http://localhost/api/hello'), catchAll);
    const response = await GET(new Request('http://localhost/api/hello'), catchAll);

    expect(response.status).toBe(404);
    expect(warn).not.toHaveBeenCalled();
  });
});
