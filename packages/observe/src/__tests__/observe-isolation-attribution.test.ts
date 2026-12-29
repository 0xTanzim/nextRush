import { appFetch, fetchFor } from './_test-fetch';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import {
  REDACTED_VALUE,
  UNMATCHED_ROUTE_PATTERN,
  buildSpanRecord,
  computeErrorFingerprint,
  createSampler,
  createTraceStreamHub,
  executeWithSpan,
  type SpanExportRecord,
  type TelemetrySink,
} from '@nextrush/telemetry';
import { createTelemetry, observe } from '../index';

afterEach(() => {
  vi.restoreAllMocks();
});

interface FakeCtx {
  path: string;
  method: string;
  status: number;
  query: Record<string, string>;
  params: Record<string, string>;
  state: Record<symbol, unknown>;
  get(name: string): string | undefined;
  set(name: string, value: string): void;
}

function fakeCtx(path = '/'): FakeCtx {
  const headers = new Map<string, string>();
  return {
    path,
    method: 'GET',
    status: 200,
    query: {},
    params: {},
    state: {},
    get: (name) => headers.get(name.toLowerCase()),
    set: (name, value) => headers.set(name.toLowerCase(), value),
  };
}

function asCtx(ctx: unknown): never {
  return ctx as never;
}

describe('throwing consumer isolation at the real app boundary', () => {
  it('isolates a throwing onSpan/onLog sink: response and recording sink exact, sinkErrors counted', async () => {
    const spans: SpanExportRecord[] = [];
    const logs: { body: string }[] = [];
    const throwing: TelemetrySink = {
      id: 'thrower',
      onSpan() {
        throw new Error('span-sink-boom');
      },
      onLog() {
        throw new Error('log-sink-boom');
      },
      async flush() {
        throw new Error('flush-sink-boom');
      },
    };
    const recording: TelemetrySink = {
      id: 'recorder',
      onSpan: (s) => spans.push(s),
      onLog: (r) => logs.push({ body: r.body }),
    };
    const tel = createTelemetry({
      serviceName: 'sink-isolation',
      sampling: { ratio: 1 },
      wideEvents: 'all',
      sinks: [throwing, recording],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.post('/items', (ctx) => {
      ctx.json({ created: true }, 201);
    });
    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/items', { method: 'POST' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ created: true });
    await app.close();

    expect(spans.map((s) => s.name)).toEqual(['/items']);
    expect(spans[0]?.attributes?.['http.response.status_code']).toBe(201);
    expect(logs).toEqual([{ body: 'nextrush.event.v1' }]);
    const self = tel.snapshot().selfTelemetry;
    expect({ sinkErrors: self.sinkErrors, droppedSpans: self.droppedSpans, droppedLogs: self.droppedLogs, inFlight: tel.snapshot().inFlight }).toEqual({
      sinkErrors: 2,
      droppedSpans: 1,
      droppedLogs: 1,
      inFlight: 0,
    });
    const flushRes = await tel.flush(50);
    expect({ flushed: flushRes.flushed, errors: flushRes.errors.length }).toEqual({ flushed: false, errors: 1 });
  });

  it('isolates throwing app-level callbacks (tier resolver, sourceContext, cpu reader) with exact responses', async () => {
    const observed: unknown[] = [];

    {
      const spans: SpanExportRecord[] = [];
      const tel = createTelemetry({
        serviceName: 'tier-throw',
        sampling: { ratio: 1 },
        cardinality: {
          allowedTenantTiers: ['gold'],
          resolveTenantTier: () => {
            throw new Error('tier-resolver-boom');
          },
        },
        sinks: [{ onSpan: (s) => spans.push(s) }],
      });
      const app = createApp({ router: createRouter(), telemetry: tel });
      app.get('/tiered', (ctx) => {
        ctx.send('tier-ok');
      });
      await app.ready();
      const res = await appFetch(app, new Request('http://localhost/tiered'));
      observed.push({
        status: res.status,
        body: await res.text(),
        spans: spans.map((s) => s.name),
        routes: tel.snapshot().routes.map((r) => [r.routePattern, r.tier, r.count]),
        inFlight: tel.snapshot().inFlight,
      });
      await app.close();
    }

    {
      const spans: SpanExportRecord[] = [];
      const tel = createTelemetry({
        serviceName: 'sourcectx-throw',
        sampling: { ratio: 1 },
        sourceContext: () => {
          throw new Error('source-context-boom');
        },
        sinks: [{ onSpan: (s) => spans.push(s) }],
      });
      const app = createApp({
        router: createRouter(),
        telemetry: tel,
      });
      app.get('/explode', () => {
        throw new Error('handler-cause');
      });
      await app.ready();
      const res = await fetchFor(app, {
        onError: (err) => new Response(`caught:${err.message}`, { status: 502 }),
      })(new Request('http://localhost/explode'));
      const roots = spans.filter((s) => s.kind === 'SERVER');
      observed.push({
        status: res.status,
        body: await res.text(),
        roots: roots.map((s) => [s.name, s.statusCode, s.error]),
        exceptionMessage: roots[0]?.attributes?.['exception.message'],
        inFlight: tel.snapshot().inFlight,
      });
      await app.close();
    }

    {
      const spans: SpanExportRecord[] = [];
      let cpuCalls = 0;
      const tel = createTelemetry({
        serviceName: 'cpu-throw-end',
        sampling: {
          ratio: 1,
          captureSampledCpuTime: true,
          readCpuTimeUs: () => {
            cpuCalls += 1;
            if (cpuCalls === 1) return 100;
            throw new Error('cpu-reader-boom');
          },
        },
        sinks: [{ onSpan: (s) => spans.push(s) }],
      });
      const app = createApp({ router: createRouter(), telemetry: tel });
      app.get('/cpu', (ctx) => {
        ctx.send('cpu-ok');
      });
      await app.ready();
      const res = await appFetch(app, new Request('http://localhost/cpu'));
      observed.push({
        status: res.status,
        body: await res.text(),
        spans: spans.map((s) => s.name),
        cpuAttr: spans[0]?.attributes?.['thread.cpu_time_us'] ?? null,
        inFlight: tel.snapshot().inFlight,
      });
      await app.close();
    }

    expect(observed).toEqual([
      { status: 200, body: 'tier-ok', spans: ['/tiered'], routes: [['/tiered', 'default', 1]], inFlight: 0 },
      {
        status: 502,
        body: 'caught:handler-cause',
        roots: [['/explode', 502, true]],
        exceptionMessage: 'handler-cause',
        inFlight: 0,
      },
      { status: 200, body: 'cpu-ok', spans: ['/cpu'], cpuAttr: null, inFlight: 0 },
    ]);
  });

  it('isolates throwing unit-level callbacks (sampler random, captureError sourceContext, span onSpan, span cpu reader, state peek, hub broadcast) exactly', async () => {
    const observed: unknown[] = [];

    observed.push(
      createSampler({
        ratio: 0.5,
        random: () => {
          throw new Error('random-boom');
        },
      }).shouldSampleHead({
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        traceFlags: 0,
        sampled: false,
      }),
    );

    {
      const obs = observe({
        service: 'capture-throw',
        sample: 1,
        endpoints: false,
        sourceContext: () => {
          throw new Error('capture-source-boom');
        },
      });
      const error = new Error('captured-cause');
      const fingerprint = obs.captureError(error);
      observed.push([fingerprint === computeErrorFingerprint(error), /^err_[0-9a-f]{8}$/.test(fingerprint)]);
      await obs.shutdown();
    }

    {
      let drops = 0;
      const result = await executeWithSpan('direct-work', () => 'direct-value', undefined, {
        sinks: [],
        nowMs: () => 1000,
        onSpan: () => {
          throw new Error('onspan-boom');
        },
        onDrop: () => {
          drops += 1;
        },
      });
      observed.push([result, drops]);
    }

    {
      let executed = false;
      const result = await executeWithSpan(
        'cpu-work',
        () => {
          executed = true;
          return 'cpu-value';
        },
        undefined,
        {
          sinks: [],
          nowMs: () => 1000,
          captureSampledCpuTime: true,
          readCpuTimeUs: () => {
            throw new Error('span-cpu-boom');
          },
        },
      );
      observed.push([result, executed]);
    }

    {
      const spans: SpanExportRecord[] = [];
      const tel = createTelemetry({
        serviceName: 'peek-throw',
        sampling: { ratio: 1 },
        sinks: [{ onSpan: (s) => spans.push(s) }],
      });
      const hostile = {
        ...fakeCtx('/peeked'),
        _peekState: () => {
          throw new Error('peek-boom');
        },
      };
      const token = tel.observer.onRequestStart(asCtx(hostile), 0);
      tel.observer.onRouteMatched?.(token, 5, '/peeked', 1);
      tel.observer.onRequestEnd(token, 200, 0, 0, false);
      observed.push([
        spans.map((s) => s.name),
        spans[0]?.attributes?.['http.route'] ?? null,
        tel.snapshot().routes.map((r) => [r.routePattern, r.count]),
      ]);
    }

    {
      const hub = createTraceStreamHub({ ringSize: 4, replayBufferSize: 2 });
      const headers = new Map<string, string>();
      let captured: ReadableStream<Uint8Array> | undefined;
      const ctx = {
        path: '/_nextrush/traces/stream',
        method: 'GET',
        status: 200,
        query: {},
        params: {},
        signal: new AbortController().signal,
        get: (name: string) => headers.get(name.toLowerCase()),
        set: (name: string, value: string) => headers.set(name.toLowerCase(), value),
        json: () => undefined,
        sendStream: async (stream: ReadableStream<Uint8Array>) => {
          captured = stream;
        },
      };
      await hub.handler({ environment: 'test' })(asCtx(ctx), async () => {});
      const circular: Record<string, unknown> = {};
      circular['self'] = circular;
      hub.push(
        {
          ...buildSpanRecord({
            traceId: 'c'.repeat(32),
            spanId: 'd'.repeat(16),
            name: 'circular-span',
            kind: 'SERVER',
            startTimeMs: 1,
            durationMs: 1,
            statusCode: 200,
          }),
          attributes: circular as never,
        },
        true,
      );
      const afterBad = hub.bufferedCount;
      hub.push(
        buildSpanRecord({
          traceId: 'e'.repeat(32),
          spanId: 'f'.repeat(16),
          name: 'good-span',
          kind: 'SERVER',
          startTimeMs: 2,
          durationMs: 1,
          statusCode: 200,
        }),
        true,
      );
      const reader = captured!.getReader();
      const first = await reader.read();
      const chunkHasGood = new TextDecoder().decode(first.value).includes('good-span');
      await reader.cancel();
      hub.closeAll();
      observed.push([afterBad, hub.bufferedCount, chunkHasGood, hub.clientCount]);
    }

    expect(observed).toEqual([
      { sampled: false, reason: 'dropped' },
      [true, true],
      ['direct-value', 1],
      ['cpu-value', true],
      [['/peeked'], '/peeked', [['/peeked', 1]]],
      [1, 2, true, 0],
    ]);
  });
});

describe('attribution correctness and duplicate prevention', () => {
  it('a request never matched keeps the exact UNMATCHED attribution', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'unmatched-attr',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const token = tel.observer.onRequestStart(asCtx(fakeCtx('/nowhere/deep')), 0);
    tel.observer.onRequestEnd(token, 404, 0, 0, false);

    expect(spans.map((s) => [s.name, s.statusCode])).toEqual([[UNMATCHED_ROUTE_PATTERN, 404]]);
    expect(spans[0]?.attributes?.['http.route']).toBe(UNMATCHED_ROUTE_PATTERN);
    expect(tel.snapshot().routes.map((r) => [r.routePattern, r.statusClass, r.count])).toEqual([
      [UNMATCHED_ROUTE_PATTERN, '4xx', 1],
    ]);
  });

  it('out-of-range route ids collapse into the exact DYNAMIC_OVERFLOW bucket', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'overflow-attr',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    for (const routeId of [999_999, -1]) {
      const token = tel.observer.onRequestStart(asCtx(fakeCtx('/r')), 0);
      tel.observer.onRouteMatched?.(token, routeId, '/users/:id', 1);
      tel.observer.onRequestEnd(token, 200, 0, 0, false);
    }

    expect(spans.map((s) => s.name)).toEqual(['DYNAMIC_OVERFLOW', 'DYNAMIC_OVERFLOW']);
    expect(tel.snapshot().routes.map((r) => [r.routePattern, r.count])).toEqual([['DYNAMIC_OVERFLOW', 2]]);
  });

  it('the last onRouteMatched call wins attribution exactly', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'rematch-attr',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const token = tel.observer.onRequestStart(asCtx(fakeCtx('/second')), 0);
    tel.observer.onRouteMatched?.(token, 3, '/first', 1);
    tel.observer.onRouteMatched?.(token, 4, '/second', 1);
    tel.observer.onRequestEnd(token, 200, 0, 0, false);

    expect(spans.map((s) => s.name)).toEqual(['/second']);
    expect(tel.snapshot().routes.map((r) => [r.routePattern, r.count])).toEqual([['/second', 1]]);
  });

  it('duplicate onRequestEnd counts the route once; a late error adds exactly one error span', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'dup-end',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const token = tel.observer.onRequestStart(asCtx(fakeCtx('/dup')), 0);
    tel.observer.onRouteMatched?.(token, 5, '/dup', 1);
    tel.observer.onRequestEnd(token, 200, 0, 0, false);
    tel.observer.onRequestEnd(token, 200, 0, 0, false);

    expect(spans.map((s) => s.name)).toEqual(['/dup']);
    expect(tel.snapshot().routes.map((r) => r.count)).toEqual([1]);

    tel.observer.onRequestEnd(token, 500, 0, 0, false, new Error('late-after-end'));
    expect(spans.map((s) => s.name)).toEqual(['/dup', 'error:Error']);
    expect(spans[1]?.attributes?.['exception.message']).toBe('late-after-end');
    expect(tel.snapshot().routes.map((r) => r.count)).toEqual([1]);
    expect(tel.snapshot().inFlight).toBe(0);
  });
});

