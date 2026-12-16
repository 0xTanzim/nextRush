import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { createTelemetry, createTracedFetch, isSampledTraceActive, observe, type CorrelatedLogRecord, type SpanExportRecord } from '../index';
import { createDiagnosticsBridge } from '../diagnostics/index';
import { createRedactor } from '../core/redactor';

describe('M2 Adversarial: Error Storm, Concurrency, Security & Diagnostics Parity', () => {
  it('caps wideEvents: errors during an error storm using errorSampleCapPerSec', async () => {
    const logs: CorrelatedLogRecord[] = [];
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'm2-storm',
      sampling: { ratio: 0, errorSampleCapPerSec: 3, alwaysSampleErrors: true },
      wideEvents: 'errors',
      sinks: [
        {
          onSpan: (s) => spans.push(s),
          onLog: (l) => logs.push(l),
        },
      ],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/err', () => {
      throw new Error('storm_boom');
    });
    await app.ready();

    for (let i = 0; i < 20; i++) {
      await app.fetch(new Request('http://127.0.0.1/err'));
    }

    expect(spans.length).toBeLessThanOrEqual(4);
    expect(logs.length).toBeLessThanOrEqual(4);

    await app.close();
    await tel.shutdown(200);
  });

  it('prevents sibling Promise.all child spans from mis-parenting onto each other under skewed delays', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'm2-cls-tree',
      sample: 1.0,
      endpoints: false,
      wideEvents: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: obs });
    app.get('/parallel', async (ctx) => {
      await Promise.all([
        obs.trace('branch.slow', async () => {
          await new Promise((r) => setTimeout(r, 20));
          await obs.trace('branch.slow.leaf', async () => 'a');
        }),
        obs.trace('branch.fast', async () => {
          await new Promise((r) => setTimeout(r, 5));
        }),
      ]);
      ctx.json({ ok: true });
    });
    await app.ready();

    const res = await app.fetch(new Request('http://127.0.0.1/parallel'));
    expect(res.status).toBe(200);
    await app.close();

    const slow = spans.find((s) => s.name === 'branch.slow')!;
    const fast = spans.find((s) => s.name === 'branch.fast')!;
    const leaf = spans.find((s) => s.name === 'branch.slow.leaf')!;
    expect([slow.name, fast.name, leaf.name]).toEqual(['branch.slow', 'branch.fast', 'branch.slow.leaf']);
    expect(new Set([slow.traceId, fast.traceId, leaf.traceId]).size).toBe(1);
    expect(fast.parentSpanId).not.toBe(slow.spanId);
    expect(leaf.parentSpanId).toBe(slow.spanId);
  });

  it('blocks __proto__ pollution in redactor and allows "toString" attribute key in executeWithSpan', async () => {
    const redactor = createRedactor();
    const evil = JSON.parse('{"__proto__":{"polluted":true},"ok":"yes"}') as Record<string, unknown>;
    const clean = redactor.redactAttributes(evil);
    expect(clean?.ok).toBe('yes');
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(clean, '__proto__')).toBe(false);

    const exported: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'm2-proto',
      sampling: { ratio: 1.0 },
      sinks: [{ onSpan: (s) => exported.push(s) }],
    });
    const out = await tel.withSpan(
      'proto-key-span',
      () => 'done',
      { kind: 'INTERNAL', attributes: { toString: 'custom-val' } },
    );
    expect(out).toBe('done');
    expect(exported[0]?.attributes?.toString).toBe('custom-val');
    await tel.shutdown(200);
  });

  it('preserves sampled=false in outbound traceparent from createTracedFetch instead of hardcoding -01', async () => {
    let outboundTraceparent = '';
    const tel = createTelemetry({ serviceName: 'm2-fetch', sampling: { ratio: 0 } });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/proxy', async (ctx) => {
      const tracedFetch = createTracedFetch(
        async (_input, init) => {
          outboundTraceparent = new Headers(init?.headers).get('traceparent') ?? '';
          return new Response('ok', { status: 200 });
        },
        { telemetry: tel, ctx },
      );
      await tracedFetch('https://example.invalid/api', { method: 'GET' });
      ctx.json({ ok: true });
    });
    await app.ready();

    await app.fetch(
      new Request('http://127.0.0.1/proxy', {
        headers: { traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00' },
      }),
    );
    expect(outboundTraceparent.endsWith('-00')).toBe(true);

    await app.close();
    await tel.shutdown(200);
  });

  it('preserves IR pass symbol and onMetricRecord when wrapping observer with createDiagnosticsBridge', async () => {
    const tel = createTelemetry({ serviceName: 'm2-diag', sampling: { ratio: 0 } });
    const bridge = createDiagnosticsBridge();
    const wrapped = bridge.wrapObserver(tel.observer);

    expect(typeof (wrapped as unknown as Record<symbol, unknown>)[Symbol.for('nr.telemetryIrPass')]).toBe(
      'function'
    );
    expect(typeof wrapped.onMetricRecord).toBe('function');

    await tel.shutdown(200);
  });

  it('resets activeSampledTraceCount to zero when telemetry shuts down with abandoned requests', async () => {
    const tel = createTelemetry({ serviceName: 'm2-leak', sampling: { ratio: 1.0 } });
    const fakeCtx = { headers: {}, params: {}, get: () => undefined, set: () => {} } as never;
    const tok = tel.observer.onRequestStart(fakeCtx, 1000);
    const runInCtx = (tel.observer as unknown as Record<symbol, (t: unknown, fn: () => unknown) => unknown>)[
      Symbol.for('nr.telemetryRunInContext')
    ];
    expect(runInCtx(tok, () => isSampledTraceActive())).toBe(true);
    await tel.shutdown(200);
    expect(runInCtx(tok, () => isSampledTraceActive())).toBe(false);
  });
});
