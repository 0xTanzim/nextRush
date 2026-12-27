import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createEvents, EventEmitter, events, MAX_EVENT_NAME_LENGTH, VALID_PROPERTY_NAME } from '../index';

interface TestEvents {
  'user:created': { id: string; name: string };
  'user:updated': { id: string; changes: Record<string, unknown> };
  'user:deleted': { id: string };
  'order:placed': { orderId: string; total: number };
  simple: string;
  nodata: undefined;
  [key: string]: unknown;
};

describe('EventEmitter', () => {
  let emitter: EventEmitter<TestEvents>;

  beforeEach(() => {
    emitter = new EventEmitter<TestEvents>();
  });

  describe('on() / once() / off() exact subscription behaviour', () => {
    it('calls handlers in registration order with exact payloads; unsubscribe stops later emits', async () => {
      const order: string[] = [];
      const handler1 = vi.fn((data: { id: string }) => {
        order.push(`h1:${data.id}`);
      });
      const handler2 = vi.fn((data: { id: string }) => {
        order.push(`h2:${data.id}`);
      });
      emitter.on('user:created', handler1);
      const unsubscribe2 = emitter.on('user:created', handler2);

      await emitter.emit('user:created', { id: '1', name: 'Alice' });
      expect(order).toEqual(['h1:1', 'h2:1']);
      expect(handler1.mock.calls).toEqual([[{ id: '1', name: 'Alice' }]]);

      unsubscribe2();
      await emitter.emit('user:created', { id: '2', name: 'Bob' });
      expect(order).toEqual(['h1:1', 'h2:1', 'h1:2']);
      expect(handler2).toHaveBeenCalledTimes(1);
    });

    it('once fires exactly once with the first payload, is removed before execution, and pre-emit unsubscribe prevents it', async () => {
      const handler = vi.fn();
      emitter.once('user:created', handler);
      expect(emitter.listenerCount('user:created')).toBe(1);

      await emitter.emit('user:created', { id: '1', name: 'Alice' });
      await emitter.emit('user:created', { id: '2', name: 'Bob' });
      expect(handler.mock.calls).toEqual([[{ id: '1', name: 'Alice' }]]);
      expect(emitter.listenerCount('user:created')).toBe(0);

      const prevented = vi.fn();
      const unsubscribe = emitter.once('user:created', prevented);
      unsubscribe();
      await emitter.emit('user:created', { id: '3', name: 'Cara' });
      expect(prevented).not.toHaveBeenCalled();
    });

    it('off removes only the named handler and is an exact no-op for absent handlers and events', async () => {
      const handler1 = vi.fn();
      const handler2 = vi.fn();
      const absent = vi.fn();
      emitter.on('user:created', handler1);
      emitter.on('user:created', handler2);

      emitter.off('user:created', absent);
      emitter.off('user:deleted', absent);
      expect(emitter.listenerCount('user:created')).toBe(2);

      emitter.off('user:created', handler1);
      emitter.off('user:created', handler1);
      expect(emitter.eventNames()).toEqual(['user:created']);

      await emitter.emit('user:created', { id: '1', name: 'Alice' });
      expect(handler1).not.toHaveBeenCalled();
      expect(handler2.mock.calls).toEqual([[{ id: '1', name: 'Alice' }]]);

      emitter.off('user:created', handler2);
      expect([emitter.listenerCount(), emitter.eventNames()]).toEqual([0, []]);
    });
  });

  describe('emit() - Event Emission', () => {
    it('no-handler emit resolves undefined and async handlers all settle before resolution', async () => {
      await expect(emitter.emit('user:created', { id: '1', name: 'Alice' })).resolves.toBeUndefined();
      expect([emitter.listenerCount(), emitter.eventNames()]).toEqual([0, []]);

      const order: string[] = [];
      emitter.on('user:created', async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 15);
        });
        order.push('slow');
      });
      emitter.on('user:created', async () => {
        order.push('fast');
      });
      await emitter.emit('user:created', { id: '1', name: 'Alice' });
      expect(order).toEqual(['fast', 'slow']);
    });
  });

  describe('Error Isolation', () => {
    it('should call onError callback for isolated errors', async () => {
      const onError = vi.fn<(err: unknown, eventName?: string) => void>();
      const errorEmitter = new EventEmitter<TestEvents>({ onError });
      const order: string[] = [];
      const successHandler = vi.fn(() => {
        order.push('success');
      });

      errorEmitter.on('user:created', () => {
        order.push('thrower');
        throw new Error('Test error');
      });
      errorEmitter.on('user:created', successHandler);

      await errorEmitter.emit('user:created', { id: '1', name: 'Alice' });

      expect(order).toEqual(['thrower', 'success']);
      expect(successHandler).toHaveBeenCalledTimes(1);
      expect(successHandler).toHaveBeenCalledWith({ id: '1', name: 'Alice' });
      expect(onError).toHaveBeenCalledTimes(1);
      const [error, eventName] = onError.mock.calls[0]!;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('Test error');
      expect(eventName).toBe('user:created');
    });

    it('should throw AggregateError when errorIsolation is false', async () => {
      const strictEmitter = new EventEmitter<TestEvents>({
        errorIsolation: false,
      });

      const handler = vi.fn(() => {
        throw new Error('Handler error');
      });

      strictEmitter.on('user:created', handler);

      await expect(
        strictEmitter.emit('user:created', { id: '1', name: 'Alice' })
      ).rejects.toBeInstanceOf(AggregateError);

      expect(handler).toHaveBeenCalledOnce();
    });

    it('should handle errors in onError callback', async () => {
      const onError = vi.fn<(err: unknown, eventName?: string) => void>(() => {
        throw new Error('Error in error handler');
      });
      const errorEmitter = new EventEmitter<TestEvents>({ onError });
      const afterHandler = vi.fn();

      errorEmitter.on('user:created', () => {
        throw new Error('Original error');
      });
      errorEmitter.on('user:created', afterHandler);

      await expect(
        errorEmitter.emit('user:created', { id: '1', name: 'Alice' })
      ).resolves.toBeUndefined();

      expect(onError).toHaveBeenCalledTimes(1);
      const [error, eventName] = onError.mock.calls[0]!;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('Original error');
      expect(eventName).toBe('user:created');
      expect(afterHandler).toHaveBeenCalledTimes(1);
      expect(afterHandler).toHaveBeenCalledWith({ id: '1', name: 'Alice' });
    });
  });

  describe('Wildcard Events', () => {
    it('should support * wildcard for all events', async () => {
      const wildcardHandler = vi.fn();
      emitter.on('*' as string, wildcardHandler);

      await emitter.emit('user:created', { id: '1', name: 'Alice' });
      await emitter.emit('order:placed', { orderId: '1', total: 100 });

      expect(wildcardHandler).toHaveBeenCalledTimes(2);
      expect(wildcardHandler).toHaveBeenNthCalledWith(1, {
        event: 'user:created',
        data: { id: '1', name: 'Alice' },
      });
      expect(wildcardHandler).toHaveBeenNthCalledWith(2, {
        event: 'order:placed',
        data: { orderId: '1', total: 100 },
      });
    });

    it('should support prefix:* pattern matching', async () => {
      const userHandler = vi.fn();
      emitter.on('user:*' as string, userHandler);

      await emitter.emit('user:created', { id: '1', name: 'Alice' });
      await emitter.emit('user:deleted', { id: '1' });
      await emitter.emit('order:placed', { orderId: '1', total: 100 });

      expect(userHandler).toHaveBeenCalledTimes(2);
      expect(userHandler).toHaveBeenNthCalledWith(1, {
        event: 'user:created',
        data: { id: '1', name: 'Alice' },
      });
      expect(userHandler).toHaveBeenNthCalledWith(2, {
        event: 'user:deleted',
        data: { id: '1' },
      });
    });

  });

  describe('listenerCount() / clear() / eventNames() / hasListeners() exact state', () => {
    it('tracks exact counts, names, and membership through clear operations', () => {
      const emitter = createEvents<TestEvents>();
      expect([
        emitter.listenerCount(),
        emitter.listenerCount('user:created'),
        emitter.eventNames(),
        emitter.hasListeners(),
        emitter.hasListeners('user:created'),
      ]).toEqual([0, 0, [], false, false]);

      emitter.on('user:created', vi.fn());
      emitter.on('user:created', vi.fn());
      emitter.on('user:deleted', vi.fn());
      expect([
        emitter.listenerCount(),
        emitter.listenerCount('user:created'),
        emitter.listenerCount('user:deleted'),
        emitter.listenerCount('order:placed'),
        emitter.eventNames(),
      ]).toEqual([3, 2, 1, 0, ['user:created', 'user:deleted']]);

      emitter.clear('user:created');
      expect([
        emitter.listenerCount(),
        emitter.listenerCount('user:created'),
        emitter.eventNames(),
        emitter.hasListeners('user:deleted'),
        emitter.hasListeners('user:created'),
      ]).toEqual([1, 0, ['user:deleted'], true, false]);

      emitter.clear();
      expect([emitter.listenerCount(), emitter.eventNames(), emitter.hasListeners()]).toEqual([0, [], false]);
    });
  });

  describe('Memory Leak Warning', () => {
    it('should warn when exceeding maxListeners', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const limitedEmitter = new EventEmitter<TestEvents>({ maxListeners: 2 });

      limitedEmitter.on('user:created', vi.fn());
      limitedEmitter.on('user:created', vi.fn());
      limitedEmitter.on('user:created', vi.fn());

      expect(warnSpy).toHaveBeenCalledOnce();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('3 listeners')
      );

      warnSpy.mockRestore();
    });
  });
});

