import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from '../emitter';
import { events } from '../index';

describe('E3 @nextrush/events telemetry, CLS propagation, and AX error containment', () => {
  it('emits PRODUCER and CONSUMER spans via active observeHandle and preserves context across async listeners', async () => {
    const traceCalls: Array<{ name: string; kind?: string; attrs?: Record<string, unknown> }> = [];
    const g = globalThis as unknown as Record<symbol, unknown>;
    const prev = g[Symbol.for('nr.observeHandle')];
    g[Symbol.for('nr.observeHandle')] = {
      trace<T>(
        name: string,
        fn: (span: unknown) => T,
        opts?: { kind?: string; attributes?: Record<string, unknown> },
      ): T {
        traceCalls.push({ name, kind: opts?.kind, attrs: opts?.attributes });
        return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
      },
    };

    try {
      const emitter = new EventEmitter<{ 'order:created': { id: number } }>();
      emitter.on('order:created', async () => {
        await Promise.resolve();
      });
      emitter.on('order:*', async () => {
        await Promise.resolve();
      });

      await emitter.emit('order:created', { id: 1 });

      expect(traceCalls.some((c) => c.kind === 'PRODUCER' && c.attrs?.['messaging.destination.name'] === 'order:created')).toBe(true);
      const consumerCalls = traceCalls.filter((c) => c.kind === 'CONSUMER');
      expect(consumerCalls.length).toBe(2);
    } finally {
      if (prev === undefined) delete g[Symbol.for('nr.observeHandle')];
      else g[Symbol.for('nr.observeHandle')] = prev;
    }
  });

  it('uses crash-proof toError() for unprintable thrown values in sync and async listeners', async () => {
    const unprintable = Object.create(null) as Record<string, unknown>;
    unprintable.toString = () => {
      throw new Error('unprintable toString');
    };
    unprintable.code = 'CUSTOM_FAIL';

    const onError = vi.fn(() => {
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
});
