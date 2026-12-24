import type { BenchmarkReport, BenchmarkRouteResult, MemoryProbe } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import {
  aggregateProcessRuns,
  batch,
  benchmark,
  CAPABILITIES,
  compareBenchmarks,
  CookieJar,
  validateBenchmarkReport,
} from '../index';
import {
  computeLatencyPercentiles,
  computeLatencyQuality,
  cvPct,
  detectTukeyOutliers,
  mean,
  median,
  percentileR7,
  sampleVariance,
  stddev,
  studentTCdf,
  studentTCriticalTwoTailed,
  welchTTest,
} from '../benchmark-stats';
import { createApp } from '@nextrush/core';

function makeSyntheticReport(overrides: {
  rpsRuns?: readonly (readonly number[])[];
  executionMode?: BenchmarkReport['executionMode'];
  runtime?: string;
  runtimeMajor?: string;
  quickMode?: boolean;
  errorRate?: number;
  statusCodes?: Readonly<Record<string, number>>;
  observations?: number;
  p99Ms?: number;
  cvPctOverride?: number;
  confidenceOverride?: BenchmarkRouteResult['quality']['confidence'];
}): BenchmarkReport {
  const runs = overrides.rpsRuns ?? [
    [1000, 1005, 998, 1002, 1001],
    [1003, 999, 1004, 1000, 1002],
    [998, 1001, 1003, 1000, 999],
  ];
  const executionMode = overrides.executionMode ?? 'inproc-fresh-process';
  const quickMode = overrides.quickMode ?? false;
  const obs = overrides.observations ?? 2000;
  const p99Ms = overrides.p99Ms ?? 1.2;
  const errorRate = overrides.errorRate ?? 0;
  const statusCodes = overrides.statusCodes ?? { '200': obs };
  const processRuns = runs.map((winRps, runIndex) => {
    const sorted = [...winRps].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const avg = winRps.reduce((a, b) => a + b, 0) / Math.max(1, winRps.length);
    return {
      runIndex,
      medianRps: med,
      meanRps: avg,
      withinProcessCvPct: 1,
      totalRequests: Math.floor(obs / runs.length),
      errors: Math.round((obs / runs.length) * errorRate),
      timeouts: 0,
      samples: winRps.map((rps, idx) => ({
        index: idx,
        durationMs: 100,
        requests: Math.max(200, Math.floor(obs / (runs.length * winRps.length))),
        rps,
        errors: Math.round((obs / (runs.length * winRps.length)) * errorRate),
        timeouts: 0,
        bytesRead: 1024,
        statusCodes,
        latency: { minMs: 0.1, p50Ms: 0.4, p75Ms: 0.6, p95Ms: 0.9, p99Ms, maxMs: p99Ms * 1.5, meanMs: 0.45 },
      })),
    };
  });

  const medians = processRuns.map((r) => r.medianRps);
  const medRps = medians.reduce((a, b) => a + b, 0) / medians.length;
  const meanOfMeans = processRuns.reduce((a, r) => a + r.meanRps, 0) / processRuns.length;
  const computedCv = overrides.cvPctOverride ?? 1.0;
  const processVarianceCaptured = runs.length >= 3;
  const confidence = overrides.confidenceOverride ?? (computedCv > 20 ? 'insufficient' : 'high');
  const releaseGateEligible = !quickMode && processVarianceCaptured && confidence !== 'insufficient';

  return {
    schema: 'nextrush.benchmark.v1',
    capturedAt: '2026-12-10T00:00:00.000Z',
    executionMode,
    quickMode,
    releaseGateEligible,
    environment: {
      comparabilityKey: {
        executionMode,
        runtime: overrides.runtime ?? 'node',
        runtimeMajor: overrides.runtimeMajor ?? '24',
        platform: 'linux',
        arch: 'x64',
        connections: 1,
        durationMs: 500,
        samples: runs[0]?.length ?? 5,
        processRepetitions: runs.length,
      },
      runtimeVersion: '24.0.0',
    },
    config: {
      durationMs: 500,
      warmupMs: 200,
      minWarmupRequests: 200,
      samples: runs[0]?.length ?? 5,
      minRequestsPerSample: 200,
      maxSampleDurationMs: 5000,
      processRepetitions: runs.length,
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
        rps: medRps,
        meanRps: meanOfMeans,
        stddevRps: 5,
        totalRequests: obs,
        errors: Math.round(obs * errorRate),
        errorRate,
        timeouts: 0,
        truncatedResponses: 0,
        streaming: false,
        statusCodes,
        latency: { minMs: 0.1, p50Ms: 0.4, p75Ms: 0.6, p95Ms: 0.9, p99Ms, maxMs: p99Ms * 1.5, meanMs: 0.45 },
        latencyQuality: computeLatencyQuality(obs, false, p99Ms),
        quality: {
          samples: runs[0]?.length ?? 5,
          processRepetitions: runs.length,
          minRequestsPerSampleMet: true,
          withinProcessCvPct: computedCv,
          betweenProcessCvPct: computedCv,
          cvPct: computedCv,
          outliersDropped: 0,
          processVarianceCaptured,
          quickMode,
          releaseGateEligible,
          confidence,
          warnings: [],
        },
        samples: processRuns[0]?.samples ?? [],
        processRuns,
      },
    ],
    summary: {
      routesCount: 1,
      totalRequests: obs,
      totalErrors: Math.round(obs * errorRate),
      totalTimeouts: 0,
      releaseGateEligible,
      warnings: [],
    },
  };
}

