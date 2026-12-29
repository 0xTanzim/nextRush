# @nextrush/cls

Zero-bubbling, typed Continuation-Local Storage (AsyncLocalStorage) for NextRush.

## Features

- Runtime-decoupled zero-dependency core (`@nextrush/di` and `@nextrush/class` are optional peer dependencies)
- Prototype-key immune `null`-prototype record storage (`__proto__`, `constructor`, `prototype`, `Symbol` keys)
- Optional boot-time slotted layout (`createClsStore({ keys })`) with dense array slots, `UNSET` sentinel, and lazy overflow for undeclared dynamic keys
- Bound handles for hot call sites: `store.accessor(key)` (zero-hash slot access) and `store.current()` (single `AsyncLocalStorage` lookup per scope)
- Specialized `clsMiddleware(store, setup?, { skip })` and `clsMiddleware.slotted(store, (ctx, scope) => ...)` with zero closure allocation
- Optional `@nextrush/class` parameter decorator helper via `createClsDecorator(store)`

## Installation

```bash
pnpm add @nextrush/cls
```

If you already installed `nextrush`, import from the peer-guarded `nextrush/cls` subpath.

## Quick Start (Functional App)

```ts
import { createApp } from 'nextrush';
import { listen } from 'nextrush/serve';
import { clsMiddleware, createClsStore } from 'nextrush/cls';

interface RequestCtx extends Record<string, unknown> {
  requestId: string;
  tenantId: string;
}

const cls = createClsStore<RequestCtx>({
  keys: ['requestId', 'tenantId'] as const,
});
const requestIdAcc = cls.accessor('requestId');

const app = createApp();

app.use(
  clsMiddleware.slotted(
    cls,
    (ctx, scope) => {
      scope.set('requestId', ctx.get('x-request-id') ?? crypto.randomUUID());
      scope.set('tenantId', ctx.get('x-tenant-id') ?? 'public');
    },
    { skip: (ctx) => ctx.path === '/health' },
  ),
);

function logAudit(action: string) {
  console.log(`[${requestIdAcc.get()}] ${action}`);
}

app.get('/orders', () => {
  logAudit('listed orders');
  return { ok: true };
});

await listen(app, 3000);
```

## Class / DI Integration

```ts
import { Controller, Get, Module, Service, registerModule } from '@nextrush/class';
import {
  CLS_STORE,
  ClsModule,
  clsMiddleware,
  createClsDecorator,
  createClsStore,
  type ClsStore,
} from '@nextrush/cls';

interface RequestCtx extends Record<string, unknown> {
  requestId: string;
}

const store = createClsStore<RequestCtx>({ keys: ['requestId'] as const });
const Cls = createClsDecorator(store);

@Service()
class AppLogger {
  static readonly inject = [CLS_STORE] as const;
  constructor(private readonly cls: ClsStore<RequestCtx>) {}

  info(msg: string) {
    console.log(`[${this.cls.get('requestId') ?? 'boot'}] ${msg}`);
  }
}

@Controller('/orders')
class OrdersController {
  static readonly inject = [AppLogger] as const;
  constructor(private readonly logger: AppLogger) {}

  @Get('/')
  list(@Cls('requestId') reqId?: string) {
    this.logger.info('Listing orders');
    return { requestId: reqId };
  }
}

@Module({
  imports: [ClsModule.forRoot({ store, global: true })],
  providers: [AppLogger],
  controllers: [OrdersController],
})
class AppModule {}
```

## Public API

| Symbol | Kind | Summary |
| --- | --- | --- |
| `createClsStore(options?)` | Function | Creates dynamic (`ClsNullRecord`) or slotted (`{ keys }`) `ClsStore<T>` |
| `clsMiddleware(store, setup?, options?)` | Function | Middleware wrapping requests in `store.run`, supporting `{ skip }` |
| `clsMiddleware.slotted(store, setup, options?)` | Method | Writes keys directly into slots via `scope.set()` without allocating an intermediate object |
| `store.accessor(key)` | Method | Returns a frozen `{ get, getOrThrow, set, has }` handle bound to slot index or key |
| `store.current()` | Method | Captures the active store once as `ClsView<T> | undefined` for multi-read scopes |
| `createClsDecorator(store)` | Function | Creates a parameter decorator (`@Cls(key?)`) for `@nextrush/class` controllers |
| `CLS_STORE` | Token | DI injection token (`Symbol('@nextrush/cls/CLS_STORE')`) |
| `ClsModule.forRoot(options?)` | DynamicModule | Exports `CLS_STORE` globally (default `global: true`) as a singleton |
| `ClsError`, `ClsContextNotActiveError`, `ClsUnsupportedRuntimeError` | Errors | Typed error classes with machine-readable `.code` |

## Contracts and Notes

- `store.all()` returns a shallow snapshot object while inside `run()`, or `undefined` outside an active request context.
- `store.has(key)` distinguishes explicit `undefined` (`true`) from an unset key (`false`).
- `store.getOrThrow(key)` throws `ClsContextNotActiveError` (`CLS_CONTEXT_NOT_ACTIVE`) outside `run()` and `ClsError` (`CLS_KEY_NOT_FOUND`) when unset or nullish inside `run()`.
- Initial cloning copies own enumerable string and symbol keys without mutating the caller's input object.
- Consolidate hot metadata into one `@nextrush/cls` store where possible rather than chaining multiple separate `AsyncLocalStorage` instances per request.

## Runtime Support

- Node.js 24+
- Bun (native `node:async_hooks`)
- Deno (native `node:async_hooks`)
- Cloudflare Workers with `nodejs_compat` enabled
