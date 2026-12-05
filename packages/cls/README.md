# @nextrush/cls

Zero-bubbling `AsyncLocalStorage` ambient request context for NextRush.

## Why

Marking a low-level `Logger` or `TenantContext` as `scope: 'request'` causes every singleton service depending on it to bubble to `request` scope. `@nextrush/cls` lets pure singletons (`allocationPlan: 'none'`, `0` DI slots) read per-request `traceId`, `tenantId`, or `userId` safely across async boundaries.

## Runtime Support

- Node.js 24+ (native `node:async_hooks`)
- Bun (native `node:async_hooks`)
- Deno (native `node:async_hooks`)
- Cloudflare Workers (with `nodejs_compat` enabled)
- Pure Web runtimes without `AsyncLocalStorage` fail fast with `ClsUnsupportedRuntimeError` (`CLS_UNSUPPORTED_RUNTIME`).

## Quick Start

```ts
import { createApp } from 'nextrush';
import { Controller, Get, Module, registerModule } from 'nextrush/class';
import { CLS_STORE, ClsModule, clsMiddleware, createClsStore, type ClsStore } from '@nextrush/cls';

interface RequestCtx extends Record<string, unknown> {
  traceId: string;
  tenantId: string;
}

const store = createClsStore<RequestCtx>();

@Controller('/orders')
class OrdersController {
  static readonly inject = [CLS_STORE] as const;
  constructor(private readonly cls: ClsStore<RequestCtx>) {}

  @Get('/')
  list() {
    return {
      traceId: this.cls.getOrThrow('traceId'),
      tenantId: this.cls.get('tenantId'),
    };
  }
}

@Module({
  imports: [ClsModule.forRoot({ store, global: true })],
  controllers: [OrdersController],
})
class AppModule {}

const app = createApp();
app.use(clsMiddleware(store, (ctx) => ({
  traceId: ctx.get('x-trace-id') ?? crypto.randomUUID(),
  tenantId: ctx.get('x-tenant-id') ?? 'public',
})));
registerModule(app, AppModule);
```
