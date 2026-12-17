import { OTEL_SINK_FACTORY_KEY } from '@nextrush/types/symbols';
import { afterEach, describe, expect, it } from 'vitest';

import {
  getDefaultObserveHandle,
  observe,
  type ObserveHandle,
} from '../observe-handle';

type OtelFactory = (cfg: Record<string, unknown>) => {
  readonly id: string;
  onSpan?: (span: unknown) => void;
  onLog?: (record: unknown) => void;
  exportMetrics?: () => Promise<boolean>;
};

describe('observe lifecycle cleanup', () => {
  afterEach(() => {
    Reflect.deleteProperty(
      globalThis as unknown as Record<symbol, unknown>,
      OTEL_SINK_FACTORY_KEY,
    );
  });

  it('clears the module default handle on shutdown()', async () => {
    const handle = observe({
      service: 'default-handle-clear',
      endpoints: false,
      sample: 1,
    });

    expect(getDefaultObserveHandle()).toBe(handle);
    await handle.shutdown();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });

  it('does not attach a late OTLP sink after shutdown has cleaned the lifecycle', async () => {
    let settle!: (mod: { createOtelSink: OtelFactory }) => void;
    const deferred = new Promise<{ createOtelSink: OtelFactory }>((resolve) => {
      settle = resolve;
    });

    let sinkCreated = 0;
    (globalThis as unknown as Record<symbol, unknown>)[OTEL_SINK_FACTORY_KEY] = deferred;

    const handle: ObserveHandle = observe({
      service: 'late-otel',
      endpoints: false,
      sample: 1,
      exportTo: 'http://127.0.0.1:4318',
      metricsIntervalMs: 1000,
    });

    await handle.shutdown();
    expect(getDefaultObserveHandle()).toBeUndefined();

    settle({
      createOtelSink: () => {
        sinkCreated += 1;
        return {
          id: 'late-otel-sink',
          onSpan() {},
          onLog() {},
          exportMetrics: async () => true,
        };
      },
    });
    await Promise.resolve();
    await Promise.resolve();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(sinkCreated).toBe(0);
  });

  it('does not invoke onError after shutdown when late OTLP init rejects', async () => {
    let rejectOtel!: (reason: unknown) => void;
    const deferred = new Promise<{ createOtelSink: OtelFactory }>((_resolve, reject) => {
      rejectOtel = reject;
    });
    (globalThis as unknown as Record<symbol, unknown>)[OTEL_SINK_FACTORY_KEY] = deferred;

    let onErrorCalls = 0;
    const handle = observe({
      service: 'late-otel-reject',
      endpoints: false,
      sample: 1,
      exportTo: 'http://127.0.0.1:4318',
      onError: () => {
        onErrorCalls += 1;
      },
    });

    await handle.shutdown();
    rejectOtel(Object.assign(new Error('otel boom'), { code: 'ERR_OTEL_INIT' }));
    await Promise.resolve();
    await Promise.resolve();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(onErrorCalls).toBe(0);
  });
});
