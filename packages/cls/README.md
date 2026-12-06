**NextRush · Package documentation**

# `@nextrush/cls`

> Zero-bubbling `AsyncLocalStorage` ambient request context for NextRush singletons.

Part of [NextRush](https://nextrush.dev/) — a TypeScript-first backend framework for explicit, composable HTTP APIs.

[Website](https://nextrush.dev/) · [Documentation](https://nextrush.dev/docs) · [Package catalogue](https://nextrush.dev/packages) · [Source](https://github.com/0xTanzim/nextrush)

[![npm version](https://img.shields.io/npm/v/%40nextrush%2Fcls)](https://www.npmjs.com/package/%40nextrush%2Fcls)
[![license](https://img.shields.io/npm/l/%40nextrush%2Fcls)](https://github.com/0xTanzim/nextrush/blob/main/LICENSE)

- **Role:** Optional ambient request-context store · **Release status:** Pre-1.0 / Active
- **Included in `nextrush`?** Available via the optional peer-guarded `nextrush/cls` subpath, or installed directly as `@nextrush/cls`
- **Runtime:** Node.js 24+, Bun, Deno, Cloudflare Workers (`nodejs_compat`) · **Requirements:** `node:async_hooks` (`AsyncLocalStorage`)

## Install

```bash
npm install @nextrush/cls
```

<details>
<summary>Other package managers</summary>

```bash
pnpm add @nextrush/cls
```

```bash
yarn add @nextrush/cls
```

```bash
bun add @nextrush/cls
```

</details>

## Quick start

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
app.use(
  clsMiddleware(store, (ctx) => ({
    traceId: ctx.get('x-trace-id') ?? crypto.randomUUID(),
    tenantId: ctx.get('x-tenant-id') ?? 'public',
  })),
);
registerModule(app, AppModule);
```

## Public API

| Export | Kind | Purpose |
| --- | --- | --- |
| `createClsStore<T>()` | Function | Creates a typed `ClsStore<T>` backed by `AsyncLocalStorage` |
| `clsMiddleware(store, setup?)` | Function | Middleware wrapping downstream execution inside `store.run(...)` |
| `ClsModule.forRoot(options?)` | DynamicModule | Exports `CLS_STORE` globally (default `global: true`) as a singleton |
| `CLS_STORE` | DI Token | Typed token for injecting `ClsStore<T>` into singleton services/controllers |
| `ClsStore<T>` | Type | Store contract (`run`, `get`, `getOrThrow`, `set`, `has`, `all`, `isActive`) |
| `ClsError` | Error | Base error carrying stable `.code` |
| `ClsContextNotActiveError` | Error | Thrown with `CLS_CONTEXT_NOT_ACTIVE` when mutating or calling `getOrThrow` outside `run()`, or `CLS_KEY_NOT_FOUND` when a key is missing inside an active request |
| `ClsUnsupportedRuntimeError` | Error | Thrown with `CLS_UNSUPPORTED_RUNTIME` when `AsyncLocalStorage` is unavailable |

## Internal Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for ownership boundaries, runtime isolation guarantees, and verification commands.
