import { createApp } from '@nextrush/core';
import { OBSERVE_HANDLE_KEY } from '@nextrush/types/symbols';
import { describe, expect, it } from 'vitest';

import { createTelemetry, observe, type TelemetrySink } from '../index';

describe('observe() per-app capability registration & observer.emitLog', () => {
  it('registers OBSERVE_HANDLE_KEY on app.capabilities without mutating globalThis and clears on shutdown()', async () => {
    const g = globalThis as Record<symbol, unknown>;
    const before = g[OBSERVE_HANDLE_KEY];

    const handle = observe({
      service: 'app-capabilities-test',
      endpoints: false,
      sample: 1,
    });
    const app = createApp({ telemetry: handle });

    try {
      expect(g[OBSERVE_HANDLE_KEY]).toBe(before);
      expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handle);
    } finally {
      await handle.shutdown();
    }

    expect(g[OBSERVE_HANDLE_KEY]).toBe(before);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBeUndefined();
  });

  it('populates observer.emitLog so logger forwarding works without observe() stubbing', async () => {
    const logs: unknown[] = [];
    const logSink: TelemetrySink = {
      onLog(record) {
        logs.push(record);
      },
    };

    const tel = createTelemetry({
      serviceName: 'emit-log-test',
      sinks: [logSink],
    });

    const obs = tel.observer as unknown as {
      emitLog?: (level: string, message: string, attrs?: Record<string, string | number | boolean>) => void;
    };
    expect(typeof obs.emitLog).toBe('function');
    obs.emitLog?.('INFO', 'hello.world', { 'test.ok': true });
    await tel.shutdown();

    expect(logs.length).toBe(1);
  });
});

describe('createTelemetry custom bucketsMs & withSpan runtime', () => {
  it('records durations into custom options.bucketsMs instead of hardcoded default buckets', async () => {
    const tel = createTelemetry({
      serviceName: 'custom-buckets',
      bucketsMs: [5, 25, 100, Number.POSITIVE_INFINITY],
    });

    const ctx = {
      method: 'GET',
      path: '/fast',
      status: 200,
      state: {},
      get: () => undefined,
      set: () => undefined,
    } as never;

    await tel.middleware()(ctx, async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const snap = tel.snapshot();
    expect(snap.bucketBoundsMs).toEqual([5, 25, 100, Number.POSITIVE_INFINITY]);
    const totalInCustomRange = snap.routes[0]!.buckets.slice(0, 4).reduce((a, b) => a + b, 0);
    expect(totalInCustomRange).toBeGreaterThanOrEqual(1);
    await tel.shutdown();
  });

  it('routes tel.withSpan() through makeWithSpanRuntime so maxAttributesPerSpan is enforced', async () => {
    const emitted: Array<{ readonly attributes?: Readonly<Record<string, unknown>> }> = [];
    const tel = createTelemetry({
      serviceName: 'withspan-runtime',
      limits: { maxAttributesPerSpan: 1 },
      sinks: [
        {
          onSpan(span) {
            emitted.push(span);
          },
        },
      ],
    });

    await tel.withSpan('db.query', (span) => {
      span.setAttribute('a', 1);
      span.setAttribute('b', 2);
      span.setAttribute('c', 3);
      return 'ok';
    });

    expect(emitted).toHaveLength(1);
    expect(Object.keys(emitted[0]!.attributes ?? {}).length).toBeLessThanOrEqual(1);
    await tel.shutdown();
  });
});
