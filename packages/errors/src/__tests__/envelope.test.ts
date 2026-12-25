import { describe, expect, it } from 'vitest';
import type { Context, Middleware } from '@nextrush/types';
import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import {
  BadRequestError,
  InternalServerError,
  NEXTRUSH_ERROR_BRAND,
  GENERIC_ERROR_CODE,
  NextRushError,
  errorHandler,
  isNextRushError,
  notFoundHandler,
  toErrorEnvelope,
  toOperatorErrorRecord,
} from '../index';

function createCtx(traceId?: string): Context & { captured: unknown } {
  const ctx = {
    method: 'GET',
    path: '/boom',
    status: 200,
    responded: false,
    state: {} as Record<string, unknown>,
    captured: undefined as unknown,
    json(body: unknown, status?: number) {
      if (status !== undefined) ctx.status = status;
      ctx.captured = body;
      ctx.responded = true;
    },
  };
  if (traceId !== undefined) {
    (ctx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY] = {
      token: { traceCtx: { traceId } },
    };
  }
  return ctx as unknown as Context & { captured: unknown };
}

async function runErrorHandler(
  mw: Middleware,
  ctx: Context,
  thrown: unknown
): Promise<void> {
  await mw(ctx, () => {
    throw thrown;
  });
}

describe('isNextRushError brand contract', () => {
  it('recognises every NextRushError subclass through the brand, not instanceof', () => {
    expect(isNextRushError(new NextRushError('x'))).toBe(true);
    expect(isNextRushError(new BadRequestError('x'))).toBe(true);
    expect(isNextRushError(new InternalServerError('x'))).toBe(true);
  });

  it('rejects plain errors, shape-alike objects, and primitives', () => {
    const shapeAlike = { schema: 'nextrush.error.v1', code: 'X', status: 400, message: 'x' };
    expect(isNextRushError(new Error('plain'))).toBe(false);
    expect(isNextRushError(shapeAlike)).toBe(false);
    expect(isNextRushError(null)).toBe(false);
    expect(isNextRushError('NextRushError')).toBe(false);
    expect(isNextRushError(undefined)).toBe(false);
  });

  it('exposes the brand symbol on instances as literal true', () => {
    const err = new BadRequestError('x');
    expect((err as unknown as Record<symbol, unknown>)[NEXTRUSH_ERROR_BRAND]).toBe(true);
  });
});

describe('toErrorEnvelope fail-closed production channel', () => {
  it('emits schema, code, status, and exposed diagnostics for a 4xx NextRushError', () => {
    const err = new BadRequestError('Invalid token', {
      code: 'INVALID_TOKEN',
      fix: 'Send a Bearer token',
      docs: 'https://nextrush.dev/docs/errors/INVALID_TOKEN',
      traceId: 'trace-1',
    });
    const env = toErrorEnvelope(err, { isProduction: true });
    expect(env).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'BadRequestError',
      code: 'INVALID_TOKEN',
      message: 'Invalid token',
      status: 400,
      fix: 'Send a Bearer token',
      traceId: 'trace-1',
    });
  });

  it('redacts a 5xx in production even when the error was built with expose: true', () => {
    const err = new InternalServerError('db password wrong', {
      expose: true,
      code: 'DB_DOWN',
      fix: 'internal runbook step',
      hint: 'primary replica lag',
      docs: 'https://internal.example/runbook',
      details: { query: 'SELECT secret' },
      cause: new Error('secret pg error'),
      severity: 'fatal',
      retryable: true,
      requestId: 'req-9',
    });
    const env = toErrorEnvelope(err, { isProduction: true });
    expect(env.message).toBe('Internal Server Error');
    expect(env.code).toBe('DB_DOWN');
    expect(env.status).toBe(500);
    expect(env).not.toHaveProperty('fix');
    expect(env).not.toHaveProperty('hint');
    expect(env).not.toHaveProperty('docs');
    expect(env).not.toHaveProperty('details');
    expect(env).not.toHaveProperty('cause');
    expect(env).not.toHaveProperty('causeChain');
    expect(env.severity).toBe('fatal');
    expect(env.retryable).toBe(true);
    expect(env.requestId).toBe('req-9');
    expect(JSON.stringify(env)).not.toContain('secret');
  });

  it('keeps the 5xx message visible outside production when the error opts in', () => {
    const err = new InternalServerError('visible in dev', { expose: true });
    const env = toErrorEnvelope(err, { isProduction: false });
    expect(env.message).toBe('visible in dev');
  });

  it('never exposes a plain 5xx message or cause in production', () => {
    const env = toErrorEnvelope(new Error('leaked connection string'), { isProduction: true });
    expect(env.schema).toBe('nextrush.error.v1');
    expect(env.status).toBe(500);
    expect(env.message).toBe('Internal Server Error');
    expect(env.code).toBe(GENERIC_ERROR_CODE);
    expect(JSON.stringify(env)).not.toContain('leaked');
  });

  it('coerces thrown primitives and hostile objects without throwing', () => {
    const fromString = toErrorEnvelope('plain string thrown', { isProduction: true });
    expect(fromString.status).toBe(500);
    expect(fromString.schema).toBe('nextrush.error.v1');

    const hostile = new Proxy(
      {},
      {
        get(): unknown {
          throw new Error('proxy trap');
        },
      }
    );
    const fromProxy = toErrorEnvelope(hostile, { isProduction: false });
    expect(fromProxy.schema).toBe('nextrush.error.v1');
    expect(fromProxy.status).toBe(500);
  });

  it('propagates an explicit traceId when the error carries none', () => {
    const env = toErrorEnvelope(new BadRequestError('x'), { isProduction: true, traceId: 'trace-ctx' });
    expect(env.traceId).toBe('trace-ctx');
  });

  it('prefers the error own traceId over the request traceId', () => {
    const env = toErrorEnvelope(new BadRequestError('x', { traceId: 'own' }), {
      isProduction: true,
      traceId: 'ctx',
    });
    expect(env.traceId).toBe('own');
  });
});

