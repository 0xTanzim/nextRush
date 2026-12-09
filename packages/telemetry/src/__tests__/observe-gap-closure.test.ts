import { describe, expect, it } from 'vitest';
import type { Middleware } from '@nextrush/types';
import { createApp } from '../../../core/src/index.js';
import { createRouter } from '../../../router/src/index.js';
import { createTelemetry, observe, type CorrelatedLogRecord, type SpanExportRecord } from '../index';

describe('RFC-056 v3.1 Gap-Closure Adversarial Suite (@nextrush/telemetry)', () => {
  it('traces static functional GET/POST routes with middleware + handler spans and preserves RFC-050 return settlement', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'static-functional-test',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    const authMw: Middleware = async (ctx, next) => {
      ctx.set('x-auth-mw', 'ok');
      await next();
    };

    app.get('/static-ok', authMw, () => ({ ok: true, mode: 'static-return' }));
    app.post('/static-err', authMw, () => {
      throw new Error('static-handler-boom');
    });
    await app.ready();

    const resOk = await app.fetch(new Request('http://localhost/static-ok'));
    expect(resOk.status).toBe(200);
    expect(resOk.headers.get('x-auth-mw')).toBe('ok');
    expect(await resOk.json()).toEqual({ ok: true, mode: 'static-return' });

    const resErr = await app.fetch(new Request('http://localhost/static-err', { method: 'POST' }));
    expect(resErr.status).toBe(500);

    await app.close();

    const okSpans = spans.filter((s) => s.name === '/static-ok' || s.name.includes('authMw') || s.name.startsWith('handler:/static-ok'));
    expect(okSpans.some((s) => s.name === '/static-ok' && s.kind === 'SERVER')).toBe(true);
    expect(okSpans.some((s) => s.name === 'middleware:authMw')).toBe(true);
    expect(okSpans.some((s) => s.name === 'handler:/static-ok')).toBe(true);

    const errHandler = spans.find((s) => s.name === 'handler:/static-err');
    expect(errHandler?.error).toBe(true);
    expect(errHandler?.attributes?.['exception.message']).toBe('static-handler-boom');
  });

  it('enforces maxAttributesPerSpan and maxEventsPerSpan on root/stage spans and records dropped counts', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'limits-test',
      limits: { maxAttributesPerSpan: 3, maxEventsPerSpan: 1 },
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/capped', (ctx) => {
      ctx.send('ok');
    });
    await app.ready();

    const res = await app.fetch(new Request('http://localhost/capped'));
    expect(res.status).toBe(200);
    await app.close();

    const root = spans.find((s) => s.name === '/capped');
    expect(root).toBeDefined();
    expect(Object.keys(root?.attributes ?? {}).length).toBeLessThanOrEqual(3);
    expect((root?.droppedAttributesCount ?? 0)).toBeGreaterThan(0);
  });

  it('supports SSE ?replay=N on /_nextrush/traces/stream?replay=2', async () => {
    const obs = observe({
      service: 'sse-replay-test',
      sample: 1,
      endpoints: 'dev',
    });

    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/work', () => ({ done: true }));
    await app.ready();

    await app.fetch(new Request('http://localhost/work'));
    await app.fetch(new Request('http://localhost/work'));

    const ctrl = new AbortController();
    const sseRes = await app.fetch(
      new Request('http://localhost/_nextrush/traces/stream?replay=2', { signal: ctrl.signal }),
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = sseRes.body?.getReader();
    expect(reader).toBeDefined();
    let collected = '';
    if (reader) {
      const dec = new TextDecoder();
      while (collected.split('data: ').length - 1 < 2) {
        const chunk = await reader.read();
        if (chunk.done) break;
        collected += dec.decode(chunk.value, { stream: true });
      }
      ctrl.abort();
      await reader.cancel().catch(() => undefined);
    }
    expect(collected.split('data: ').length - 1).toBeGreaterThanOrEqual(2);
    await app.close();
  });

  it('wires profiler endpoint/shutdown, sourceContext on errors, and startup OTLP buffer without throwing', async () => {
    const spans: SpanExportRecord[] = [];
    const logs: CorrelatedLogRecord[] = [];
    let profilerShutdownCalled = false;

    const obs = observe({
      service: 'wire-test',
      sample: 1,
      exportTo: 'http://127.0.0.1:1/otlp-unreachable',
      endpoints: { allowUnauthenticatedInProduction: true },
      profiler: {
        handler: () => () => ({ profile: 'ok' }),
        shutdown: () => {
          profilerShutdownCalled = true;
        },
      },
      sourceContext: (stack) => ({
        'code.stack_first_line': stack.split('\n')[0] ?? 'unknown',
      }),
      sinks: [
        {
          onSpan: (s) => spans.push(s),
          onLog: (l) => logs.push(l),
        },
      ],
    });

    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/boom', () => {
      throw new Error('source-ctx-boom');
    });
    await app.ready();

    const profRes = await app.fetch(new Request('http://localhost/_nextrush/profile'));
    expect(profRes.status).toBe(405);
    expect(profRes.headers.get('allow')).toBe('POST');

    const profPostRes = await app.fetch(new Request('http://localhost/_nextrush/profile', { method: 'POST' }));
    expect(profPostRes.status).toBe(200);
    expect(await profPostRes.json()).toEqual({ profile: 'ok' });

    const errRes = await app.fetch(new Request('http://localhost/boom'));
    expect(errRes.status).toBe(500);

    obs.captureError(new Error('manual-err'));
    obs.emitLog('INFO', 'startup-log');
    await app.close();

    expect(profilerShutdownCalled).toBe(true);
    const rootBoom = spans.find((s) => s.name === '/boom');
    expect(rootBoom?.attributes?.['code.stack_first_line']).toBe('Error: source-ctx-boom');
    const manualSpan = spans.find((s) => s.name === 'error:Error');
    expect(manualSpan?.attributes?.['code.stack_first_line']).toBe('Error: manual-err');
    expect(logs.some((l) => l.body === 'startup-log')).toBe(true);
  });
});