describe('AX Benchmark Statistics & Verdict Engine', () => {
  it('registers benchmark and compareBenchmarks in CAPABILITIES', () => {
    const ids = CAPABILITIES.map((c) => c.id);
    expect(ids).toContain('benchmark');
    expect(ids).toContain('compareBenchmarks');
  });

  it('computes R-7 linear interpolation percentiles and enforces p99 >= 1000 reliability floor', () => {
    expect(percentileR7([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentileR7([10, 20, 30, 40], 0.25)).toBe(17.5);
    expect(percentileR7([], 0.99)).toBe(0);

    const lat = computeLatencyPercentiles([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]);
    expect(lat.minMs).toBe(1);
    expect(lat.maxMs).toBe(100);
    expect(lat.p50Ms).toBe(5.5);

    const lowObs = computeLatencyQuality(250, false, 18.4);
    expect(lowObs.method).toBe('linear-r7');
    expect(lowObs.reliable.p50).toBe(true);
    expect(lowObs.reliable.p75).toBe(true);
    expect(lowObs.reliable.p95).toBe(false);
    expect(lowObs.reliable.p99).toBe(false);
    expect(lowObs.notes.some((n) => n.includes('18.40ms') && n.includes('1000'))).toBe(true);

    const highObs = computeLatencyQuality(1000, false, 4.2);
    expect(highObs.reliable.p99).toBe(true);
  });

  it('detects Tukey IQR outliers when samples >= 5 and handles zero variance cleanly', () => {
    expect(detectTukeyOutliers([100, 102, 99, 101, 500])).toEqual([false, false, false, false, true]);
    expect(detectTukeyOutliers([100, 100, 100, 100, 100])).toEqual([false, false, false, false, false]);

    const same = welchTTest([500, 500, 500], [500, 500, 500]);
    expect(same.deltaPct).toBe(0);
    expect(same.pValue).toBe(1);
    expect(same.ci95).toEqual([0, 0]);

    const shifted = welchTTest([500, 500, 500], [400, 400, 400]);
    expect(shifted.deltaPct).toBe(-20);
    expect(shifted.pValue).toBe(0);
    expect(shifted.ci95).toEqual([-20, -20]);
  });

  it('enforces strict 6-step mutually exclusive 5-state precedence without pooling runs*samples', () => {
    const base = makeSyntheticReport({
      rpsRuns: [
        [1000, 1002, 998, 1001, 999],
        [1005, 1004, 1006, 1003, 1005],
        [995, 996, 994, 997, 995],
      ],
    });

    const brokenFaster = makeSyntheticReport({
      rpsRuns: [
        [1800, 1805, 1795, 1802, 1801],
        [1810, 1808, 1812, 1809, 1810],
        [1790, 1792, 1788, 1791, 1790],
      ],
      errorRate: 1,
      statusCodes: { '500': 2000 },
    });
    const behavioralDiff = compareBenchmarks(base, brokenFaster);
    expect(behavioralDiff.verdict).toBe('REGRESSION');
    expect(behavioralDiff.routes[0]?.statusRegression).toBe(true);

    const slower = makeSyntheticReport({
      rpsRuns: [
        [800, 801, 799, 800, 800],
        [802, 803, 801, 802, 802],
        [798, 799, 797, 798, 798],
      ],
    });
    const regDiff = compareBenchmarks(base, slower, { thresholdPct: 10 });
    expect(regDiff.verdict).toBe('REGRESSION');
    expect(regDiff.routes[0]?.statisticalUnit).toBe('process-runs');
    expect(regDiff.routes[0]?.sampleCountBefore).toBe(3);
    expect(regDiff.routes[0]?.sampleCountAfter).toBe(3);
    expect(regDiff.releaseGateEligible).toBe(true);

    const faster = makeSyntheticReport({
      rpsRuns: [
        [1250, 1252, 1248, 1251, 1249],
        [1255, 1254, 1256, 1253, 1255],
        [1245, 1246, 1244, 1247, 1245],
      ],
    });
    const impDiff = compareBenchmarks(base, faster, { thresholdPct: 10 });
    expect(impDiff.verdict).toBe('IMPROVED');

    const equiv = makeSyntheticReport({
      rpsRuns: [
        [1002, 1003, 1001, 1002, 1002],
        [1001, 1000, 1002, 1001, 1001],
        [999, 1000, 998, 999, 999],
      ],
    });
    const unchangedDiff = compareBenchmarks(base, equiv, { thresholdPct: 10 });
    expect(unchangedDiff.verdict).toBe('UNCHANGED');

    const wideNoise = makeSyntheticReport({
      rpsRuns: [
        [880, 882, 878, 880, 880],
        [1020, 1022, 1018, 1020, 1020],
        [1110, 1112, 1108, 1110, 1110],
      ],
      cvPctOverride: 11.5,
      confidenceOverride: 'low',
    });
    const noiseDiff = compareBenchmarks(base, wideNoise, { thresholdPct: 10 });
    expect(noiseDiff.verdict).toBe('NOISE');

    const noisyHighCv = makeSyntheticReport({ cvPctOverride: 25, confidenceOverride: 'insufficient' });
    const insufDiff = compareBenchmarks(base, noisyHighCv);
    expect(insufDiff.verdict).toBe('INSUFFICIENT_DATA');
    expect(insufDiff.releaseGateEligible).toBe(false);
  });

  it('suppresses p99 regression comparisons when observations < 1000 and guards --force-compare & --quick', () => {
    const lowBefore = makeSyntheticReport({ observations: 250, p99Ms: 3.0 });
    const lowAfter = makeSyntheticReport({ observations: 250, p99Ms: 25.0 });
    const p99Diff = compareBenchmarks(lowBefore, lowAfter);
    expect(p99Diff.routes[0]?.p99Comparable).toBe(false);
    expect(p99Diff.routes[0]?.p99DeltaPct).toBeUndefined();

    const wire = makeSyntheticReport({ executionMode: 'wire-loopback' });
    const inproc = makeSyntheticReport({ executionMode: 'inproc-fresh-process' });
    const blocked = compareBenchmarks(wire, inproc);
    expect(blocked.comparable).toBe(false);
    expect(blocked.verdict).toBe('INSUFFICIENT_DATA');
    expect(blocked.releaseGateEligible).toBe(false);

    const forced = compareBenchmarks(wire, inproc, { forceCompare: true });
    expect(forced.comparable).toBe(false);
    expect(forced.forcedComparison).toBe(true);
    expect(forced.releaseGateEligible).toBe(false);

    const quickA = makeSyntheticReport({ quickMode: true });
    const quickB = makeSyntheticReport({ quickMode: true });
    const quickDiff = compareBenchmarks(quickA, quickB);
    expect(quickDiff.releaseGateEligible).toBe(false);
  });

  it('rejects malformed or NaN-poisoned baseline JSON with NR_BENCH_INVALID_BASELINE', () => {
    expect(() => validateBenchmarkReport(null)).toThrow(/NR_BENCH_INVALID_BASELINE|Invalid benchmark baseline/);
    expect(() => validateBenchmarkReport({ schema: 'wrong' })).toThrow(/expected schema/);
    const bad = makeSyntheticReport({});
    (bad.routes[0] as unknown as Record<string, unknown>).rps = Number.NaN;
    try {
      validateBenchmarkReport(bad);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('NR_BENCH_INVALID_BASELINE');
    }
  });

  it('runs benchmark() live with MemoryProbe, bounded body drain, SSE first-chunk cancel, timeouts, and aggregateProcessRuns()', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.path === '/ok') {
        ctx.json({ ok: true });
        return;
      }
      if (ctx.path === '/huge') {
        ctx.send('x'.repeat(200_000));
        return;
      }
      if (ctx.path === '/sse') {
        ctx.set('content-type', 'text/event-stream');
        ctx.send('data: hello\n\n');
        return;
      }
      if (ctx.path === '/hang') {
        await new Promise(() => undefined);
      }
    });

    let heap = 10_000_000;
    const probe: MemoryProbe = {
      name: 'test-probe',
      sample: () => {
        heap += 1024;
        return { heapUsedBytes: heap, rssBytes: 50_000_000 };
      },
    };

    const run1 = await benchmark(app, {
      targets: [{ path: '/ok' }, { path: '/huge' }, { path: '/sse' }],
      durationMs: 15,
      warmupMs: 5,
      minWarmupRequests: 5,
      samples: 5,
      minRequestsPerSample: 5,
      maxResponseBodyBytes: 1024,
      streamingPolicy: 'first-chunk',
      memoryProbe: probe,
    });
    expect(run1.schema).toBe('nextrush.benchmark.v1');
    expect(run1.environment.memoryProbeName).toBe('test-probe');
    expect(run1.routes.length).toBe(3);
    const huge = run1.routes.find((r) => r.path === '/huge');
    expect(huge?.truncatedResponses).toBeGreaterThan(0);
    const sse = run1.routes.find((r) => r.path === '/sse');
    expect(sse?.streaming).toBe(true);
    expect(sse?.totalRequests).toBeGreaterThan(0);

    const run2 = await benchmark(app, {
      targets: [{ path: '/ok' }],
      durationMs: 15,
      warmupMs: 5,
      minWarmupRequests: 5,
      samples: 5,
      minRequestsPerSample: 5,
    });
    const run3 = await benchmark(app, {
      targets: [{ path: '/ok' }],
      durationMs: 15,
      warmupMs: 5,
      minWarmupRequests: 5,
      samples: 5,
      minRequestsPerSample: 5,
    });
    const okOnly1 = { ...run1, routes: run1.routes.filter((r) => r.path === '/ok') };
    const aggregated = aggregateProcessRuns([okOnly1, run2, run3]);
    expect(aggregated.config.processRepetitions).toBe(3);
    expect(aggregated.routes[0]?.processRuns.length).toBe(3);
    expect(aggregated.routes[0]?.quality.processVarianceCaptured).toBe(true);

    const hangRun = await benchmark(app, {
      targets: [{ path: '/hang' }],
      durationMs: 30,
      warmupMs: 0,
      minWarmupRequests: 0,
      samples: 1,
      minRequestsPerSample: 1,
      requestTimeoutMs: 25,
      maxTotalDurationMs: 200,
    });
    expect(hangRun.routes[0]?.timeouts).toBeGreaterThan(0);
  });
});

