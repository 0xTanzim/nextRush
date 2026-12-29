import { BODY_READER } from '@nextrush/http-codec/symbols';
import type { BodyReaderCarrier } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import {
  applyStatusOrOptions,
  deferMicrotasks,
  readContextBody,
  type StatusResponseTarget,
} from '../core';
import {
  createServerErrorHandler,
  drainAndCloseServer,
  wireGracefulShutdown,
  wrapWithLoadShedder,
  type LoadShedder,
} from '../server';

describe('applyStatusOrOptions', () => {
  function makeTarget(responded = false, status = 200): StatusResponseTarget & {
    headers: Record<string, string | number | string[]>;
  } {
    const headers: Record<string, string | number | string[]> = {};
    return {
      responded,
      status,
      headers,
      set(field, value) {
        headers[field] = value;
      },
    };
  }

  it('returns false without mutating when target already responded', () => {
    const target = makeTarget(true, 200);
    expect(applyStatusOrOptions(target, 201, 'json')).toBe(false);
    expect(target.status).toBe(200);
  });

  it('preserves status when statusOrOptions is undefined', () => {
    const target = makeTarget(false, 202);
    expect(applyStatusOrOptions(target, undefined, 'send')).toBe(true);
    expect(target.status).toBe(202);
  });

  it('validates and assigns numeric status', () => {
    const target = makeTarget();
    expect(applyStatusOrOptions(target, 201, 'json')).toBe(true);
    expect(target.status).toBe(201);
    expect(() => applyStatusOrOptions(target, 199, 'json')).toThrow();
    expect(() => applyStatusOrOptions(target, 600, 'html')).toThrow();
  });

  it('applies headers and optional status from ResponseOptions', () => {
    const target = makeTarget(false, 200);
    expect(
      applyStatusOrOptions(
        target,
        { status: 201, headers: { 'X-Trace': 'abc' } },
        'json'
      )
    ).toBe(true);
    expect(target.status).toBe(201);
    expect(target.headers['X-Trace']).toBe('abc');

    const keepStatus = makeTarget(false, 202);
    expect(applyStatusOrOptions(keepStatus, { headers: { 'X-Mode': 'fast' } }, 'send')).toBe(true);
    expect(keepStatus.status).toBe(202);
    expect(keepStatus.headers['X-Mode']).toBe('fast');
  });
});