describe('disabled telemetry is exact zero-emit', () => {
  it('paused observe emits zero spans and zero logs across success and error requests while route metrics still count', async () => {
    const spans: SpanExportRecord[] = [];
    const logs: { body: string }[] = [];
    const obs = observe({
      service: 'paused-exact',
      sample: 1,
      endpoints: false,
      sinks: [
        {
          onSpan: (s) => spans.push(s),
          onLog: (r) => logs.push({ body: r.body }),
        },
      ],
    });
    obs.configure({ paused: true });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    let ambientTraceId = 'unset';
    app.get('/off-ok', (ctx) => {
      ambientTraceId = obs.trace('inside', (span) => span.traceId);
      ctx.send('ok-body');
    });
    app.get('/off-err', () => {
      throw new Error('paused-err-cause');
    });
    await app.ready();

    const ok = await appFetch(app, new Request('http://localhost/off-ok'));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('ok-body');
    const err = await appFetch(app, new Request('http://localhost/off-err'));
    expect(err.status).toBe(500);
    await app.close();

    expect(ambientTraceId).toBe('00000000000000000000000000000000');
    expect(spans).toEqual([]);
    expect(logs).toEqual([]);
    expect(obs.getRecentTraces(10)).toEqual([]);
    expect(
      new Map(
        obs.snapshot().routes.map((r) => [`${r.routePattern}:${r.statusClass}`, r.count] as const)
      )
    ).toEqual(
      new Map([
        ['/off-err:5xx', 1],
        ['/off-ok:2xx', 1],
      ])
    );
    expect(obs.snapshot().inFlight).toBe(0);
    await obs.shutdown();
  });
});

