import { Service, type OnRequestEnd } from '@nextrush/di';
import type { TelemetryObserver } from '@nextrush/types';
import { createApp } from '../../../core/src/index.js';
import { createRouter } from '../../../router/src/index.js';
import { createTelemetry, type SpanExportRecord } from '../../../telemetry/src/index.js';
import { describe, expect, it, vi } from 'vitest';
import {
  Catch,
  Controller,
  Get,
  Post,
  SetMetadata,
  UseFilter,
  UseGuard,
  UseInterceptor,
  UseMiddleware,
  Validate,
  getControllerMetadata,
} from '../decorators';
import { ClassError } from '../errors';
import { registerControllers } from '../module-bootstrap';
import {
  METRIC_METADATA_KEY,
  Metric,
  SPAN_METADATA_KEY,
  Span,
  type MetricMetadata,
  type SpanMetadata,
} from '../telemetry-decorators';
import { compileObservedClassRoute } from '../telemetry-stages';
import type { ExceptionFilter, RouteContext, StandardSchemaV1 } from '../types';

function makeSchema<T>(fn: (v: unknown) => { value?: T; issues?: readonly { message: string }[] }): StandardSchemaV1<T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: fn,
    },
  };
}

class CustomDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CustomDomainError';
  }
}

class UnhandledDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnhandledDomainError';
  }
}