describe('createEvents()', () => {
  it('should create a new EventEmitter instance', () => {
    const events = createEvents<TestEvents>();
    expect(events).toBeInstanceOf(EventEmitter);
  });

  it('should pass options to EventEmitter', async () => {
    const onError = vi.fn();
    const events = createEvents<TestEvents>({ onError, maxListeners: 5 });

    events.on('user:created', () => {
      throw new Error('test');
    });
    await events.emit('user:created', { id: '1', name: 'Alice' });

    expect(onError).toHaveBeenCalled();
  });
});

describe('events() extension', () => {
  function fakeCtx() {
    const decorate = vi.fn();
    return { ctx: { decorate } as unknown as Parameters<ReturnType<typeof events>['setup']>[0], decorate };
  }

  it('should create an extension with correct name and lifecycle', () => {
    const ext = events();
    expect(ext.name).toBe('events');
    expect(typeof ext.setup).toBe('function');
    expect(typeof ext.destroy).toBe('function');
  });

  it('should decorate the app with the emitter under the default property name', async () => {
    const { ctx, decorate } = fakeCtx();
    await events().setup(ctx);
    expect(decorate).toHaveBeenCalledWith('events', expect.any(EventEmitter));
  });

  it('should use a custom property name', async () => {
    const { ctx, decorate } = fakeCtx();
    await events({ propertyName: 'bus' }).setup(ctx);
    expect(decorate).toHaveBeenCalledWith('bus', expect.any(EventEmitter));
  });

  it('should pass emitter options through', async () => {
    const onError = vi.fn();
    const { ctx, decorate } = fakeCtx();
    await events<TestEvents>({ onError }).setup(ctx);
    const emitter = decorate.mock.calls[0]![1] as EventEmitter<TestEvents>;

    emitter.on('user:created', () => {
      throw new Error('test');
    });
    await emitter.emit('user:created', { id: '1', name: 'Alice' });

    expect(onError).toHaveBeenCalled();
  });

  it('should clear listeners on destroy', async () => {
    const { ctx, decorate } = fakeCtx();
    const ext = events<TestEvents>();
    await ext.setup(ctx);
    const emitter = decorate.mock.calls[0]![1] as EventEmitter<TestEvents>;

    emitter.on('user:created', vi.fn());
    expect(emitter.listenerCount()).toBe(1);

    await ext.destroy?.({
      ...ctx,
      signal: new AbortController().signal,
      deadlineMs: 1000,
      remainingMs: () => 1000,
    });
    expect(emitter.listenerCount()).toBe(0);
  });
});

