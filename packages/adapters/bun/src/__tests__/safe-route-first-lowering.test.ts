import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { BodyTooLargeError, DeadlineScheduler } from '@nextrush/runtime/core';
import { markSkipOnBodyless, StageEffects, tagStageEffects } from '@nextrush/stage-meta';
import type { Middleware, TelemetryObserver } from '@nextrush/types';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildBunNativeRoutes, serve, type ServerInstance } from '../adapter';

const SAFE_ROUTE_FIRST = 1 << 0;
const INLINE_JSON_BODY = 1 << 1;

function createHelmetStub(): Middleware {
  const mw: Middleware = (ctx, next) => {
    ctx.set('x-content-type-options', 'nosniff');
    return next();
  };
  return tagStageEffects(mw, StageEffects.HARDENS_HTTP);
}

function createCorsStub(origin: string): Middleware {
  const mw: Middleware = (ctx, next) => {
    if (ctx.get('origin') === origin) {
      ctx.set('access-control-allow-origin', origin);
    }
    return next();
  };
  return tagStageEffects(mw, StageEffects.HARDENS_HTTP);
}

function createBodyParserStub(limit: number): Middleware {
  const mw: Middleware = async (ctx, next) => {
    try {
      const buf = await ctx.bodySource.buffer(limit);
      const text = new TextDecoder().decode(buf);
      ctx.body = text.length > 0 ? JSON.parse(text) : undefined;
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        ctx.status = 413;
        ctx.json({ code: 'PAYLOAD_TOO_LARGE', status: 413, message: 'Payload Too Large' });
        return;
      }
      throw err;
    }
    return next();
  };
  return markSkipOnBodyless(tagStageEffects(mw, StageEffects.READS_BODY));
}

let activeServer: ServerInstance | undefined;
const originalBun = (globalThis as Record<string, unknown>).Bun;

afterEach(async () => {
  vi.restoreAllMocks();
  if (activeServer !== undefined) {
    await activeServer.close();
    activeServer = undefined;
  }
  if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
  else (globalThis as Record<string, unknown>).Bun = originalBun;
});

function getNativeRoute(
  table: ReturnType<typeof buildBunNativeRoutes>,
  pattern: string,
  method: string
): ((req: Request, srv?: unknown) => Response | Promise<Response>) | undefined {
  const entry = table?.[pattern];
  if (entry === undefined || typeof entry === 'function') return undefined;
  return entry[method];
}

