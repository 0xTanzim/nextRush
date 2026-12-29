import type { Context, Middleware, Router } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';
import { createRestartableApp } from '../restartable';
import { toError } from '../error-handler';
import { createMockContext } from './_shared/create-mock-context';
import { createCompilableTestRouter, withCompileContract } from './_shared/compilable-test-router';

function loggerSpy() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function respondingContext(): Context {
  const ctx = createMockContext();
  const state = ctx as { responded: boolean };
  ctx.json = vi.fn(() => {
    state.responded = true;
  });
  return ctx;
}

describe('toError', () => {
  it('returns Error instances untouched', () => {
    const err = new TypeError('x');
    expect(toError(err)).toBe(err);
  });

  it.each([
    ['string', 'plain string'],
    ['number', 42],
    ['null', null],
    ['undefined', undefined],
    ['boolean', false],
  ])('wraps a thrown %s and keeps it as cause', (_label, value) => {
    const err = toError(value);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe(String(value));
    expect(err.cause).toBe(value);
  });

  it('keeps status, code and message from a thrown plain object', () => {
    const thrown = { status: 404, code: 'MISSING', message: 'no such thing' };
    const err = toError(thrown) as Error & { status?: number; code?: string };
    expect(err.message).toBe('no such thing');
    expect(err.status).toBe(404);
    expect(err.code).toBe('MISSING');
    expect(err.cause).toBe(thrown);
  });

  it('ignores non-numeric status and non-string code on a thrown object', () => {
    const err = toError({ status: '404', code: 7 }) as Error & { status?: unknown; code?: unknown };
    expect(err.status).toBeUndefined();
    expect(err.code).toBeUndefined();
  });

  it('never throws for a null-prototype or hostile thrown value', () => {
    const bare = Object.create(null) as Record<string, unknown>;
    const hostile = {
      toString() {
        throw new Error('toString exploded');
      },
    };
    expect(toError(bare)).toBeInstanceOf(Error);
    expect(toError(hostile)).toBeInstanceOf(Error);
    expect(toError(Symbol('s')).message).toBe('Symbol(s)');
    expect(toError(10n).message).toBe('10');
  });
});

describe('thrown non-Error values reach the client with their status', () => {
  it('answers 404 for a thrown {status: 404}', async () => {
    const app = createApp({ logger: loggerSpy() });
    app.use(() => {
      throw { status: 404, message: 'gone' };
    });
    const ctx = respondingContext();
    await app.callback()(ctx);
    expect(ctx.status).toBe(404);
    expect(ctx.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'gone', status: 404 }));
  });

  it('answers 500 for a thrown string and does not leak it', async () => {
    const app = createApp({ logger: loggerSpy(), env: 'production' });
    app.use(async () => {
      throw 'secret-token-123';
    });
    const ctx = respondingContext();
    await app.callback()(ctx);
    expect(ctx.status).toBe(500);
    expect(JSON.stringify((ctx.json as ReturnType<typeof vi.fn>).mock.calls)).not.toContain(
      'secret-token-123'
    );
  });

  it('passes the cause to a custom error handler', async () => {
    const app = createApp({ logger: loggerSpy() });
    app.use(async () => {
      throw 42;
    });
    let seen: Error | undefined;
    app.setErrorHandler((err, ctx) => {
      seen = err;
      ctx.status = 418;
      ctx.json({ teapot: true });
    });
    await app.callback()(respondingContext());
    expect(seen?.cause).toBe(42);
  });
});

describe('errors after the response is committed are not silent', () => {
  it('logs a handler failure that happens after ctx.json()', async () => {
    const logger = loggerSpy();
    const app = createApp({ logger });
    app.use(async (ctx) => {
      ctx.json({ ok: true });
      throw new Error('late failure');
    });
    const ctx = respondingContext();
    await app.callback()(ctx);
    expect(ctx.json).toHaveBeenCalledTimes(1);
    const logged = [...logger.warn.mock.calls, ...logger.error.mock.calls].flat();
    expect(logged.some((arg) => arg instanceof Error && arg.message === 'late failure')).toBe(true);
  });
});

describe('use() is atomic', () => {
  it('registers nothing when any argument is not a function', () => {
    const app = createApp();
    const ok: Middleware = (_c, next) => next();
    expect(() => app.use(ok, ok, 'nope' as unknown as Middleware)).toThrow(TypeError);
    expect(app.middlewareCount).toBe(0);
  });

  it('still registers a valid batch in order', async () => {
    const order: number[] = [];
    const app = createApp();
    app.use(
      async (_c, next) => {
        order.push(1);
        await next();
      },
      async (_c, next) => {
        order.push(2);
        await next();
      }
    );
    await app.callback()(createMockContext());
    expect(order).toEqual([1, 2]);
    expect(app.middlewareCount).toBe(2);
  });
});

describe('compiled syncDispatchSafe survives close() and failed boot', () => {
  function routerWith(routes: Middleware): Router {
    return withCompileContract({ routes: () => routes }) as unknown as Router;
  }

  it('keeps compiled syncDispatchSafe true for a pure root router across reboot', async () => {
    const app = createRestartableApp({ router: createCompilableTestRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    await app.ready();
    expect(app.compile().syncDispatchSafe).toBe(true);
    await app.close();
    await app.ready();
    expect(app.compile().syncDispatchSafe).toBe(true);
  });

  it('keeps unbaked mount segments intact after a failed boot without inflating middlewareCount', async () => {
    const root: Middleware = () => RESOLVED_PROMISE;
    const app = createApp();
    app.route('/', routerWith(root));
    app.extend({
      name: 'bad',
      setup: () => {
        throw new Error('nope');
      },
    });
    await expect(app.ready()).rejects.toThrow('nope');
    expect(app.middlewareCount).toBe(0);
    expect((app as unknown as { _segments: unknown[] })._segments).toHaveLength(1);
  });
});

describe('CompiledApp.syncDispatchSafe', () => {
  it('is false when any application middleware is registered', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(async (_ctx, next) => {
      await next();
    });
    app.get('/', (ctx) => ctx.json({ ok: true }));

    await app.ready();

    expect(app.compile().syncDispatchSafe).toBe(false);
  });

  it('is false for an application with no router', async () => {
    const app = createApp();
    app.use(async (_ctx, next) => {
      await next();
    });

    await app.ready();

    expect(app.compile().syncDispatchSafe).toBe(false);
  });
});

describe('frozen configuration message', () => {
  it.each(['use', 'route', 'extend', 'get', 'post'] as const)(
    '%s() reports the frozen state in one sentence naming the method once',
    async (method) => {
      const app = createApp();
      await app.ready();

      let message = '';
      try {
        if (method === 'use') app.use((() => RESOLVED_PROMISE) as Middleware);
        else if (method === 'route') app.route('/x', { routes: () => (() => RESOLVED_PROMISE) as Middleware } as never);
        else if (method === 'extend') app.extend({ name: 'late', setup: () => undefined } as never);
        else app[method]('/x', () => undefined);
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message.split(`Cannot call ${method}()`).length - 1).toBe(1);
      expect(message).toMatch(
        new RegExp(`^Cannot call ${method}\\(\\) after the app has booted or the server has started`)
      );
      expect(message).toContain('configuration is frozen');
    }
  );
});
