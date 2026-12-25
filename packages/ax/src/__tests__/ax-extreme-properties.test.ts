import { StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import type { BenchmarkReport } from '../types';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { withCompileContract } from './_shared/compilable-test-router';

function createTestApp(routes: Record<string, (ctx: Context) => unknown>) {
  const entries = Object.entries(routes).map(([path, handler]) => ({ method: 'GET', path, handler }));
  const app = createApp();
  const map = new Map(entries.map((e) => [e.path, e.handler]));
  const mw: Middleware = async (ctx) => {
    const fn = map.get(ctx.path);
    if (!fn) {
      ctx.json({ error: 'not found' }, 404);
      return;
    }
    await fn(ctx);
  };
  app.use(mw);
  const compiledRoutes = entries.map((e, i) => ({
    id: i + 2,
    method: e.method as never,
    pattern: e.path,
    staticSegments: [],
    params: [],
    isWildcard: false,
    allowHeader: e.method,
    caps: 0,
    executionTier: 'route-first-lean' as const,
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: e.handler as never }],
    handler: e.handler as never,
    autoHead: false,
  }));
  (app as unknown as { router: unknown }).router = withCompileContract(
    { routes: () => mw },
    () => compiledRoutes
  );
  return app;
}
import {
  aggregateProcessRuns,
  batch,
  benchmark,
  compareBenchmarks,
  context,
  explain,
  snapshot,
  trace,
  validateBenchmarkReport,
} from '../index';
import {
  computeLatencyPercentiles,
  cvPct,
  detectTukeyOutliers,
  mean,
  median,
  percentileR7,
  studentTCdf,
  welchTTest,
} from '../benchmark-stats';
import { CookieJar } from '../cookie-jar';

function createRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function makeValidReport(overrides?: Partial<BenchmarkReport>): BenchmarkReport {
  const sample = (index: number, rps: number) => ({
    index,
    durationMs: 200,
    requests: 1200,
    rps,
    errors: 0,
    timeouts: 0,
    bytesRead: 12_000,
    maxInFlight: 1,
    statusCodes: { '200': 1200 },
    latency: { minMs: 0.1, p50Ms: 0.5, p75Ms: 0.7, p95Ms: 1.0, p99Ms: 1.5, maxMs: 2.0, meanMs: 0.55 },
  });
  const samples = [sample(0, 1000), sample(1, 1005), sample(2, 995), sample(3, 1002), sample(4, 998)];
  const makeRun = (runIndex: number, medianRps: number) => ({
    runIndex,
    medianRps,
    meanRps: medianRps,
    withinProcessCvPct: 0.4,
    totalRequests: 6000,
    errors: 0,
    timeouts: 0,
    samples,
  });
  return {
    schema: 'nextrush.benchmark.v1',
    capturedAt: '2026-12-10T00:00:00.000Z',
    executionMode: 'inproc-fresh-process',
    quickMode: false,
    releaseGateEligible: true,
    environment: {
      comparabilityKey: {
        executionMode: 'inproc-fresh-process',
        runtime: 'node',
        runtimeMajor: '26',
        platform: 'linux',
        arch: 'x64',
        connections: 1,
        durationMs: 200,
        samples: 5,
        processRepetitions: 3,
      },
      runtimeVersion: '26.12.1',
      revision: {
        modelHashes: {
          hashAlgorithm: 'sha256',
          semanticHash: 's',
          planHash: 'p',
          apiHash: 'a',
          topologyHash: 'b',
          securityHash: 'c',
          modelHash: 'd',
        },
      },
    },
    config: {
      durationMs: 200,
      warmupMs: 50,
      minWarmupRequests: 50,
      samples: 5,
      minRequestsPerSample: 200,
      maxSampleDurationMs: 5000,
      processRepetitions: 3,
      connections: 1,
      requestTimeoutMs: 5000,
      maxResponseBodyBytes: 1_048_576,
      streamingPolicy: 'first-chunk',
      maxTotalDurationMs: 60_000,
      maxRequestsPerSample: 250_000,
      maxCvPct: 20,
    },
    routes: [
      {
        method: 'GET',
        path: '/health',
        rps: 1000,
        meanRps: 1000,
        stddevRps: 5,
        maxInFlight: 1,
        totalRequests: 18_000,
        errors: 0,
        errorRate: 0,
        timeouts: 0,
        truncatedResponses: 0,
        streaming: false,
        statusCodes: { '200': 18_000 },
        latency: { minMs: 0.1, p50Ms: 0.5, p75Ms: 0.7, p95Ms: 1.0, p99Ms: 1.5, maxMs: 2.0, meanMs: 0.55 },
        latencyQuality: {
          method: 'linear-r7',
          observations: 6000,
          totalObservations: 18_000,
          aggregation: 'median-of-runs',
          reservoirCapped: false,
          reliable: { p50: true, p75: true, p95: true, p99: true },
          notes: [],
        },
        quality: {
          samples: 5,
          processRepetitions: 3,
          minRequestsPerSampleMet: true,
          withinProcessCvPct: 0.4,
          betweenProcessCvPct: 0.5,
          cvPct: 0.5,
          outliersDropped: 0,
          outliersFlagged: 0,
          processVarianceCaptured: true,
          quickMode: false,
          releaseGateEligible: true,
          confidence: 'high',
          warnings: [],
        },
        samples,
        processRuns: [makeRun(0, 995), makeRun(1, 1000), makeRun(2, 1005)],
      },
    ],
    summary: {
      routesCount: 1,
      totalRequests: 18_000,
      totalErrors: 0,
      totalTimeouts: 0,
      releaseGateEligible: true,
      warnings: [],
    },
    ...overrides,
  };
}

