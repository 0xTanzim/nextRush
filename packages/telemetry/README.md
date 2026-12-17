# @nextrush/telemetry

Runtime-independent, web-standards-first observability for NextRush (Node.js, Bun, Deno, Cloudflare Workers, Vercel Edge, AWS Lambda, and Next.js App Router).

## Installation

```bash
pnpm add @nextrush/telemetry
# Optional: enable OTLP export (Traces, Metrics, Logs) to Aspire, SigNoz, HyperDX, Sentry, Grafana, Jaeger, Datadog
pnpm add @nextrush/otel
```

## Level 0: 1-Line Quick Start

Auto-reads `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_RESOURCE_ATTRIBUTES`, and `OTEL_TRACES_SAMPLER*`.

### Functional Paradigm

```ts
import { createApp } from 'nextrush';
import { observe } from '@nextrush/observe';

const app = createApp({ telemetry: observe('orders-api') });
app.get('/orders/:id', authMiddleware, getOrder);
```

### Class / DI Paradigm

```ts
import { Module } from 'nextrush/class';
import { ObserveModule } from '@nextrush/observe';

@Module({
  imports: [ObserveModule.forRoot('orders-api')],
  controllers: [OrdersController],
  providers: [OrdersService, OrdersRepository],
})
export class AppModule {}
```

`traceServices` defaults to `true`, automatically tracing `@Service()` and `@Repository()` methods alongside `@Controller` guards, validators, interceptors, and filters with zero `Proxy` overhead.

## Level 1: Daily Production Usage

### Functional Helpers (Zero Circular Imports)

```ts
import { createRouter, endpoint } from 'nextrush';
import { trace, wrap, tracedFetch, captureError, setContext, runBackground } from '@nextrush/observe';

export const ordersRepo = wrap('ordersRepo', {
  findById: (id: string) => db.orders.findUnique(id),
  calcDiscount: (total: number) => total * 0.9, // stays synchronous
});

export const ordersRouter = createRouter();
ordersRouter.get('/ping', endpoint({ trace: false }), () => 'pong');
ordersRouter.post('/:id/checkout', endpoint({ trace: 'orders.checkout' }), async (ctx) => {
  setContext({ userId: ctx.state.userId, tenantId: ctx.state.tenantId, tier: 'enterprise' });
  const order = await ordersRepo.findById(ctx.params.id);
  const res = await tracedFetch('https://payments.internal/charge', { method: 'POST' });
  void runBackground('email.receipt', () => mailer.send(order.id));
  if (!res.ok) {
    captureError(new Error('Payment declined'), { 'order.id': order.id });
    return ctx.json({ ok: false }, 402);
  }
  return ctx.json({ ok: true });
});
```

### Class / DI Decorators and Mockable `Tracer`

```ts
import { Service, Span, Metric, NoTrace } from 'nextrush/class';
import { Tracer } from '@nextrush/observe';

@Service()
export class OrdersService {
  static readonly inject = [OrdersRepository, Tracer] as const;
  constructor(private readonly repo: OrdersRepository, private readonly tracer: Tracer) {}

  @Span('pricing.discount', { attributes: { 'pricing.engine': 'v2' } })
  @Metric('orders_checkout_total', { kind: 'counter', labels: { channel: 'api' } })
  checkout(id: string) {
    return this.repo.findById(id);
  }

  @NoTrace()
  isValidId(id: string): boolean {
    return id.length === 36;
  }
}
```

## 5-Second Local Dashboard (.NET Aspire)

```bash
docker run --rm -it -p 18888:18888 -p 4318:18889 \
  -e DOTNET_DASHBOARD_UNSECURED_ALLOW_ANONYMOUS=true \
  mcr.microsoft.com/dotnet/aspire-dashboard:latest
```

Run your app with `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` and open `http://localhost:18888`.

## Built-in Dev Endpoints (Fail-Closed in Production)

In development (`endpoints: 'dev'`), `observe()` auto-mounts:
- `GET /_nextrush/metrics` (Prometheus / OpenMetrics / JSON)
- `GET /_nextrush/traces/stream?replay=20` (SSE live trace waterfall + bounded replay)
- `GET /_nextrush/traces/recent` and `GET /_nextrush/traces/:traceId` (bounded 50-trace playback ring)

In production, endpoints are disabled unless `authorize(ctx)` or `allowUnauthenticatedInProduction: true` is configured.

## Choosing Your Level (Low Cognitive Load)

| Level | Entrypoint | When to use |
| --- | --- | --- |
| Level 0 (Default) | `observe('orders-api')` / `ObserveModule.forRoot('orders-api')` | 95% of apps: auto-tracing, metrics, wide events, OTLP env vars |
| Level 1 (Daily App) | `trace`, `wrap`, `tracedFetch`, `captureError`, `@Span`, `@Metric` | Custom business spans, DB/cache wrappers, outbound trace propagation |
| Level 2 (Advanced) | `createTelemetry()`, `@nextrush/telemetry/worker`, `/cls`, `/diagnostics` | Custom sinks, SAB SPSC worker offload, custom sampling/redaction |

See [ARCHITECTURE.md](./ARCHITECTURE.md) for internal ring-buffer, SPSC worker, and cardinality design.

## License

MIT
