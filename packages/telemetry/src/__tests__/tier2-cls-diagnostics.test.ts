import diagnosticsChannel from 'node:diagnostics_channel';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';

import {
  createClsLogCorrelation,
  createClsStore,
} from '../cls/index';
import {
  createTelemetryClsMiddleware,
  createTelemetryClsStore,
  getClsLogCorrelation,
  getClsTraceContext,
} from '../cls/index';
import { createDiagnosticsBridge } from '../diagnostics/index';
import {
  MAX_ATTRIBUTE_LENGTH,
  REDACTED_ERROR_VALUE,
  REDACTED_VALUE,
  createRedactor,
} from '../core/redactor';
import {
  DEFAULT_DEV_SAMPLING_RATIO,
  DEFAULT_PROD_SAMPLING_RATIO,
  createSampler,
} from '../core/sampler';
import { createTelemetry } from '../core/telemetry';
import { createTraceStreamHub } from '../core/trace-stream';
import type { SpanExportRecord } from '../core/types';

function makeMockCtx(overrides: Partial<Context> = {}): Context {
  const headers = new Map<string, string>();
  const ac = new AbortController();
  return {
    method: 'GET',
    path: '/test',
    url: '/test',
    status: 200,
    signal: ac.signal,
    query: {},
    get: (name: string) => headers.get(name.toLowerCase()),
    set: (name: string, val: string) => {
      headers.set(name.toLowerCase(), String(val));
    },
    json: vi.fn(),
    send: vi.fn(),
    sendStream: vi.fn().mockResolvedValue(undefined),
    next: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Context;
}

describe('Phase 2: Sampler, Redactor, TraceStream, CLS & Diagnostics', () => {
  it('applies 1% prod ratio, 100% dev ratio, and error-storm token bucket with tier reservation', () => {
    const prodSampler = createSampler({ environment: 'production' });
    expect(prodSampler.ratio).toBe(DEFAULT_PROD_SAMPLING_RATIO);

    const devSampler = createSampler({ environment: 'development' });
    expect(devSampler.ratio).toBe(DEFAULT_DEV_SAMPLING_RATIO);

    let now = 1000;
    const stormSampler = createSampler({
      environment: 'production',
      ratio: 0,
      errorSampleCapPerSec: 10,
      alwaysSampleTiers: ['enterprise'],
      slowRequestThresholdMs: 500,
      nowMs: () => now,
      random: () => 0.99,
    });

    let freeSampled = 0;
    for (let i = 0; i < 20; i++) {
      const dec = stormSampler.shouldPromoteTail({
        alreadySampled: false,
        isError: true,
        durationMs: 5,
        tier: 'free',
      });
      if (dec.sampled) freeSampled += 1;
    }
    expect(freeSampled).toBe(8);
    expect(stormSampler.errorStormThrottled).toBe(12);

    const vipDecision = stormSampler.shouldPromoteTail({
      alreadySampled: false,
      isError: true,
      durationMs: 5,
      tier: 'enterprise',
    });
    expect(vipDecision.sampled).toBe(true);
    expect(vipDecision.reason).toBe('tier');

    const slowDecision = stormSampler.shouldPromoteTail({
      alreadySampled: false,
      isError: false,
      durationMs: 600,
    });
    expect(slowDecision.sampled).toBe(true);
    expect(slowDecision.reason).toBe('slow');
  });

  it('redacts denied headers, query strings, long attributes, and fails closed on throwing redactor', () => {
    const redactor = createRedactor({
      redactAttribute: (key, val) => {
        if (key === 'boom') throw new Error('redactor crash');
        return val;
      },
    });

    expect(redactor.isDeniedHeader('Authorization')).toBe(true);
    expect(redactor.isDeniedHeader('X-Api-Key')).toBe(true);
    expect(redactor.redactUrl('/users?token=secret')).toBe('/users');

    const attrs = redactor.redactAttributes({
      'http.request.header.authorization': 'Bearer secret',
      'url.query': 'token=secret',
      'http.request.body': '{"secret":1}',
      long: 'a'.repeat(2000),
      boom: 'x',
    });

    expect(attrs?.['http.request.header.authorization']).toBe(REDACTED_VALUE);
    expect(attrs?.['url.query']).toBe(REDACTED_VALUE);
    expect(attrs?.['http.request.body']).toBe(REDACTED_VALUE);
    expect((attrs?.long as string).length).toBe(MAX_ATTRIBUTE_LENGTH);
    expect(attrs?.boom).toBe(REDACTED_ERROR_VALUE);
  });

  it('bounds trace-stream to 4 clients, 64-event drop-oldest ring, and requires auth in prod', async () => {
    expect(() =>
      createTraceStreamHub().handler({ environment: 'production' }),
    ).toThrow(/TELEMETRY_ENDPOINT_UNPROTECTED|production/i);

    const hub = createTraceStreamHub({ maxClients: 4, ringSize: 64 });
    for (let i = 0; i < 70; i++) {
      const span: SpanExportRecord = {
        traceId: 'a'.repeat(32),
        spanId: i.toString(16).padStart(16, '0'),
        name: `span-${String(i)}`,
        kind: 'SERVER',
        startTimeMs: 1000 + i,
        durationMs: 1,
        statusCode: 200,
      };
      hub.push(span);
    }
    expect(hub.bufferedCount).toBe(64);
    expect(hub.recent()[0]?.name).toBe('span-6');

    const handler = hub.handler({ environment: 'development' });
    for (let i = 0; i < 4; i++) {
      await handler(makeMockCtx());
    }
    expect(hub.clientCount).toBe(4);

    const fifthCtx = makeMockCtx();
    await handler(fifthCtx);
    expect(fifthCtx.status).toBe(429);
    hub.closeAll();
    expect(hub.clientCount).toBe(0);
  });

  it('supports withSpan + captureSampledCpuTime and CLS + diagnostics_channel bridge', async () => {
    const spans: SpanExportRecord[] = [];
    let cpuTick = 100;
    const tel = createTelemetry({
      serviceName: 'phase2-test',
      sampling: {
        captureSampledCpuTime: true,
        readCpuTimeUs: () => {
          cpuTick += 250;
          return cpuTick;
        },
      },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    await tel.withSpan('db.query', (span) => {
      span.setAttribute('db.system', 'postgres');
      return 'ok';
    });

    expect(spans.length).toBe(1);
    expect(spans[0]?.attributes?.['thread.cpu_time_us']).toBe(250);

    const store = createTelemetryClsStore();
    const clsMw = createTelemetryClsMiddleware(store);
    const ctx = makeMockCtx();
    const reqToken = tel.observer.onRequestStart(ctx, 1_000_000);
    let insideTraceId: string | undefined;
    await clsMw(ctx, async () => {
      insideTraceId = getClsLogCorrelation(store)?.trace_id;
      expect(getClsTraceContext(store)?.traceId).toBe(insideTraceId);
    });
    expect(insideTraceId).toMatch(/^[0-9a-f]{32}$/);
    tel.observer.onRequestEnd(reqToken, 200, 0, 0, false);

    const bridge = createDiagnosticsBridge('nextrush.test');
    const received: unknown[] = [];
    const onReq = (msg: unknown): void => {
      received.push(msg);
    };
    diagnosticsChannel.subscribe('nextrush.test.request', onReq);
    try {
      const wrapped = bridge.wrapObserver(tel.observer);
      const t = wrapped.onRequestStart(makeMockCtx(), 1_000_000);
      wrapped.onRequestEnd(t, 200, 10, 20, false);
      expect(received.length).toBe(2);
    } finally {
      diagnosticsChannel.unsubscribe('nextrush.test.request', onReq);
    }
  });
});
