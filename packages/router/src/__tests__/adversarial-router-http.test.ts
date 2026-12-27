import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '../router';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { DISPATCH_SETTLED_SYNC } from '@nextrush/stage-meta';
import type { Context, DispatchMarkerCarrier } from '@nextrush/types';

function createMockContext(overrides: Partial<Context> = {}): Context & DispatchMarkerCarrier {
  const headers: Record<string, string> = {};
  const ctx: {
    [k: string]: unknown;
    responded: boolean;
    responseBody?: unknown;
  } = {
    method: 'GET',
    url: '/',
    path: '/',
    params: {},
    query: {},
    body: undefined,
    headers,
    status: 200,
    state: {},
    responded: false,
    json: vi.fn((data: unknown) => {
      ctx.responseBody = data;
      ctx.responded = true;
    }),
    send: vi.fn((data: unknown) => {
      ctx.responseBody = data;
      ctx.responded = true;
    }),
    set: vi.fn((k: string, v: string) => {
      headers[k.toLowerCase()] = v;
    }),
    get: vi.fn((k: string) => headers[k.toLowerCase()]),
    setNext: vi.fn(),
    ...overrides,
  };
  return ctx as unknown as Context & DispatchMarkerCarrier;
}

describe('Adversarial Router & HTTP Edge-Case Suite', () => {
    it('returns 404 when path matches but method does not', async () => {
      const router = createRouter();
      router.post('/submit', (ctx) => {
        ctx.status = 201;
      });

      const dispatch = router.routes();
      const ctx = createMockContext({ method: 'GET', path: '/submit' });
      await (dispatch as (ctx: Context) => void | Promise<void>)(ctx);

      expect(ctx.status).toBe(404);
      expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
    });

  describe('4. Status Codes, Headers & Body-Forbidden Invariants', () => {
    it('handles 204 No Content without body and settles synchronously', async () => {
      const router = createRouter();
      router.delete('/resource/:id', (ctx) => {
        ctx.status = 204;
        ctx.body = undefined;
      });

      const dispatch = router.routes();
      const ctx = createMockContext({ method: 'DELETE', path: '/resource/99' });
      const res = (dispatch as (ctx: Context) => void | Promise<void>)(ctx);

      expect(res).toBe(RESOLVED_PROMISE);
      expect(ctx.status).toBe(204);
      expect(ctx.body).toBeUndefined();
      expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
    });

    it('handles 304 Not Modified without body and settles synchronously', async () => {
      const router = createRouter();
      router.get('/cached', (ctx) => {
        ctx.status = 304;
        ctx.set('etag', '"abc1234"');
        ctx.body = undefined;
      });

      const dispatch = router.routes();
      const ctx = createMockContext({ method: 'GET', path: '/cached' });
      const res = (dispatch as (ctx: Context) => void | Promise<void>)(ctx);

      expect(res).toBe(RESOLVED_PROMISE);
      expect(ctx.status).toBe(304);
      expect(ctx.get('etag')).toBe('"abc1234"');
      expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
    });
  });

  describe('5. Route Misses & Custom Not-Found Interception', () => {

    it('delegates unmatched routes to downstream next() when provided', async () => {
      const router = createRouter();
      router.get('/known', (ctx) => {
        ctx.status = 200;
      });

      let downstreamNextCalled = false;
      const next = (): Promise<void> => {
        downstreamNextCalled = true;
        return RESOLVED_PROMISE;
      };

      const dispatch = router.routes();
      const ctx = createMockContext({ path: '/unmatched' });
      const res = dispatch(ctx, next);

      expect(res).toBe(RESOLVED_PROMISE);
      expect(downstreamNextCalled).toBe(true);
    });
  });
});