describe('Phase 2: @nextrush/class Telemetry Decorators & 11-Stage Tracing', () => {
  it('supports @Span + @Metric without collision and recompiles routes when telemetry is attached before ready()', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'class-test',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    @Controller('/orders')
    class OrdersController {
      @Get('/:id')
      @Span('orders.getById', { kind: 'INTERNAL', attributes: { 'orders.version': 2, cached: false } })
      @Metric('orders_get_duration', { unit: 'ms', description: 'Get order latency', labels: { route: 'orders' } })
      @UseGuard(() => true)
      @UseInterceptor(async (_ctx, next) => next())
      getOne(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/')
      list(): { items: number[] } {
        return { items: [1, 2] };
      }
    }

    const meta = getControllerMetadata(OrdersController);
    const getOneMeta = meta?.routes.find((r) => r.handlerName === 'getOne');
    expect(getOneMeta?.metadata.get(SPAN_METADATA_KEY)).toEqual<SpanMetadata>({
      name: 'orders.getById',
      options: { kind: 'INTERNAL', attributes: { 'orders.version': 2, cached: false } },
    });
    expect(getOneMeta?.metadata.get(METRIC_METADATA_KEY)).toEqual<MetricMetadata>({
      name: 'orders_get_duration',
      options: { unit: 'ms', description: 'Get order latency', labels: { route: 'orders' } },
    });

    const app = createApp({ router: createRouter() });
    registerControllers(app, [OrdersController]);
    app.use(tel.middleware());
    await app.ready();

    const res = await app.fetch(new Request('http://localhost/orders/42'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const listRes = await app.fetch(new Request('http://localhost/orders'));
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({ items: [1, 2] });

    const names = spans.map((s) => s.name);
    expect(names.some((n) => n.startsWith('class.guard:'))).toBe(true);
    expect(names.some((n) => n.startsWith('class.interceptor.before:'))).toBe(true);
    expect(names.some((n) => n === 'handler:orders.getById')).toBe(true);
    const getOneSpan = spans.find((s) => s.name === 'handler:orders.getById');
    expect(getOneSpan?.attributes?.['orders.version']).toBe(2);
    expect(getOneSpan?.attributes?.['code.namespace']).toBe('OrdersController');
    expect(tel.snapshot().customMetrics.histograms.orders_get_duration?.length).toBeGreaterThan(0);
    expect(names.some((n) => n.startsWith('class.interceptor.after:'))).toBe(true);
    expect(names.some((n) => n === 'handler:OrdersController.list')).toBe(true);
    await app.close();
  });

  it('traces guards (deny + throw), validators (abort + throw), middlewares, and interceptors (short-circuit + pre/post-next throw)', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'class-stages-test',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    const bodySchema = makeSchema((v) => {
      if (typeof v === 'object' && v !== null && 'name' in v) {
        return { value: v };
      }
      return { issues: [{ message: 'name required' }] };
    });

    @Controller('/stages')
    class StagesController {
      @Get('/guard-deny')
      @UseGuard(() => false)
      guardDeny(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/guard-throw')
      @UseGuard(() => {
        throw new Error('guard exploded');
      })
      guardThrow(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/validate')
      @Validate({ query: bodySchema })
      validateOk(): { valid: boolean } {
        return { valid: true };
      }

      @Get('/validate-throw')
      @Validate({
        query: makeSchema(() => {
          throw new Error('validator exploded');
        }),
      })
      validateThrow(): { valid: boolean } {
        return { valid: true };
      }

      @Get('/ic-short')
      @UseInterceptor((ctx) => ctx.json({ shortCircuited: true }, 200))
      icShort(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/ic-throw-before')
      @UseInterceptor(() => {
        throw new Error('before next boom');
      })
      icThrowBefore(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/ic-throw-after')
      @UseInterceptor(async (_ctx, next) => {
        await next();
        throw new Error('after next boom');
      })
      icThrowAfter(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/mw-ok')
      @UseMiddleware(async function customMw(_ctx, next) {
        return next();
      })
      mwOk(): { mw: boolean } {
        return { mw: true };
      }

      @Get('/metric-throw')
      @Metric('failing_metric', { unit: 'count' })
      metricThrow(): never {
        throw new Error('handler metric boom');
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [StagesController]);
    app.use(tel.middleware());
    await app.ready();

    expect((await app.fetch(new Request('http://localhost/stages/guard-deny'))).status).toBe(403);
    expect((await app.fetch(new Request('http://localhost/stages/guard-throw'))).status).toBe(500);

    const invalidRes = await app.fetch(new Request('http://localhost/stages/validate'));
    expect(invalidRes.status).toBe(400);

    const validRes = await app.fetch(new Request('http://localhost/stages/validate?name=ok'));
    expect(validRes.status).toBe(200);

    expect((await app.fetch(new Request('http://localhost/stages/validate-throw'))).status).toBe(500);

    const shortRes = await app.fetch(new Request('http://localhost/stages/ic-short'));
    expect(shortRes.status).toBe(200);
    expect(await shortRes.json()).toEqual({ shortCircuited: true });

    expect((await app.fetch(new Request('http://localhost/stages/ic-throw-before'))).status).toBe(500);
    expect((await app.fetch(new Request('http://localhost/stages/ic-throw-after'))).status).toBe(500);

    const mwRes = await app.fetch(new Request('http://localhost/stages/mw-ok'));
    expect(mwRes.status).toBe(200);
    expect(await mwRes.json()).toEqual({ mw: true });

    expect((await app.fetch(new Request('http://localhost/stages/metric-throw'))).status).toBe(500);

    const names = spans.map((s) => s.name);
    expect(names).toContain('middleware:customMw');
    expect(tel.snapshot().customMetrics.histograms.failing_metric?.length).toBeGreaterThan(0);
    expect(spans.some((s) => s.name.startsWith('class.guard:') && s.statusCode === 500)).toBe(true);
    expect(spans.some((s) => s.name.startsWith('class.validate:') && s.statusCode === 500)).toBe(true);
    expect(spans.some((s) => s.name.startsWith('class.interceptor.before:') && s.statusCode === 500)).toBe(true);
    expect(spans.some((s) => s.name.startsWith('class.interceptor.after:') && s.statusCode === 500)).toBe(true);
    await app.close();
  });

  it('traces @Catch error filters (match + miss) and OnRequestEnd disposal (normal, filter, disposal error, SuppressedError)', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'class-filter-disposal-test',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    let throwInDispose = false;
    let disposeCount = 0;

    @Service({ scope: 'request' })
    class DisposableResource implements OnRequestEnd {
      onRequestEnd(): void {
        disposeCount += 1;
        if (throwInDispose) {
          throw new Error('dispose boom');
        }
      }
    }

    @Catch(CustomDomainError)
    class DomainFilter implements ExceptionFilter {
      catch(err: unknown, ctx: RouteContext): Response {
        const msg = err instanceof Error ? err.message : String(err);
        return ctx.json({ caught: msg }, 422);
      }
    }

    @Controller('/disposal')
    class DisposalController {
      static readonly inject = [DisposableResource] as const;
      constructor(readonly res: DisposableResource) {}

      @Get('/ok')
      ok(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/caught')
      @UseFilter(DomainFilter)
      caught(): never {
        throw new CustomDomainError('handled domain error');
      }

      @Get('/uncaught')
      @UseFilter(DomainFilter)
      uncaught(): never {
        throw new UnhandledDomainError('missed filter error');
      }

      @Get('/no-filter')
      noFilter(): never {
        throw new Error('raw unhandled');
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [DisposalController], { providers: [DisposableResource] });
    app.use(tel.middleware());
    await app.ready();

    expect((await app.fetch(new Request('http://localhost/disposal/ok'))).status).toBe(200);
    expect(disposeCount).toBe(1);

    const caughtRes = await app.fetch(new Request('http://localhost/disposal/caught'));
    expect(caughtRes.status).toBe(422);
    expect(await caughtRes.json()).toEqual({ caught: 'handled domain error' });
    expect(disposeCount).toBe(2);

    const uncaughtRes = await app.fetch(new Request('http://localhost/disposal/uncaught'));
    expect(uncaughtRes.status).toBe(500);
    expect(disposeCount).toBe(3);

    const noFilterRes = await app.fetch(new Request('http://localhost/disposal/no-filter'));
    expect(noFilterRes.status).toBe(500);
    expect(disposeCount).toBe(4);

    throwInDispose = true;
    const disposeErrOnOk = await app.fetch(new Request('http://localhost/disposal/ok'));
    expect(disposeErrOnOk.status).toBe(500);

    const disposeErrOnFail = await app.fetch(new Request('http://localhost/disposal/no-filter'));
    expect(disposeErrOnFail.status).toBe(500);

    const names = spans.map((s) => s.name);
    expect(names).toContain('class.filter:DomainFilter');
    expect(names).toContain('class.onRequestEnd:DisposalController');
    expect(spans.some((s) => s.name === 'class.onRequestEnd:DisposalController' && s.statusCode === 500)).toBe(
      true,
    );
    await app.close();
  });

  it('exercises compileObservedClassRoute fallback observer, SuppressedError, empty interceptor/middleware slots, and Stage-3 decorator fallback branches', async () => {
    const onStageStart = vi.fn(() => 'st');
    const onStageEnd = vi.fn();
    const fallbackObserver: TelemetryObserver = {
      onRequestStart: () => 'req',
      onStageStart,
      onStageEnd,
      onRequestEnd: vi.fn(),
    };

    const handler = compileObservedClassRoute({
      controllerName: 'DirectCtrl',
      handlerName: 'act',
      routeMetadata: new Map(),
      compiledMiddlewares: [undefined as never],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [undefined as never],
      compiledFilters: [],
      runAction: () => {
        throw new Error('primary');
      },
      settle: (_ctx, v) => v,
      needsSlotArray: true,
      hasDisposers: true,
      createSlots: () => [undefined],
      disposeSlots: () => {
        throw new Error('disposal');
      },
      fullCtxSlotId: 0,
      compileTimeObserver: fallbackObserver,
    });

    const fakeCtx = {
      json: vi.fn((b: unknown, s?: number) => new Response(JSON.stringify(b), { status: s })),
    } as unknown as RouteContext;

    await expect(handler(fakeCtx)).rejects.toBeInstanceOf(SuppressedError);
    expect(onStageStart).toHaveBeenCalled();
    expect(onStageEnd).toHaveBeenCalled();

    const meta3: Record<PropertyKey, unknown> = {};
    class Stage3TelemetryCtrl {
      doWork(): { ok: boolean } {
        return { ok: true };
      }
    }
    const methodCtx = { kind: 'method' as const, name: 'doWork', metadata: meta3 };
    Span('s3.span', { kind: 'SERVER', attributes: { env: 'test' } })(
      Stage3TelemetryCtrl.prototype.doWork as never,
      methodCtx as never,
    );
    Metric('s3_metric', { unit: 'ms' })(Stage3TelemetryCtrl.prototype.doWork as never, methodCtx as never);
    SetMetadata('custom', 123)(Stage3TelemetryCtrl.prototype.doWork as never, methodCtx as never);
    Get('/s3')(Stage3TelemetryCtrl.prototype.doWork as never, methodCtx as never);
    Controller('/s3-tel')(Stage3TelemetryCtrl as never, {
      kind: 'class',
      name: 'Stage3TelemetryCtrl',
      metadata: meta3,
    } as never);

    const s3Meta = getControllerMetadata(Stage3TelemetryCtrl);
    const s3Route = s3Meta?.routes.find((r) => r.handlerName === 'doWork');
    expect((s3Route?.metadata.get(SPAN_METADATA_KEY) as SpanMetadata | undefined)?.name).toBe('s3.span');
    expect((s3Route?.metadata.get(METRIC_METADATA_KEY) as MetricMetadata | undefined)?.name).toBe('s3_metric');
    expect(s3Route?.metadata.get('custom')).toBe(123);

    expect(() =>
      Span('no-meta')(Stage3TelemetryCtrl.prototype.doWork as never, {
        kind: 'method',
        name: 'doWork',
      } as never),
    ).toThrow(ClassError);
  });

  it('emits exactly one handler span per class route and plain route without double-wrapping under telemetry IR pass', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'class-single-observation-parity',
      sinks: [{ onSpan: (s) => spans.push(s) }],
      childStageSpans: 'all',
    });

    @Controller('/parity')
    class ParityController {
      @Get('/item')
      getItem(): { ok: boolean } {
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [ParityController]);
    app.get('/plain', () => ({ plain: true }));
    app.use(tel.middleware());
    await app.ready();

    spans.length = 0;
    const classRes = await app.fetch(new Request('http://localhost/parity/item'));
    expect(classRes.status).toBe(200);
    expect(spans.filter((s) => s.name.startsWith('handler:'))).toHaveLength(1);

    spans.length = 0;
    const plainRes = await app.fetch(new Request('http://localhost/plain'));
    expect(plainRes.status).toBe(200);
    expect(spans.filter((s) => s.name.startsWith('handler:'))).toHaveLength(1);

    await app.close();
  });
});
