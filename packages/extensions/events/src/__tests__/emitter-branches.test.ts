import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from '../index';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, Symbol.for('nr.observeHandle'));
});

describe('off and clear bookkeeping', () => {
  it('ignores an unknown event and decrements wildcard/pattern counters', () => {
    const emitter = new EventEmitter();
    emitter.off('missing', () => undefined);

    const offWildcard = emitter.on('*', () => undefined);
    expect(emitter.hasListeners('*')).toBe(true);
    offWildcard();
    expect(emitter.hasListeners('*')).toBe(false);

    const offPattern = emitter.on('user:*', () => undefined);
    expect(emitter.eventNames()).toContain('user:*');
    offPattern();
    expect(emitter.eventNames()).not.toContain('user:*');
  });

  it('clears a single event, a wildcard, a pattern and everything', () => {
    const emitter = new EventEmitter();
    emitter.on('a', () => undefined);
    emitter.on('*', () => undefined);
    emitter.on('user:*', () => undefined);

    emitter.clear('a');
    expect(emitter.hasListeners('a')).toBe(false);
    emitter.clear('*');
    expect(emitter.hasListeners('*')).toBe(false);
    emitter.clear('user:*');
    expect(emitter.eventNames()).not.toContain('user:*');

    emitter.on('b', () => undefined);
    emitter.clear();
    expect(emitter.eventNames()).toEqual([]);
  });
});

describe('wildcard and pattern dispatch', () => {
  it('removes once listeners registered on the wildcard and a pattern', async () => {
    const emitter = new EventEmitter();
    const wildcardOnce = vi.fn();
    const patternOnce = vi.fn();
    emitter.once('*', wildcardOnce);
    emitter.once('job:*', patternOnce);

    await emitter.emit('job:done', null);
    await emitter.emit('job:done', null);
    expect(wildcardOnce).toHaveBeenCalledTimes(1);
    expect(patternOnce).toHaveBeenCalledTimes(1);
    expect(emitter.hasListeners('*')).toBe(false);
    expect(emitter.hasListeners('job:*')).toBe(false);
  });
});

describe('error isolation', () => {
  it('falls back to console.error outside the test environment when no onError exists', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('NODE_ENV', 'production');
    const emitter = new EventEmitter();
    emitter.on('loud', () => {
      throw new Error('visible');
    });
    await emitter.emit('loud', null);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('loud'), expect.any(Error));
  });
});

describe('observe integration', () => {
  it('ignores an app capability handle whose trace is not a function and ignores globalThis', async () => {
    const globalTrace = vi.fn((_name: string, fn: () => unknown) => fn());
    (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('nr.observeHandle')] = { trace: globalTrace };
    const app = {
      capabilities: {
        // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
        get: <T>(key: symbol | string) =>
          (key === Symbol.for('nr.observeHandle') ? { trace: 1 } : undefined) as T | undefined,
      },
    };
    const emitter = new EventEmitter({ app });
    const handler = vi.fn();
    emitter.on('plain', handler);
    await emitter.emit('plain', null);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(globalTrace).not.toHaveBeenCalled();
  });
});

describe('listener snapshot isolation', () => {
  it('keeps the emit-time snapshot when a handler unsubscribes a sibling mid-emit', async () => {
    const emitter = new EventEmitter();
    const sync: string[] = [];
    const offs: { b?: () => void } = {};
    emitter.on('snap', () => {
      sync.push('a');
      offs.b?.();
    });
    offs.b = emitter.on('snap', () => {
      sync.push('b');
    });
    emitter.on('snap', () => {
      sync.push('c');
    });

    await emitter.emit('snap', null);
    expect(sync).toEqual(['a', 'b', 'c']);

    await emitter.emit('snap', null);
    expect(sync).toEqual(['a', 'b', 'c', 'a', 'c']);

    const async: string[] = [];
    const asyncOffs: { d?: () => void } = {};
    emitter.on('snap-async', async () => {
      async.push('a');
      await Promise.resolve();
      asyncOffs.d?.();
    });
    asyncOffs.d = emitter.on('snap-async', () => {
      async.push('d');
    });
    emitter.on('snap-async', () => {
      async.push('c');
    });

    await emitter.emit('snap-async', null);
    expect(async).toEqual(['a', 'd', 'c']);

    await emitter.emit('snap-async', null);
    expect(async).toEqual(['a', 'd', 'c', 'a', 'c']);
  });

  it('runs the remaining listener when an earlier one throws and another rejects', async () => {
    const onError = vi.fn();
    const emitter = new EventEmitter({ onError });
    const order: string[] = [];

    emitter.on('mixed', () => {
      order.push('throw');
      throw new Error('sync failure');
    });
    emitter.on('mixed', async () => {
      order.push('reject');
      throw new Error('async failure');
    });
    emitter.on('mixed', () => {
      order.push('survivor');
    });

    await expect(emitter.emit('mixed', null)).resolves.toBeUndefined();

    expect(order).toEqual(['throw', 'reject', 'survivor']);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls.map((call): string => (call[0] as Error).message)).toEqual([
      'sync failure',
      'async failure',
    ]);
    expect(onError.mock.calls.map((call): unknown => call[1])).toEqual(['mixed', 'mixed']);
  });
});