describe('Edge Cases', () => {
  it('should handle rapid subscribe/unsubscribe', async () => {
    const emitter = createEvents<TestEvents>();
    const handler = vi.fn();

    for (let i = 0; i < 100; i++) {
      const unsub = emitter.on('user:created', handler);
      unsub();
    }

    await emitter.emit('user:created', { id: '1', name: 'Alice' });

    expect(handler).not.toHaveBeenCalled();
    expect(emitter.listenerCount()).toBe(0);
  });

  it('should handle unsubscribe during emit', async () => {
    const emitter = createEvents<TestEvents>();
    const order: string[] = [];
    const handler1 = vi.fn((data: { id: string; name: string }) => {
      order.push(`h1:${data.id}`);
    });
    const handler2 = vi.fn((data: { id: string; name: string }) => {
      order.push(`h2:${data.id}`);
    });
    const unsubRef: { fn?: () => void } = {};

    emitter.on('user:created', (data) => {
      handler1(data);
      unsubRef.fn?.();
    });
    unsubRef.fn = emitter.on('user:created', (data) => {
      handler2(data);
    });

    await emitter.emit('user:created', { id: '1', name: 'Alice' });

    expect(order).toEqual(['h1:1', 'h2:1']);
    expect(handler1).toHaveBeenCalledTimes(1);
    expect(handler2).toHaveBeenCalledTimes(1);
    expect(emitter.listenerCount('user:created')).toBe(1);

    await emitter.emit('user:created', { id: '2', name: 'Bob' });

    expect(order).toEqual(['h1:1', 'h2:1', 'h1:2']);
    expect(handler1).toHaveBeenCalledTimes(2);
    expect(handler2).toHaveBeenCalledTimes(1);
    expect(emitter.listenerCount('user:created')).toBe(1);
  });

  it('should handle different data types', async () => {
    const genericEmitter = createEvents<{
      string: string;
      number: number;
      boolean: boolean;
      object: { nested: { deep: boolean } };
      array: number[];
      null: null;
      undefined: undefined;
    }>();

    const results: unknown[] = [];

    genericEmitter.on('string', (d) => { results.push(d); });
    genericEmitter.on('number', (d) => { results.push(d); });
    genericEmitter.on('boolean', (d) => { results.push(d); });
    genericEmitter.on('object', (d) => { results.push(d); });
    genericEmitter.on('array', (d) => { results.push(d); });
    genericEmitter.on('null', (d) => { results.push(d); });
    genericEmitter.on('undefined', (d) => { results.push(d); });

    await genericEmitter.emit('string', 'hello');
    await genericEmitter.emit('number', 42);
    await genericEmitter.emit('boolean', true);
    await genericEmitter.emit('object', { nested: { deep: true } });
    await genericEmitter.emit('array', [1, 2, 3]);
    await genericEmitter.emit('null', null);
    await genericEmitter.emit('undefined', undefined);

    expect(results).toEqual([
      'hello',
      42,
      true,
      { nested: { deep: true } },
      [1, 2, 3],
      null,
      undefined,
    ]);
  });
});

