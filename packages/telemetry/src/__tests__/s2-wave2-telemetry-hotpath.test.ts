import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { RouteCaps, type Context, type Middleware } from '@nextrush/types';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import {
  createTelemetry,
  createTracedFetch,
  injectTraceHeaders,
  observe,
  parseOtelEnv,
  TelemetryConfigError,
} from '../index';
import { createDiagnosticsBridge } from '../diagnostics/index';
import { applyTelemetryIRPass, compileInstrumentedApplicationCallback } from '../core/ir-pass';

const HERE = dirname(fileURLToPath(import.meta.url));
const TELEMETRY_SRC = resolve(HERE, '..');

function makeMockCtx(overrides: {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  runtime?: string;
  ingressMs?: number;
  rawAborted?: boolean;
  rawSignal?: AbortSignal;
  onEnsureSignal?: () => void;
} = {}): Context {
  const reqHeaders = new Map<string, string>();
  for (const [k, v] of Object.entries(overrides.headers ?? {})) {
    reqHeaders.set(k.toLowerCase(), v);
  }
  const resHeaders = new Map<string, string>();
  const state = { status: 200, responded: false, body: undefined as unknown };
  const ac = new AbortController();
  const ctx: Record<PropertyKey, unknown> = {
    method: overrides.method ?? 'GET',
    path: overrides.path ?? '/test',
    query: overrides.query ?? {},
    params: {},
    runtime: overrides.runtime ?? 'web',
    get(name: string): string | undefined {
      return reqHeaders.get(name.toLowerCase());
    },
    set(name: string, value: string): void {
      resHeaders.set(name.toLowerCase(), value);
    },
    json(data: unknown, statusCode?: number): void {
      if (statusCode !== undefined) state.status = statusCode;
      state.responded = true;
      state.body = data;
    },
    send(data: unknown, statusCode?: number): void {
      if (statusCode !== undefined) state.status = statusCode;
      state.responded = true;
      state.body = data;
    },
  };
  if (overrides.ingressMs !== undefined) {
    ctx[Symbol.for('nr.ingressMs')] = overrides.ingressMs;
  }
  if (overrides.rawAborted !== undefined) {
    ctx[Symbol.for('nr.rawAborted')] = overrides.rawAborted;
  }
  if (overrides.rawSignal !== undefined) {
    ctx[Symbol.for('nr.rawSignal')] = overrides.rawSignal;
  }
  Object.defineProperty(ctx, 'status', {
    get: () => state.status,
    set: (v: number) => {
      state.status = v;
    },
  });
  Object.defineProperty(ctx, 'responded', {
    get: () => state.responded,
  });
  Object.defineProperty(ctx, 'signal', {
    get: () => {
      overrides.onEnsureSignal?.();
      return ac.signal;
    },
  });
  return ctx as unknown as Context;
}

