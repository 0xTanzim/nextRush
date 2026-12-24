import type { Context, Next } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { health } from '../index';

interface MockHealthContext extends Context {
  _json: unknown;
  _headers: Record<string, string>;
}

function createMockContext(method: string, path: string): MockHealthContext {
  let status = 200;
  let jsonBody: unknown;
  const responseHeaders: Record<string, string> = {};

  return {
    method,
    url: path,
    path,
    query: {},
    headers: {},
    ip: '127.0.0.1',
    body: null,
    params: {},
    get status() {
      return status;
    },
    set status(value: number) {
      status = value;
    },
    set(name: string, value: string | number | readonly string[]) {
      responseHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
      return this;
    },
    json(data: unknown) {
      jsonBody = data;
    },
    get _json() {
      return jsonBody;
    },
    get _headers() {
      return responseHeaders;
    },
  } as unknown as MockHealthContext;
}

describe('health middleware hardening', () => {
  it.each(['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'])(
    'rejects %s requests to /livez and /readyz with 405 and Allow: GET, HEAD',
    async (method) => {
      const check = vi.fn(() => true);
      const { middleware, registerCheck } = health();
      registerCheck('db', check);

      for (const path of ['/livez', '/readyz']) {
        const ctx = createMockContext(method, path);
        const next: Next = vi.fn(async () => {});

        await middleware(ctx, next);

        expect(ctx.status).toBe(405);
        expect(ctx._headers.allow).toBe('GET, HEAD');
        expect(next).not.toHaveBeenCalled();
      }
      expect(check).not.toHaveBeenCalled();
    }
  );

  it('accepts GET and HEAD on /livez and /readyz and delegates non-health paths to next()', async () => {
    const { middleware, registerCheck } = health();
    registerCheck('db', () => true);

    for (const method of ['GET', 'HEAD']) {
      const liveCtx = createMockContext(method, '/livez');
      await middleware(liveCtx, vi.fn(async () => {}));
      expect(liveCtx.status).toBe(200);

      const readyCtx = createMockContext(method, '/readyz');
      await middleware(readyCtx, vi.fn(async () => {}));
      expect(readyCtx.status).toBe(200);
    }

    const otherCtx = createMockContext('POST', '/api/items');
    const next = vi.fn(async () => {});
    await middleware(otherCtx, next);
    expect(next).toHaveBeenCalledOnce();
    expect(otherCtx.status).toBe(200);
  });

  it('passes AbortSignal to default-param and rest-param checks whose Function.length is 0', async () => {
    const { middleware, registerCheck } = health({ checkTimeoutMs: 25 });
    let defaultSignal: AbortSignal | undefined;
    let restSignal: AbortSignal | undefined;

    // oxlint-disable-next-line typescript/no-useless-default-assignment -- preserves Function.length === 0
    registerCheck('default-param', (signal: AbortSignal | undefined = undefined) => {
      defaultSignal = signal;
      return new Promise<boolean>(() => {});
    });
    registerCheck('rest-param', (...args: unknown[]) => {
      restSignal = args[0] as AbortSignal | undefined;
      return new Promise<boolean>(() => {});
    });

    const ctx = createMockContext('GET', '/readyz');
    await middleware(ctx, vi.fn(async () => {}));

    expect(ctx.status).toBe(503);
    expect(defaultSignal).toBeInstanceOf(AbortSignal);
    expect(defaultSignal?.aborted).toBe(true);
    expect(restSignal).toBeInstanceOf(AbortSignal);
    expect(restSignal?.aborted).toBe(true);
  });

  it('uses a null-prototype results map so prototype property names cannot collide', async () => {
    const { middleware, registerCheck } = health();
    const beforeKeys = Object.getOwnPropertyNames(Object.prototype);

    registerCheck('__proto__', () => false);
    registerCheck('constructor', () => true);
    registerCheck('toString', () => false);
    registerCheck('db', () => true);

    const ctx = createMockContext('GET', '/readyz');
    await middleware(ctx, vi.fn(async () => {}));

    expect(ctx.status).toBe(503);
    const body = ctx._json as { status: string; checks: Record<string, boolean> };
    expect(body.status).toBe('error');
    expect(Object.getPrototypeOf(body.checks)).toBeNull();
    expect(body.checks.__proto__).toBe(false);
    expect(body.checks.constructor).toBe(true);
    expect(body.checks.toString).toBe(false);
    expect(body.checks.db).toBe(true);
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(beforeKeys);
  });
});