describe('readContextBody', () => {
  it('resolves ctx.body directly when no BODY_READER is attached', async () => {
    const ctx = { body: { ok: true } };
    await expect(readContextBody<{ ok: boolean }>(ctx)).resolves.toEqual({ ok: true });
  });

  it('delegates to attached BODY_READER', async () => {
    const read = vi.fn(async <T>() => ({ parsed: 42 }) as T);
    const ctx: { body: unknown } & BodyReaderCarrier = {
      body: undefined,
      [BODY_READER]: { read: read as <T>() => Promise<T> },
    };
    await expect(readContextBody<{ parsed: number }>(ctx)).resolves.toEqual({ parsed: 42 });
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('deferMicrotasks', () => {
  it('runs synchronously when turns <= 0 unless already done', () => {
    const run = vi.fn();
    deferMicrotasks(0, () => false, run);
    expect(run).toHaveBeenCalledTimes(1);

    const skipped = vi.fn();
    deferMicrotasks(0, () => true, skipped);
    expect(skipped).not.toHaveBeenCalled();
  });

  it('defers across the exact microtask turn count and aborts if done mid-way', async () => {
    const events: string[] = [];
    let done = false;
    deferMicrotasks(2, () => done, () => {
      events.push('ran');
    });

    queueMicrotask(() => {
      events.push('turn1');
      queueMicrotask(() => {
        events.push('turn2');
      });
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(['turn1', 'ran', 'turn2']);

    const aborted = vi.fn();
    done = false;
    deferMicrotasks(2, () => done, aborted);
    queueMicrotask(() => {
      done = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(aborted).not.toHaveBeenCalled();
  });
});

describe('wrapWithLoadShedder & createServerErrorHandler', () => {
  it('returns base handler directly when shedder is undefined', () => {
    const base = vi.fn(() => new Response('ok'));
    expect(wrapWithLoadShedder(base, undefined)).toBe(base);
  });

  it('sheds with 503 when overloaded and forwards request+extra otherwise', async () => {
    const base = vi.fn((_req: Request, extra?: string) => new Response(extra ?? 'none'));
    let overloaded = true;
    const shedder: LoadShedder = {
      stop: vi.fn(),
      sheds: vi.fn(() => overloaded),
    };
    const wrapped = wrapWithLoadShedder(base, shedder);

    const shedRes = await wrapped(new Request('http://localhost/items?a=1'), 'ctx');
    expect(shedRes.status).toBe(503);
    expect(shedRes.headers.get('retry-after')).toBe('1');
    expect(base).not.toHaveBeenCalled();
    expect(shedder.sheds).toHaveBeenCalledWith('/items?a=1');

    overloaded = false;
    const okRes = await wrapped(new Request('http://localhost/items'), 'ctx');
    expect(okRes.status).toBe(200);
    expect(await okRes.text()).toBe('ctx');
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('delegates server errors to onError or logger and returns 500 JSON', async () => {
    const logger = { error: vi.fn() };
    const err = new Error('boom');

    const defaultHandler = createServerErrorHandler(logger);
    const res1 = defaultHandler(err);
    expect(res1.status).toBe(500);
    expect(await res1.json()).toEqual({
      schema: 'nextrush.error.v1',
      error: 'HttpError',
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal Server Error',
      status: 500,
    });
    expect(logger.error).toHaveBeenCalledWith('Server error:', err);

    const onError = vi.fn();
    const customHandler = createServerErrorHandler(logger, onError);
    const res2 = customHandler(err);
    expect(res2.status).toBe(500);
    expect(onError).toHaveBeenCalledWith(err);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('drainAndCloseServer force-stops, closes the app, and propagates error when stop() rejects', async () => {
    const shutdownErr = new Error('shutdown failed');
    const calls: string[] = [];
    const stop = vi.fn(async (force?: boolean) => {
      calls.push(force ? 'force' : 'graceful');
      if (!force) throw shutdownErr;
    });
    const closeApp = vi.fn(async () => {
      calls.push('closeApp');
    });
    const onStop = vi.fn(() => {
      calls.push('onStop');
    });

    await expect(drainAndCloseServer(stop, closeApp, 500, onStop)).rejects.toThrow('shutdown failed');
    expect(calls).toEqual(['onStop', 'graceful', 'force', 'closeApp']);
  });

  it('drainAndCloseServer preserves the original stop error even when closeApp also rejects', async () => {
    const stop = vi.fn(async (force?: boolean) => {
      if (!force) throw new Error('original stop error');
    });
    const closeApp = vi.fn(async () => {
      throw new Error('secondary closeApp error');
    });

    await expect(drainAndCloseServer(stop, closeApp, 500)).rejects.toThrow('original stop error');
    expect(closeApp).toHaveBeenCalledTimes(1);
  });

  it('wireGracefulShutdown logs and prevents unhandledRejection when signal-triggered drain rejects', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    process.on('unhandledRejection', onUnhandled);
    try {
      const close = wireGracefulShutdown(
        { signals: ['SIGUSR2'] },
        100,
        async () => {
          throw new Error('signal drain failed');
        }
      );
      process.emit('SIGUSR2');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
      expect(consoleError).toHaveBeenCalledWith(
        '[nextrush] Graceful shutdown failed:',
        expect.objectContaining({ message: 'signal drain failed' })
      );
      await expect(close()).rejects.toThrow('signal drain failed');
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
      consoleError.mockRestore();
    }
  });
});
