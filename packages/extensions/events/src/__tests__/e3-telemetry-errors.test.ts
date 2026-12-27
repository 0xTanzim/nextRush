import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from '../emitter';
import { events } from '../index';

describe('E3 @nextrush/events telemetry, CLS propagation, and AX error containment', () => {
  it('emits PRODUCER and CONSUMER spans via app.capabilities observe handle and ignores globalThis', async () => {
    const traceCallsA: { name: string; kind?: string; attrs?: Record<string, unknown> }[] = [];
    const traceCallsGlobal: { name: string }[] = [];
    const g = globalThis as unknown as Record<symbol, unknown>;
    const prev = g[Symbol.for('nr.observeHandle')];
    g[Symbol.for('nr.observeHandle')] = {
      trace<T>(name: string, fn: (span: unknown) => T): T {
        traceCallsGlobal.push({ name });
        return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
      },
    };

    const storeA = new Map<symbol | string, unknown>();
    storeA.set(Symbol.for('nr.observeHandle'), {
      trace<T>(
        name: string,
        fn: (span: unknown) => T,
        opts?: { kind?: string; attributes?: Record<string, unknown> },
      ): T {
        traceCallsA.push({ name, kind: opts?.kind, attrs: opts?.attributes });
        return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
      },
    });
    // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
    const appA = { capabilities: { get: <T>(k: symbol | string) => storeA.get(k) as T | undefined } };
    const appB = { capabilities: { get: () => undefined } };

    try {
      const emitterA = new EventEmitter<{ 'order:created': { id: number }; 'order:*': unknown }>({ app: appA });
      emitterA.on('order:created', async () => {
        await Promise.resolve();
      });
      emitterA.on('order:*', async () => {
        await Promise.resolve();
      });

      const emitterB = new EventEmitter<{ 'order:created': { id: number } }>({ app: appB });
      emitterB.on('order:created', async () => {
        await Promise.resolve();
      });

      await emitterA.emit('order:created', { id: 1 });
      await emitterB.emit('order:created', { id: 2 });

      expect(traceCallsGlobal).toHaveLength(0);
      expect(traceCallsA.some((c) => c.kind === 'PRODUCER' && c.attrs?.['messaging.destination.name'] === 'order:created')).toBe(true);
      const consumerCalls = traceCallsA.filter((c) => c.kind === 'CONSUMER');
      expect(consumerCalls.length).toBe(2);
    } finally {
      if (prev === undefined) Reflect.deleteProperty(g, Symbol.for('nr.observeHandle'));
      else g[Symbol.for('nr.observeHandle')] = prev;
    }
  });

  it('uses crash-proof toError() for unprintable thrown values in sync and async listeners', async () => {
    const unprintable = Object.create(null) as Record<string, unknown>;
    unprintable.toString = () => {
      throw new Error('unprintable toString');
    };
    unprintable.code = 'CUSTOM_FAIL';

    const onError = vi.fn<(err: Error, eventName?: string) => void>(() => {
      throw new Error('onError itself threw');
    });

    const isolated = new EventEmitter<{ ping: number }>({
      errorIsolation: true,
      onError,
    });
    isolated.on('ping', () => {
      throw unprintable;
    });
    isolated.on('ping', async () => {
      throw unprintable;
    });

    await expect(isolated.emit('ping', 1)).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(2);
    const firstErr = onError.mock.calls[0]![0] as Error & { code?: string };
    expect(firstErr).toBeInstanceOf(Error);
    expect(firstErr.code).toBe('CUSTOM_FAIL');

    const nonIsolated = new EventEmitter<{ ping: number }>({ errorIsolation: false });
    nonIsolated.on('ping', () => {
      throw unprintable;
    });
    await expect(nonIsolated.emit('ping', 1)).rejects.toBeInstanceOf(AggregateError);
  });

  it('attaches AX error codes and fix hints on validation errors', () => {
    const emitter = new EventEmitter();

    let nameErr: (Error & { code?: string; fix?: string }) | undefined;
    try {
      emitter.on('', vi.fn());
    } catch (e) {
      nameErr = e as Error & { code?: string; fix?: string };
    }
    expect(nameErr).toBeInstanceOf(TypeError);
    expect(nameErr?.code).toBe('EVENTS_INVALID_NAME');
    expect(nameErr?.fix).toBeTruthy();

    let maxErr: (Error & { code?: string; fix?: string }) | undefined;
    try {
      emitter.setMaxListeners(-1);
    } catch (e) {
      maxErr = e as Error & { code?: string; fix?: string };
    }
    expect(maxErr).toBeInstanceOf(RangeError);
    expect(maxErr?.code).toBe('EVENTS_INVALID_MAX_LISTENERS');
    expect(maxErr?.fix).toBeTruthy();

    let propErr: (Error & { code?: string; fix?: string }) | undefined;
    try {
      events({ propertyName: '123-bad' });
    } catch (e) {
      propErr = e as Error & { code?: string; fix?: string };
    }
    expect(propErr).toBeInstanceOf(TypeError);
    expect(propErr?.code).toBe('EVENTS_INVALID_PROPERTY_NAME');
    expect(propErr?.fix).toBeTruthy();
  });

  it('binds ctx.app capabilities in events().setup(ctx), isolates concurrent apps, and clears on destroy()', async () => {
    const traceCallsA: string[] = [];
    const traceCallsB: string[] = [];

    const makeApp = (calls: string[]) => {
      const store = new Map<symbol | string, unknown>();
      store.set(Symbol.for('nr.observeHandle'), {
        trace<T>(name: string, fn: (span: unknown) => T): T {
          calls.push(name);
          return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
        },
      });
      return {
        // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
        capabilities: { get: <T>(k: symbol | string) => store.get(k) as T | undefined },
      };
    };

    const appA = makeApp(traceCallsA);
    const appB = makeApp(traceCallsB);
    const decoratedA: Record<string, unknown> = {};
    const decoratedB: Record<string, unknown> = {};

    const extA = events<{ 'order:created': { id: number } }>();
    const extB = events<{ 'order:created': { id: number } }>();

    const extCtxA = {
      app: appA as never,
      logger: console as never,
      env: 'test' as const,
      name: 'events',
      decorate(name: string, value: unknown) {
        decoratedA[name] = value;
      },
    };
    await extA.setup(extCtxA);
    await extB.setup({
      app: appB as never,
      logger: console as never,
      env: 'test' as const,
      name: 'events',
      decorate(name, value) {
        decoratedB[name] = value;
      },
    });

    const emitterA = decoratedA.events as EventEmitter<{ 'order:created': { id: number } }>;
    const emitterB = decoratedB.events as EventEmitter<{ 'order:created': { id: number } }>;
    emitterA.on('order:created', () => undefined);
    emitterB.on('order:created', () => undefined);

    await emitterA.emit('order:created', { id: 1 });
    await emitterB.emit('order:created', { id: 2 });

    expect(traceCallsA).toEqual(['event.emit order:created', 'event.process order:created']);
    expect(traceCallsB).toEqual(['event.emit order:created', 'event.process order:created']);

    await extA.destroy?.({
      ...extCtxA,
      signal: new AbortController().signal,
      deadlineMs: 1000,
      remainingMs: () => 1000,
    });
    emitterA.on('order:created', () => undefined);
    await emitterA.emit('order:created', { id: 3 });
    expect(traceCallsA).toEqual(['event.emit order:created', 'event.process order:created']);
    expect(traceCallsB).toEqual(['event.emit order:created', 'event.process order:created']);
  });
});
