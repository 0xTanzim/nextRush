import type { Context, HttpMethod } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { createMockContext } from './_shared/create-mock-context';

const SKIP_ON_BODYLESS = Symbol.for('nextrush.skipOnBodyless');

describe('bodyless pipeline split skips tagged middleware on bodyless methods', () => {
  it('skips tagged body-parser middleware on GET/HEAD/OPTIONS/TRACE while preserving execution on POST/DELETE', async () => {
    const parserCalls: string[] = [];
    const fakeParser = Object.assign(
      async (ctx: Context, next: () => Promise<void>) => {
        parserCalls.push(ctx.path);
        await next();
      },
      { [SKIP_ON_BODYLESS]: true }
    );

    const loggerCalls: HttpMethod[] = [];
    const router = createCompilableTestRouter();
    router.all('/hello', (ctx) => {
      ctx.json({ method: ctx.method, path: ctx.path });
    });
    router.all('/items', (ctx) => {
      ctx.json({ method: ctx.method, path: ctx.path });
    });
    router.all('/items/1', (ctx) => {
      ctx.json({ method: ctx.method, path: ctx.path });
    });

    const app = createApp({ router });
    app.use(async (ctx, next) => {
      loggerCalls.push(ctx.method);
      await next();
    });
    app.use(fakeParser);
    await app.ready();

    const handle = app.callback();

    for (const method of ['GET', 'HEAD', 'OPTIONS', 'TRACE'] as const) {
      const ctx = createMockContext({ method, path: '/hello' });
      await handle(ctx);
    }
    expect(parserCalls).toEqual([]);
    expect(loggerCalls).toEqual(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

    const postCtx = createMockContext({ method: 'POST', path: '/items' });
    await handle(postCtx);
    const delCtx = createMockContext({ method: 'DELETE', path: '/items/1' });
    await handle(delCtx);

    expect(parserCalls).toEqual(['/items', '/items/1']);
    expect(loggerCalls).toEqual(['GET', 'HEAD', 'OPTIONS', 'TRACE', 'POST', 'DELETE']);
  });

  it('completes GET/HEAD synchronously when only SKIP_ON_BODYLESS middleware sits in front of compiled routes', async () => {
    const parserSpy = vi.fn(async (_ctx: Context, next: () => Promise<void>) => next());
    const taggedParser = Object.assign(parserSpy, { [SKIP_ON_BODYLESS]: true });

    const router = createCompilableTestRouter();
    router.get('/fast', (ctx) => {
      ctx.json({ fast: ctx.method });
    });
    router.post('/fast', (ctx) => {
      ctx.json({ fast: ctx.method });
    });

    const app = createApp({ router });
    app.use(taggedParser);
    await app.ready();

    const handle = app.callback();

    const getCtx = createMockContext({ method: 'GET', path: '/fast' });
    const getResult = handle(getCtx);
    expect(getResult).toBe(RESOLVED_PROMISE);
    expect(getCtx.json).toHaveBeenCalledWith({ fast: 'GET' });
    expect(parserSpy).not.toHaveBeenCalled();

    const postCtx = createMockContext({ method: 'POST', path: '/fast' });
    await handle(postCtx);
    expect(parserSpy).toHaveBeenCalledTimes(1);
    expect(postCtx.json).toHaveBeenCalledWith({ fast: 'POST' });
  });
});
