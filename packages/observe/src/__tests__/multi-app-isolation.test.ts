import { appFetch } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import type { CorrelatedLogRecord, SpanExportRecord } from '@nextrush/telemetry';
import { afterEach, describe, expect, it } from 'vitest';
import { count, emitLog, observe, timing, trace, type ObserveHandle } from '../index';
import { getDefaultObserveHandle } from '../observe-handle';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('multi-app observe() isolation and defaultHandle opt-out', () => {
  const handles: ObserveHandle[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.shutdown();
    }
  });

  it('does not hijack the process default handle or LIFO fallback when defaultHandle is false', async () => {
    const primary = observe({ service: 'primary-svc', endpoints: false, sample: 1 });
    handles.push(primary);
    expect(getDefaultObserveHandle()).toBe(primary);

    const isolated = observe({
      service: 'isolated-svc',
      endpoints: false,
      sample: 1,
      defaultHandle: false,
    });
    handles.push(isolated);
    expect(getDefaultObserveHandle()).toBe(primary);

    const secondary = observe({ service: 'secondary-svc', endpoints: false, sample: 1 });
    handles.push(secondary);
    expect(getDefaultObserveHandle()).toBe(secondary);

    await secondary.shutdown();
    expect(getDefaultObserveHandle()).toBe(primary);

    await primary.shutdown();
    expect(getDefaultObserveHandle()).toBeUndefined();

    await isolated.shutdown();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });

  it('routes 100% of interleaved concurrent sampled request helpers to the owning app handle', async () => {
    const logsA: CorrelatedLogRecord[] = [];
    const spansA: SpanExportRecord[] = [];
    const logsB: CorrelatedLogRecord[] = [];
    const spansB: SpanExportRecord[] = [];

    const obsA = observe({
      service: 'app-a',
      endpoints: false,
      sample: 1,
      sinks: [
        {
          onLog: (r) => logsA.push(r),
          onSpan: (s) => spansA.push(s),
        },
      ],
    });
    handles.push(obsA);

    const obsB = observe({
      service: 'app-b',
      endpoints: false,
      sample: 1,
      sinks: [
        {
          onLog: (r) => logsB.push(r),
          onSpan: (s) => spansB.push(s),
        },
      ],
    });
    handles.push(obsB);

    const appA = createApp({ router: createRouter(), telemetry: obsA });
    const appB = createApp({ router: createRouter(), telemetry: obsB });

    appA.get('/work/:id', async (ctx) => {
      const id = ctx.params.id ?? '0';
      await delay(id === '1' ? 15 : 5);
      trace(`work-a-${id}`, () => {
        emitLog('INFO', `msg-a-${id}`);
        count('metric.a', 1);
        timing('dur.a', 11);
      });
      ctx.send(`a:${id}`);
    });

    appB.get('/work/:id', async (ctx) => {
      const id = ctx.params.id ?? '0';
      await delay(id === '1' ? 5 : 15);
      trace(`work-b-${id}`, () => {
        emitLog('INFO', `msg-b-${id}`);
        count('metric.b', 1);
        timing('dur.b', 22);
      });
      ctx.send(`b:${id}`);
    });

    await Promise.all([appA.ready(), appB.ready()]);

    const responses = await Promise.all([
      appFetch(appA, new Request('http://localhost/work/1')),
      appFetch(appB, new Request('http://localhost/work/1')),
      appFetch(appA, new Request('http://localhost/work/2')),
      appFetch(appB, new Request('http://localhost/work/2')),
    ]);
    expect(await Promise.all(responses.map((r) => r.text()))).toEqual(['a:1', 'b:1', 'a:2', 'b:2']);

    const msgsA = logsA.map((l) => l.body).filter((m) => m.startsWith('msg-')).sort();
    const msgsB = logsB.map((l) => l.body).filter((m) => m.startsWith('msg-')).sort();
    expect(msgsA).toEqual(['msg-a-1', 'msg-a-2']);
    expect(msgsB).toEqual(['msg-b-1', 'msg-b-2']);

    const workSpansA = spansA.map((s) => s.name).filter((n) => n.startsWith('work-')).sort();
    const workSpansB = spansB.map((s) => s.name).filter((n) => n.startsWith('work-')).sort();
    expect(workSpansA).toEqual(['work-a-1', 'work-a-2']);
    expect(workSpansB).toEqual(['work-b-1', 'work-b-2']);

    expect(obsA.toPrometheus()).toContain('metric_a');
    expect(obsA.toPrometheus()).not.toContain('metric_b');
    expect(obsA.toPrometheus()).toContain('dur_a');
    expect(obsA.toPrometheus()).not.toContain('dur_b');

    expect(obsB.toPrometheus()).toContain('metric_b');
    expect(obsB.toPrometheus()).not.toContain('metric_a');
    expect(obsB.toPrometheus()).toContain('dur_b');
    expect(obsB.toPrometheus()).not.toContain('dur_a');

    // Shutting down obsB must not break appA / obsA.
    await appB.close();
    await obsB.shutdown();

    const afterRes = await appFetch(appA, new Request('http://localhost/work/3'));
    expect(await afterRes.text()).toBe('a:3');
    expect(logsA.map((l) => l.body).filter((m) => m === 'msg-a-3')).toEqual(['msg-a-3']);

    await appA.close();
  });

  it('isolates unsampled (sample: 0) direct middleware() requests to the owning app handle', async () => {
    const logsA: CorrelatedLogRecord[] = [];
    const logsB: CorrelatedLogRecord[] = [];

    const obsA = observe({
      service: 'unsampled-a',
      endpoints: false,
      sample: 0,
      sinks: [{ onLog: (r) => logsA.push(r) }],
    });
    handles.push(obsA);

    const obsB = observe({
      service: 'unsampled-b',
      endpoints: false,
      sample: 0,
      sinks: [{ onLog: (r) => logsB.push(r) }],
    });
    handles.push(obsB);

    const directMwA = obsA.middleware();
    const directMwB = obsB.middleware();
    const makeCtx = (path: string) => ({
      method: 'GET',
      path,
      status: 200,
      query: {},
      params: {},
      state: {},
      get: () => undefined,
      set: () => undefined,
      next: async () => undefined,
    });

    await Promise.all([
      directMwA(makeCtx('/a') as never, async () => {
        await delay(15);
        emitLog('INFO', 'direct-mw-a');
        count('direct.metric.a', 1);
        timing('direct.dur.a', 5);
      }),
      directMwB(makeCtx('/b') as never, async () => {
        await delay(5);
        emitLog('INFO', 'direct-mw-b');
        count('direct.metric.b', 1);
        timing('direct.dur.b', 6);
      }),
    ]);

    expect(logsA.map((l) => l.body)).toEqual(['direct-mw-a']);
    expect(logsB.map((l) => l.body)).toEqual(['direct-mw-b']);
    expect(obsA.toPrometheus()).toContain('direct_metric_a');
    expect(obsA.toPrometheus()).not.toContain('direct_metric_b');
    expect(obsA.toPrometheus()).toContain('direct_dur_a');
    expect(obsA.toPrometheus()).not.toContain('direct_dur_b');
    expect(obsB.toPrometheus()).toContain('direct_metric_b');
    expect(obsB.toPrometheus()).not.toContain('direct_metric_a');
    expect(obsB.toPrometheus()).toContain('direct_dur_b');
    expect(obsB.toPrometheus()).not.toContain('direct_dur_a');
  });

  it('keeps trace() on an isolated handle bound across synchronous and nested top-level helper calls', () => {
    const logsA: CorrelatedLogRecord[] = [];
    const logsB: CorrelatedLogRecord[] = [];

    const obsA = observe({
      service: 'trace-a',
      endpoints: false,
      sample: 0,
      defaultHandle: false,
      sinks: [{ onLog: (r) => logsA.push(r) }],
    });
    handles.push(obsA);

    const obsB = observe({
      service: 'trace-b',
      endpoints: false,
      sample: 0,
      sinks: [{ onLog: (r) => logsB.push(r) }],
    });
    handles.push(obsB);

    obsA.trace('op-a', () => {
      emitLog('INFO', 'inside-trace-a');
      count('trace.metric.a', 1);
    });

    expect(logsA.map((l) => l.body)).toEqual(['inside-trace-a']);
    expect(logsB.map((l) => l.body)).toEqual([]);
    expect(obsA.toPrometheus()).toContain('trace_metric_a');
    expect(obsB.toPrometheus()).not.toContain('trace_metric_a');
  });

  it('retains ALS isolation inside microtasks and timers scheduled from a synchronous trace() callback', async () => {
    const logsA: CorrelatedLogRecord[] = [];
    const logsB: CorrelatedLogRecord[] = [];

    const obsA = observe({
      service: 'async-cont-a',
      endpoints: false,
      sample: 0,
      defaultHandle: false,
      sinks: [{ onLog: (r) => logsA.push(r) }],
    });
    handles.push(obsA);

    const obsB = observe({
      service: 'async-cont-b',
      endpoints: false,
      sample: 0,
      sinks: [{ onLog: (r) => logsB.push(r) }],
    });
    handles.push(obsB);

    let microtaskDone!: () => void;
    const microtaskPromise = new Promise<void>((resolve) => {
      microtaskDone = resolve;
    });
    let timerDone!: () => void;
    const timerPromise = new Promise<void>((resolve) => {
      timerDone = resolve;
    });

    obsA.trace('sync-scheduler', () => {
      queueMicrotask(() => {
        emitLog('INFO', 'from-microtask');
        microtaskDone();
      });
      setTimeout(() => {
        emitLog('INFO', 'from-timer');
        timerDone();
      }, 10);
    });

    await Promise.all([microtaskPromise, timerPromise]);

    expect(logsA.map((l) => l.body)).toEqual(['from-microtask', 'from-timer']);
    expect(logsB.map((l) => l.body)).toEqual([]);
  });
});
