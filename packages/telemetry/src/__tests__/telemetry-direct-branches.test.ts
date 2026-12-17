import { describe, expect, it } from 'vitest';
import { StageKind, TELEMETRY_CARRIER_KEY } from '@nextrush/types';
import {
  formatTraceparent,
  parseBaggage,
  parseTraceparent,
  parseTracestate,
  serializeBaggage,
} from '../core/w3c-codec.js';
import { SpscRingBuffer } from '../worker/spsc-ring.js';
import {
  createTracedFetch,
  getLogCorrelation,
  getTraceContext,
  injectTraceHeaders,
  nameMiddleware,
  setTraceContext,
} from '../core/endpoints.js';
import {
  computeErrorFingerprint,
  createTelemetry,
  decrementSampledTraceCount,
  getActiveSpanRef,
  getAmbientObserveHandle,
  getTelemetryInternal,
  incrementSampledTraceCount,
  isSampledTraceActive,
  runInAmbientSpanContext,
  telemetry,
} from '../core/telemetry.js';

describe('createTelemetry direct API branches', () => {
  it('rejects empty serviceName and records spans, metrics, logs, and Prometheus output directly', async () => {
    expect(() => createTelemetry({ serviceName: '   ' })).toThrow(/serviceName/);

    const exportedSpans: unknown[] = [];
    const exportedLogs: unknown[] = [];
    const tel = createTelemetry({
      serviceName: 'direct-tel-test',
      environment: 'test',
      enableHdrHistogram: true,
      hdrSignificantDigits: 3,
      bucketsMs: [5, 25, 100],
      sampling: { baseRate: 1, slowThresholdMs: 0 },
      ignoreRoutes: ['/health', '/internal/*', /^\/metrics/, (c) => c.path === '/skip'],
      baggage: { allowKeys: ['tenant'] },
      cardinality: {
        allowedTenantTiers: ['pro', 'enterprise'],
        maxSeries: 32,
        warnHighCardinalityKeys: true,
      },
      sinks: [
        {
          onSpan: (s) => exportedSpans.push(s),
          onLog: (l) => exportedLogs.push(l),
        },
      ],
    });

    const out = await tel.withSpan('db.fetch', async (span) => {
      span.setAttribute('db.system', 'postgres');
      return 99;
    }, { kind: 'CLIENT' });
    expect(out).toBe(99);

    const ctr = tel.counter('jobs.done');
    ctr.inc(3, { queue: 'mail' });

    const g = tel.gauge('queue.depth');
    g.set(7, { queue: 'mail' });
    g.inc(2, { queue: 'mail' });
    g.dec(1, { queue: 'mail' });

    const h = tel.histogram('job.ms');
    h.observe(14.2, { queue: 'mail' });

    tel.observer.emitLog?.('ERROR', 'job-failed', { attempt: 1 });

    await tel.flush();
    const snap = tel.snapshot();
    expect(snap.service.name).toBe('direct-tel-test');
    expect(snap.hdr?.significantDigits).toBe(3);
    expect(snap.customMetrics.counters['jobs.done']?.[0]?.value).toBe(3);
    expect(snap.customMetrics.gauges['queue.depth']?.[0]?.value).toBe(8);
    expect(tel.toPrometheus({ openMetrics: true, exemplars: true })).toContain('jobs_done');
    expect(tel.toPrometheus({ openMetrics: false })).toContain('jobs_done');
    expect(typeof tel.metricsHandler()).toBe('function');
    expect(typeof tel.traceStreamHandler()).toBe('function');
    expect(typeof tel.middleware()).toBe('function');

    const headers = new Map<string, string>();
    const makeCtx = (method: string, path: string, reqHeaders: Record<string, string> = {}) =>
      ({
        method,
        path,
        url: `http://localhost${path}`,
        status: 200,
        responded: false,
        params: {},
        query: {},
        headers: reqHeaders,
        get: (k: string) => reqHeaders[k.toLowerCase()],
        set: (k: string, v: string) => headers.set(k.toLowerCase(), v),
        json: (body: unknown, status = 200) => {
          (ctxObj as { status: number; body: unknown; responded: boolean }).status = status;
          (ctxObj as { body: unknown }).body = body;
          (ctxObj as { responded: boolean }).responded = true;
        },
        text: (body: string, status = 200) => {
          (ctxObj as { status: number; body: unknown; responded: boolean }).status = status;
          (ctxObj as { body: unknown }).body = body;
          (ctxObj as { responded: boolean }).responded = true;
        },
        send: (body: unknown, status = 200) => {
          (ctxObj as { status: number; body: unknown; responded: boolean }).status = status;
          (ctxObj as { body: unknown }).body = body;
          (ctxObj as { responded: boolean }).responded = true;
        },
        stream: async () => {},
        sendStream: async () => {},
        signal: new AbortController().signal,
      }) as never;

    const ctxObj = makeCtx('GET', '/items/123', {
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      'x-tenant-tier': 'pro',
    });
    await tel.middleware()(ctxObj, async () => {
      const innerInt = getTelemetryInternal(tel);
      innerInt?.setUserContext({ userId: 'u1', tenantId: 't1', tier: 'pro', attributes: { role: 'admin' } });
      innerInt?.setUserContext({ attributes: { extra: 'yes' } });
      innerInt?.captureError(new Error('inside-mw'), { step: 'handler' });
      await tel.withSpan('db.select', async () => 1, { kind: 'CLIENT', attributes: { 'db.system': 'pg' } });
      await tel.withSpan('http.out', async () => 2, { kind: 'PRODUCER' });
      await tel.withSpan('msg.in', async () => 3, { kind: 'CONSUMER' });
      await Promise.resolve();
    });

    const metricsCtx = makeCtx('GET', '/metrics', { accept: 'application/json' });
    await tel.metricsHandler()(metricsCtx);
    const promMetricsCtx = makeCtx('GET', '/metrics', { accept: 'text/plain' });
    await tel.metricsHandler()(promMetricsCtx);

    const obs = tel.observer;
    const carrier = obs.onRequestStart?.(ctxObj, 2, '/items/:id', 0);
    obs.onRequestEnd?.(carrier, ctxObj, 200, undefined);
    obs.onStreamEnd?.(carrier, { aborted: false, bytesWritten: 64, chunkCount: 2, durationMs: 5 });

    const errCarrier = obs.onRequestStart?.(ctxObj, 999, '/overflow', 0);
    obs.onRequestEnd?.(errCarrier, ctxObj, 500, new Error('route boom'));
    obs.onStreamEnd?.(errCarrier, { aborted: true, bytesWritten: 0, chunkCount: 0, durationMs: 1 });
    obs.onRequestStart?.(makeCtx('GET', '/health'), 2, '/health', 0);

    const mwDirect = telemetry({ serviceName: 'direct-mw', sampling: { baseRate: 1 } });
    await mwDirect(makeCtx('POST', '/submit', { 'content-length': '12', 'x-forwarded-for': '1.2.3.4' }), async () => {});

    const authedTel = createTelemetry({
      serviceName: 'authed-tel',
      sampling: { baseRate: 1 },
      redact: { headers: ['x-secret'] },
      extractUserId: () => 'user-42',
    });
    const authMetrics = authedTel.metricsHandler({ authorize: () => false });
    await authMetrics(makeCtx('GET', '/metrics'));
    const authStream = authedTel.traceStreamHandler({ authorize: () => false });
    await authStream(makeCtx('GET', '/traces'));
    const cAuth = authedTel.observer.onRequestStart?.(
      makeCtx('GET', '/auth-route', { 'x-secret': 'topsecret', authorization: 'Bearer abc' }),
      2,
      '/auth-route',
      0
    );
    const stMw = authedTel.observer.onStageStart?.(cAuth, 'middleware', 'cors');
    const stH = authedTel.observer.onStageStart?.(cAuth, 'handler', 'getUser', { kind: 'SERVER', attributes: { op: 'read' } });
    const stOutOfOrder = authedTel.observer.onStageStart?.(cAuth, 'class.guard', 'authGuard');
    authedTel.observer.onStageEnd?.(cAuth, stH, undefined);
    authedTel.observer.onStageEnd?.(cAuth, stOutOfOrder, new Error('guard err'));
    authedTel.observer.onStreamStart?.(cAuth, 'sse');
    authedTel.observer.onStreamChunk?.(cAuth, 16, false);
    authedTel.observer.onStreamChunk?.(cAuth, 0, true);
    authedTel.observer.onStreamEnd?.(cAuth, { aborted: false, bytesWritten: 16, chunkCount: 1, durationMs: 2 });
    authedTel.observer.onRequestEnd?.(cAuth, makeCtx('GET', '/auth-route'), 200, undefined);
    authedTel.observer.onStageEnd?.(cAuth, stMw, undefined);
    authedTel.observer.onStageEnd?.(undefined, undefined, undefined);
    await authedTel.shutdown();

    const edgeTel = createTelemetry({
      serviceName: 'edge-tel',
      maxRoutes: 4,
      sampling: {
        baseRate: 0,
        rules: [{ route: '/vip', rate: 1 }],
        slowThresholdMs: 0,
      },
      sinks: [
        {
          onSpan: () => {
            throw new Error('sync sink boom');
          },
          exportSpans: async () => {
            throw new Error('async export boom');
          },
          flush: async () => {
            await new Promise((r) => setTimeout(r, 50));
          },
        },
      ],
    });
    const vipC = edgeTel.observer.onRequestStart?.(makeCtx('GET', '/vip'), 2, '/vip', 0);
    edgeTel.observer.onRequestEnd?.(vipC, makeCtx('GET', '/vip'), 200, undefined);
    const ov1 = edgeTel.observer.onRequestStart?.(makeCtx('GET', '/r1'), 2, '/r1', 0);
    edgeTel.observer.onRequestEnd?.(ov1, makeCtx('GET', '/r1'), 200, undefined);
    const ov2 = edgeTel.observer.onRequestStart?.(makeCtx('GET', '/r2'), 3, '/r2', 0);
    edgeTel.observer.onRequestEnd?.(ov2, makeCtx('GET', '/r2'), 200, undefined);
    const ov3 = edgeTel.observer.onRequestStart?.(makeCtx('GET', '/r3'), 4, '/r3', 0);
    edgeTel.observer.onRequestEnd?.(ov3, makeCtx('GET', '/r3'), 200, undefined);
    const ov4 = edgeTel.observer.onRequestStart?.(makeCtx('GET', '/r4'), 5, '/r4', 0);
    edgeTel.observer.onRequestEnd?.(ov4, makeCtx('GET', '/r4'), 200, undefined);
    await edgeTel.flush(5);
    edgeTel.observer.onRouteMatched?.(makeCtx('GET', '/vip'), 2, '/vip');
    const irOut = edgeTel.observer.irPass?.(
      {
        irSchemaVersion: 1,
        routes: [
          {
            id: 2,
            method: 'GET',
            pattern: '/vip',
            caps: 0,
            staticSegments: ['vip'],
            params: [],
            stages: [
              { kind: StageKind.PRE, fn: async (_c: unknown, n: () => Promise<void>) => n() },
              { kind: StageKind.ONION, fn: async (_c: unknown, n: () => Promise<void>) => n() },
              { kind: StageKind.HANDLER, fn: () => {} },
            ],
          },
        ],
        fallbackStages: [],
        globalStages: { preStages: [], postStages: [], hasAfter: false },
        modelHash: '0',
      } as never,
      edgeTel.observer,
      {
        guardPreStages: [[{ kind: StageKind.GUARD, fn: async (_c: unknown, n: () => Promise<void>) => n() }]],
        rootPreStages: [{ kind: StageKind.PRE, fn: async (_c: unknown, n: () => Promise<void>) => n() }],
        postStages: [],
        fallbackStages: [],
      } as never
    );
    expect(irOut?.envelopeHooks).toBeDefined();
    if (irOut) {
      const dummyCtx = makeCtx('GET', '/vip');
      const liveTok = edgeTel.observer.onRequestStart?.(dummyCtx, 0);
      (dummyCtx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY] = {
        observer: edgeTel.observer,
        token: liveTok,
      };
      await irOut.stackStages.rootPreStages[0]?.fn(dummyCtx, async () => {});
      await irOut.stackStages.guardPreStages[0]?.[0]?.fn(dummyCtx, async () => {});
      for (const st of irOut.ir.routes[0]?.stages ?? []) {
        await st.fn(dummyCtx, async () => {});
      }
      edgeTel.observer.onRequestEnd?.(liveTok, dummyCtx, 200, undefined);
    }
    const recCtx = makeCtx('GET', '/recent');
    (recCtx as { query: Record<string, string> }).query = { limit: '5' };
    await getTelemetryInternal(edgeTel)?.recentTracesHandler()(recCtx);
    const idCtx = makeCtx('GET', '/trace/123');
    (idCtx as { params: Record<string, string> }).params = { traceId: '4bf92f3577b34da6a3ce929d0e0e4736' };
    await getTelemetryInternal(edgeTel)?.traceByIdHandler()(idCtx);
    await tel.withSpan('sync.w', () => 5, {
      links: [{ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7' }],
      ctx: makeCtx('GET', '/vip'),
    });
    const c200 = edgeTel.observer.onRequestStart?.(makeCtx('GET', '/vip'), 0, 'UNMATCHED', 0);
    edgeTel.observer.onRequestEnd?.(c200, makeCtx('GET', '/vip'), 301, undefined);
    const c404 = edgeTel.observer.onRequestStart?.(makeCtx('GET', '/vip'), 1, 'DYNAMIC_OVERFLOW', 0);
    edgeTel.observer.onRequestEnd?.(c404, makeCtx('GET', '/vip'), 404, undefined);
    expect(edgeTel.toPrometheus({ openMetrics: false })).toContain('nextrush_http_request_duration_ms_count');
    const richErr = Object.assign(new Error('rich boom'), {
      code: 'E_RICH',
      fix: 'check input',
      docs: 'https://docs.example.com',
      retryable: true,
    });
    const richCarrier = obs.onRequestStart?.(ctxObj, 2, '/rich', 0);
    obs.onRequestEnd?.(richCarrier, ctxObj, 500, richErr);

    const richTarget = makeCtx('GET', '/tc-rich');
    setTraceContext(richTarget, {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 1,
      sampled: true,
      traceState: 'rojo=00f067aa0ba902b7',
      baggage: new Map([['tenant', 'acme']]),
    });
    const injectedHeaders = injectTraceHeaders(new Headers(), richTarget, ['tenant']) as Headers;
    expect(injectedHeaders.get('tracestate')).toBe('rojo=00f067aa0ba902b7');
    expect(injectedHeaders.get('baggage')).toBe('tenant=acme');

    const tf = createTracedFetch(
      async (input) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (u.includes('throw')) throw new Error('net down');
        return new Response('ok', { status: 200 });
      },
      { telemetry: tel }
    );
    await tf(new Request('https://example.com/a?x=1#h', { headers: { 'x-a': '1' } }), {
      headers: { 'x-b': '2' },
    });
    await tf('http://example.com:8080/b?k=v');
    await tf('/relative/path?q=1#frag');
    await expect(tf('http://169.254.169.254/latest')).rejects.toThrow();
    await expect(tf('https://example.com/throw')).rejects.toThrow('net down');

    const overflowTel = createTelemetry({
      serviceName: 'ov-tel',
      cardinality: { maxSeries: 1, warnHighCardinalityKeys: true },
      sampling: { baseRate: 1 },
      sinks: [
        {
          onLog: () => {
            throw new Error('log sink fail');
          },
        },
      ],
    });
    const ovCounter = overflowTel.counter('ov.c');
    ovCounter.inc(1, { k: 'a' });
    ovCounter.inc(1, { k: 'b' });
    const ovGauge = overflowTel.gauge('ov.g');
    ovGauge.set(1, { k: 'a' });
    ovGauge.set(2, { k: 'b' });
    const ovHist = overflowTel.histogram('ov.h');
    ovHist.observe(1, { k: 'a' });
    ovHist.observe(2, { k: 'b' });
    overflowTel.observer.emitLog?.('WARN', 'bad-log', { token: 'abc' });
    expect(overflowTel.snapshot().selfTelemetry.sinkErrors).toBeGreaterThanOrEqual(1);
    await overflowTel.shutdown();

    const wideTel = createTelemetry({
      serviceName: 'wide-tel',
      wideEvents: 'all',
      exposeTraceIdHeader: true,
      hashUserId: true,
      sampling: { baseRate: 0, trustParentSampling: true },
      cardinality: {
        allowedTenantTiers: ['pro'],
        resolveTier: () => 'pro',
      },
      sinks: [{ onLog: () => {}, onSpan: () => {} }],
    });
    expect(() => new SpscRingBuffer({ capacityBytes: 65 })).toThrow();
    expect(() => new SpscRingBuffer({ capacityBytes: 128, paddingBytes: 32 as never })).toThrow();
    const tinyRing = new SpscRingBuffer({ capacityBytes: 64, paddingBytes: 0, maxQueueSize: 1, maxQueueBytes: 16 });
    expect(tinyRing.push(new Uint8Array(64))).toBe(false);
    expect(tinyRing.push(new Uint8Array(4))).toBe(true);
    expect(tinyRing.push(new Uint8Array(4))).toBe(false);
    tinyRing.flush();
    expect(tinyRing.pop()?.length).toBe(4);
    expect(tinyRing.pop()).toBeUndefined();
    expect(tinyRing.push(new Uint8Array([1, 2, 3, 4]))).toBe(true);
    tinyRing.flush();
    expect(tinyRing.drain(1, () => {})).toBe(1);
    expect(tinyRing.push(new Uint8Array([5, 6]))).toBe(true);
    tinyRing.flush();
    expect(tinyRing.drainDirectSlice(1, () => {})).toBe(1);
    expect(tinyRing.push(new Uint8Array([7, 8]))).toBe(true);
    tinyRing.flush();
    expect(tinyRing.drainBorrowed(1, () => {})).toBe(1);

    expect(parseTraceparent(undefined)).toBeUndefined();
    expect(parseTraceparent('bad-tp')).toBeUndefined();
    expect(parseTraceparent('00-' + '0'.repeat(32) + '-00f067aa0ba902b7-01')).toBeUndefined();
    expect(parseTraceparent('00-4bf92f3577b34da6a3ce929d0e0e4736-' + '0'.repeat(16) + '-01')).toBeUndefined();
    expect(parseTraceparent('ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01')).toBeUndefined();
    expect(formatTraceparent('4bf92f3577b34da6a3ce929d0e0e4736', '00f067aa0ba902b7', 1)).toBe(
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
    );
    expect(parseTracestate(undefined)).toBeUndefined();
    expect(parseTracestate('   ')).toBeUndefined();
    expect(parseBaggage(undefined)).toBeUndefined();
    expect(parseBaggage('k1=v1;meta=1,invalid,,k2=v2')).toBeUndefined();
    expect(serializeBaggage(new Map())).toBeUndefined();
    expect(serializeBaggage(new Map([['a', '1'], ['b', '2']]), ['a'])).toBe('a=1');
    const wCtx = makeCtx('GET', '/wide', {
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00',
      tracestate: 'rojo=00f067aa0ba902b7',
    });
    const wTok1 = wideTel.observer.onRequestStart?.(wCtx, 1000);
    wideTel.observer.onRequestEnd?.(wTok1, wCtx, 200, undefined);
    const wTok2 = wideTel.observer.onRequestStart?.(
      makeCtx('GET', '/wide-err', {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      }),
      2000
    );
    wideTel.observer.onRequestEnd?.(wTok2, wCtx, 500, new Error('wide boom'));
    await wideTel.shutdown();

    const chainedErr = new Error('outer', { cause: new Error('inner') });
    const nTok = authedTel.observer.onRequestStart?.(makeCtx('GET', '/nplus1'), 2, '/nplus1', 0);
    for (let i = 0; i < 6; i++) {
      const s = authedTel.observer.onStageStart?.(nTok, 'class.service', 'db.find', { kind: 'CLIENT' });
      authedTel.observer.onStageEnd?.(nTok, s, i === 5 ? chainedErr : undefined);
    }
    authedTel.observer.onRequestEnd?.(nTok, makeCtx('GET', '/nplus1'), 500, chainedErr);
    authedTel.observer.onRequestEnd?.(nTok, makeCtx('GET', '/nplus1'), 500, chainedErr);

    const recent = getTelemetryInternal(tel)?.getRecentTraces(5) ?? [];
    if (recent[0]) {
      const hitCtx = makeCtx('GET', `/trace/${recent[0].traceId}`);
      (hitCtx as { params: Record<string, string> }).params = { traceId: recent[0].traceId };
      await getTelemetryInternal(tel)?.traceByIdHandler()(hitCtx);
    }
    const replayCtx = makeCtx('GET', '/traces');
    (replayCtx as { query: Record<string, string | string[]> }).query = { replay: ['2'] };
    const liveAc = new AbortController();
    (replayCtx as { signal: AbortSignal }).signal = liveAc.signal;
    await tel.traceStreamHandler()(replayCtx);
    liveAc.abort();

    const diagMod = await import('../diagnostics/index.js');
    if (typeof diagMod.installDiagnosticsChannelBridge === 'function') {
      const unsub = diagMod.installDiagnosticsChannelBridge(tel.observer);
      unsub();
    }
    const clsMod = await import('../cls/index.js');
    const clsStore = clsMod.createTelemetryClsStore();
    const clsMw = clsMod.createTelemetryClsMiddleware(clsStore);
    await clsMw(richTarget, async () => {
      expect(clsMod.getClsTraceContext(clsStore)?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    });
    const promWithRoutes = tel.toPrometheus({ openMetrics: true, exemplars: true });
    expect(promWithRoutes).toContain('# EOF');
    const hdrJsonCtx = makeCtx('GET', '/metrics', { accept: 'application/json' });
    await tel.metricsHandler()(hdrJsonCtx);

    await edgeTel.shutdown();

    expect(getTraceContext(undefined)).toBeUndefined();
    expect(getLogCorrelation(undefined)).toBeUndefined();
    const traceTarget = makeCtx('GET', '/tc');
    setTraceContext(traceTarget, {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 1,
      sampled: true,
    });
    expect(getTraceContext(traceTarget)?.sampled).toBe(true);
    expect(getLogCorrelation(traceTarget)?.trace_flags).toBe('01');
    const named = nameMiddleware('my-mw', async (_c, next) => next());
    expect(typeof named).toBe('function');
    const injected = injectTraceHeaders(traceTarget, { 'x-one': '1' });
    expect(injected).toBeDefined();

    const openMetricsCtx = makeCtx('GET', '/metrics', { accept: 'application/openmetrics-text' });
    await tel.metricsHandler()(openMetricsCtx);

    const ac = new AbortController();
    const sseCtx = makeCtx('GET', '/traces', { accept: 'text/event-stream' });
    (sseCtx as { signal: AbortSignal }).signal = ac.signal;
    ac.abort();
    await tel.traceStreamHandler()(sseCtx);

    const errCtx = makeCtx('GET', '/err-mw');
    await expect(
      tel.middleware()(errCtx, async () => {
        throw new Error('mw err');
      })
    ).rejects.toThrow('mw err');

    const ignoredCtx = makeCtx('GET', '/health');
    await tel.middleware()(ignoredCtx, async () => {});
    await tel.middleware()(makeCtx('GET', '/internal/ping'), async () => {});
    await tel.middleware()(makeCtx('GET', '/metrics/raw'), async () => {});
    await tel.middleware()(makeCtx('GET', '/skip'), async () => {});

    incrementSampledTraceCount();
    try {
      expect(typeof isSampledTraceActive()).toBe('boolean');
      getActiveSpanRef();
      getAmbientObserveHandle();
    } finally {
      decrementSampledTraceCount();
    }
    expect(runInAmbientSpanContext({ traceId: '0'.repeat(32), spanId: '0'.repeat(16), sampled: false }, () => 7)).toBe(7);
    expect(computeErrorFingerprint('plain', '/r')).toMatch(/^err_/);

    const baggageCtx = makeCtx('GET', '/bag', { baggage: 'tenant=acme,secret=drop' });
    await tel.middleware()(baggageCtx, async () => {});

    const internal = getTelemetryInternal(tel);
    internal?.configure({ sample: 0.5, slowMs: 10 });
    internal?.configure({ paused: true });
    internal?.configure({ paused: false, sample: 1 });
    internal?.addSink({ onSpan: () => {} });
    internal?.setObserveHandle({ ok: true });
    expect(internal?.withSpanSync('sync.op', (s) => { s.setAttribute('a', 1); return 10; })).toBe(10);
    expect(() => internal?.withSpanSync('sync.fail', () => { throw new Error('sf'); })).toThrow('sf');
    internal?.emitLog({
      timeMs: Date.now(),
      severityNumber: 9,
      severityText: 'INFO',
      body: 'direct-log',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 1,
      attributes: { env: 'test' },
    });
    internal?.setUserContext({ userId: 'u1', tenantId: 't1', tier: 'pro', attributes: { role: 'admin' } });
    expect(internal?.captureError(new Error('captured'), { comp: 'api' })).toMatch(/^err_/);
    expect(internal?.captureError('plain-err')).toMatch(/^err_/);
    expect(Array.isArray(internal?.getRecentTraces(5))).toBe(true);
    expect(internal?.getTraceById('missing')).toBeUndefined();
    expect(typeof internal?.recentTracesHandler()).toBe('function');
    expect(typeof internal?.traceByIdHandler()).toBe('function');
    expect(Array.isArray(internal?.getExemplars())).toBe(true);
    expect(typeof internal?.isClsAvailable()).toBe('boolean');

    await expect(
      tel.withSpan('failing.span', async () => {
        throw new Error('span err');
      })
    ).rejects.toThrow('span err');
    const c2 = tel.counter('jobs.done');
    c2.inc();
    const c2Again = tel.counter('jobs.done');
    c2Again.inc(-1);
    c2Again.inc(Number.NaN);
    c2Again.inc(2, { env: 'prod' });
    c2Again.inc(1, { env: 'prod' });

    const h2 = tel.histogram('req.size');
    h2.observe(42);
    const h2Again = tel.histogram('req.size');
    h2Again.observe(Number.NaN);
    h2Again.observe(10, { route: '/a' });
    h2Again.observe(5, { route: '/a' });

    const g2 = tel.gauge('active.conns');
    g2.set(3);
    g2.inc();
    g2.dec();
    const g2Again = tel.gauge('active.conns');
    g2Again.set(Number.NaN);
    g2Again.inc(Number.NaN);
    g2Again.dec(Number.NaN);

    const flushErrTel = createTelemetry({
      serviceName: 'flush-err-svc',
      sampling: { baseRate: 1, errorRate: 1 },
      sinks: [
        { onSpan: () => {} },
        {
          onSpan: () => {},
          flush: async () => {
            throw new Error('flush failed');
          },
        },
      ],
    });
    const activeTok = flushErrTel.observer.onRequestStart?.(makeCtx('GET', '/inflight'), 1, '/inflight', 0);
    expect(activeTok).toBeDefined();
    const flushRes = await flushErrTel.flush(100);
    expect(flushRes.flushed).toBe(false);
    expect(flushRes.errors.length).toBe(1);
    await flushErrTel.shutdown();
    const promOpen = tel.toPrometheus({ openMetrics: true });
    expect(promOpen).toContain('# EOF');
    const promText = tel.toPrometheus({ openMetrics: false });
    expect(promText).not.toContain('# EOF');
    expect(exportedSpans.length).toBeGreaterThanOrEqual(1);
    expect(exportedLogs.length).toBeGreaterThanOrEqual(1);

    const recentCtx = makeCtx('GET', '/recent');
    (recentCtx as { query: Record<string, string> }).query = { limit: '2' };
    await internal?.recentTracesHandler()(recentCtx);

    const missTraceCtx = makeCtx('GET', '/trace/missing');
    (missTraceCtx as { params: Record<string, string> }).params = { traceId: 'missing' };
    await internal?.traceByIdHandler()(missTraceCtx);

    const scopedTel = createTelemetry({
      serviceName: 'scoped-svc',
      wideEvents: 'errors',
      baggage: { allowKeys: ['tenant'], maxBytes: 16, maxKeys: 1 },
      sampling: { baseRate: 1, errorRate: 1 },
    });
    const scopedMw = scopedTel.middleware();
    const sOkCtx = makeCtx('GET', '/scoped-ok', {
      'x-forwarded-for': '203.0.113.5, 10.0.0.1',
      baggage: 'tenant=acme,other=ignored',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    });
    await scopedMw(sOkCtx, async () => {});
    const sErrCtx = makeCtx('POST', '/scoped-err', {
      baggage: 'tenant=very-long-value-exceeding-limit',
    });
    await expect(
      scopedMw(sErrCtx, async () => {
        throw new Error('scoped fail');
      })
    ).rejects.toThrow('scoped fail');
    await scopedTel.shutdown();
    await scopedTel.shutdown();

    await tel.shutdown();
    await tel.shutdown();

    const minTel = createTelemetry({ serviceName: 'min-svc', hdr: false });
    const minSnap = minTel.snapshot();
    expect(minSnap.service.version).toBe('0.0.0');
    expect(minSnap.hdr).toBeUndefined();
    await minTel.shutdown();

    const prodFailTel = createTelemetry({
      serviceName: 'prod-fail-svc',
      environment: 'production',
      sinks: [
        {
          id: 'failing-sink',
          onSpan: () => {},
          shutdown: async () => {
            throw new Error('shutdown boom');
          },
        },
      ],
    });
    await prodFailTel.shutdown();
    expect(prodFailTel.snapshot().selfTelemetry.sinkErrors).toBe(1);

    const devFailTel = createTelemetry({
      serviceName: 'dev-fail-svc',
      environment: 'development',
      sinks: [
        {
          onSpan: () => {},
          shutdown: async () => {
            throw 'non-error-throw';
          },
        },
      ],
    });
    await devFailTel.shutdown();
    expect(devFailTel.snapshot().selfTelemetry.sinkErrors).toBe(1);
  });
});