describe('Bun SAFE_ROUTE_FIRST native lowering and shared scheduler', () => {
  it('sets LoweringFlags.SAFE_ROUTE_FIRST and INLINE_JSON_BODY on CompiledApp and exports LoweringFlags from @nextrush/core', async () => {
    const coreMod = (await import('@nextrush/core')) as unknown as {
      LoweringFlags?: { SAFE_ROUTE_FIRST: number; INLINE_JSON_BODY: number };
    };
    expect(coreMod.LoweringFlags).toBeDefined();
    expect(coreMod.LoweringFlags?.SAFE_ROUTE_FIRST).toBe(SAFE_ROUTE_FIRST);
    expect(coreMod.LoweringFlags?.INLINE_JSON_BODY).toBe(INLINE_JSON_BODY);

    const router = createRouter();
    router.get('/ping', (ctx) => ctx.json({ ok: true }));
    router.post('/items', (ctx) => ctx.json({ body: ctx.body }));

    const app = createApp({ router });
    app.use(createHelmetStub());
    app.use(createCorsStub('https://app.example'));
    app.use(createBodyParserStub(1024));
    await app.ready();

    const compiled = app.compile() as unknown as { loweringFlags?: number };
    expect(typeof compiled.loweringFlags).toBe('number');
    expect((compiled.loweringFlags! & SAFE_ROUTE_FIRST) !== 0).toBe(true);
    expect((compiled.loweringFlags! & INLINE_JSON_BODY) !== 0).toBe(true);
  });

  it('keeps Bun native routes lowered with helmet, cors, and bodyParser while enforcing headers and 413 body limit', async () => {
    const router = createRouter();
    router.get('/ping', (ctx) => ctx.json({ ok: true }));
    router.post('/items', (ctx) => ctx.json({ received: ctx.body }));

    const app = createApp({ router });
    app.use(createHelmetStub());
    app.use(createCorsStub('https://app.example'));
    app.use(createBodyParserStub(1024));
    await app.ready();

    const table = buildBunNativeRoutes(app, app.compile(), {}, app.logger);
    const nativeGet = getNativeRoute(table, '/ping', 'GET');
    const nativePost = getNativeRoute(table, '/items', 'POST');

    expect(nativeGet).toBeTypeOf('function');
    expect(nativePost).toBeTypeOf('function');

    const pingRes = await nativeGet!(
      new Request('http://localhost/ping', {
        headers: { origin: 'https://app.example' },
      })
    );
    expect(pingRes.status).toBe(200);
    expect(pingRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(pingRes.headers.get('access-control-allow-origin')).toBe('https://app.example');
    expect(await pingRes.json()).toEqual({ ok: true });

    const validPost = await nativePost!(
      new Request('http://localhost/items', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://app.example',
        },
        body: JSON.stringify({ name: 'widget' }),
      })
    );
    expect(validPost.status).toBe(200);
    expect(validPost.headers.get('x-content-type-options')).toBe('nosniff');
    expect(validPost.headers.get('access-control-allow-origin')).toBe('https://app.example');
    expect(await validPost.json()).toEqual({ received: { name: 'widget' } });

    const oversizedPayload = JSON.stringify({ data: 'x'.repeat(4096) });
    const overPost = await nativePost!(
      new Request('http://localhost/items', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(oversizedPayload.length),
          origin: 'https://app.example',
        },
        body: oversizedPayload,
      })
    );
    expect(overPost.status).toBe(413);
    expect(overPost.headers.get('x-content-type-options')).toBe('nosniff');
    expect(overPost.headers.get('access-control-allow-origin')).toBe('https://app.example');
  });

  it('keeps Bun native routes lowered when telemetry and loadShedding are enabled and invokes both', async () => {
    const started: string[] = [];
    const ended: number[] = [];
    const observer: TelemetryObserver = {
      onRequestStart: (ctx) => {
        started.push(`${ctx.method} ${ctx.path}`);
        return { id: started.length };
      },
      onRequestEnd: (_token, status) => {
        ended.push(status);
      },
    };

    const router = createRouter();
    router.get('/ping', (ctx) => ctx.json({ ok: true }));

    const app = createApp({ router });
    app.setTelemetryObserver(observer);
    await import('@nextrush/core/compiler');
    await app.ready();

    let capturedInit: Record<string, unknown> | undefined;
    let capturedRoutes: ReturnType<typeof buildBunNativeRoutes>;
    const stubServer = {
      port: 0,
      hostname: '127.0.0.1',
      requestIP: () => ({ address: '127.0.0.1' }),
      stop: async () => {},
      reload: () => {},
    };
    (globalThis as Record<string, unknown>).Bun = {
      serve(init: Record<string, unknown>) {
        capturedInit = init;
        capturedRoutes = init.routes as ReturnType<typeof buildBunNativeRoutes>;
        return stubServer;
      },
    };

    activeServer = await serve(app, {
      port: 0,
      loadShedding: { maxRssRatio: 1e-9, bypassPaths: ['/healthz'] },
    });

    const nativePing = getNativeRoute(capturedRoutes, '/ping', 'GET');
    expect(nativePing).toBeTypeOf('function');

    const shedRes = await nativePing!(new Request('http://localhost/ping'), stubServer);
    expect(shedRes.status).toBe(503);
    expect(shedRes.headers.get('retry-after')).toBe('1');

    await activeServer.close();
    activeServer = undefined;

    const router2 = createRouter();
    router2.get('/ping', (ctx) => ctx.json({ ok: true }));
    const app2 = createApp({ router: router2 });
    app2.setTelemetryObserver(observer);
    await app2.ready();

    capturedInit = undefined;
    capturedRoutes = undefined;
    activeServer = await serve(app2, { port: 0 });
    expect(capturedInit).toBeDefined();
    const nativePingNoShed = getNativeRoute(capturedRoutes, '/ping', 'GET');
    expect(nativePingNoShed).toBeTypeOf('function');

    const okRes = await nativePingNoShed!(new Request('http://localhost/ping'), stubServer);
    expect(okRes.status).toBe(200);
    expect(started).toContain('GET /ping');
    expect(ended).toContain(200);
  });

  it('shares a single DeadlineScheduler wheel per server and disposes it once on close', async () => {
    const disposeSpy = vi.spyOn(DeadlineScheduler.prototype, 'dispose');
    const stubServer = {
      port: 0,
      hostname: '127.0.0.1',
      requestIP: () => ({ address: '127.0.0.1' }),
      stop: async () => {},
      reload: () => {},
    };
    (globalThis as Record<string, unknown>).Bun = {
      serve: () => stubServer,
    };

    const router = createRouter();
    router.get('/ping', (ctx) => ctx.json({ ok: true }));
    const app = createApp({ router });

    activeServer = await serve(app, { port: 0, timeout: 1_000, gracefulShutdown: false });
    await activeServer.close();
    activeServer = undefined;

    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('lazy-loads node:os only when loadShedding is enabled', () => {
    const adapterPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'adapter.ts');
    const source = readFileSync(adapterPath, 'utf8');

    const importOsIndex = source.indexOf("import('node:os')");
    expect(importOsIndex).toBeGreaterThan(-1);
    const surrounding = source.slice(Math.max(0, importOsIndex - 120), importOsIndex + 60);
    expect(surrounding).toMatch(/if\s*\([^)]*loadShedding/i);
  });
});
