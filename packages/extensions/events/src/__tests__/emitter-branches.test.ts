import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter, MAX_EVENT_NAME_LENGTH } from '../index';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, Symbol.for('nr.observeHandle'));
});

describe('event name validation', () => {
  it('rejects empty and oversized names with Ax errors', () => {
    const emitter = new EventEmitter();
    expect(() => emitter.on('', () => undefined)).toThrow(TypeError);
    expect(() => emitter.on('', () => undefined)).toThrow(/non-empty string/);
    expect(() => emitter.on('x'.repeat(MAX_EVENT_NAME_LENGTH + 1), () => undefined)).toThrow(
      RangeError,
    );
    expect(() => emitter.on('x'.repeat(MAX_EVENT_NAME_LENGTH + 1), () => undefined)).toThrow(
      /maximum length/,
    );
  });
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

  it('unsubscribes via the returned function and reports counts', () => {
    const emitter = new EventEmitter();
    const a = vi.fn();
    const b = vi.fn();
    const offA = emitter.on('x', a);
    emitter.on('x', b);
    expect(emitter.listenerCount('x')).toBe(2);
    expect(emitter.listenerCount()).toBe(2);
    expect(emitter.listeners('x')).toEqual([a, b]);
    expect(emitter.listeners('missing')).toEqual([]);
    offA();
    expect(emitter.listenerCount('x')).toBe(1);
    offA();
  });
});

describe('emit execution paths', () => {
  it('runs a single once handler once and removes it', async () => {
    const emitter = new EventEmitter();
    const handler = vi.fn();
    emitter.once('ping', handler);
    await emitter.emit('ping', { n: 1 });
    await emitter.emit('ping', { n: 2 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(emitter.hasListeners('ping')).toBe(false);
  });

  it('runs a single async handler and awaits it', async () => {
    const emitter = new EventEmitter();
    const order: string[] = [];
    emitter.on('slow', async () => {
      await Promise.resolve();
      order.push('handler');
    });
    await emitter.emit('slow', null);
    order.push('after');
    expect(order).toEqual(['handler', 'after']);
  });

  it('runs multiple handlers including once handlers and async rejections', async () => {
    const emitter = new EventEmitter();
    const sync = vi.fn();
    const onceHandler = vi.fn();
    emitter.prependOnce('multi', onceHandler);
    emitter.on('multi', sync);
    emitter.on('multi', async () => {
      throw new Error('async boom');
    });
    await emitter.emit('multi', { n: 1 });
    expect(onceHandler).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(1);
    await emitter.emit('multi', { n: 2 });
    expect(onceHandler).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('resolves when there are no listeners at all', async () => {
    const emitter = new EventEmitter();
    await expect(emitter.emit('nobody', null)).resolves.toBeUndefined();
  });
});

describe('wildcard and pattern dispatch', () => {
  it('delivers wildcard and pattern payloads with the originating event', async () => {
    const emitter = new EventEmitter();
    const wildcard = vi.fn();
    const pattern = vi.fn();
    const direct = vi.fn();
    emitter.on('*', wildcard);
    emitter.on('user:*', pattern);
    emitter.on('user:created', direct);

    await emitter.emit('user:created', { id: 1 });
    expect(direct).toHaveBeenCalledWith({ id: 1 });
    expect(pattern).toHaveBeenCalledWith({ event: 'user:created', data: { id: 1 } });
    expect(wildcard).toHaveBeenCalledWith({ event: 'user:created', data: { id: 1 } });

    await emitter.emit('other.event', { id: 2 });
    expect(pattern).toHaveBeenCalledTimes(1);
    expect(wildcard).toHaveBeenCalledTimes(2);
  });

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
  it('aggregates sync and async failures when isolation is off', async () => {
    const emitter = new EventEmitter({ errorIsolation: false });
    emitter.on('bad', () => {
      throw new Error('sync');
    });
    emitter.on('bad', async () => {
      throw new Error('async');
    });
    await expect(emitter.emit('bad', null)).rejects.toBeInstanceOf(AggregateError);

    const single = new EventEmitter({ errorIsolation: false });
    single.on('one', () => {
      throw new Error('only');
    });
    await expect(single.emit('one', null)).rejects.toBeInstanceOf(AggregateError);
  });

  it('routes isolated failures to onError and survives a throwing onError', async () => {
    const onError = vi.fn();
    const emitter = new EventEmitter({ onError });
    emitter.on('safe', () => {
      throw new Error('contained');
    });
    await emitter.emit('safe', null);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 'safe');

    const throwing = new EventEmitter({
      onError: () => {
        throw new Error('onError failed');
      },
    });
    throwing.on('safe2', () => {
      throw new Error('contained');
    });
    await expect(throwing.emit('safe2', null)).resolves.toBeUndefined();
  });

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

describe('listener limits', () => {
  it('validates maxListeners and allows disabling the cap', () => {
    const emitter = new EventEmitter();
    expect(() => emitter.setMaxListeners(-1)).toThrow(RangeError);
    expect(() => emitter.setMaxListeners(1.5)).toThrow(/non-negative integer/);
    expect(emitter.setMaxListeners(0)).toBe(emitter);
    expect(emitter.getMaxListeners()).toBe(0);
    expect(emitter.setMaxListeners(3).getMaxListeners()).toBe(3);
  });

  it('warns when the listener cap is exceeded', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const emitter = new EventEmitter({ maxListeners: 1 });
    emitter.on('hot', () => undefined);
    emitter.on('hot', () => undefined);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('listeners'));
  });
});

describe('observe integration', () => {
  it('wraps emit and handler execution in producer/consumer spans', async () => {
    const trace = vi.fn(<R>(_name: string, fn: (span: unknown) => R): R => fn(undefined));
    (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('nr.observeHandle')] = { trace };
    const emitter = new EventEmitter();
    const handler = vi.fn();
    emitter.on('traced', handler);
    await emitter.emit('traced', { id: 1 });
    expect(handler).toHaveBeenCalledTimes(1);
    const names = trace.mock.calls.map((call) => call[0]);
    expect(names).toContain('event.emit traced');
    expect(names).toContain('event.process traced');
  });

  it('ignores a handle whose trace is not a function', async () => {
    (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('nr.observeHandle')] = { trace: 1 };
    const emitter = new EventEmitter();
    const handler = vi.fn();
    emitter.on('plain', handler);
    await emitter.emit('plain', null);
    expect(handler).toHaveBeenCalledTimes(1);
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