describe('RFC-6265 CookieJar & Upgraded batch()', () => {
  it('enforces Domain, Path, Secure, replacement, Max-Age=0 deletion, past Expires, and explicit override precedence', () => {
    const jar = new CookieJar();
    const apiUrl = new URL('http://app.example.com/api/login');
    jar.ingestSetCookie('sid=v1; Path=/api', apiUrl, 10_000);
    jar.ingestSetCookie('sec=secret; Path=/; Secure', new URL('https://app.example.com/'), 10_000);
    jar.ingestSetCookie('sub=yes; Domain=example.com; Path=/', apiUrl, 10_000);

    expect(jar.buildCookieHeader(new URL('http://app.example.com/api/me'), undefined, 10_000)).toBe('sid=v1; sub=yes');
    expect(jar.buildCookieHeader(new URL('http://app.example.com/public'), undefined, 10_000)).toBe('sub=yes');
    expect(jar.buildCookieHeader(new URL('https://app.example.com/api/me'), undefined, 10_000)).toBe(
      'sid=v1; sec=secret; sub=yes',
    );
    expect(jar.buildCookieHeader(new URL('http://other.org/api/me'), undefined, 10_000)).toBeUndefined();

    expect(jar.buildCookieHeader(new URL('http://app.example.com/api/me'), 'sid=override', 10_000)).toBe(
      'sid=override; sub=yes',
    );

    jar.ingestSetCookie('sid=v2; Path=/api', apiUrl, 11_000);
    expect(jar.buildCookieHeader(new URL('http://app.example.com/api/me'), undefined, 11_000)).toBe('sid=v2; sub=yes');

    jar.ingestSetCookie('sid=; Max-Age=0; Path=/api', apiUrl, 12_000);
    expect(jar.buildCookieHeader(new URL('http://app.example.com/api/me'), undefined, 12_000)).toBe('sub=yes');

    jar.ingestSetCookie('temp=1; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT', apiUrl, 12_000);
    expect(jar.buildCookieHeader(new URL('http://app.example.com/'), undefined, 12_000)).toBe('sub=yes');
  });

  it('auto-forwards multi-Set-Cookie across batch() steps, respects default 2xx/3xx expectation, and supports compact mode', async () => {
    const app = createApp();
    app.use((ctx) => {
      if (ctx.method === 'POST' && ctx.path === '/api/login') {
        ctx.set('set-cookie', ['sid=alpha; Path=/api; HttpOnly', 'theme=dark; Path=/']);
        ctx.json({ ok: true });
        return;
      }
      if (ctx.method === 'GET' && ctx.path === '/api/me') {
        ctx.json({ cookie: ctx.get('cookie') ?? '' });
        return;
      }
      if (ctx.method === 'POST' && ctx.path === '/api/logout') {
        ctx.set('set-cookie', 'sid=; Max-Age=0; Path=/api');
        ctx.json({ loggedOut: true });
        return;
      }
      if (ctx.method === 'GET' && ctx.path === '/public') {
        ctx.json({ cookie: ctx.get('cookie') ?? '' });
        return;
      }
      if (ctx.method === 'GET' && ctx.path === '/boom') {
        ctx.status = 500;
        ctx.json({ error: 'boom' });
      }
    });

    const run = await batch(app, [
      { method: 'POST', path: '/api/login' },
      { method: 'GET', path: '/api/me', expect: { status: 200, body: { cookie: 'sid=alpha; theme=dark' } } },
      { method: 'GET', path: '/public', expect: { status: 200, body: { cookie: 'theme=dark' } } },
      { method: 'POST', path: '/api/logout' },
      { method: 'GET', path: '/api/me', expect: { status: 200, body: { cookie: 'theme=dark' } } },
      { method: 'GET', path: '/boom' },
    ]);

    expect(run.ok).toBe(false);
    expect(run.summary).toEqual({ total: 6, passed: 5, failed: 1 });
    expect(run.steps[5]?.pass).toBe(false);
    expect(run.steps[5]?.diffs[0]).toContain('expected 2xx/3xx');

    const compactRun = await batch(
      app,
      [
        { method: 'POST', path: '/api/login' },
        { method: 'GET', path: '/boom' },
      ],
      { compact: true },
    );
    expect(compactRun.steps.length).toBe(1);
    expect(compactRun.steps[0]?.path).toBe('/boom');
  });

  it('covers CookieJar fallback Set-Cookie splitting, domain/path/secure/expiry edges, and explicit header parsing', () => {
    const jar = new CookieJar();
    const url = new URL('https://sub.example.com/api/v1/items');

    const headers = {
      get: (name: string) =>
        name.toLowerCase() === 'set-cookie'
          ? 'a=1; Expires=Wed, 21 Oct 2099 07:28:00 GMT; Path=/api, b=2; Domain=.example.com; Secure; Max-Age=60, badcookie, =noname'
          : null,
    } as unknown as Headers;

    jar.ingestHeaders(headers, url, 1_000);
    expect(jar.size()).toBe(2);

    const emptyHeaders = { get: () => '' } as unknown as Headers;
    jar.ingestHeaders(emptyHeaders, url, 1_000);
    expect(jar.size()).toBe(2);

    jar.ingestSetCookie('evil=1; Domain=other.com; Path=/', url, 1_000);
    expect(jar.size()).toBe(2);

    jar.ingestSetCookie('hostonly=yes; Max-Age=abc; Expires=not-a-date; ;', new URL('https://sub.example.com/only'), 1_000);
    expect(jar.buildCookieHeader(new URL('https://child.sub.example.com/only'), undefined, 1_000)).toBeUndefined();
    expect(jar.buildCookieHeader(new URL('https://child.sub.example.com/api/v1/sub'), undefined, 1_000)).toBe('b=2');
    expect(jar.buildCookieHeader(new URL('http://sub.example.com/apiv2'), undefined, 1_000)).toBe('hostonly=yes');
    expect(jar.buildCookieHeader(new URL('https://sub.example.com/api/v1/x'), 'a=override; invalidpair; ; c=3; a=second', 1_000)).toBe(
      'a=second; c=3; b=2; hostonly=yes',
    );
    expect(jar.buildCookieHeader(new URL('https://sub.example.com/api/v1/x'), undefined, 100_000)).toBe('a=1; hostonly=yes');
  });

  it('covers benchmark-stats boundary domains (empty arrays, small-n, zero-IQR, extreme t-CDF/critical, Welch edge cases)', () => {
    expect(percentileR7([], 0.5)).toBe(0);
    expect(percentileR7([7], 0.99)).toBe(7);
    expect(percentileR7([1, 2, 3], -1)).toBe(1);
    expect(percentileR7([1, 2, 3], 2)).toBe(3);

    expect(computeLatencyPercentiles([])).toEqual({
      minMs: 0,
      p50Ms: 0,
      p75Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      meanMs: 0,
    });
    expect(mean([])).toBe(0);
    expect(median([])).toBe(0);
    expect(sampleVariance([42])).toBe(0);
    expect(stddev([42])).toBe(0);

    const lowQuality = computeLatencyQuality(25, true, 12.34);
    expect(lowQuality.reliable).toEqual({ p50: false, p75: false, p95: false, p99: false });
    expect(lowQuality.notes.length).toBeGreaterThanOrEqual(3);

    expect(detectTukeyOutliers([1, 2, 3, 4])).toEqual([false, false, false, false]);
    expect(detectTukeyOutliers([5, 5, 5, 5, 5])).toEqual([false, false, false, false, false]);

    expect(studentTCdf(0, 5)).toBeCloseTo(0.5, 6);
    expect(studentTCdf(-2, 5)).toBeLessThan(0.5);
    expect(studentTCdf(100, 1)).toBeCloseTo(1, 2);
    expect(studentTCdf(Number.NaN, 5)).toBeNaN();
    expect(studentTCdf(1, 0)).toBeNaN();
    expect(studentTCriticalTwoTailed(0, 0.05)).toBeCloseTo(1.96, 2);
    expect(studentTCriticalTwoTailed(2, 0.05)).toBeGreaterThan(4);
    expect(studentTCriticalTwoTailed(100, 0.05)).toBeCloseTo(1.984, 2);

    const small = welchTTest([1], [2]);
    expect(small.pValue).toBe(1);
    const sameZeroVar = welchTTest([10, 10, 10], [10, 10, 10]);
    expect(sameZeroVar.pValue).toBe(1);
    const diffZeroVar = welchTTest([10, 10, 10], [20, 20, 20]);
    expect(diffZeroVar.pValue).toBe(0);
    const negDiff = welchTTest([20, 21, 19, 20], [10, 11, 9, 10]);
    expect(negDiff.pValue).toBeLessThan(0.01);
    expect(negDiff.deltaPct).toBeLessThan(0);
    expect(welchTTest([0, 0], [0, 0]).deltaPct).toBe(0);
    expect(welchTTest([0, 0], [5, 5]).deltaPct).toBe(Number.POSITIVE_INFINITY);
    expect(welchTTest([0, 0], [-5, -5]).deltaPct).toBe(Number.NEGATIVE_INFINITY);
  });

  it('covers validateBenchmarkReport malformed schemas, aggregateProcessRuns edge cases, and compareBenchmarks full verdict & comparability matrix', () => {
    expect(() => validateBenchmarkReport(null)).toThrow();
    expect(() => validateBenchmarkReport({ schema: 'wrong' })).toThrow();

    const valid = makeSyntheticReport({ rpsRuns: [[1000, 1010, 990, 1005, 995], [1002, 1008, 992, 1004, 996], [998, 1012, 988, 1006, 994]] });
    expect(validateBenchmarkReport(valid).schema).toBe('nextrush.benchmark.v1');

    expect(() => validateBenchmarkReport({ ...valid, executionMode: 'invalid' })).toThrow();
    expect(() => validateBenchmarkReport({ ...valid, environment: null })).toThrow();
    expect(() => validateBenchmarkReport({ ...valid, environment: { ...valid.environment, comparabilityKey: null } })).toThrow();
    expect(() => validateBenchmarkReport({ ...valid, config: null })).toThrow();
    expect(() => validateBenchmarkReport({ ...valid, routes: 'not-array' })).toThrow();
    expect(() => validateBenchmarkReport({ ...valid, routes: [null] })).toThrow();
    expect(() =>
      validateBenchmarkReport({
        ...valid,
        routes: [{ ...valid.routes[0], latency: null }],
      }),
    ).toThrow();
    expect(() =>
      validateBenchmarkReport({
        ...valid,
        routes: [{ ...valid.routes[0], quality: null }],
      }),
    ).toThrow();
    expect(() =>
      validateBenchmarkReport({
        ...valid,
        routes: [{ ...valid.routes[0], samples: 'bad' }],
      }),
    ).toThrow();
    expect(() =>
      validateBenchmarkReport({
        ...valid,
        routes: [{ ...valid.routes[0], processRuns: [] }],
      }),
    ).toThrow();
    expect(() =>
      validateBenchmarkReport({
        ...valid,
        routes: [{ ...valid.routes[0], processRuns: [{ medianRps: -1, samples: [] }] }],
      }),
    ).toThrow();

    expect(() => aggregateProcessRuns([])).toThrow();
    const singleRun = makeSyntheticReport({ rpsRuns: [[1000, 1010, 990, 1005, 995]] });
    const agg1 = aggregateProcessRuns([singleRun]);
    expect(agg1.releaseGateEligible).toBe(false);
    expect(agg1.routes[0]?.quality.processVarianceCaptured).toBe(false);

    const agg3 = aggregateProcessRuns([singleRun, singleRun, singleRun], { quickMode: true });
    expect(agg3.quickMode).toBe(true);
    expect(agg3.releaseGateEligible).toBe(false);

    const improvedBase = makeSyntheticReport({
      rpsRuns: [[1000, 1005, 995, 1002, 998], [1001, 1004, 996, 1003, 997], [999, 1006, 994, 1001, 999]],
    });
    const improvedCurr = makeSyntheticReport({
      rpsRuns: [[1400, 1405, 1395, 1402, 1398], [1401, 1404, 1396, 1403, 1397], [1399, 1406, 1394, 1401, 1399]],
    });
    const impDiff = compareBenchmarks(improvedBase, improvedCurr);
    expect(impDiff.verdict).toBe('IMPROVED');

    const noisyCurr = makeSyntheticReport({
      rpsRuns: [[800, 800, 800, 800, 800], [1000, 1000, 1000, 1000, 1000], [1200, 1200, 1200, 1200, 1200]],
    });
    const noisyDiff = compareBenchmarks(improvedBase, noisyCurr, { maxCvPct: 50 });
    expect(['NOISE', 'INSUFFICIENT_DATA']).toContain(noisyDiff.verdict);

    const diffRuntime = makeSyntheticReport({
      rpsRuns: [[1000, 1005, 995, 1002, 998], [1001, 1004, 996, 1003, 997], [999, 1006, 994, 1001, 999]],
      runtime: 'bun',
      runtimeMajor: '1',
      executionMode: 'wire-loopback',
    });
    const uncomparable = compareBenchmarks(improvedBase, diffRuntime);
    expect(uncomparable.comparable).toBe(false);
    expect(uncomparable.comparabilityMismatches.length).toBeGreaterThanOrEqual(2);
    const forced = compareBenchmarks(improvedBase, diffRuntime, { forceCompare: true });
    expect(forced.forcedComparison).toBe(true);
    expect(forced.releaseGateEligible).toBe(false);
  });

  it('covers benchmark() streaming NDJSON, oversized body truncation, concurrency, exclusion globs, empty routes, and AbortSignal', async () => {
    const emptyApp = createApp();
    const emptyReport = await benchmark(emptyApp, { durationMs: 10, warmupMs: 0, samples: 2, minRequestsPerSample: 1 });
    expect(emptyReport.routes.length).toBe(0);

    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    const aborted = new AbortController();
    aborted.abort();

    const probe: MemoryProbe = {
      name: 'test-probe',
      sample: () => ({ heapUsedBytes: 1024, rssBytes: 4096 }),
    };

    const customReport = await benchmark(app, {
      targets: [
        { method: 'GET', path: '/ndjson' },
        { method: 'GET', path: '/huge' },
        { method: 'GET', path: '/skip-me' },
      ],
      exclude: ['/skip-*'],
      connections: 2,
      durationMs: 25,
      warmupMs: 5,
      minWarmupRequests: 2,
      samples: 3,
      minRequestsPerSample: 2,
      maxResponseBodyBytes: 65_536,
      memoryProbe: probe,
      requestExecutor: (target) => {
        if (target.path === '/ndjson') {
          return Promise.resolve(
            new Response(
              new ReadableStream({
                start(c) {
                  c.enqueue(new TextEncoder().encode('{"a":1}\n'));
                  c.close();
                },
              }),
              { headers: { 'content-type': 'application/x-ndjson' } },
            ),
          );
        }
        return Promise.resolve(new Response('X'.repeat(100_000)));
      },
    });
    expect(customReport.routes.map((r) => r.path)).toEqual(['/ndjson', '/huge']);
    expect(customReport.routes[0]?.streaming).toBe(true);
    expect(customReport.routes[1]?.truncatedResponses ?? 0).toBeGreaterThan(0);

    const abortedReport = await benchmark(app, {
      targets: [{ method: 'GET', path: '/err' }],
      durationMs: 15,
      warmupMs: 0,
      minWarmupRequests: 0,
      samples: 2,
      minRequestsPerSample: 2,
      signal: aborted.signal,
    });
    expect(abortedReport.routes.length).toBe(0);

    const errorReport = await benchmark(app, {
      targets: [{ method: 'GET', path: '/err' }],
      durationMs: 15,
      warmupMs: 0,
      minWarmupRequests: 0,
      samples: 2,
      minRequestsPerSample: 2,
      requestExecutor: () => Promise.reject(new Error('network boom')),
    });
    expect(errorReport.routes[0]?.errors).toBeGreaterThan(0);

    const streamPolicies = await benchmark(app, {
      targets: [{ method: 'GET', path: '/ndjson' }],
      durationMs: 15,
      warmupMs: 0,
      minWarmupRequests: 0,
      samples: 2,
      minRequestsPerSample: 1,
      streamingPolicy: 'error',
      requestExecutor: () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(new TextEncoder().encode('data: 1\n\n'));
                c.close();
              },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
        ),
    });
    expect(streamPolicies.routes[0]?.errors).toBeGreaterThan(0);

    const timeoutReport = await benchmark(app, {
      targets: [{ method: 'GET', path: '/slow' }],
      durationMs: 25,
      warmupMs: 0,
      minWarmupRequests: 0,
      samples: 2,
      minRequestsPerSample: 1,
      requestTimeoutMs: 10,
      requestExecutor: (_target, signal) =>
        new Promise<Response>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }),
    });
    expect(timeoutReport.routes[0]?.timeouts).toBeGreaterThan(0);

    const singleWindowBase = makeSyntheticReport({ rpsRuns: [[1000, 1005, 995, 1002, 998]] });
    const singleWindowCurr = makeSyntheticReport({ rpsRuns: [[1001, 1004, 996, 1003, 997]] });
    const envWarnBase: BenchmarkReport = {
      ...singleWindowBase,
      environment: {
        ...singleWindowBase.environment,
        cpuModel: 'CPU-A',
        cpuCount: 4,
        osRelease: '6.0',
        nodeEnv: 'development',
        runtimeVersion: '24.0.0',
      },
      routes: [
        ...singleWindowBase.routes,
        { ...singleWindowBase.routes[0]!, path: '/removed-only' },
      ],
    };
    const envWarnCurr: BenchmarkReport = {
      ...singleWindowCurr,
      environment: {
        ...singleWindowCurr.environment,
        cpuModel: 'CPU-B',
        cpuCount: 8,
        osRelease: '7.0',
        nodeEnv: 'production',
        runtimeVersion: '24.1.0',
      },
      routes: [
        ...singleWindowCurr.routes,
        { ...singleWindowCurr.routes[0]!, path: '/added-only' },
      ],
    };
    const sampleWindowDiff = compareBenchmarks(envWarnBase, envWarnCurr);
    expect(sampleWindowDiff.environmentWarnings.length).toBeGreaterThanOrEqual(5);
    expect(sampleWindowDiff.addedRoutes).toContain('GET /added-only');
    expect(sampleWindowDiff.removedRoutes).toContain('GET /removed-only');
    expect(sampleWindowDiff.routes[0]?.statisticalUnit).toBe('sample-windows');

    expect(() =>
      validateBenchmarkReport({
        ...singleWindowBase,
        environment: { ...singleWindowBase.environment, comparabilityKey: { runtime: 'node' } },
      }),
    ).toThrow();
    const r0 = singleWindowBase.routes[0]!;
    expect(() => validateBenchmarkReport({ ...singleWindowBase, routes: [{ ...r0, method: 123 }] })).toThrow();
    expect(() => validateBenchmarkReport({ ...singleWindowBase, routes: [{ ...r0, rps: -1 }] })).toThrow();
    expect(() => validateBenchmarkReport({ ...singleWindowBase, routes: [{ ...r0, errorRate: -1 }] })).toThrow();
    expect(() => validateBenchmarkReport({ ...singleWindowBase, routes: [{ ...r0, latencyQuality: null }] })).toThrow();
    expect(() => validateBenchmarkReport({ ...singleWindowBase, routes: [{ ...r0, samples: [null] }] })).toThrow();
    expect(() =>
      validateBenchmarkReport({ ...singleWindowBase, routes: [{ ...r0, samples: [{ durationMs: -1, requests: 1, rps: 1, errors: 0, timeouts: 0 }] }] }),
    ).toThrow();
    expect(() =>
      validateBenchmarkReport({ ...singleWindowBase, routes: [{ ...r0, samples: [{ durationMs: 1, requests: 1, rps: 1, errors: -1, timeouts: 0 }] }] }),
    ).toThrow();

    const noBodyReport = await benchmark(app, {
      targets: [{ method: 'GET', path: '/empty-204' }],
      durationMs: 15,
      warmupMs: 0,
      minWarmupRequests: 0,
      samples: 2,
      minRequestsPerSample: 1,
      streamingPolicy: 'skip',
      requestExecutor: () => Promise.resolve(new Response(null, { status: 204 })),
    });
    expect(noBodyReport.routes[0]?.statusCodes['204']).toBeGreaterThan(0);
  });

  it('AUD-01: preserves raw observations in primary metrics/CV/inference on [998, 999, 1001, 1002, 200] and reports filtered diagnostics separately', async () => {
    const base = makeSyntheticReport({
      rpsRuns: [[998, 999, 1001, 1002, 1000]],
    });
    const outlierReport = makeSyntheticReport({
      rpsRuns: [[998, 999, 1001, 1002, 200]],
    });
    const samplesWithFlag = outlierReport.routes[0]!.samples.map((s, i) =>
      i === 4 ? { ...s, outlier: true } : s,
    );
    const taggedOutlierReport: BenchmarkReport = {
      ...outlierReport,
      routes: [
        {
          ...outlierReport.routes[0]!,
          samples: samplesWithFlag,
          processRuns: [
            {
              ...outlierReport.routes[0]!.processRuns[0]!,
              samples: samplesWithFlag,
            },
          ],
          quality: {
            ...outlierReport.routes[0]!.quality,
            cvPct: 0.18,
            withinProcessCvPct: 0.18,
            confidence: 'moderate',
          },
        },
      ],
    };

    const diff = compareBenchmarks(base, taggedOutlierReport);
    expect(diff.routes[0]?.statisticalUnit).toBe('sample-windows');
    expect(diff.routes[0]?.sampleCountAfter).toBe(5);
    expect(diff.verdict).toBe('INSUFFICIENT_DATA');

    const app = createApp();
    let sampleCallCount = 0;
    const liveOutlier = await benchmark(app, {
      targets: [{ path: '/jitter' }],
      durationMs: 20,
      warmupMs: 0,
      minWarmupRequests: 0,
      samples: 5,
      minRequestsPerSample: 2,
      requestExecutor: async () => {
        sampleCallCount++;
        if (sampleCallCount > 60) {
          await new Promise((r) => setTimeout(r, 15));
        }
        return new Response('ok');
      },
    });
    const r = liveOutlier.routes[0]!;
    const rawRps = r.samples.map((s) => s.rps);
    expect(r.rps).toBeCloseTo(median(rawRps), 5);
    expect(r.meanRps).toBeCloseTo(mean(rawRps), 5);
    expect(r.stddevRps).toBeCloseTo(stddev(rawRps), 5);
    expect(r.quality.withinProcessCvPct).toBeCloseTo((stddev(rawRps) / mean(rawRps)) * 100, 3);
    expect(r.quality.outliersDropped).toBe(0);
    expect(r.filtered).toBeDefined();
    expect(r.filtered?.policy).toBe('tukey-iqr-1.5');
  });

  it('AUD-02: enforces true bounded concurrency (connections=1 vs connections=16) with peak in-flight verification and hard request cap', async () => {
    const app = createApp();
    let active = 0;
    let peak = 0;
    const delayedExecutor = async (): Promise<Response> => {
      active++;
      if (active > peak) peak = active;
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return new Response('ok');
    };

    peak = 0;
    const seq = await benchmark(app, {
      targets: [{ path: '/delay' }],
      connections: 1,
      warmupMs: 25,
      minWarmupRequests: 1,
      durationMs: 120,
      samples: 2,
      minRequestsPerSample: 3,
      requestExecutor: delayedExecutor,
    });
    const seqPeak = peak;

    peak = 0;
    const conc = await benchmark(app, {
      targets: [{ path: '/delay' }],
      connections: 16,
      warmupMs: 25,
      minWarmupRequests: 1,
      durationMs: 120,
      samples: 2,
      minRequestsPerSample: 3,
      requestExecutor: delayedExecutor,
    });
    const concPeak = peak;

    expect(seqPeak).toBe(1);
    expect(concPeak).toBeGreaterThanOrEqual(8);
    expect(concPeak).toBeLessThanOrEqual(16);
    expect(conc.routes[0]!.rps).toBeGreaterThan(seq.routes[0]!.rps * 5);
    expect(conc.routes[0]!.maxInFlight).toBeGreaterThanOrEqual(8);
    expect(conc.routes[0]!.maxInFlight).toBeLessThanOrEqual(16);

    let totalDispatched = 0;
    const capped = await benchmark(app, {
      targets: [{ path: '/cap' }],
      connections: 12,
      warmupMs: 0,
      minWarmupRequests: 0,
      durationMs: 500,
      samples: 1,
      minRequestsPerSample: 1,
      maxRequestsPerSample: 10,
      requestExecutor: async () => {
        totalDispatched++;
        await new Promise((r) => setTimeout(r, 5));
        return new Response('ok');
      },
    });
    expect(totalDispatched).toBeLessThanOrEqual(10);
    expect(capped.routes[0]!.totalRequests).toBeLessThanOrEqual(10);
  });

  it('AUD-04: aggregateProcessRuns uses per-run minimum observations for p99 reliability and applies options on single run', () => {
    const r1 = makeSyntheticReport({ rpsRuns: [[1000, 1002, 998, 1001, 999]], observations: 400 });
    const r2 = makeSyntheticReport({ rpsRuns: [[1010, 1012, 1008, 1011, 1009]], observations: 400 });
    const r3 = makeSyntheticReport({ rpsRuns: [[990, 992, 988, 991, 989]], observations: 400 });
    const agg = aggregateProcessRuns([r1, r2, r3]);
    expect(agg.routes[0]!.latencyQuality.reliable.p99).toBe(false);
    expect(agg.routes[0]!.latencyQuality.observations).toBe(400);
    expect(agg.routes[0]!.latencyQuality.totalObservations).toBe(1200);

    const unequal = aggregateProcessRuns([
      makeSyntheticReport({ rpsRuns: [[1000, 1001, 999, 1000, 1000]], observations: 1500 }),
      makeSyntheticReport({ rpsRuns: [[1005, 1006, 1004, 1005, 1005]], observations: 400 }),
      makeSyntheticReport({ rpsRuns: [[995, 996, 994, 995, 995]], observations: 2000 }),
    ]);
    expect(unequal.routes[0]!.latencyQuality.reliable.p99).toBe(false);
    expect(unequal.routes[0]!.latencyQuality.observations).toBe(400);

    const singleQuick = aggregateProcessRuns([r1], { quickMode: true, maxCvPct: 0.5 });
    expect(singleQuick.quickMode).toBe(true);
    expect(singleQuick.releaseGateEligible).toBe(false);
    expect(singleQuick.config.maxCvPct).toBe(0.5);

    const partialRouteRun = { ...makeSyntheticReport({ rpsRuns: [[1000, 1000, 1000, 1000, 1000]], observations: 1000 }), routes: [] };
    const highVarAgg = aggregateProcessRuns([
      makeSyntheticReport({ rpsRuns: [[200, 200, 200, 200, 200]], observations: 1200 }),
      makeSyntheticReport({ rpsRuns: [[1800, 1800, 1800, 1800, 1800]], observations: 1200 }),
      partialRouteRun,
    ], { maxCvPct: 10 });
    expect(highVarAgg.routes[0]!.quality.warnings.some((w) => w.includes('present in only'))).toBe(true);
    expect(highVarAgg.routes[0]!.quality.warnings.some((w) => w.includes('Between-process CV'))).toBe(true);
  });

  it('AUD-05: validateBenchmarkReport rejects missing statusCodes, NaN secondary fields, and tampered CV/p99 metadata', async () => {
    const valid = makeSyntheticReport({
      rpsRuns: [
        [500, 500, 500, 500, 500],
        [1000, 1000, 1000, 1000, 1000],
        [1500, 1500, 1500, 1500, 1500],
      ],
      cvPctOverride: 0,
      confidenceOverride: 'high',
    });
    const after = makeSyntheticReport({
      rpsRuns: [
        [200, 200, 200, 200, 200],
        [200, 200, 200, 200, 200],
        [200, 200, 200, 200, 200],
      ],
      cvPctOverride: 0,
      confidenceOverride: 'high',
    });
    const tamperedDiff = compareBenchmarks(valid, after);
    expect(tamperedDiff.verdict).toBe('INSUFFICIENT_DATA');

    const mutations: ((r: Record<string, unknown>) => void)[] = [
      (r) => { delete (r.routes as Record<string, unknown>[])[0]!.statusCodes; },
      (r) => { (r.routes as Record<string, unknown>[])[0]!.statusCodes = []; },
      (r) => { ((r.routes as Record<string, unknown>[])[0]!.statusCodes as Record<string, unknown>)['200'] = -1; },
      (r) => { delete (r.routes as Record<string, unknown>[])[0]!.latency; },
      (r) => { ((r.routes as Record<string, unknown>[])[0]!.latency as Record<string, unknown>).p95Ms = Number.NaN; },
      (r) => { ((r.routes as Record<string, unknown>[])[0]!.latency as Record<string, unknown>).minMs = 10; ((r.routes as Record<string, unknown>[])[0]!.latency as Record<string, unknown>).maxMs = 1; },
      (r) => { delete (r.routes as Record<string, unknown>[])[0]!.latencyQuality; },
      (r) => { ((r.routes as Record<string, unknown>[])[0]!.latencyQuality as Record<string, unknown>).observations = -1; },
      (r) => { delete ((r.routes as Record<string, unknown>[])[0]!.latencyQuality as Record<string, unknown>).reliable; },
      (r) => { (((r.routes as Record<string, unknown>[])[0]!.latencyQuality as Record<string, unknown>).reliable as Record<string, unknown>).p99 = 'yes'; },
      (r) => { delete (r.routes as Record<string, unknown>[])[0]!.quality; },
      (r) => { ((r.routes as Record<string, unknown>[])[0]!.quality as Record<string, unknown>).withinProcessCvPct = Number.POSITIVE_INFINITY; },
      (r) => { ((r.routes as Record<string, unknown>[])[0]!.quality as Record<string, unknown>).confidence = 'bogus'; },
      (r) => { (r.routes as Record<string, unknown>[])[0]!.processRuns = 'not-array'; },
      (r) => { ((r.routes as Record<string, unknown>[])[0]!.processRuns as unknown[])[0] = null; },
      (r) => { (((r.routes as Record<string, unknown>[])[0]!.processRuns as Record<string, unknown>[])[0]!).runIndex = -1; },
      (r) => { (((r.routes as Record<string, unknown>[])[0]!.processRuns as Record<string, unknown>[])[0]!).meanRps = Number.NaN; },
      (r) => { (((r.routes as Record<string, unknown>[])[0]!.processRuns as Record<string, unknown>[])[0]!).samples = 'bad'; },
      (r) => { (((r.routes as Record<string, unknown>[])[0]!.processRuns as Record<string, unknown>[])[0]!).samples = [null]; },
      (r) => { (((r.routes as Record<string, unknown>[])[0]!.processRuns as Record<string, unknown>[])[0]!).samples = [{ rps: -1, durationMs: 1, requests: 1, errors: 0, timeouts: 0 }]; },
      (r) => { (r.config as Record<string, unknown>).connections = 0; },
      (r) => { (r.config as Record<string, unknown>).durationMs = 0; },
      (r) => { (r.config as Record<string, unknown>).samples = 0; },
      (r) => { delete r.config; },
    ];
    for (const mutate of mutations) {
      const clone = structuredClone(valid) as unknown as Record<string, unknown>;
      mutate(clone);
      let caughtCode: string | undefined;
      try {
        validateBenchmarkReport(clone);
      } catch (err) {
        caughtCode = (err as { code?: string }).code;
      }
      expect(caughtCode).toBe('NR_BENCH_INVALID_BASELINE');
    }

    const abortCtrl = new AbortController();
    setTimeout(() => abortCtrl.abort(new Error('mid-flight-cancel')), 35);
    const abortedMidFlight = await benchmark(createApp(), {
      targets: [{ path: '/slow' }],
      connections: 4,
      warmupMs: 0,
      minWarmupRequests: 0,
      durationMs: 1000,
      samples: 2,
      minRequestsPerSample: 5,
      requestTimeoutMs: 500,
      signal: abortCtrl.signal,
      requestExecutor: (_t, sig) =>
        new Promise<Response>((_res, rej) => {
          sig.addEventListener('abort', () => rej(new Error('cancelled')), { once: true });
        }),
    });
    expect(abortedMidFlight.routes.length).toBeLessThanOrEqual(1);
    expect(abortedMidFlight.summary.totalTimeouts).toBe(0);
  });

  it('AUD-06: MemoryProbe samples post-warmup steady state separately from warmup allocations', async () => {
    const app = createApp();
    let reqCount = 0;
    const samplePoints: number[] = [];
    const probe: MemoryProbe = {
      name: 'boundary-probe',
      sample: () => {
        samplePoints.push(reqCount);
        return {
          heapUsedBytes: 10_000_000 + reqCount * 100,
          rssBytes: 50_000_000 + reqCount * 200,
        };
      },
    };
    const report = await benchmark(app, {
      targets: [{ path: '/mem' }],
      warmupMs: 10,
      minWarmupRequests: 10,
      durationMs: 25,
      samples: 2,
      minRequestsPerSample: 5,
      memoryProbe: probe,
      requestExecutor: () => {
        reqCount++;
        return Promise.resolve(new Response('ok'));
      },
    });
    expect(samplePoints.length).toBe(3);
    expect(samplePoints[0]).toBe(0);
    expect(samplePoints[1]).toBeGreaterThanOrEqual(10);
    expect(samplePoints[2]).toBeGreaterThan(samplePoints[1]!);
    const mem = report.routes[0]!.memory!;
    expect(mem.boundary).toBe('steady-state-post-warmup');
    expect(mem.heapDeltaBytes).toBe((samplePoints[2]! - samplePoints[1]!) * 100);
    expect(mem.warmupHeapDeltaBytes).toBe((samplePoints[1]! - samplePoints[0]!) * 100);
  });
});

