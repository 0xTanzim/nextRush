import { appFetch } from '../_test-fetch';
import { describe, expect, it } from 'vitest';
import { Repository, Service } from '@nextrush/di';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import {
  ObserveModule,
  Tracer,
  createNoopTracer,
  observe,
  type SpanExportRecord,
} from '@nextrush/observe';
import {
  Controller,
  Get,
  Metric,
  Module,
  NoTrace,
  Param,
  Span,
  UseGuard,
  UseInterceptor,
  registerModule,
  registerModuleAsync,
  type CanActivate,
  type Interceptor,
} from '@nextrush/class';

describe('RFC-056 v3.0 Class/DI Observability (InstanceVisitor, ObserveModule, Tracer, Decorators)', () => {
  it('auto-traces @Service/@Repository via DI InstanceVisitor, preserves #privateFields & instanceof, and records Tier 1 @Metric', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'class-v3-test',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    @Repository()
    class OrdersRepository {
      #secretMultiplier = 2;

      findAmount(id: string): number {
        return Number(id) * this.#secretMultiplier;
      }

      @NoTrace()
      internalHelper(x: number): number {
        return x + 1;
      }
    }

    @Service({ scope: 'request' })
    class OrdersService {
      static readonly inject = [OrdersRepository, Tracer] as const;
      readonly repo: OrdersRepository;
      readonly tracer: Tracer;
      constructor(repo: OrdersRepository, tracer: Tracer) {
        this.repo = repo;
        this.tracer = tracer;
      }

      @Span('pricing.compute', { attributes: { 'pricing.engine': 'v2' } })
      @Metric('orders_compute_total', { kind: 'counter', labels: { channel: 'api' } })
      compute(id: string): number {
        const base = this.repo.findAmount(id);
        return this.repo.internalHelper(base);
      }
    }

    class NamedAuthGuard implements CanActivate {
      canActivate(): boolean {
        return true;
      }
    }

    class TimingInterceptor implements Interceptor {
      intercept(_ctx: unknown, next: () => unknown): unknown {
        return next();
      }
    }

    @Controller('/orders')
    class OrdersController {
      static readonly inject = [OrdersService] as const;
      private readonly service: OrdersService;
      constructor(service: OrdersService) {
        this.service = service;
      }

      @Get('/:id')
      @UseGuard(NamedAuthGuard)
      @UseInterceptor(TimingInterceptor)
      getOrder(@Param('id') id: string): { total: number; isRepo: boolean } {
        const total = this.service.compute(id);
        return { total, isRepo: this.service.repo instanceof OrdersRepository };
      }
    }

    @Module({
      controllers: [OrdersController],
      providers: [OrdersRepository, OrdersService],
    })
    class AppModule {}

    const app = createApp({ router: createRouter(), telemetry: obs });
    registerModule(app, AppModule);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/orders/21'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ total: 43, isRepo: true });

    const names = spans.map((s) => s.name);
    expect(names).toContain('class.guard:NamedAuthGuard');
    expect(names).toContain('class.interceptor.before:TimingInterceptor');
    expect(names).toContain('class.interceptor.after:TimingInterceptor');
    expect(names).toContain('pricing.compute');
    expect(names).toContain('OrdersRepository.findAmount');
    expect(names).not.toContain('OrdersRepository.internalHelper');

    const computeSpan = spans.find((s) => s.name === 'pricing.compute');
    expect(computeSpan?.attributes?.['pricing.engine']).toBe('v2');
    expect(computeSpan?.attributes?.['code.namespace']).toBe('OrdersService');

    const counters = obs.snapshot().customMetrics.counters.orders_compute_total;
    expect(counters?.[0]?.value).toBe(1);

    await app.close();
  });

  it('supports ObserveModule.forRoot() and forRootAsync() with mockable Tracer override and unsampled @Metric', async () => {
    const spans: SpanExportRecord[] = [];

    @Service()
    class BillingService {
      static readonly inject = [Tracer] as const;
      readonly tracer: Tracer;
      constructor(tracer: Tracer) {
        this.tracer = tracer;
      }

      @Metric('billing_runs_total', { kind: 'counter' })
      run(): string {
        return 'ok';
      }
    }

    @Controller('/billing')
    class BillingController {
      static readonly inject = [BillingService] as const;
      private readonly svc: BillingService;
      constructor(svc: BillingService) {
        this.svc = svc;
      }

      @Get('/')
      handle(): { status: string } {
        return { status: this.svc.run() };
      }
    }

    const asyncObserve = ObserveModule.forRootAsync({
      useFactory: async () => ({
        service: 'billing-mod',
        sample: 0,
        endpoints: false,
        sinks: [{ onSpan: (s) => spans.push(s) }],
      }),
    });

    @Module({
      controllers: [BillingController],
      providers: [BillingService],
    })
    class BillingModule {}

    const app = createApp({ router: createRouter() });
    await registerModuleAsync(app, {
      module: BillingModule,
      imports: [asyncObserve as never],
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/billing'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(spans.length).toBe(0);
    await app.close();

    const mockTracer = createNoopTracer();
    const app2 = createApp({ router: createRouter() });
    const reg2 = registerModule(app2, {
      module: BillingModule,
      imports: [ObserveModule.forRoot({ service: 'mock-test', endpoints: false }) as never],
      providers: [{ provide: Tracer, useValue: mockTracer }],
    });
    const resolvedSvc = reg2.compiled.getSingleton(BillingService);
    expect(resolvedSvc.tracer).toBe(mockTracer);
    await app2.close();
  });

  it('isolates registered Tracer tokens per app.capabilities across concurrent apps', async () => {
    @Service()
    class ScopedTracerConsumer {
      static readonly inject = [Tracer] as const;
      readonly tracer: Tracer;
      constructor(tracer: Tracer) {
        this.tracer = tracer;
      }
    }

    @Module({ providers: [ScopedTracerConsumer], exports: [ScopedTracerConsumer] })
    class ConsumerModule {}

    const handleA = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    const handleB = observe({ service: 'svc-b', endpoints: false, sample: 1 });

    const appA = createApp({ router: createRouter(), telemetry: handleA });
    const appB = createApp({ router: createRouter(), telemetry: handleB });

    const regA = registerModule(appA, { module: ConsumerModule });
    const regB = registerModule(appB, { module: ConsumerModule });

    expect(regA.compiled.getSingleton(ScopedTracerConsumer).tracer).toBe(handleA);
    expect(regB.compiled.getSingleton(ScopedTracerConsumer).tracer).toBe(handleB);

    await appA.close();
    await appB.close();
  });
});