describe('concurrent isolation with interleaved sync, async and abort lanes', () => {
  it('keeps per-trace attribution exact when sync completes inside a gated async request and a third lane aborts', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'conc-lanes',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });

    let releaseAsync!: () => void;
    const asyncGate = new Promise<void>((resolve) => {
      releaseAsync = resolve;
    });
    let signalAsyncEntered!: () => void;
    const asyncEntered = new Promise<void>((resolve) => {
      signalAsyncEntered = resolve;
    });
    let releaseAbort!: () => void;
    const abortGate = new Promise<void>((resolve) => {
      releaseAbort = resolve;
    });
    let signalAbortEntered!: () => void;
    const abortEntered = new Promise<void>((resolve) => {
      signalAbortEntered = resolve;
    });

    app.get('/lane/async', async (ctx) => {
      signalAsyncEntered();
      await asyncGate;
      await obs.trace('work.async', async () => undefined);
      ctx.json({ lane: 'async' });
    });
    app.get('/lane/sync', (ctx) => {
      obs.trace('work.sync', () => undefined);
      ctx.json({ lane: 'sync' });
    });
    app.get('/lane/aborted', async (ctx) => {
      signalAbortEntered();
      await abortGate;
      ctx.json({ lane: 'aborted' });
    });
    await app.ready();

    const asyncPending = appFetch(app, new Request('http://localhost/lane/async'));
    await asyncEntered;

    const syncRes = await appFetch(app, new Request('http://localhost/lane/sync'));
    expect(syncRes.status).toBe(200);
    expect(await syncRes.json()).toEqual({ lane: 'sync' });

    const ctrl = new AbortController();
    const abortPending = appFetch(app, new Request('http://localhost/lane/aborted', { signal: ctrl.signal }));
    await abortEntered;
    ctrl.abort();
    releaseAbort();

    const abortedRes = await abortPending;
    expect(abortedRes.status).toBe(499);
    expect(await abortedRes.json()).toEqual({ lane: 'aborted' });

    releaseAsync();
    const asyncRes = await asyncPending;
    expect(asyncRes.status).toBe(200);
    expect(await asyncRes.json()).toEqual({ lane: 'async' });
    await app.close();

    const byTrace = new Map<string, SpanExportRecord[]>();
    for (const span of spans) {
      const list = byTrace.get(span.traceId) ?? [];
      list.push(span);
      byTrace.set(span.traceId, list);
    }
    expect(byTrace.size).toBe(3);

    const summaries = [...byTrace.values()].map((list) => {
      const root = list.find((s) => s.kind === 'SERVER');
      const child = list.find((s) => s.name.startsWith('work.'));
      return {
        route: root?.attributes?.['http.route'],
        status: root?.statusCode,
        names: list.map((s) => s.name).sort(),
        childParentIsRoot: child === undefined ? undefined : child.parentSpanId === root?.spanId,
        rootParent: root?.parentSpanId,
      };
    });
    summaries.sort((a, b) => String(a.route).localeCompare(String(b.route)));
    expect(summaries).toEqual([
      { route: '/lane/aborted', status: 499, names: ['/lane/aborted'], childParentIsRoot: undefined, rootParent: undefined },
      { route: '/lane/async', status: 200, names: ['/lane/async', 'work.async'], childParentIsRoot: true, rootParent: undefined },
      { route: '/lane/sync', status: 200, names: ['/lane/sync', 'work.sync'], childParentIsRoot: true, rootParent: undefined },
    ]);
    expect(obs.snapshot().inFlight).toBe(0);
    await obs.shutdown();
  });
});

