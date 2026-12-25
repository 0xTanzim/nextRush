import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it } from 'vitest';
import { SKIP_ON_BODYLESS, StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR, Context, Middleware } from '@nextrush/types';
import { classifyStageKind } from '@nextrush/stage-meta';
import { compileStageExecutor } from '@nextrush/stage/exec';
import { createApp } from '../application';
import { compileApp, type CompilableApplication } from '../compiler/compile-app';

function createMockCtx(method = 'GET', path = '/test'): Context {
  const headers = new Map<string, string>();
  let nextFn: (() => Promise<void>) | undefined;
  const ctx: Record<string, unknown> = {
    method,
    path,
    originalPath: path,
    status: 200,
    responded: false,
    body: undefined,
    params: {},
    state: {},
    set(k: string, v: string) {
      headers.set(k.toLowerCase(), v);
    },
    getHeader(k: string) {
      return headers.get(k.toLowerCase());
    },
    send(body: unknown) {
      ctx['body'] = body;
      ctx['responded'] = true;
    },
    json(body: unknown) {
      ctx['body'] = body;
      ctx['responded'] = true;
    },
    setNext(fn: () => Promise<void>) {
      nextFn = fn;
    },
    next() {
      return nextFn ? nextFn() : Promise.resolve();
    },
  };
  return ctx as unknown as Context;
}

describe('compiled application artifacts', () => {
  it('preserves AsyncLocalStorage context across onion middleware and an async handler', async () => {
    const als = new AsyncLocalStorage<string>();
    const trace: string[] = [];

    const alsMw: Middleware = (_ctx, next) =>
      als.run('req-123', async () => {
        trace.push(`before:${String(als.getStore())}`);
        await next();
        trace.push(`after:${String(als.getStore())}`);
      });

    const exec = compileStageExecutor(
      [
        { kind: classifyStageKind(alsMw), name: 'alsMw', fn: alsMw },
        {
          kind: StageKind.HANDLER,
          name: 'handler',
          fn: async (ctx) => {
            await Promise.resolve();
            trace.push(`handler:${String(als.getStore())}`);
            ctx.send(als.getStore() ?? 'missing');
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    const ctx = createMockCtx();
    await exec(ctx);

    expect(trace).toEqual(['before:req-123', 'handler:req-123', 'after:req-123']);
    expect(ctx.body).toBe('req-123');
  });

  it('returns a sealed compiled app artifact with ir, execute, and handleError', async () => {
    const app = createApp();
    app.use(async (ctx, next) => {
      ctx.set('x-powered', 'ir');
      await next();
    });
    await app.ready();

    const compiled = app.compile();
    expect(compiled.ir.isProduction).toBe(false);
    expect(compiled.ir.fallbackStages.length).toBe(1);
    expect(compiled.hasGlobalFallback).toBe(true);
    expect(app.compile()).toBe(compiled);
  });

  it('resolves bodyless once from the route method and skips attachError when runnerManagedErrors is true', async () => {
    const trace: string[] = [];
    const bodyMw = Object.assign(
      (_ctx: Context, next: () => Promise<void>) => {
        trace.push('body');
        return next();
      },
      { [SKIP_ON_BODYLESS]: true }
    ) as Middleware;

    const headHandler: Middleware = () => {
      trace.push('head');
    };
    const headRoute: CompiledRouteIR = {
      id: 2,
      method: 'HEAD',
      pattern: '/items',
      staticSegments: ['items'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET, HEAD, POST',
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'route-first-lean',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'head',
          fn: headHandler,
        },
      ],
      handler: headHandler,
      autoHead: true,
    };

    const failBoom = new Error('unhandled async fail');
    const failHandler: Middleware = async () => {
      await Promise.resolve();
      throw failBoom;
    };
    const postFailRoute: CompiledRouteIR = {
      id: 3,
      method: 'POST',
      pattern: '/fail',
      staticSegments: ['fail'],
      params: [],
      isWildcard: false,
      allowHeader: 'POST',
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-onion',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'fail',
          fn: failHandler,
        },
      ],
      handler: failHandler,
      autoHead: false,
    };

    const fakeRouter = {
      compileRoutes: () => [headRoute, postFailRoute],
      compileMatcher: () => ({
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal() {
        return fakeRouter;
      },
    };

    const app = createApp({ router: fakeRouter as never });
    app.use(bodyMw);
    await app.ready();

    const compiled = compileApp(app as unknown as CompilableApplication, {
      runnerManagedErrors: true,
    });
    const compiledHead = compiled.ir.routes.find((route) => route.id === 2)!;
    const compiledPost = compiled.ir.routes.find((route) => route.id === 3)!;

    await compiled.executeRoute(compiledHead, createMockCtx('POST', '/items'));
    expect(trace).toEqual(['head']);

    const failCtx = createMockCtx('POST', '/fail');
    await expect(compiled.executeRoute(compiledPost, failCtx)).rejects.toBe(failBoom);
    expect(failCtx.responded).toBe(false);
  });
});