describe('Event Name Validation', () => {
  it('rejects invalid names with exact error types, codes, and messages, registering nothing', () => {
    const emitter = new EventEmitter<TestEvents>();
    const invalidName = { ctor: TypeError, code: 'EVENTS_INVALID_NAME', message: 'Event name must be a non-empty string' };
    const cases = [
      { name: '', ...invalidName },
      { name: 123 as unknown as string, ...invalidName },
      { name: null as unknown as string, ...invalidName },
      { name: undefined as unknown as string, ...invalidName },
      {
        name: 'a'.repeat(MAX_EVENT_NAME_LENGTH + 1),
        ctor: RangeError,
        code: 'EVENTS_NAME_TOO_LONG',
        message: `Event name exceeds maximum length of ${MAX_EVENT_NAME_LENGTH} characters`,
      },
    ];
    for (const testCase of cases) {
      let caught: unknown;
      try {
        emitter.on(testCase.name, vi.fn());
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(testCase.ctor);
      expect((caught as Error & { code?: string }).code).toBe(testCase.code);
      expect((caught as Error).message).toBe(testCase.message);
      expect(emitter.listenerCount()).toBe(0);
    }
  });

  it('accepts max-length and special-character names as distinct exact events', async () => {
    const emitter = new EventEmitter<TestEvents>();
    const handler = vi.fn();
    const maxName = 'a'.repeat(MAX_EVENT_NAME_LENGTH);
    emitter.on(maxName, handler);
    const specialNames = ['user:created:v2', 'user.created', 'user-created', 'user_created'];
    for (const name of specialNames) {
      emitter.on(name as string, handler);
    }
    expect(emitter.eventNames()).toEqual([maxName, ...specialNames]);
    await emitter.emit('user:created:v2' as string, { id: '1', name: 'test' });
    expect(handler.mock.calls).toEqual([[{ id: '1', name: 'test' }]]);
  });
});

describe('listeners() Method', () => {
  it('returns exact handler copies and [] for absent events without exposing internals', () => {
    const emitter = createEvents<TestEvents>();
    expect(emitter.listeners('user:created')).toEqual([]);

    const handler1 = vi.fn();
    const handler2 = vi.fn();
    emitter.on('user:created', handler1);
    emitter.on('user:created', handler2);

    const listeners = emitter.listeners('user:created');
    expect(listeners).toEqual([handler1, handler2]);
    listeners.pop();
    expect(listeners).toEqual([handler1]);
    expect(emitter.listenerCount('user:created')).toBe(2);
    expect(emitter.listeners('user:created')).toEqual([handler1, handler2]);
  });
});

describe('setMaxListeners() / getMaxListeners()', () => {
  it('defaults to 10, sets exactly with chaining, and 0 disables warnings', () => {
    const emitter = createEvents<TestEvents>();
    expect(emitter.getMaxListeners()).toBe(10);
    expect(emitter.setMaxListeners(50)).toBe(emitter);
    expect(emitter.getMaxListeners()).toBe(50);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      emitter.setMaxListeners(0);
      for (let i = 0; i < 100; i++) {
        emitter.on('user:created', vi.fn());
      }
      expect(warnSpy).not.toHaveBeenCalled();
      expect(emitter.listenerCount('user:created')).toBe(100);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('rejects negative and non-integer values with the exact RangeError code and message', () => {
    const emitter = createEvents<TestEvents>();
    for (const bad of [-1, 1.5, NaN]) {
      let caught: unknown;
      try {
        emitter.setMaxListeners(bad);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(RangeError);
      expect((caught as Error & { code?: string }).code).toBe('EVENTS_INVALID_MAX_LISTENERS');
      expect((caught as Error).message).toBe('maxListeners must be a non-negative integer');
    }
    expect(emitter.getMaxListeners()).toBe(10);
  });
});

describe('prepend() / prependOnce()', () => {
  it('prepend puts the handler first and prependOnce fires exactly once at the front', async () => {
    const emitter = createEvents<TestEvents>();
    const order: number[] = [];
    emitter.on('user:created', () => {
      order.push(1);
    });
    emitter.on('user:created', () => {
      order.push(2);
    });
    emitter.prepend('user:created', () => {
      order.push(0);
    });
    await emitter.emit('user:created', { id: '1', name: 'Alice' });
    expect(order).toEqual([0, 1, 2]);

    const onceEmitter = createEvents<TestEvents>();
    const onceOrder: string[] = [];
    onceEmitter.on('user:created', () => {
      onceOrder.push('on');
    });
    const prependOnceHandler = vi.fn(() => {
      onceOrder.push('prependOnce');
    });
    onceEmitter.prependOnce('user:created', prependOnceHandler);
    await onceEmitter.emit('user:created', { id: '1', name: 'Alice' });
    await onceEmitter.emit('user:created', { id: '2', name: 'Bob' });
    expect(onceOrder).toEqual(['prependOnce', 'on', 'on']);
    expect(prependOnceHandler.mock.calls).toEqual([[{ id: '1', name: 'Alice' }]]);
  });
});

describe('AggregateError with errorIsolation=false', () => {
  it('should collect all errors in AggregateError', async () => {
    const emitter = new EventEmitter<TestEvents>({ errorIsolation: false });

    emitter.on('user:created', () => { throw new Error('Error 1'); });
    emitter.on('user:created', () => { throw new Error('Error 2'); });

    try {
      await emitter.emit('user:created', { id: '1', name: 'Alice' });
    } catch (e) {
      expect(e).toBeInstanceOf(AggregateError);
      const aggError = e as AggregateError;
      expect(aggError.errors).toHaveLength(2);
      expect(aggError.message).toBe("2 handler(s) failed for event 'user:created'");
      expect(aggError.errors.map((entry) => (entry as Error).message)).toEqual(['Error 1', 'Error 2']);
    }
  });

  it('should not throw if no errors', async () => {
    const emitter = new EventEmitter<TestEvents>({ errorIsolation: false });
    const handler = vi.fn();

    emitter.on('user:created', handler);

    await expect(emitter.emit('user:created', { id: '1', name: 'Alice' }))
      .resolves.toBeUndefined();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ id: '1', name: 'Alice' });
  });
});

describe('Once Handler Race Condition Prevention', () => {
  it('concurrent emits fire a slow once handler exactly once with the first payload', async () => {
    const emitter = createEvents<TestEvents>();
    const calls: string[] = [];
    const handler = vi.fn(async (data: { id: string; name: string }) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
      calls.push(data.id);
    });
    emitter.once('user:created', handler);

    const first = emitter.emit('user:created', { id: '1', name: 'One' });
    const rest = [
      emitter.emit('user:created', { id: '2', name: 'Two' }),
      emitter.emit('user:created', { id: '3', name: 'Three' }),
    ];
    await Promise.all([first, ...rest]);

    expect(handler.mock.calls).toEqual([[{ id: '1', name: 'One' }]]);
    expect(calls).toEqual(['1']);
    expect(emitter.listenerCount('user:created')).toBe(0);
  });
});

describe('Property Name Validation', () => {
  it('should accept valid property names', async () => {
    for (const propertyName of ['events', 'myEvents', '_events', '$events', 'events123']) {
      const decorate = vi.fn();
      const ext = events({ propertyName });

      await ext.setup({ decorate } as unknown as Parameters<typeof ext.setup>[0]);

      expect(ext.name).toBe('events');
      expect(decorate).toHaveBeenCalledTimes(1);
      expect(decorate).toHaveBeenCalledWith(propertyName, expect.any(EventEmitter));
      expect(decorate.mock.calls[0]![1]).toBeInstanceOf(EventEmitter);
    }
  });

  it('should reject invalid property names', () => {
    expect(() => events({ propertyName: '123events' })).toThrow(TypeError);
    expect(() => events({ propertyName: 'my-events' })).toThrow(TypeError);
    expect(() => events({ propertyName: 'my events' })).toThrow(TypeError);
    expect(() => events({ propertyName: '' })).toThrow(TypeError);
  });

  it('should accept JavaScript reserved words as valid identifiers', async () => {
    for (const propertyName of ['constructor', '__proto__', 'prototype']) {
      const decorate = vi.fn();
      const ext = events({ propertyName });

      await ext.setup({ decorate } as unknown as Parameters<typeof ext.setup>[0]);

      expect(ext.name).toBe('events');
      expect(decorate).toHaveBeenCalledTimes(1);
      expect(decorate).toHaveBeenCalledWith(propertyName, expect.any(EventEmitter));
      expect(decorate.mock.calls[0]![1]).toBeInstanceOf(EventEmitter);
    }

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('Security and Edge Cases', () => {
  it('should handle prototype pollution attempts safely', async () => {
    const emitter = createEvents<TestEvents>();
    const protoHandler = vi.fn();
    const constructorHandler = vi.fn();

    const toStringHandler = vi.fn();
    emitter.on('__proto__' as string, protoHandler);
    emitter.on('constructor' as string, constructorHandler);
    emitter.on('toString' as string, toStringHandler);

    await emitter.emit('__proto__' as string, { polluted: 'yes' });
    const nestedProtoPayload: unknown = JSON.parse('{"__proto__":{"polluted":"yes"}}');
    await emitter.emit('constructor' as string, nestedProtoPayload);
    await emitter.emit('toString' as string, nestedProtoPayload);

    expect(toStringHandler).toHaveBeenCalledTimes(1);
    expect(toStringHandler.mock.calls[0]![0]).toBe(nestedProtoPayload);

    expect(protoHandler).toHaveBeenCalledTimes(1);
    expect(protoHandler).toHaveBeenCalledWith({ polluted: 'yes' });
    expect(constructorHandler).toHaveBeenCalledTimes(1);
    const receivedPayload = constructorHandler.mock.calls[0]![0] as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(receivedPayload, '__proto__')).toBe(true);
    expect(JSON.stringify(receivedPayload)).toBe('{"__proto__":{"polluted":"yes"}}');

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect(emitter.eventNames()).toEqual(['__proto__', 'constructor', 'toString']);
    expect(emitter.listenerCount('__proto__' as string)).toBe(1);
    expect(emitter.listenerCount('constructor' as string)).toBe(1);
    expect(emitter.listenerCount('toString' as string)).toBe(1);
  });

  it('should handle circular event emission', async () => {
    const emitter = createEvents<TestEvents>();
    let count = 0;
    const maxCalls = 5;

    emitter.on('user:created', async () => {
      count++;
      if (count < maxCalls) {
        await emitter.emit('user:created', { id: String(count), name: 'Loop' });
      }
    });

    await emitter.emit('user:created', { id: '0', name: 'Start' });

    expect(count).toBe(maxCalls);
  });

  it('should handle handler that throws non-Error object', async () => {
    const onError = vi.fn();
    const emitterWithHandler = new EventEmitter<TestEvents>({ onError });

    const stringError: unknown = 'string error';
    const objectError: unknown = { message: 'object error' };
    const numberError: unknown = 42;
    emitterWithHandler.on('user:created', () => {
      throw stringError;
    });
    emitterWithHandler.on('user:created', () => {
      throw objectError;
    });
    emitterWithHandler.on('user:created', () => {
      throw numberError;
    });

    await emitterWithHandler.emit('user:created', { id: '1', name: 'Alice' });

    expect(onError).toHaveBeenCalledTimes(3);
    expect(onError.mock.calls.map((call) => call[1])).toEqual([
      'user:created',
      'user:created',
      'user:created',
    ]);
    expect(
      onError.mock.calls.map((call) => {
        expect(call[0]).toBeInstanceOf(Error);
        return (call[0] as Error).message;
      }),
    ).toEqual(['string error', 'object error', '42']);
  });

  it('should handle destroy() being called multiple times', async () => {
    const ext = events<TestEvents>();
    const decorate = vi.fn();
    const ctx = { decorate } as unknown as Parameters<typeof ext.setup>[0];
    await ext.setup(ctx);
    const emitter = decorate.mock.calls[0]![1] as EventEmitter<TestEvents>;
    const handler = vi.fn();
    emitter.on('user:created', handler);

    const teardownCtx = {
      ...ctx,
      signal: new AbortController().signal,
      deadlineMs: 1000,
      remainingMs: () => 1000,
    };
    await ext.destroy?.(teardownCtx);
    expect(emitter.listenerCount()).toBe(0);
    expect(emitter.eventNames()).toEqual([]);

    await ext.destroy?.(teardownCtx);
    await ext.destroy?.(teardownCtx);

    expect(emitter.listenerCount()).toBe(0);
    expect(emitter.eventNames()).toEqual([]);
    expect(emitter.hasListeners()).toBe(false);
    await emitter.emit('user:created', { id: '1', name: 'Alice' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('should work correctly after clear()', async () => {
    const emitter = createEvents<TestEvents>();
    const handler = vi.fn();

    emitter.on('user:created', handler);
    emitter.clear();

    emitter.on('user:created', handler);
    await emitter.emit('user:created', { id: '1', name: 'Alice' });

    expect(handler).toHaveBeenCalledOnce();
  });

  it('should handle adding handler during emit', async () => {
    const emitter = createEvents<TestEvents>();
    const laterHandler = vi.fn();

    emitter.on('user:created', () => {
      emitter.on('user:created', laterHandler);
    });

    await emitter.emit('user:created', { id: '1', name: 'Alice' });

    expect(laterHandler).not.toHaveBeenCalled();

    await emitter.emit('user:created', { id: '2', name: 'Bob' });
    expect(laterHandler).toHaveBeenCalledOnce();
  });
});

describe('Pattern Matching Edge Cases', () => {
  it('should not match partial patterns without :*', async () => {
    const emitter = createEvents<TestEvents>();
    const handler = vi.fn();

    emitter.on('user' as string, handler);

    await emitter.emit('user:created', { id: '1', name: 'Alice' });

    expect(handler).not.toHaveBeenCalled();
  });

  it('should handle multiple colons in event name', async () => {
    const emitter = createEvents<TestEvents>();
    const handler = vi.fn();

    emitter.on('app:user:*' as string, handler);

    await emitter.emit('app:user:created' as string, { id: '1', name: 'Alice' });
    await emitter.emit('app:user:deleted' as string, { id: '1' });
    await emitter.emit('app:order:placed' as string, { orderId: '1', total: 100 });

    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('should handle empty prefix with :*', async () => {
    const emitter = createEvents<TestEvents>();
    const handler = vi.fn();

    emitter.on(':*' as string, handler);

    await emitter.emit(':test' as string, 'data');

    expect(handler).toHaveBeenCalledOnce();
  });

  it('should not double-call for exact match and pattern', async () => {
    const emitter = createEvents<TestEvents>();
    const exactHandler = vi.fn();
    const patternHandler = vi.fn();

    emitter.on('user:created', exactHandler);
    emitter.on('user:*' as string, patternHandler);

    await emitter.emit('user:created', { id: '1', name: 'Alice' });

    expect(exactHandler).toHaveBeenCalledOnce();
    expect(patternHandler).toHaveBeenCalledOnce();
  });
});

describe('Adversarial exact traces', () => {
  it('50 concurrent emits: exact sync trace and async multiset, throwing isolation, once single-fire, no cross-talk', async () => {
    const onError = vi.fn();
    const emitter = new EventEmitter<{ job: number; other: string }>({ onError });
    const syncTrace: number[] = [];
    const okTrace: number[] = [];
    const asyncTrace: number[] = [];
    const otherSeen: string[] = [];
    emitter.on('job', (id) => {
      syncTrace.push(id);
    });
    emitter.on('job', async (id) => {
      await new Promise((resolve) => {
        setTimeout(resolve, (id * 7) % 13);
      });
      asyncTrace.push(id);
    });
    emitter.on('job', (id) => {
      if (id % 5 === 0) {
        throw new Error(`boom-${id}`);
      }
      okTrace.push(id);
    });
    const onceHandler = vi.fn();
    emitter.once('job', onceHandler);
    emitter.on('other', (value) => {
      otherSeen.push(value);
    });

    await Promise.all(Array.from({ length: 50 }, (_unused, id) => emitter.emit('job', id)));
    await emitter.emit('other', 'only-other');

    const ids = Array.from({ length: 50 }, (_unused, id) => id);
    expect(syncTrace).toEqual(ids);
    expect([...asyncTrace].sort((a, b) => a - b)).toEqual(ids);
    expect(okTrace).toEqual(ids.filter((id) => id % 5 !== 0));
    expect(onceHandler.mock.calls).toEqual([[0]]);
    expect(onError.mock.calls.map((call) => (call[0] as Error).message)).toEqual(
      Array.from({ length: 10 }, (_unused, k) => `boom-${k * 5}`),
    );
    expect(onError.mock.calls.map((call) => call[1])).toEqual(Array.from({ length: 10 }, () => 'job'));
    expect(otherSeen).toEqual(['only-other']);
    expect(emitter.listenerCount('job')).toBe(3);
    expect(emitter.listenerCount('other')).toBe(1);
  });

  it('runs direct, wildcard, then pattern handlers in canonical order with exact payloads', async () => {
    const emitter = createEvents<TestEvents>();
    const trace: string[] = [];
    emitter.on('user:*' as string, (payload) => {
      trace.push(`pattern:${JSON.stringify(payload)}`);
    });
    emitter.on('*' as string, (payload) => {
      trace.push(`wildcard:${JSON.stringify(payload)}`);
    });
    emitter.on('user:created', (data) => {
      trace.push(`direct:${JSON.stringify(data)}`);
    });

    await emitter.emit('user:created', { id: '1', name: 'Alice' });
    const wrapped = '{"event":"user:created","data":{"id":"1","name":"Alice"}}';
    expect(trace).toEqual([
      'direct:{"id":"1","name":"Alice"}',
      `wildcard:${wrapped}`,
      `pattern:${wrapped}`,
    ]);

    await emitter.emit('order:placed', { orderId: '7', total: 42 });
    expect(trace).toHaveLength(4);
    expect(trace[3]).toBe('wildcard:{"event":"order:placed","data":{"orderId":"7","total":42}}');
  });

  it('double unsubscribe is an exact no-op and a throwing once handler fires exactly once', async () => {
    const emitter = createEvents<TestEvents>();
    const handler = vi.fn();
    const unsubscribe = emitter.on('user:created', handler);
    unsubscribe();
    unsubscribe();
    expect([emitter.listenerCount('user:created'), emitter.eventNames()]).toEqual([0, []]);
    await emitter.emit('user:created', { id: '1', name: 'Alice' });
    expect(handler).not.toHaveBeenCalled();

    const onError = vi.fn();
    const strictOnce = new EventEmitter<TestEvents>({ onError });
    const throwingOnce = vi.fn(() => {
      throw new Error('once boom');
    });
    strictOnce.once('user:created', throwingOnce);
    await strictOnce.emit('user:created', { id: '1', name: 'Alice' });
    await strictOnce.emit('user:created', { id: '2', name: 'Bob' });
    expect(throwingOnce.mock.calls).toEqual([[{ id: '1', name: 'Alice' }]]);
    expect(onError.mock.calls.map((call) => [(call[0] as Error).message, call[1]])).toEqual([
      ['once boom', 'user:created'],
    ]);
    expect([strictOnce.listenerCount('user:created'), strictOnce.eventNames()]).toEqual([0, []]);
  });

  it('strict mode runs every handler and rejects with the exact AggregateError contents', async () => {
    const emitter = new EventEmitter<TestEvents>({ errorIsolation: false });
    const order: string[] = [];
    emitter.on('user:created', () => {
      order.push('h1');
      throw new Error('first boom');
    });
    emitter.on('user:created', () => {
      order.push('h2');
    });
    emitter.on('user:created', async () => {
      order.push('h3');
      throw new Error('second boom');
    });

    let caught: unknown;
    try {
      await emitter.emit('user:created', { id: '1', name: 'Alice' });
    } catch (error) {
      caught = error;
    }

    expect(order).toEqual(['h1', 'h2', 'h3']);
    expect(caught).toBeInstanceOf(AggregateError);
    const aggregate = caught as AggregateError;
    expect(aggregate.message).toBe("2 handler(s) failed for event 'user:created'");
    expect(aggregate.errors.map((entry) => (entry as Error).message)).toEqual(['first boom', 'second boom']);
  });
});

describe('Constants Export', () => {
  it('should export MAX_EVENT_NAME_LENGTH', () => {
    expect(MAX_EVENT_NAME_LENGTH).toBe(256);
  });

  it('should export VALID_PROPERTY_NAME regex', () => {
    expect(VALID_PROPERTY_NAME).toBeInstanceOf(RegExp);
    expect(VALID_PROPERTY_NAME.test('validName')).toBe(true);
    expect(VALID_PROPERTY_NAME.test('123invalid')).toBe(false);
  });
});
