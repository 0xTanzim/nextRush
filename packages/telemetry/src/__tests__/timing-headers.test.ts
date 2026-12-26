import { SET_TRUSTED_HEADERS } from '@nextrush/http-codec/symbols';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';

import {
  formatTimingMs,
  responseTime,
  sanitizeTimingDescription,
  sanitizeTimingMetricName,
  serverTiming,
} from '../index';

function createTimingContext(withBatch = true): {
  ctx: Context;
  headers: Record<string, string>;
  batchedCalls: number;
} {
  const headers: Record<string, string> = {};
  let batchedCalls = 0;

  const ctx: Record<string | symbol, unknown> = {
    state: {},
    get(name: string) {
      return headers[name.toLowerCase()];
    },
    set(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      headers[name] = value;
    },
    next: () => RESOLVED_PROMISE,
  };

  if (withBatch) {
    ctx[SET_TRUSTED_HEADERS] = (names: readonly string[], values: readonly string[]) => {
      batchedCalls += 1;
      for (let i = 0; i < names.length; i++) {
        headers[names[i]!] = values[i]!;
      }
    };
  }

  return {
    ctx: ctx as unknown as Context,
    headers,
    get batchedCalls() {
      return batchedCalls;
    },
  };
}

describe('responseTime() & serverTiming() parity suite', () => {
  it('records responseTime using SET_TRUSTED_HEADERS batching and FRAC2 LUT', async () => {
    let tick = 100;
    const now = () => {
      const v = tick;
      tick += 12.345;
      return v;
    };

    const mw = responseTime({ exposeHeader: true, precision: 2, now });
    const mock = createTimingContext(true);
    await mw(mock.ctx, () => RESOLVED_PROMISE);

    expect(mock.batchedCalls).toBe(1);
    expect(mock.headers['X-Response-Time']).toBe('12.35ms');
    expect(mock.ctx.state['responseTime']).toBe(12.35);
  });

  it('falls back to ctx.set() when SET_TRUSTED_HEADERS is absent and respects exposeHeader=false', async () => {
    let tick = 0;
    const now = () => {
      tick += 5;
      return tick;
    };

    const hidden = responseTime({ exposeHeader: false, now });
    const hiddenMock = createTimingContext(false);
    await hidden(hiddenMock.ctx, () => RESOLVED_PROMISE);
    expect(hiddenMock.ctx.state['responseTime']).toBe(5);
    expect(hiddenMock.headers['X-Response-Time']).toBeUndefined();

    const visible = responseTime({ exposeHeader: true, precision: 0, suffix: 'ms', now });
    const visibleMock = createTimingContext(false);
    await visible(visibleMock.ctx, async () => {
      await Promise.resolve();
    });
    expect(visibleMock.headers['X-Response-Time']).toBe('5ms');
  });

  it('validates header name and suffix', () => {
    expect(() => responseTime({ header: 'Invalid Header' })).toThrow();
    expect(() => responseTime({ suffix: ';evil' })).toThrow();
  });

  it('records Server-Timing header, appends existing values, and sanitizes metric/description', async () => {
    let tick = 0;
    const now = () => {
      tick += 3.5;
      return tick;
    };

    const mw1 = serverTiming({
      metric: 'db query!',
      description: 'Main\n"DB"\x00',
      exposeHeader: true,
      now,
    });
    const mw2 = serverTiming({
      metric: 'render',
      exposeHeader: true,
      now,
    });

    const mock = createTimingContext(false);
    await mw1(mock.ctx, () => RESOLVED_PROMISE);
    await mw2(mock.ctx, () => RESOLVED_PROMISE);

    expect(mock.headers['Server-Timing']).toBe('dbquery!;dur=3.50;desc="Main\\"DB\\"", render;dur=3.50');
    expect(sanitizeTimingMetricName('a b/c')).toBe('abc');
    expect(sanitizeTimingDescription('x\x07"y"')).toBe('x\\"y\\"');
    expect(formatTimingMs(1.05, 2)).toBe('1.05');
    expect(formatTimingMs(1.234, 3)).toBe('1.234');
  });

  it('records timing even when next() throws synchronously or rejects asynchronously', async () => {
    const spy = vi.fn(() => 10);
    const mw = responseTime({ exposeHeader: true, now: spy });

    const syncMock = createTimingContext(true);
    await expect(
      mw(syncMock.ctx, () => {
        throw 'sync-err';
      }),
    ).rejects.toThrow('sync-err');
    expect(syncMock.ctx.state['responseTime']).toBe(0);

    const asyncMock = createTimingContext(true);
    await expect(
      mw(asyncMock.ctx, async () => {
        throw new Error('async-err');
      }),
    ).rejects.toThrow('async-err');
    expect(asyncMock.ctx.state['responseTime']).toBe(0);
  });
});
