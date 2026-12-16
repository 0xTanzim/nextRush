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

  it('skips matcher diagnostics without throwing APP_NOT_READY when the app is not ready', async () => {
    const router = createRouter();
    router.get('/items', (ctx) => {
      ctx.json({ items: [] });
    });
    const app = createApp({ router, env: 'development' });
    const warn = vi.fn();
    (app as unknown as { logger: { warn: typeof warn } }).logger = {
      ...(app as unknown as { logger: Record<string, unknown> }).logger,
      warn,
    };
    const { handle } = await import('../index');
    const { GET } = handle(() => app, {
      onError: () => new Response('boot failed', { status: 404 }),
    });
    vi.spyOn(app, 'ready').mockRejectedValueOnce(new Error('boot boom'));

    const response = await GET(new Request('http://localhost/api/items'), {
      params: Promise.resolve({ route: ['items'] }),
    });
    expect(response.status).toBe(404);
    expect(warn).not.toHaveBeenCalled();
  });

  it('matches oracle warning and telemetry counts across seeded mount prefixes and matcher states', async () => {
    const { handle } = await import('../index');
    let state = 20261216;
    const nextFloat = (): number => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const prefixes = ['api', 'v1', 'edge'] as const;
    const segs = ['items', 'users', 'orders'] as const;
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const prefix = prefixes[i % prefixes.length]!;
      const seg = segs[i % segs.length]!;
      const hasMatcher = nextFloat() < 0.5;
      const isReady = nextFloat() < 0.5;
      seen.add(`${hasMatcher}/${isReady}`);
      const router = createRouter();
      let hits = 0;
      router.get(`/${seg}`, (ctx) => {
        hits++;
        ctx.json({ ok: true });
      });
      let starts = 0;
      let ends = 0;
      const app = createApp({ router, env: 'development' });
      app.setTelemetryObserver({
        onRequestStart: () => {
          starts++;
          return { traceCtx: { sampled: true } };
        },
        onRequestEnd: () => {
          ends++;
        },
      });
      const warn = vi.fn();
      (app as unknown as { logger: { warn: typeof warn } }).logger = {
        ...(app as unknown as { logger: Record<string, unknown> }).logger,
        warn,
      };
      if (isReady) {
        await app.ready();
        if (!hasMatcher) {
          (app.compile() as unknown as { matcher: unknown }).matcher = null;
        }
      } else {
        vi.spyOn(app, 'ready').mockRejectedValueOnce(new Error('boot fail'));
      }

      const { GET } = handle(() => app, {
        onError: () => new Response('boot failed', { status: 404 }),
      });
      const response = await GET(new Request(`http://localhost/${prefix}/${seg}`), {
        params: Promise.resolve({ route: [seg] }),
      });

      expect(response.status).toBe(404);
      expect(hits).toBe(0);
      if (isReady) {
        expect(starts).toBe(1);
        expect(ends).toBe(1);
        expect(warn).toHaveBeenCalledTimes(hasMatcher ? 1 : 0);
        const warm = await GET(new Request(`http://localhost/${prefix}/${seg}`), {
          params: Promise.resolve({ route: [seg] }),
        });
        expect(warm.status).toBe(404);
        expect(hits).toBe(0);
        expect(starts).toBe(2);
        expect(ends).toBe(2);
        expect(warn).toHaveBeenCalledTimes(hasMatcher ? 2 : 0);
        await app.close();
      } else {
        expect(warn).not.toHaveBeenCalled();
      }
    }
    expect(seen.has('true/true')).toBe(true);
    expect(seen.has('false/true')).toBe(true);
    expect(seen.has('true/false')).toBe(true);
  });
});
