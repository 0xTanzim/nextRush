import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const NO_PARAMS = { params: Promise.resolve({}) };

function buildApp(onRequest?: (ctx: { waitUntil: (p: Promise<unknown>) => void }) => void) {
  const router = createRouter();
  router.get('/ok', (ctx) => {
    onRequest?.(ctx as unknown as { waitUntil: (p: Promise<unknown>) => void });
    ctx.json({ ok: true });
  });
  return createApp({ router });
}

describe('adapter-nextjs hardening (sharedSets cap, singleflight resolveAfter, after rejections)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('next/server');
    vi.doUnmock('../boot');
  });

  it('bounds sharedSets per app so fresh onError closures do not grow unbounded', async () => {
    const { handle } = await import('../index');
    const app = buildApp();

    const firstOnError = () => new Response('first', { status: 500 });
    const firstSet = handle(app, { onError: firstOnError });
    expect(handle(app, { onError: firstOnError })).toBe(firstSet);

    let lastOnError: (() => Response) | undefined;
    let lastSet: ReturnType<typeof handle> | undefined;
    for (let i = 0; i < 64; i++) {
      lastOnError = () => new Response(`err-${i}`, { status: 500 });
      lastSet = handle(app, { onError: lastOnError });
    }

    expect(handle(app, { onError: lastOnError })).toBe(lastSet);
    expect(handle(app, { onError: firstOnError })).not.toBe(firstSet);
  });

  it('coalesces concurrent cold resolveAfter() calls into a single invocation', async () => {
    let resolveAfterGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveAfterGate = resolve;
    });
    const after = vi.fn((task: () => void | Promise<void>) => {
      void task();
    });
    const resolveAfterMock = vi.fn(async () => {
      await gate;
      return after;
    });

    vi.doMock('../boot', async () => {
      const actual = await vi.importActual<typeof import('../boot')>('../boot');
      return {
        ...actual,
        resolveAfter: resolveAfterMock,
      };
    });

    const { handle } = await import('../index');
    const app = buildApp();
    const { GET } = handle(app);

    const p1 = GET(new Request('http://localhost/ok'), NO_PARAMS);
    const p2 = GET(new Request('http://localhost/ok'), NO_PARAMS);
    const p3 = GET(new Request('http://localhost/ok'), NO_PARAMS);

    await new Promise((r) => setTimeout(r, 10));
    resolveAfterGate();

    const responses = await Promise.all([p1, p2, p3]);
    for (const r of responses) {
      expect(r.status).toBe(200);
    }
    expect(resolveAfterMock).toHaveBeenCalledTimes(1);
  });

  it('catches waitUntil promise rejections before handing them to after()', async () => {
    const capturedTasks: unknown[] = [];
    const after = vi.fn((task: () => void | Promise<void>) => {
      capturedTasks.push(task());
    });
    vi.doMock('next/server', () => ({ after }));

    const { handle } = await import('../index');
    const app = buildApp((ctx) => {
      ctx.waitUntil(Promise.reject(new Error('background boom')));
    });

    const { GET } = handle(app);
    const res = await GET(new Request('http://localhost/ok'), NO_PARAMS);
    expect(res.status).toBe(200);
    expect(after).toHaveBeenCalledTimes(1);
    await expect(Promise.resolve(capturedTasks[0])).resolves.toBeUndefined();
  });

  it('absorbs rejected promises returned directly from after()', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const after = vi.fn(() => Promise.reject(new Error('after itself failed')));
      vi.doMock('next/server', () => ({ after }));

      const { handle } = await import('../index');
      const app = buildApp((ctx) => {
        ctx.waitUntil(Promise.resolve());
      });

      const { GET } = handle(app);
      const res = await GET(new Request('http://localhost/ok'), NO_PARAMS);
      expect(res.status).toBe(200);
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
