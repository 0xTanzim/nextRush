import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../index';

function createMockCtx(method: 'GET', path: string) {
  let status = 200;
  let body: unknown = null;
  const ctx = {
    method,
    url: path,
    path,
    originalPath: path,
    query: {},
    headers: {},
    ip: '127.0.0.1',
    body: null,
    readBody: async <T = unknown>() => null as T,
    params: {} as Record<string, string>,
    state: {},
    raw: { req: {} as never, res: {} as never },
    get status() {
      return status;
    },
    set status(v: number) {
      status = v;
    },
    get responded() {
      return body !== null || status !== 200;
    },
    json(data: unknown, s?: number) {
      if (s !== undefined) status = s;
      body = data;
    },
    send(data: unknown, s?: number) {
      if (s !== undefined) status = s;
      body = data;
    },
    html() {},
    redirect() {},
    set() {},
    get() {
      return undefined;
    },
    async next() {},
    _body: () => body,
  };
  return ctx;
}

describe('encoded traversal rejection (NR-RT-011)', () => {
  it('rejects %2e%2e%2f and ..%2f traversal in router.routes() and compiledMatcher', async () => {
    const router = createRouter();
    router.get('/files/:name', (ctx) => ctx.json({ name: ctx.params.name }));
    router.get('/s/*', (ctx) => ctx.json({ rest: ctx.params['*'] }));
    const mw = router.routes();
    const matcher = router.compileMatcher();

    for (const path of ['/files/%2e%2e%2fadmin', '/files/..%2fadmin', '/s/%2e%2e%2fetc%2fpasswd']) {
      const ctx = createMockCtx('GET', path);
      await (mw as unknown as (ctx: Context) => void | Promise<void>)(ctx as unknown as Context);
      expect(ctx.status, path).toBe(400);
      expect(ctx._body()).toBeNull();
      expect(matcher.match('GET', path)).toBeNull();
      expect(matcher.matchRouteId?.('GET', path, ctx as never, false)).toBe(-2);
    }
  });
});

describe('>=3 route middleware double-next isolation (NR-RT-013)', () => {
  it('rejects second next() immediately and never runs handler before delayed async guard completes', async () => {
    const router = createRouter();
    const trace: string[] = [];
    let secondCallErr: unknown;

    router.get(
      '/guarded',
      async (_ctx, next) => {
        trace.push('mw0-first');
        const p1 = next();
        trace.push('mw0-second');
        try {
          await next();
        } catch (err) {
          secondCallErr = err;
          trace.push('mw0-second-rejected');
        }
        await p1;
      },
      async (_ctx, next) => {
        trace.push('mw1-guard-start');
        await new Promise((r) => setTimeout(r, 25));
        trace.push('mw1-guard-allow');
        await next();
      },
      async (_ctx, next) => {
        trace.push('mw2');
        await next();
      },
      (ctx) => {
        trace.push('HANDLER');
        ctx.json({ ok: true });
      }
    );

    const ctx = createMockCtx('GET', '/guarded');
    await (router.routes() as unknown as (ctx: Context) => void | Promise<void>)(
      ctx as unknown as Context
    );

    expect(ctx.status).toBe(200);
    expect(String(secondCallErr)).toContain('next() called multiple times');
    expect(trace.indexOf('mw0-second-rejected')).toBeLessThan(trace.indexOf('mw1-guard-allow'));
    expect(trace.indexOf('mw1-guard-allow')).toBeLessThan(trace.indexOf('HANDLER'));
  });
});