describe('Wave 2: M0.2 Edge/Workers lazy boot & zero static node:* imports', () => {
  it('telemetry.ts has no top-level await import(@nextrush/cls) and zero static node:* imports', () => {
    const telSrc = readFileSync(resolve(TELEMETRY_SRC, 'core/telemetry.ts'), 'utf8');
    expect(telSrc).not.toMatch(/await\s+import\s*\(\s*['"]@nextrush\/cls['"]\s*\)/);
    expect(telSrc).not.toMatch(/from\s+['"]node:/);
    const compilerSrc = readFileSync(resolve(TELEMETRY_SRC, 'core/ir-pass.ts'), 'utf8');
    expect(compilerSrc).not.toMatch(/from\s+['"]node:/);
    const observeSrc = readFileSync(resolve(TELEMETRY_SRC, 'core/observe.ts'), 'utf8');
    expect(observeSrc).not.toMatch(/from\s+['"]node:/);
  });

  it('observe() does not call crypto.randomUUID() synchronously during boot (workerd global-scope safety)', () => {
    const spy = vi.spyOn(globalThis.crypto, 'randomUUID');
    try {
      const obs = observe({ service: 'edge-boot-test', sample: 0, endpoints: false });
      expect(spy).not.toHaveBeenCalled();
      expect(obs.telemetry).toBeDefined();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Wave 2: B1+B2+CHK-01+ERR-04 core-compiler & middleware fastpaths', () => {
  it('never accesses ctx.signal (no _ensureAbort) on sync or async routes when rawSignal/rawAborted is used', async () => {
    let signalAccessed = 0;
    const tel = createTelemetry({ serviceName: 'no-abort-alloc', sampling: { ratio: 1 }, environment: 'development' });
    const ac = new AbortController();
    const ctx = makeMockCtx({
      rawAborted: false,
      rawSignal: ac.signal,
      onEnsureSignal: () => {
        signalAccessed += 1;
      },
    });
    const stack: Middleware[] = [
      async (_c) => {
        await Promise.resolve();
      },
    ];
    const compiled = compileInstrumentedApplicationCallback(stack, stack[0], { isProduction: false }, tel.observer, {
      skipOnBodylessSymbol: Symbol.for('nr.skipOnBodyless'),
      handleError: async () => undefined,
      isDirectRouter: () => true,
      composePipeline: (mws) => async (c) => {
        for (const m of mws) await m(c, async () => undefined);
      },
      rejectSyncError: (err) => Promise.reject(err),
    });
    await compiled(ctx);
    expect(signalAccessed).toBe(0);
  });

  it('guards negative _ingressMs (-1) and sets aborted status to 499 + records post-abort rejection', async () => {
    const spans: Array<{ statusCode: number; error?: boolean; events?: readonly { name: string }[] }> = [];
    const tel = createTelemetry({
      serviceName: 'abort-499',
      sampling: { ratio: 1 },
      environment: 'development',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const ac = new AbortController();
    const ctx = makeMockCtx({
      ingressMs: -1,
      rawAborted: false,
      rawSignal: ac.signal,
    });
    let rejectHandler!: (err: Error) => void;
    const stack: Middleware[] = [
      () =>
        new Promise<void>((_res, rej) => {
          rejectHandler = rej;
        }),
    ];
    const compiled = compileInstrumentedApplicationCallback(stack, undefined, { isProduction: false }, tel.observer, {
      skipOnBodylessSymbol: Symbol.for('nr.skipOnBodyless'),
      handleError: async () => undefined,
      isDirectRouter: () => false,
      composePipeline: (mws) => (c) => mws[0]!(c, async () => undefined),
      rejectSyncError: (err) => Promise.reject(err),
    });

    const p = compiled(ctx);
    ac.abort();
    rejectHandler(new Error('late-boom-after-abort'));
    await p;

    expect(spans.length).toBeGreaterThanOrEqual(1);
    const rootSpan = spans.find((s) => s.statusCode === 499);
    expect(rootSpan).toBeDefined();
    expect(spans.some((s) => s.events?.some((e) => e.name === 'exception'))).toBe(true);
  });

  it('wires applyTelemetryIRPass into compileApp (respecting trace: false) and detaches 499 listeners cleanly', async () => {
    const tel = createTelemetry({ serviceName: 'ir-pass-wiring', sampling: { ratio: 1 } });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/traced', (ctx) => ctx.json({ ok: true }));
    app.get('/untraced', { trace: false }, (ctx) => ctx.json({ ok: true }));
    await app.ready();

    const compiled = app.compile();
    const traced = compiled.ir.routes.find((r) => r.pattern === '/traced');
    const untraced = compiled.ir.routes.find((r) => r.pattern === '/untraced');
    expect(compiled.ir.hasTelemetry).toBe(true);
    expect((traced?.caps ?? 0) & RouteCaps.HAS_TELEMETRY).not.toBe(0);
    expect((untraced?.caps ?? 0) & RouteCaps.HAS_TELEMETRY).toBe(0);

    const ac = new AbortController();
    const closeListenersBefore = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const req = new Request('http://localhost/traced', { signal: ac.signal });
    const pendingRes = app.fetch(req);
    ac.abort();
    await pendingRes;
    const closeListenersAfter = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    expect(closeListenersAfter).toBeLessThanOrEqual(closeListenersBefore + 1);
    await app.close();
  });
});

describe('Wave 2: B3+B5+A1+A7+ERR-02/03/05 telemetry & diagnostics', () => {
  it('defaults trustParentSampling=false in production and hashes enduser.id in non-dev', async () => {
    const spans: Array<{ attributes?: Readonly<Record<string, unknown>> }> = [];
    const tel = createTelemetry({
      serviceName: 'prod-sec',
      environment: 'production',
      sampling: { ratio: 0 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/who', (ctx) => {
      const internal = (tel as unknown as Record<symbol, { setUserContext: (u: { userId: string }) => void }>)[
        Symbol.for('nr.telemetryInternal')
      ];
      internal?.setUserContext({ userId: 'alice-secret-id' });
      ctx.json({ ok: true });
    });
    await app.ready();
    await app.fetch(
      new Request('http://localhost/who', {
        headers: { traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' },
      }),
    );
    expect(spans.length).toBe(0);
    await app.close();

    const spansDev = [] as Array<{ attributes?: Readonly<Record<string, unknown>> }>;
    const telProdSampled = createTelemetry({
      serviceName: 'prod-hash',
      environment: 'production',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spansDev.push(s) }],
    });
    const app2 = createApp({ router: createRouter(), telemetry: telProdSampled });
    app2.get('/who', (ctx) => {
      const internal = (telProdSampled as unknown as Record<symbol, { setUserContext: (u: { userId: string }) => void }>)[
        Symbol.for('nr.telemetryInternal')
      ];
      internal?.setUserContext({ userId: 'alice-secret-id' });
      ctx.json({ ok: true });
    });
    await app2.ready();
    await app2.fetch(new Request('http://localhost/who'));
    const root = spansDev.find((s) => s.attributes?.['http.route'] === '/who');
    expect(root?.attributes?.['enduser.id']).toBeDefined();
    expect(root?.attributes?.['enduser.id']).not.toBe('alice-secret-id');
    expect(String(root?.attributes?.['enduser.id'])).toMatch(/^usr_/);
    await app2.close();
  });

  it('elides redundant handler:<name> child span when 0 middlewares ran and childStageSpans !== "all"', async () => {
    const spans: Array<{ name: string; kind: string }> = [];
    const tel = createTelemetry({
      serviceName: 'leaf-elision',
      environment: 'development',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push({ name: s.name, kind: s.kind }) }],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/leaf', (ctx) => ctx.json({ ok: true }));
    await app.ready();
    await app.fetch(new Request('http://localhost/leaf'));
    expect(spans.filter((s) => s.name.startsWith('handler:'))).toHaveLength(0);
    expect(spans.some((s) => s.name === '/leaf' && s.kind === 'SERVER')).toBe(true);
    await app.close();
  });

  it('unwraps AggregateError/.cause and redacts exception stacktraces + tracks droppedLogs separately', async () => {
    const spans: Array<{ events?: readonly { name: string; attributes?: Readonly<Record<string, unknown>> }[] }> = [];
    const tel = createTelemetry({
      serviceName: 'err-unwrap',
      environment: 'development',
      sampling: { ratio: 1 },
      sinks: [
        {
          onSpan: (s) => spans.push(s),
          onLog: () => {
            throw new Error('log-sink-boom');
          },
        },
      ],
    });
    const inner = new Error('root-cause sk_live_1234567890abcdef');
    const agg = new AggregateError([inner], 'outer-agg');
    const internal = (tel as unknown as Record<symbol, {
      captureError: (e: unknown) => string;
      emitLog: (r: { timeMs: number; severityNumber: number; severityText: 'INFO'; body: string }) => void;
    }>)[Symbol.for('nr.telemetryInternal')]!;

    internal.captureError(agg);
    internal.emitLog({ timeMs: Date.now(), severityNumber: 9, severityText: 'INFO', body: 'hi' });

    const snap = tel.snapshot();
    expect(snap.selfTelemetry.droppedLogs).toBe(1);
    expect(snap.selfTelemetry.sinkErrors).toBeGreaterThanOrEqual(1);
    expect(spans[0]?.events?.length).toBeGreaterThanOrEqual(2);
    const serialized = JSON.stringify(spans[0]?.events);
    expect(serialized).not.toContain('sk_live_1234567890abcdef');
  });

  it('diagnostics/index.ts forwards stageOptions to inner.onStageStart', () => {
    const bridge = createDiagnosticsBridge('test.diag');
    const calls: unknown[] = [];
    const wrapped = bridge.wrapObserver({
      onRequestStart: () => ({}),
      onStageStart: (_t, _s, _n, opts) => {
        calls.push(opts);
        return {};
      },
      onRequestEnd: () => undefined,
    });
    wrapped.onStageStart?.({}, 'class.service', 'UserService.find', { kind: 'INTERNAL', attributes: { 'db.system': 'postgres' } });
    expect(calls[0]).toEqual({ kind: 'INTERNAL', attributes: { 'db.system': 'postgres' } });
  });
});

describe('Wave 2: observe, endpoints, C1..C3 & D2', () => {
  it('validates config at boot (ERR-10) and surfaces exportMetrics errors in flush (ERR-01)', async () => {
    expect(() => observe({ service: 'bad', sample: 1.5 })).toThrow(TelemetryConfigError);
    expect(() => observe({ service: 'bad', exportTo: 'ftp://invalid.example.com' })).toThrow(TelemetryConfigError);

    (globalThis as Record<symbol, unknown>)[Symbol.for('nr.otelSinkFactory')] = () => ({
      id: 'mock-otel',
      exportMetrics: async () => {
        throw new Error('metrics-export-boom');
      },
    });
    try {
      const obs = observe({ service: 'flush-err', exportTo: 'http://127.0.0.1:4318', endpoints: false });
      const res = await obs.flush();
      expect(res.flushed).toBe(false);
      expect(res.errors.length).toBeGreaterThan(0);
      await obs.shutdown();
    } finally {
      delete (globalThis as Record<symbol, unknown>)[Symbol.for('nr.otelSinkFactory')];
    }
  });

  it('parses extended OTEL_* env vars and provides doctor() + agent-report.v2 + capabilities/control endpoints', async () => {
    const env = parseOtelEnv((k) =>
      ({
        OTEL_SERVICE_NAME: 'svc',
        OTEL_PROPAGATORS: 'tracecontext,baggage',
        OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip',
        OTEL_EXPORTER_OTLP_TIMEOUT: '5000',
        OTEL_BSP_SCHEDULE_DELAY: '1000',
        OTEL_BSP_MAX_EXPORT_BATCH_SIZE: '256',
        OTEL_BSP_MAX_QUEUE_SIZE: '1024',
        OTEL_METRIC_EXPORT_INTERVAL: '15000',
        OTEL_SEMCONV_STABILITY_OPT_IN: 'http',
      })[k],
    );
    expect(env.propagators).toEqual(['tracecontext', 'baggage']);
    expect(env.compression).toBe('gzip');
    expect(env.timeoutMs).toBe(5000);
    expect(env.bspScheduleDelayMs).toBe(1000);
    expect(env.bspMaxExportBatchSize).toBe(256);
    expect(env.bspMaxQueueSize).toBe(1024);
    expect(env.metricExportIntervalMs).toBe(15000);
    expect(env.semconvStabilityOptIn).toBe('http');

    const obs = observe({
      service: 'd2-test',
      sample: 1,
      endpoints: { allowUnauthenticatedInProduction: true },
      profiler: { handler: () => () => ({ profile: 'ok' }) },
    });
    const doc = obs.doctor();
    expect(doc.schema).toBe('nextrush.doctor.v1');
    expect(Array.isArray(doc.checks)).toBe(true);

    const report = obs.toAgentReport({ maxBytes: 4096 });
    expect(report.schema).toBe('nextrush.agent-report.v2');
    expect(Buffer.byteLength(JSON.stringify(report), 'utf8')).toBeLessThanOrEqual(4096);

    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    const getProf = await app.fetch(new Request('http://localhost/_nextrush/profile'));
    expect(getProf.status).toBe(405);
    expect(getProf.headers.get('allow')).toBe('POST');

    const capRes = await app.fetch(new Request('http://localhost/_nextrush/capabilities'));
    expect(capRes.status).toBe(200);
    const capBody = (await capRes.json()) as { endpoints?: string[] };
    expect(capBody.endpoints).toContain('/_nextrush/agent-report');

    const repRes = await app.fetch(new Request('http://localhost/_nextrush/agent-report?maxBytes=4096'));
    expect(repRes.status).toBe(200);
    const repJson = (await repRes.json()) as { schema: string };
    expect(repJson.schema).toBe('nextrush.agent-report.v2');

    const ctrlRes = await app.fetch(
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sample: 0.5, ttlMs: 5000 }),
      }),
    );
    expect(ctrlRes.status).toBe(200);

    await app.close();
  });

  it('injectTraceHeaders defaults sampled=false and createTracedFetch enforces SSRF & redirect:manual', async () => {
    const hdrs: Record<string, string> = {};
    injectTraceHeaders(hdrs);
    expect(hdrs.traceparent).toMatch(/-00$/);

    const seenInits: RequestInit[] = [];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenInits.push(init ?? {});
      return new Response('ok', { status: 200 });
    });
    const tf = createTracedFetch(mockFetch);

    await expect(tf('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/SSRF|private|blocked/i);
    await expect(tf('http://127.0.0.1:8080/internal')).rejects.toThrow(/SSRF|private|blocked/i);

    const req = new Request('https://example.com/api?secret=1#frag', {
      headers: { 'x-custom': 'yes' },
    });
    await tf(req);
    expect(seenInits[0]?.redirect).toBe('manual');
    const merged = new Headers(seenInits[0]?.headers);
    expect(merged.get('x-custom')).toBe('yes');
  });
});
