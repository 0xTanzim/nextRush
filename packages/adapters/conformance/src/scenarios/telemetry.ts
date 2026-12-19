import type { Application } from '@nextrush/core';
import { createFetchHandler } from '@nextrush/adapter-edge';
import { createRouter } from '@nextrush/router';
import { StreamAbortedError, runSSEStream } from '@nextrush/stream';
import {
  createTelemetry,
  getTraceContext,
  injectTraceHeaders,
  type SpanExportRecord,
} from '@nextrush/telemetry';
import { registerScenario } from '../scenario';
import { expect } from '@nextrush/adapter-conformance/test-primitives';
import type { ConformanceDriver } from '../drivers/types';
import { json } from '../support';

let waitUntilScenarioRegistered = false;

/**
 * Observability and telemetry behaviors (RFC-055, scenarios #54-#58).
 */
export function defineObservabilityConformance(driver: ConformanceDriver): void {
  registerScenario(
    driver,
    '#54 telemetry: route-template normalization & 404 UNMATCHED cardinality',
    {},
    async () => {
      const tel = createTelemetry({
        serviceName: 'conformance-54',
        transport: { mode: 'inline' },
      });

      const configure = (app: Application): void => {
        app.use(tel.middleware());
        const router = createRouter();
        router.get('/users/:id', (ctx) => {
          ctx.json({ id: ctx.params.id });
        });
        app.use(router.routes());
      };

      const r1 = await driver.dispatch(configure, { path: '/users/101' });
      const r2 = await driver.dispatch(configure, { path: '/users/202' });
      const r3 = await driver.dispatch(configure, { path: '/missing-alpha' });
      const r4 = await driver.dispatch(configure, { path: '/missing-beta' });

      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(404);
      expect(r4.status).toBe(404);

      const snap = tel.snapshot();
      const matched = snap.routes.filter((r) => r.routePattern === '/users/:id');
      const unmatched = snap.routes.filter((r) => r.routePattern === 'UNMATCHED');
      expect(matched.reduce((sum, r) => sum + r.count, 0)).toBe(2);
      expect(unmatched.reduce((sum, r) => sum + r.count, 0)).toBe(2);
      expect(snap.routes.some((r) => r.routePattern === '/users/101')).toBe(false);
      expect(snap.routes.some((r) => r.routePattern === '/missing-alpha')).toBe(false);
      await tel.shutdown();
    }
  );

  registerScenario(
    driver,
    '#55 telemetry: aborted stream resets inFlight === 0',
    {},
    async () => {
      const tel = createTelemetry({
        serviceName: 'conformance-55',
        transport: { mode: 'inline' },
      });

      const res = await driver.dispatch((app) => {
        app.use(tel.middleware());
        const router = createRouter();
        router.get('/sse', async (ctx) => {
          try {
            await runSSEStream(ctx, async (sse) => {
              await sse.write({ data: 'first' });
              throw new StreamAbortedError();
            });
          } catch (err) {
            if (!(err instanceof StreamAbortedError)) throw err;
          }
        });
        app.use(router.routes());
      }, { path: '/sse' });

      expect(res.status).toBe(200);
      expect(tel.snapshot().inFlight).toBe(0);
      await tel.shutdown();
    }
  );

  registerScenario(
    driver,
    '#56 telemetry: fail-closed baggage & sensitive header redaction',
    {},
    async () => {
      const spans: SpanExportRecord[] = [];
      const tel = createTelemetry({
        serviceName: 'conformance-56',
        transport: { mode: 'inline' },
        sampling: { ratio: 1.0 },
        sinks: [{ onSpan: (span) => spans.push(span) }],
      });

      const res = await driver.dispatch(
        (app) => {
          app.use(tel.middleware());
          app.use((ctx) => {
            const tc = getTraceContext(ctx);
            ctx.json({
              hasBaggage: tc?.baggage !== undefined && tc.baggage.size > 0,
            });
          });
        },
        {
          path: '/redact',
          headers: {
            baggage: 'secret=top-secret,userId=42',
            authorization: 'Bearer super-secret-token',
            cookie: 'session=abc123',
            'x-api-key': 'key-999',
          },
        }
      );

      expect(res.status).toBe(200);
      expect(json<{ hasBaggage: boolean }>(res).hasBaggage).toBe(false);

      await tel.flush();
      expect(spans.length).toBeGreaterThanOrEqual(1);
      const serialized = JSON.stringify(spans[0]);
      expect(serialized).not.toContain('super-secret-token');
      expect(serialized).not.toContain('session=abc123');
      expect(serialized).not.toContain('key-999');
      await tel.shutdown();
    }
  );

  registerScenario(
    driver,
    '#57 telemetry: W3C traceparent propagation & injectTraceHeaders',
    {},
    async () => {
      const incomingTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
      const incomingParentSpanId = '00f067aa0ba902b7';
      const incomingTraceparent = `00-${incomingTraceId}-${incomingParentSpanId}-01`;

      const tel = createTelemetry({
        serviceName: 'conformance-57',
        transport: { mode: 'inline' },
        sampling: { ratio: 1.0 },
      });

      const res = await driver.dispatch(
        (app) => {
          app.use(tel.middleware());
          app.use((ctx) => {
            const tc = getTraceContext(ctx);
            const outbound = new Headers();
            injectTraceHeaders(outbound, ctx);
            ctx.json({
              traceId: tc?.traceId,
              parentSpanId: tc?.parentSpanId,
              sampled: tc?.sampled,
              outboundTraceparent: outbound.get('traceparent'),
            });
          });
        },
        {
          path: '/trace',
          headers: {
            traceparent: incomingTraceparent,
          },
        }
      );

      expect(res.status).toBe(200);
      const body = json<{
        traceId?: string;
        parentSpanId?: string;
        sampled?: boolean;
        outboundTraceparent?: string;
      }>(res);
      expect(body.traceId).toBe(incomingTraceId);
      expect(body.parentSpanId).toBe(incomingParentSpanId);
      expect(body.sampled).toBe(true);
      expect(body.outboundTraceparent).toMatch(
        new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`)
      );
      await tel.shutdown();
    }
  );

  registerScenario(
    driver,
    '#59 telemetry: synchronous throw settles telemetry and resets inFlight === 0',
    {},
    async () => {
      const tel = createTelemetry({
        serviceName: 'conformance-59',
        transport: { mode: 'inline' },
      });

      const res = await driver.dispatch((app) => {
        app.use(tel.middleware());
        app.use(() => {
          throw new Error('sync boom');
        });
      });

      expect(res.status).toBe(500);
      expect(tel.snapshot().inFlight).toBe(0);
      await tel.shutdown();
    }
  );

  // #58 ignores the driver (it drives the edge handler directly), so registering
  // it per driver only repeats the identical assertion; register once per process.
  if (waitUntilScenarioRegistered) return;
  waitUntilScenarioRegistered = true;
  registerScenario(
    driver,
    '#58 telemetry: waitUntil flush on Web/Edge adapters',
    {},
    async () => {
      let flushedCount = 0;
      const tel = createTelemetry({
        serviceName: 'conformance-58',
        transport: { mode: 'inline' },
        sampling: { ratio: 1.0 },
        sinks: [
          {
            flush: () => {
              flushedCount += 1;
              return Promise.resolve();
            },
          },
        ],
      });

      const { createApp } = await import('@nextrush/core');
      const app = createApp({ telemetry: tel.observer });
      app.use((ctx) => {
        ctx.json({ ok: true });
      });
      await app.ready();

      const tracked: Promise<unknown>[] = [];
      const fetchHandler = createFetchHandler(app);
      const response = await fetchHandler(new Request('http://localhost/edge-flush'), {
        waitUntil: (promise: Promise<unknown>) => {
          tracked.push(promise);
        },
      });

      expect(response.status).toBe(200);
      expect(tracked.length).toBe(1);
      await Promise.all(tracked);
      expect(flushedCount).toBe(1);
      await tel.shutdown();
    }
  );

}
