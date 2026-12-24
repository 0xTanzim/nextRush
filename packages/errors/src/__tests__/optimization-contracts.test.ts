import { describe, expect, it, vi } from 'vitest';
import { type Context } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import {
  BadRequestError,
  InternalServerError,
  NextRushError,
  ValidationError,
  errorHandler,
  getErrorStatus,
  notFoundHandler,
} from '../index';

function makeCtx(): Context & { jsonBody?: unknown } {
  let responded = false;
  const ctx: Partial<Context> & { jsonBody?: unknown } = {
    method: 'GET',
    path: '/test',
    status: 200,
    get responded() {
      return responded;
    },
    json(data: unknown) {
      responded = true;
      ctx.jsonBody = data;
    },
  };
  return ctx as Context & { jsonBody?: unknown };
}

describe('@nextrush/errors Stage 2 optimization & contract hardening', () => {
  it('errorHandler returns exact RESOLVED_PROMISE identity on sync RESOLVED_PROMISE downstream', () => {
    const mw = errorHandler();
    const ctx = makeCtx();
    const out = mw(ctx, () => RESOLVED_PROMISE);
    expect(out).toBe(RESOLVED_PROMISE);
  });

  it('notFoundHandler returns exact RESOLVED_PROMISE identity on sync 200 and sync 404', () => {
    const mw = notFoundHandler();
    const ctx200 = makeCtx();
    expect(mw(ctx200, () => RESOLVED_PROMISE)).toBe(RESOLVED_PROMISE);

    const ctx404 = makeCtx();
    ctx404.status = 404;
    expect(mw(ctx404, () => RESOLVED_PROMISE)).toBe(RESOLVED_PROMISE);
    expect(ctx404.responded).toBe(true);
    expect(ctx404.jsonBody).toEqual({
      schema: 'nextrush.error.v1',
      error: 'NotFoundError',
      message: 'Not Found',
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('errorHandler preserves plain-object { status, code, message } via toError()', async () => {
    const logs: Error[] = [];
    const mw = errorHandler({ logger: (e) => logs.push(e) });
    const ctx = makeCtx();
    await mw(ctx, () => {
      throw { status: 418, code: 'TEAPOT', message: 'short and stout' };
    });
    expect(ctx.status).toBe(418);
    expect(ctx.jsonBody).toMatchObject({
      code: 'TEAPOT',
      status: 418,
    });
    expect(logs[0]).toBeInstanceOf(Error);
  });

  it('errorHandler and getErrorStatus survive hostile Proxy throws without crashing', async () => {
    const hostile = new Proxy(
      {},
      {
        has() {
          throw new Error('trap has');
        },
        get() {
          throw new Error('trap get');
        },
      }
    );
    expect(getErrorStatus(hostile)).toBe(500);
    expect(getErrorStatus({ status: 404.5 })).toBe(500);
    expect(getErrorStatus({ status: Number.NaN })).toBe(500);

    const mw = errorHandler({ logger: () => {} });
    const ctx = makeCtx();
    await mw(ctx, () => {
      throw hostile;
    });
    expect(ctx.status).toBe(500);
    expect(ctx.jsonBody).toMatchObject({ status: 500, message: 'Internal Server Error' });
  });

  it('defaultLogger logs 4xx NextRushError/ValidationError as warn, not error', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mw = errorHandler();
    const ctx = makeCtx();

    await mw(ctx, async () => {
      throw new ValidationError([{ path: 'email', message: 'required' }]);
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('4xx exposed errors retain defined stack string while 5xx errors retain full stack frames', () => {
    const clientErr = new BadRequestError('bad input');
    expect(typeof clientErr.stack).toBe('string');
    expect(clientErr.stack).toContain('bad input');

    const serverErr = new InternalServerError('boom');
    expect(typeof serverErr.stack).toBe('string');
    expect(serverErr.stack).toContain('\n');

    const cause = new NextRushError('inner', { status: 400 });
    const outer = new NextRushError('outer', {
      status: 400,
      cause,
      requestId: 'r1',
      traceId: 't1',
      timestamp: '2026-12-08T00:00:00Z',
    });
    expect(outer.toJSON()).toMatchObject({
      schema: 'nextrush.error.v1',
      status: 400,
      requestId: 'r1',
      traceId: 't1',
      timestamp: '2026-12-08T00:00:00Z',
      cause: { name: 'NextRushError', message: 'inner' },
    });
  });
});