describe('sensitive-data exclusion at the app boundary', () => {
  it('records no secret header, query, baggage or user attribute value; templates stay exact', async () => {
    const spans: SpanExportRecord[] = [];
    const logs: { body: string; attributes?: Readonly<Record<string, string | number | boolean>> }[] = [];
    const tel = createTelemetry({
      serviceName: 'secret-exclusion',
      environment: 'production',
      sampling: { ratio: 1 },
      wideEvents: 'all',
      sinks: [
        {
          onSpan: (s) => spans.push(s),
          onLog: (r) => logs.push(r),
        },
      ],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/users/:id', (ctx) => {
      ctx.json({ ok: true });
    });
    await app.ready();
    const res = await appFetch(app, 
      new Request('http://localhost/users/987654?token=QUERYSECRET-11&ok=1', {
        headers: {
          authorization: 'Bearer AUTHSECRET-22',
          cookie: 'session=COOKIESECRET-33',
          'x-api-key': 'APIKEYSECRET-44',
          baggage: 'tenant=BAGGAGESECRET-55',
          traceparent: '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01',
        },
      }),
    );
    expect(res.status).toBe(200);
    await app.close();

    expect(spans.map((s) => s.name)).toEqual(['/users/:id']);
    const root = spans[0]!;
    expect(root.attributes?.['http.route']).toBe('/users/:id');
    expect(root.attributes?.['url.query']).toBeUndefined();
    const serialized = JSON.stringify({ spans, logs, snapshot: tel.snapshot() });
    for (const secret of ['AUTHSECRET-22', 'COOKIESECRET-33', 'APIKEYSECRET-44', 'QUERYSECRET-11', 'BAGGAGESECRET-55']) {
      expect(serialized).not.toContain(secret);
    }
    expect(logs.map((l) => l.body)).toEqual(['nextrush.event.v1']);
    expect(JSON.stringify(logs)).not.toContain('AUTHSECRET-22');
  });

  it('redacts denied header and password attributes set through user context exactly', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'ctx-redact',
      environment: 'production',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/who', (ctx) => {
      obs.setContext({
        userId: 'alice-traced-id',
        attributes: {
          'http.request.header.authorization': 'Bearer HEADERSECRET-66',
          'custom.password': 'PASSWORDSECRET-77',
          'custom.public': 'visible-value',
        },
      });
      ctx.json({ ok: true });
    });
    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/who'));
    expect(res.status).toBe(200);
    await app.close();

    const root = spans.find((s) => s.name === '/who');
    expect(root?.attributes?.['http.request.header.authorization']).toBe(REDACTED_VALUE);
    expect(root?.attributes?.['custom.password']).toBe(REDACTED_VALUE);
    expect(root?.attributes?.['custom.public']).toBe('visible-value');
    expect(root?.attributes?.['enduser.id']).toMatch(/^usr_[0-9a-f]{16}$/);
    expect(JSON.stringify(spans)).not.toContain('HEADERSECRET-66');
    expect(JSON.stringify(spans)).not.toContain('PASSWORDSECRET-77');
    await obs.shutdown();
  });
});

describe('high-volume boundedness with exact counts', () => {
  it('custom-metric series stay at maxSeries named entries plus exactly one overflow bucket', () => {
    const tel = createTelemetry({
      serviceName: 'cardinality-bound',
      environment: 'test',
      cardinality: { maxSeries: 5 },
    });
    const counter = tel.counter('hits');
    for (let i = 0; i < 12; i++) {
      counter.inc(1, { tenant: `t${i}` });
    }
    const snap = tel.snapshot();
    const entries = snap.customMetrics.counters['hits'] ?? [];
    expect(entries).toHaveLength(6);
    const overflow = entries.filter((e) => e.labels['__overflow__'] === 'true');
    expect(overflow.map((e) => e.value)).toEqual([7]);
    expect(entries.filter((e) => e.labels['__overflow__'] !== 'true').map((e) => e.value)).toEqual([1, 1, 1, 1, 1]);
    expect(entries.reduce((sum, e) => sum + e.value, 0)).toBe(12);
    expect(snap.selfTelemetry.activeSeries).toBe(6);
    expect(snap.selfTelemetry.cardinalityOverflows).toBe(7);
    expect(snap.selfTelemetry.maxSeries).toBe(5);
  });
});
