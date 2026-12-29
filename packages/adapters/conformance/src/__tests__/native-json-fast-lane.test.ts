import { createBunContext, createHandler } from '@nextrush/adapter-bun';
import { json } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { buildNativeRouteTable, jsonErrorResponse } from '@nextrush/runtime/web';
import { afterEach, describe, expect, it, vi } from 'vitest';

function createFixture(options?: { limit?: number | string; maxDepth?: number; timeout?: number }) {
  const router = createRouter();
  router.post(
    '/users',
    json({
      ...(options?.limit !== undefined ? { limit: options.limit } : {}),
      ...(options?.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
    }),
    (ctx) => {
      if ((ctx.body as { boom?: boolean } | undefined)?.boom === true) {
        throw new Error('handler-boom');
      }
      ctx.json({ received: ctx.body ?? null });
    }
  );
  const app = createApp({ router });
  app.setErrorHandler((err, ctx) => {
    const status = (err as { status?: number }).status ?? 500;
    const code = (err as { code?: string }).code ?? 'INTERNAL_ERROR';
    ctx.status = status;
    ctx.json({ code, message: err.message });
  });
  return { app, router };
}

function makePost(
  body: string,
  headers: Record<string, string> = { 'content-type': 'application/json' }
): Request {
  return new Request('http://localhost/users', {
    method: 'POST',
    headers: {
      ...headers,
      'content-length': String(Buffer.byteLength(body)),
    },
    body,
  });
}

function makeFastRouteTable(
  app: ReturnType<typeof createApp>,
  timeout: number
) {
  const compiled = app.compile();
  return buildNativeRouteTable(compiled, {
    timeout,
    makeContext: (req, _srv, knownMethod, knownPath) =>
      createBunContext(req, undefined, false, undefined, undefined, undefined, knownMethod, knownPath, true, true),
    onError: (err, ctx) =>
      compiled.handleError(err, ctx).then(
        () => (ctx as unknown as { getResponse(): Response }).getResponse(),
        () => jsonErrorResponse(500, 'Internal Server Error')
      ),
  });
}

describe('Bun native route fused JSON fast lane parity', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('matches standard createHandler across valid, non-JSON, malformed, strict, proto, depth, encoding, and size cases', async () => {
    const { app } = createFixture({ limit: 128, maxDepth: 4 });
    await app.ready();
    const refHandler = createHandler(app, { timeout: 0 });
    const nativeRoutes = makeFastRouteTable(app, 0);
    const entry = nativeRoutes?.['/users'];
    const fastHandler = entry !== undefined && typeof entry !== 'function' ? entry['POST'] : undefined;
    expect(fastHandler).toBeDefined();

    const cases: Array<{ name: string; req: () => Request; status: number }> = [
      {
        name: 'valid JSON',
        req: () => makePost(JSON.stringify({ name: 'Ada', email: 'ada@example.com' })),
        status: 200,
      },
      {
        name: 'valid JSON with charset',
        req: () =>
          makePost(JSON.stringify({ name: 'Grace' }), {
            'content-type': 'application/json; charset=utf-8',
          }),
        status: 200,
      },
      {
        name: 'non-JSON content-type skips parsing',
        req: () => makePost('plain-text', { 'content-type': 'text/plain' }),
        status: 200,
      },
      {
        name: 'unsupported content-encoding',
        req: () =>
          makePost(JSON.stringify({ name: 'Ada' }), {
            'content-type': 'application/json',
            'content-encoding': 'gzip',
          }),
        status: 415,
      },
      {
        name: 'invalid JSON syntax',
        req: () => makePost('{"name":'),
        status: 400,
      },
      {
        name: 'strict mode rejects primitive',
        req: () => makePost('"hello"'),
        status: 400,
      },
      {
        name: 'escaped __proto__ key rejected',
        req: () => makePost('{"\\u005f\\u005fproto\\u005f\\u005f":{"polluted":true}}'),
        status: 400,
      },
      {
        name: 'maxDepth exceeded rejected',
        req: () => makePost('{"a":{"b":{"c":{"d":{"e":1}}}}}'),
        status: 400,
      },
      {
        name: 'over-limit Content-Length rejected with 413',
        req: () => makePost(JSON.stringify({ pad: 'x'.repeat(200) })),
        status: 413,
      },
      {
        name: 'handler synchronous throw routed to error handler',
        req: () => makePost(JSON.stringify({ boom: true })),
        status: 500,
      },
    ];

    for (const c of cases) {
      const refRes = await refHandler(c.req());
      const fastRes = await fastHandler!(c.req(), {});
      expect(fastRes.status, c.name).toBe(c.status);
      expect(fastRes.status, c.name).toBe(refRes.status);
      const fastBody = (await fastRes.json()) as Record<string, unknown>;
      const refBody = (await refRes.json()) as Record<string, unknown>;
      if (c.status === 200 || c.status === 500) {
        expect(fastBody, c.name).toEqual(refBody);
      } else {
        expect(fastBody['code'], c.name).toBe(refBody['code']);
      }
    }
  });

  it('enforces real request timeout (504) on the fused JSON fast lane', async () => {
    vi.useFakeTimers();
    const router = createRouter();
    router.post('/slow', json(), async (ctx) => {
      await new Promise(() => undefined);
      ctx.json({ body: ctx.body });
    });
    const app = createApp({ router });
    await app.ready();

    const nativeRoutes = makeFastRouteTable(app, 25);
    const entry = nativeRoutes?.['/slow'];
    const fastHandler = entry !== undefined && typeof entry !== 'function' ? entry['POST'] : undefined;
    expect(fastHandler).toBeDefined();

    const pending = fastHandler!(makePost(JSON.stringify({ ok: true })), {});
    await vi.advanceTimersByTimeAsync(40);
    const res = await pending;
    expect(res.status).toBe(504);
  });

  it('preserves async handler return values and non-void returns on the fused JSON fast lane', async () => {
    const router = createRouter();
    router.post('/echo', json(), (async (ctx: { body: unknown }) => {
      await Promise.resolve();
      return { echoed: ctx.body };
    }) as unknown as Parameters<typeof router.post>[1]);
    const app = createApp({ router });
    await app.ready();

    const nativeRoutes = makeFastRouteTable(app, 0);
    const entry = nativeRoutes?.['/echo'];
    const fastHandler = entry !== undefined && typeof entry !== 'function' ? entry['POST'] : undefined;
    expect(fastHandler).toBeDefined();

    const res = await fastHandler!(makePost(JSON.stringify({ hello: 'world' })), {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ echoed: { hello: 'world' } });
  });
});