describe('toOperatorErrorRecord redacted operator channel', () => {
  it('attaches stage, routePattern, method, and a stable fingerprint', () => {
    const a = toOperatorErrorRecord(new InternalServerError('a'), {
      stage: 'handler',
      method: 'GET',
      routePattern: '/users/:id',
    });
    const b = toOperatorErrorRecord(new InternalServerError('b'), {
      stage: 'handler',
      method: 'GET',
      routePattern: '/users/:id',
    });
    expect(a.stage).toBe('handler');
    expect(a.routePattern).toBe('/users/:id');
    expect(a.method).toBe('GET');
    expect(a.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(a.fingerprint).toBe(b.fingerprint);
  });

  it('fingerprints frames whose colons are not followed by digits without hanging', () => {
    const err = new InternalServerError('x');
    err.stack = 'Error: x\n    at foo (node:internal/modules/run_main:12:3)';
    const a = toOperatorErrorRecord(err, { routePattern: '/a' });
    const err2 = new InternalServerError('x');
    err2.stack = 'Error: x\n    at foo (C:\\src\\file.ts:99:1)';
    const b = toOperatorErrorRecord(err2, { routePattern: '/a' });
    expect(a.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(b.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });

  it('changes the fingerprint when the route pattern or error code changes', () => {
    const base = toOperatorErrorRecord(new InternalServerError('x'), { routePattern: '/a' });
    const otherRoute = toOperatorErrorRecord(new InternalServerError('x'), { routePattern: '/b' });
    const otherCode = toOperatorErrorRecord(new InternalServerError('x', { code: 'OTHER' }), {
      routePattern: '/a',
    });
    expect(otherRoute.fingerprint).not.toBe(base.fingerprint);
    expect(otherCode.fingerprint).not.toBe(base.fingerprint);
  });

  it('never carries details, and truncates oversized messages', () => {
    const huge = 'x'.repeat(5000);
    const record = toOperatorErrorRecord(
      new BadRequestError(huge, { details: { token: 'abc' } })
    );
    expect(record).not.toHaveProperty('details');
    expect(record.message.length).toBeLessThanOrEqual(512);
    expect(JSON.stringify(record)).not.toContain('"token"');
  });

  it('includes the cause chain for operators', () => {
    const record = toOperatorErrorRecord(
      new InternalServerError('outer', { cause: new Error('inner root') })
    );
    expect(record.causeChain?.map((e) => e.message)).toContain('inner root');
  });
});

describe('default response writers emit nextrush.error.v1 with trace context', () => {
  it('errorHandler adds schema and traceId to plain errors', async () => {
    const mw = errorHandler({ logger: () => {} });
    const ctx = createCtx('trace-h');
    await runErrorHandler(mw, ctx, new Error('oops'));
    expect(ctx.captured).toMatchObject({ schema: 'nextrush.error.v1', traceId: 'trace-h', status: 500 });
  });

  it('errorHandler never leaks 5xx diagnostics in production for exposed NextRushErrors', async () => {
    const mw = errorHandler({ logger: () => {}, isProduction: true });
    const ctx = createCtx();
    await runErrorHandler(
      mw,
      ctx,
      new InternalServerError('db password', { expose: true, fix: 'internal fix', details: { a: 1 } })
    );
    const body = ctx.captured as Record<string, unknown>;
    expect(body.message).toBe('Internal Server Error');
    expect(body).not.toHaveProperty('fix');
    expect(body).not.toHaveProperty('details');
    expect(body.schema).toBe('nextrush.error.v1');
  });

  it('notFoundHandler emits schema and traceId', async () => {
    const mw = notFoundHandler();
    const ctx = createCtx('trace-404');
    ctx.status = 404;
    await mw(ctx, () => Promise.resolve());
    expect(ctx.captured).toMatchObject({
      schema: 'nextrush.error.v1',
      code: 'NOT_FOUND',
      status: 404,
      traceId: 'trace-404',
    });
  });
});