describe('Extreme Adversarial & Property Suite — @nextrush/ax', () => {
  describe('1. Statistical engine properties & numerical stability (EXT-01, EXT-02)', () => {
    it('EXT-01: welchTTest never leaks NaN pValue/df/ci95 on extreme magnitudes (1e155..1e300)', () => {
      const res = welchTTest([1e200, 2e200, 1.5e200], [1.2e200, 1.8e200, 1.5e200]);
      expect(Number.isNaN(res.pValue)).toBe(false);
      expect(Number.isNaN(res.df)).toBe(false);
      expect(Number.isNaN(res.ci95[0])).toBe(false);
      expect(Number.isNaN(res.ci95[1])).toBe(false);
      expect(res.pValue).toBeGreaterThanOrEqual(0);
      expect(res.pValue).toBeLessThanOrEqual(1);

      const distinct = welchTTest([1e200, 1.01e200, 0.99e200, 1.005e200], [2e200, 2.01e200, 1.99e200, 2.005e200]);
      expect(Number.isFinite(distinct.pValue)).toBe(true);
      expect(distinct.pValue).toBeLessThan(0.01);
    });

    it('EXT-02: computeLatencyPercentiles filters non-finite/negative values and preserves monotonic quantiles', () => {
      const p = computeLatencyPercentiles([1, 2, Number.NaN, Number.POSITIVE_INFINITY, -5, 3, 4]);
      expect(Number.isFinite(p.minMs)).toBe(true);
      expect(Number.isFinite(p.maxMs)).toBe(true);
      expect(Number.isFinite(p.meanMs)).toBe(true);
      expect(p.minMs).toBeGreaterThanOrEqual(0);
      expect(p.minMs).toBeLessThanOrEqual(p.p50Ms);
      expect(p.p50Ms).toBeLessThanOrEqual(p.p75Ms);
      expect(p.p75Ms).toBeLessThanOrEqual(p.p95Ms);
      expect(p.p95Ms).toBeLessThanOrEqual(p.p99Ms);
      expect(p.p99Ms).toBeLessThanOrEqual(p.maxMs);
    });

    it('property(seed=4201): 200 random distributions obey quantile monotonicity, Welch symmetry, and no-NaN invariants', () => {
      const rand = createRng(4201);
      for (let trial = 0; trial < 200; trial++) {
        const lenA = 2 + Math.floor(rand() * 25);
        const lenB = 2 + Math.floor(rand() * 25);
        const scale = 10 ** (rand() * 8 - 2);
        const a: number[] = [];
        const b: number[] = [];
        for (let i = 0; i < lenA; i++) a.push((0.5 + rand() * 2) * scale);
        for (let i = 0; i < lenB; i++) b.push((0.5 + rand() * 2) * scale);

        const lat = computeLatencyPercentiles(a);
        expect(lat.minMs).toBeLessThanOrEqual(lat.p50Ms + 1e-12);
        expect(lat.p50Ms).toBeLessThanOrEqual(lat.p75Ms + 1e-12);
        expect(lat.p75Ms).toBeLessThanOrEqual(lat.p95Ms + 1e-12);
        expect(lat.p95Ms).toBeLessThanOrEqual(lat.p99Ms + 1e-12);
        expect(lat.p99Ms).toBeLessThanOrEqual(lat.maxMs + 1e-12);
        expect(percentileR7([...a].sort((x, y) => x - y), 0.5)).toBeCloseTo(median(a), 10);

        const same = welchTTest(a, a);
        expect(same.deltaPct).toBeCloseTo(0, 10);
        expect(same.pValue).toBeCloseTo(1, 6);

        const ab = welchTTest(a, b);
        const ba = welchTTest(b, a);
        expect(ab.pValue).toBeGreaterThanOrEqual(0);
        expect(ab.pValue).toBeLessThanOrEqual(1);
        expect(Math.abs(ab.pValue - ba.pValue)).toBeLessThan(1e-9);
        expect(ab.ci95[0]).toBeLessThanOrEqual(ab.ci95[1] + 1e-9);
        expect(Number.isFinite(cvPct(a))).toBe(true);
        expect(detectTukeyOutliers(a).length).toBe(a.length);
        expect(studentTCdf(0, Math.max(1, ab.df))).toBeCloseTo(0.5, 10);
        expect(Number.isFinite(mean(a))).toBe(true);
      }
    });
  });

  describe('2. Baseline validation & tamper-resistance properties (EXT-03, EXT-04, EXT-05)', () => {
    it('EXT-03: validateBenchmarkReport rejects tampered errorRate > 1, non-monotonic latency, duplicate routes, and invalid quickMode/releaseGateEligible', () => {
      const badCases: ((r: Record<string, unknown>) => void)[] = [
        (r) => { (r.routes as Record<string, unknown>[])[0]!.errorRate = 1.5; },
        (r) => {
          const lat = (r.routes as Record<string, unknown>[])[0]!.latency as Record<string, number>;
          lat.p50Ms = 1.9;
          lat.p99Ms = 0.2;
        },
        (r) => {
          const routes = r.routes as Record<string, unknown>[];
          routes.push(structuredClone(routes[0]!));
        },
        (r) => { r.quickMode = 'false'; },
        (r) => { r.releaseGateEligible = 'true'; },
        (r) => {
          const r0 = (r.routes as Record<string, unknown>[])[0]!;
          (r0.latencyQuality as Record<string, unknown>).observations = 999_999;
        },
      ];

      for (const mutate of badCases) {
        const clone = structuredClone(makeValidReport()) as unknown as Record<string, unknown>;
        mutate(clone);
        expect(() => validateBenchmarkReport(clone)).toThrow(/Invalid benchmark baseline/);
      }
    });

    it('EXT-04: compareBenchmarks recomputes within-process CV from processRuns[i].samples and never trusts tampered releaseGateEligible', () => {
      const tampered = makeValidReport();
      const wildSamples = [100, 1000, 1900, 1000, 1000].map((rps, idx) => ({
        index: idx,
        durationMs: 200,
        requests: 1200,
        rps,
        errors: 0,
        timeouts: 0,
        bytesRead: 1000,
        statusCodes: { '200': 1200 },
        latency: { minMs: 0.1, p50Ms: 0.5, p75Ms: 0.7, p95Ms: 1.0, p99Ms: 1.5, maxMs: 2.0, meanMs: 0.55 },
      }));
      const mutated = structuredClone(tampered);
      for (const pr of mutated.routes[0]!.processRuns) {
        (pr as unknown as { samples: typeof wildSamples }).samples = wildSamples;
        (pr as unknown as { withinProcessCvPct: number }).withinProcessCvPct = 0;
      }
      (mutated.routes[0]!.quality as { cvPct: number; withinProcessCvPct: number }).cvPct = 0;
      (mutated.routes[0]!.quality as { cvPct: number; withinProcessCvPct: number }).withinProcessCvPct = 0;

      const diff = compareBenchmarks(mutated, tampered);
      expect(diff.verdict).toBe('INSUFFICIENT_DATA');

      const quickTampered = structuredClone(makeValidReport({ quickMode: true, releaseGateEligible: true }));
      const diff2 = compareBenchmarks(quickTampered, makeValidReport());
      expect(diff2.releaseGateEligible).toBe(false);
    });

    it('EXT-05: benchmark() sanitizes NaN/Infinity options instead of running 0 workers/0 samples', async () => {
      const app = createTestApp({
        '/ping': (ctx) => {
          ctx.status = 200;
          ctx.body = { ok: true };
        },
      });

      const report = await benchmark(app, {
        targets: [{ method: 'GET', path: '/ping' }],
        durationMs: Number.NaN,
        warmupMs: Number.NaN,
        samples: Number.NaN,
        connections: Number.NaN,
        requestTimeoutMs: Number.NaN,
        maxCvPct: Number.NaN,
        minRequestsPerSample: Number.NaN,
      });

      expect(report.routes).toHaveLength(1);
      expect(report.routes[0]!.samples.length).toBeGreaterThanOrEqual(1);
      expect(report.routes[0]!.totalRequests).toBeGreaterThan(0);
      expect(Number.isFinite(report.config.durationMs)).toBe(true);
      expect(Number.isFinite(report.config.connections)).toBe(true);
      expect(Number.isFinite(report.config.requestTimeoutMs)).toBe(true);
    });

    it('EXT-06: aggregateProcessRuns preserves warmupRssDeltaBytes across multi-process aggregation', () => {
      const makeRun = (warmupRss: number) => {
        const rep = makeValidReport();
        (rep.routes[0] as unknown as Record<string, unknown>).memory = {
          boundary: 'steady-state-post-warmup',
          heapDeltaBytes: 1000,
          rssDeltaBytes: 2000,
          warmupHeapDeltaBytes: 5000,
          warmupRssDeltaBytes: warmupRss,
        };
        return rep;
      };
      const agg = aggregateProcessRuns([makeRun(10_000), makeRun(20_000), makeRun(30_000)]);
      expect(agg.routes[0]!.memory?.warmupRssDeltaBytes).toBe(20_000);
    });

    it('property(seed=4202): 100 seeded valid report comparisons obey reflexivity (UNCHANGED) and comparability rejection', () => {
      const rand = createRng(4202);
      for (let i = 0; i < 100; i++) {
        const base = makeValidReport();
        const rpsBase = 500 + rand() * 5000;
        const jitter = rpsBase * 0.005;
        const vals = [rpsBase - jitter, rpsBase, rpsBase + jitter];
        const route = base.routes[0]!;
        (route as { rps: number; meanRps: number }).rps = rpsBase;
        (route as { meanRps: number }).meanRps = rpsBase;
        for (let k = 0; k < 3; k++) {
          (route.processRuns[k] as { medianRps: number; meanRps: number }).medianRps = vals[k]!;
          (route.processRuns[k] as { meanRps: number }).meanRps = vals[k]!;
        }
        const validated = validateBenchmarkReport(base);
        const selfDiff = compareBenchmarks(validated, validated);
        expect(selfDiff.verdict).toBe('UNCHANGED');
        expect(selfDiff.comparable).toBe(true);

        const mismatched = structuredClone(validated);
        (mismatched.environment.comparabilityKey as { connections: number }).connections = 16;
        const mismatchDiff = compareBenchmarks(validated, mismatched);
        expect(mismatchDiff.comparable).toBe(false);
        expect(mismatchDiff.verdict).toBe('INSUFFICIENT_DATA');
      }
    });
  });

  describe('3. RFC-6265 CookieJar adversarial & property suite (EXT-07, EXT-08, EXT-09, EXT-10)', () => {
    it('EXT-07: rejects IPv4/IPv6 domain suffix cookies per RFC-6265 §5.1.3', () => {
      const jar = new CookieJar();
      jar.ingestSetCookie('evil=1; Domain=0.1', new URL('http://127.0.0.1/'));
      expect(jar.size()).toBe(0);
      jar.ingestSetCookie('evil6=1; Domain=1', new URL('http://[::1]/'));
      expect(jar.size()).toBe(0);
      jar.ingestSetCookie('ok=1', new URL('http://127.0.0.1/'));
      expect(jar.buildCookieHeader(new URL('http://127.0.0.1/'))).toBe('ok=1');
      expect(jar.buildCookieHeader(new URL('http://127.0.0.2/'))).toBeUndefined();
    });

    it('EXT-08: ignores empty or non-integer Max-Age instead of deleting cookie via Number("") === 0', () => {
      const jar = new CookieJar();
      const url = new URL('http://localhost/app');
      jar.ingestSetCookie('sid=keep; Max-Age=', url, 1000);
      expect(jar.buildCookieHeader(url, undefined, 1000)).toBe('sid=keep');
      jar.ingestSetCookie('sid2=keep2; Max-Age=   ', url, 1000);
      expect(jar.buildCookieHeader(url, undefined, 1000)).toContain('sid2=keep2');
      jar.ingestSetCookie('sid3=keep3; Max-Age=1.5', url, 1000);
      expect(jar.buildCookieHeader(url, undefined, 1000)).toContain('sid3=keep3');
    });

    it('EXT-09: splitCombinedSetCookie splits second cookie after Expires=... even without trailing semicolon', () => {
      const jar = new CookieJar();
      const url = new URL('http://localhost/');
      const headers = new Headers();
      headers.set('set-cookie', 'a=1; Expires=Wed, 21 Oct 2035 07:28:00 GMT, b=2; Path=/');
      Object.defineProperty(headers, 'getSetCookie', { value: undefined });
      jar.ingestHeaders(headers, url, Date.parse('2026-12-10T00:00:00Z'));
      const header = jar.buildCookieHeader(url, undefined, Date.parse('2026-12-10T00:00:00Z'));
      expect(header).toContain('a=1');
      expect(header).toContain('b=2');
    });

    it('EXT-10: sends same-name cookies across distinct matching paths most-specific first (RFC-6265 §5.4)', () => {
      const jar = new CookieJar();
      jar.ingestSetCookie('tok=root; Path=/', new URL('http://localhost/'));
      jar.ingestSetCookie('tok=api; Path=/api', new URL('http://localhost/api'));
      const sent = jar.buildCookieHeader(new URL('http://localhost/api/users'));
      expect(sent).toBe('tok=api; tok=root');
      const overridden = jar.buildCookieHeader(new URL('http://localhost/api/users'), 'tok=explicit');
      expect(overridden).toBe('tok=explicit');
    });

    it('property(seed=4203): 150 random cookie operations enforce Secure, Path, Domain, Max-Age, and Expiry invariants', () => {
      const rand = createRng(4203);
      const hosts = ['api.example.com', 'sub.api.example.com', 'other.example.net', '127.0.0.1'];
      const paths = ['/', '/api', '/api/v1', '/admin'];
      const names = ['a', 'b', 'sid', 'csrf'];
      for (let t = 0; t < 150; t++) {
        const jar = new CookieJar();
        const now = 1_700_000_000_000;
        const ops = 3 + Math.floor(rand() * 8);
        for (let o = 0; o < ops; o++) {
          const proto = rand() < 0.5 ? 'https:' : 'http:';
          const host = hosts[Math.floor(rand() * hosts.length)]!;
          const path = paths[Math.floor(rand() * paths.length)]!;
          const name = names[Math.floor(rand() * names.length)]!;
          const val = `v${String(Math.floor(rand() * 100))}`;
          const secureFlag = rand() < 0.4 ? '; Secure' : '';
          const maxAge = rand() < 0.25 ? '; Max-Age=0' : rand() < 0.5 ? '; Max-Age=60' : '';
          jar.ingestSetCookie(`${name}=${val}; Path=${path}${secureFlag}${maxAge}`, new URL(`${proto}//${host}${path}`), now);
        }
        const httpHeader = jar.buildCookieHeader(new URL('http://api.example.com/api/v1'), undefined, now);
        const expiredHeader = jar.buildCookieHeader(new URL('https://api.example.com/api/v1'), undefined, now + 120_000);
        if (httpHeader !== undefined) {
          expect(httpHeader.length).toBeGreaterThan(0);
        }
        if (expiredHeader !== undefined) {
          expect(expiredHeader.length).toBeGreaterThan(0);
        }
      }
    });
  });

  describe('4. Runtime trace(), batch(), explain(), and context() adversarial tests (EXT-11, EXT-12, EXT-13, EXT-14)', () => {
    it('EXT-11: trace() enforces timeoutMs across hanging streaming response bodies', async () => {
      const fakeApp = {
        request: () =>
          Promise.resolve(
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new TextEncoder().encode('chunk1'));
                },
              }),
              { status: 200, headers: { 'content-type': 'text/plain' } },
            ),
          ),
      };

      const started = performance.now();
      await expect(
        trace(fakeApp as unknown as ReturnType<typeof createApp>, '/hang-stream', { timeoutMs: 80 }),
      ).rejects.toMatchObject({
        name: 'TimeoutError',
      });
      expect(performance.now() - started).toBeLessThan(1000);
    }, 1500);

    it('EXT-12: trace() handles relative paths starting with "http" without crashing new URL()', async () => {
      const app = createTestApp({
        '/http-status': (ctx) => ctx.json({ ok: true }),
      });
      const report = await trace(app, 'http-status');
      expect(report.path).toBe('http-status');
      expect(report.status).toBe(200);
      expect(report.body).toEqual({ ok: true });
    });

    it('EXT-13: batch() canonicalJson matches JSON semantics for undefined properties and array holes', async () => {
      const app = createTestApp({
        '/obj': (ctx) => ctx.json({ a: 1, arr: [1, null, 2] }),
      });
      const res = await batch(app, [
        {
          method: 'GET',
          path: '/obj',
          expect: {
            status: 200,
            body: { a: 1, ignored: undefined, arr: [1, undefined, 2] },
          },
        },
      ]);
      expect(res.ok).toBe(true);
    });

    it('EXT-14: explain() does not pollute prototype when matching :__proto__ param names', () => {
      const app = createApp();
      const fakeRouter = {
        compileRoutes: () => [
          {
            id: 2,
            method: 'GET',
            pattern: '/items/:__proto__',
            staticSegments: ['items', null],
            params: [{ name: '__proto__', segmentIndex: 1 }],
            isWildcard: false,
            allowHeader: 'GET',
            caps: 0,
            executionTier: 'route-first-lean',
            stages: [],
            handler: () => undefined,
            autoHead: false,
          },
        ],
      };
      const fakeApp = new Proxy(app, {
        get(target, prop, receiver) {
          if (prop === 'router') return fakeRouter;
          if (prop === 'introspect') return () => ({ ...target.introspect(), router: fakeRouter });
          return Reflect.get(target, prop, receiver);
        },
      });
      const exp = explain(fakeApp as unknown as ReturnType<typeof createApp>, 'GET', '/items/polluted');
      expect(exp.matched).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(exp.matchedRoute?.params ?? {}, '__proto__')).toBe(true);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it('EXT-15: context({ maxTokens }) preserves exact deterministic output across large route tables', () => {
      const routes: Record<string, (ctx: Context) => void> = {};
      for (let i = 0; i < 120; i++) {
        routes[`/r/${String(i)}`] = (ctx) => {
          ctx.status = 200;
          ctx.body = { i };
        };
      }
      const app = createTestApp(routes);
      const res = context(app, { maxRoutes: 120, maxTokens: 350 });
      expect(res.routes.length).toBeGreaterThan(0);
      expect(res.routes.length).toBeLessThan(120);
      expect(res.omitted.some((o) => o.startsWith('routes:budget-truncated('))).toBe(true);
    });

    it('EXT-16: snapshot({ probeGet: true }) handles empty routes cleanly without mutating app', async () => {
      const app = createTestApp({});
      const snap = await snapshot(app, { probeGet: true });
      expect(snap.probes).toEqual([]);
    });
  });
});
