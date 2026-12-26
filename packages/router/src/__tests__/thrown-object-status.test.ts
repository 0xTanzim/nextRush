import type { Context, RouteHandler } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { compileRouteExecutor as compileExecutor } from './_shared/compile-route-executor';

function createCtx(): Context {
  return {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    status: 200,
    state: {},
    responded: false,
    json: vi.fn(),
    send: vi.fn(),
    set: vi.fn(),
    get: vi.fn(),
    setNext: () => {},
    next: () => Promise.resolve(),
    raw: { req: {}, res: {} },
  } as unknown as Context;
}

const settle = (p: Promise<unknown>): Promise<unknown> => p.then((v) => v, (e: unknown) => e);

function throwing(thrown: unknown): RouteHandler {
  return (() => {
    throw thrown;
  }) as RouteHandler;
}

describe('thrown plain object (sync throw)', () => {
  const make = throwing;

  it('keeps status, code and message on the wrapping Error and the original as cause', async () => {
    const thrown = { status: 418, code: 'TEAPOT', message: 'short and stout' };
    const err = (await settle(compileExecutor(make(thrown), [])(createCtx()))) as Error & {
      status?: number;
      code?: string;
    };

    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(418);
    expect(err.code).toBe('TEAPOT');
    expect(err.message).toBe('short and stout');
    expect(err.cause).toBe(thrown);
  });

  it('ignores a non-numeric status and a non-string code', async () => {
    const err = (await settle(
      compileExecutor(make({ status: '418', code: 7 }), [])(createCtx())
    )) as Error & { status?: number; code?: string };

    expect(err.status).toBeUndefined();
    expect(err.code).toBeUndefined();
    expect(err.message).toBe('[object Object]');
  });

  it('survives an object whose property getters throw', async () => {
    const hostile = {
      get status(): number {
        throw new Error('getter');
      },
    };
    const err = (await settle(compileExecutor(make(hostile), [])(createCtx()))) as Error;

    expect(err).toBeInstanceOf(Error);
    expect(err.cause).toBe(hostile);
  });
});
