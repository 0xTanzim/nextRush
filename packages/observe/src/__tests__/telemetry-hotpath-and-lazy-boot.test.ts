import { appFetch } from './_test-fetch';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { RouteCaps } from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import {
  createTelemetry,
  createTracedFetch,
  injectTraceHeaders,
  TelemetryConfigError,
} from '@nextrush/telemetry';
import { createDiagnosticsBridge } from '@nextrush/telemetry/diagnostics';
import { observe } from '../index';

const HERE = dirname(fileURLToPath(import.meta.url));
const OBSERVE_SRC = resolve(HERE, '..');
const TELEMETRY_SRC = resolve(HERE, '../../../telemetry/src');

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
    const observeSrc = readFileSync(resolve(OBSERVE_SRC, 'observe-handle.ts'), 'utf8');
    expect(observeSrc).not.toMatch(/from\s+['"]node:/);
  });

  it('observe() does not call crypto.randomUUID() synchronously during boot (workerd global-scope safety)', () => {
    const spy = vi.spyOn(globalThis.crypto, 'randomUUID');
    try {
      const obs = observe({ service: 'edge-boot-test', sample: 0, endpoints: false });
      expect(spy).not.toHaveBeenCalled();
      expect(obs.snapshot().service.name).toBe('edge-boot-test');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('compiled telemetry envelope abort and signal fastpaths', () => {
  it('never accesses ctx.signal (no _ensureAbort) on sync or async routes when rawSignal/rawAborted is used', async () => {
    let signalAccessed = 0;
    const tel = createTelemetry({ serviceName: 'no-abort-alloc', sampling: { ratio: 1 }, environment: 'development' });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/async', async (ctx) => {
      const ensure = (ctx as unknown as { onEnsureSignal?: () => void }).onEnsureSignal;
      ensure?.();
      await Promise.resolve();
      ctx.status = 204;
    });
    await app.ready();
    const ac = new AbortController();
    const ctx = makeMockCtx({
      path: '/async',
      rawAborted: false,
      rawSignal: ac.signal,
      onEnsureSignal: () => {
        signalAccessed += 1;
      },
    });
    await app.compile().dispatch?.(ctx);
    expect(signalAccessed).toBe(0);
    await app.close();
  });

  it('records 499 when a sampled request aborts before settlement', async () => {
    const spans: { statusCode: number; error?: boolean; events?: readonly { name: string }[] }[] = [];
    const tel = createTelemetry({
      serviceName: 'abort-499',
      sampling: { ratio: 1 },
      environment: 'development',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    let release!: () => void;
    app.get('/hang', () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    await app.ready();

    const ac = new AbortController();
    const pending = appFetch(app, new Request('http://localhost/hang', { signal: ac.signal }));
    ac.abort();
    release();
    try {
      await pending;
    } catch {
      void 0;
    }

    expect(spans.length).toBeGreaterThanOrEqual(1);
    const rootSpan = spans.find((s) => s.statusCode === 499);
    expect(rootSpan?.statusCode).toBe(499);
    await app.close();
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
    const pendingRes = appFetch(app, req);
    ac.abort();
    await pendingRes;
    const closeListenersAfter = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    expect(closeListenersAfter).toBeLessThanOrEqual(closeListenersBefore + 1);
    await app.close();
  });
});

describe('Wave 2: B3+B5+A1+A7+ERR-02/03/05 telemetry & diagnostics', () => {
  it('defaults trustParentSampling=false in production and hashes enduser.id in non-dev', async () => {
    const spans: { attributes?: Readonly<Record<string, unknown>> }[] = [];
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
    await appFetch(app, 
      new Request('http://localhost/who', {
        headers: { traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' },
      }),
    );
    expect(spans.length).toBe(0);
    await app.close();

    const spansDev = [] as { attributes?: Readonly<Record<string, unknown>> }[];
    const telProdSampled = createTelemetry({
      serviceName: 'prod-hash',
      environment: 'production',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spansDev.push(s) }],
    });
    const app2 = createApp({ router: createRouter(), telemetry: telProdSampled });
    app2.get('/who', async (ctx) => {
      const { getTelemetryInternal } = await import('@nextrush/telemetry');
      const internal = getTelemetryInternal(telProdSampled);
      internal?.setUserContext({ userId: 'alice-secret-id' });
      ctx.json({ ok: true });
    });
    await app2.ready();
    await appFetch(app2, new Request('http://localhost/who'));
    const root = spansDev.find((s) => s.attributes?.['http.route'] === '/who');
    expect(root?.attributes?.['enduser.id']).toMatch(/^usr_[0-9a-f]{16}$/);
    expect(root?.attributes?.['enduser.id']).not.toBe('alice-secret-id');
    expect(String(root?.attributes?.['enduser.id'])).toMatch(/^usr_/);
    await app2.close();
  });

  it('elides redundant handler:<name> child span when 0 middlewares ran and childStageSpans !== "all"', async () => {
    const spans: { name: string; kind: string }[] = [];
    const tel = createTelemetry({
      serviceName: 'leaf-elision',
      environment: 'development',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push({ name: s.name, kind: s.kind }) }],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/leaf', (ctx) => ctx.json({ ok: true }));
    await app.ready();
    await appFetch(app, new Request('http://localhost/leaf'));
    expect(spans.filter((s) => s.name.startsWith('handler:'))).toHaveLength(0);
    expect(spans.some((s) => s.name === '/leaf' && s.kind === 'SERVER')).toBe(true);
    await app.close();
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
      Reflect.deleteProperty(globalThis, Symbol.for('nr.otelSinkFactory'));
    }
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