describe('benchmark-stats sparse and invalid-input fallbacks', () => {
  it('reads missing slots in sparse array-likes as zero without throwing', () => {
    expect(percentileR7({ length: 1 } as unknown as ArrayLike<number>, 0.5)).toBe(0);
    expect(percentileR7({ length: 3, 1: 20 } as unknown as ArrayLike<number>, 0)).toBe(0);
    expect(percentileR7({ length: 4, 0: 10, 2: 30 } as unknown as ArrayLike<number>, 0.5)).toBe(15);
    expect(percentileR7({ length: 4, 0: 10, 2: 30 } as unknown as ArrayLike<number>, 1)).toBe(0);
  });

  it('filters non-finite, negative, and non-number latencies before computing percentiles', () => {
    expect(computeLatencyPercentiles([Number.NaN, -1, Number.POSITIVE_INFINITY])).toEqual({
      minMs: 0,
      p50Ms: 0,
      p75Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      meanMs: 0,
    });

    const mixed = computeLatencyPercentiles([5, Number.NaN, 15, -2]);
    expect(mixed.minMs).toBe(5);
    expect(mixed.maxMs).toBe(15);
    expect(mixed.meanMs).toBe(10);
    expect(mixed.p50Ms).toBe(10);
    expect(mixed.p75Ms).toBe(12.5);

    const typed = computeLatencyPercentiles(['4' as never, 8]);
    expect(typed.minMs).toBe(8);
    expect(typed.p50Ms).toBe(8);
    expect(typed.meanMs).toBe(8);
  });

  it('covers coefficient-of-variation, zero-IQR, and holey-input statistics edges', () => {
    expect(cvPct([])).toBe(0);
    expect(cvPct([7])).toBe(0);
    expect(cvPct([0, 0])).toBe(0);
    expect(cvPct([10, 20])).toBeGreaterThan(0);

    expect(detectTukeyOutliers([5, 5, 5, 5, 5])).toEqual([false, false, false, false, false]);
    expect(detectTukeyOutliers([1, 2, 3, 4, 100])).toEqual([false, false, false, false, true]);

    const sparse: number[] = [];
    sparse[0] = 1;
    sparse[2] = 3;
    sparse[3] = 100;
    sparse[4] = 2;
    expect(Number.isNaN(sampleVariance(sparse))).toBe(true);
    expect(detectTukeyOutliers(sparse)).toHaveLength(5);

    expect(studentTCdf(Number.NaN, 10)).toBeNaN();
    expect(studentTCdf(1, 0)).toBeNaN();
    expect(studentTCdf(Number.POSITIVE_INFINITY, 10)).toBeNaN();

    expect(studentTCriticalTwoTailed(0)).toBe(1.959963984540054);
    expect(studentTCriticalTwoTailed(Number.NaN)).toBe(1.959963984540054);
    expect(studentTCriticalTwoTailed(2e5)).toBe(1.959963984540054);
  });

  it('covers Welch t-test degenerate inputs and zero-mean delta signs', () => {
    const tooSmall = welchTTest([1], [1, 2]);
    expect(tooSmall.pValue).toBe(1);
    expect(tooSmall.df).toBe(0);
    expect(Number.isNaN(tooSmall.deltaPct)).toBe(true);

    const nonFinite = welchTTest([1, Number.NaN], [1, 2]);
    expect(Number.isNaN(nonFinite.meanA)).toBe(true);
    expect(nonFinite.pValue).toBe(1);

    expect(welchTTest([0, 0], [0, 0]).deltaPct).toBe(0);
    expect(welchTTest([0, 0], [1, 2]).deltaPct).toBe(Number.POSITIVE_INFINITY);
    expect(welchTTest([0, 0], [-1, -2]).deltaPct).toBe(Number.NEGATIVE_INFINITY);
  });
});
