# @nextrush/class — Architecture

> Internal design of the unified class runtime: how decorators and `defineController()` record metadata, how `registerModule()` / `registerControllers()` compile the DI graph and enforce module boundaries, how `compileRoute()` specializes each route's hot path (guards -> validation -> controller resolution -> parameter binding -> interceptors -> handler -> filters -> `OnRequestEnd`), and how `inspect()` projects deterministic diagnostics. Dependency-injection internals live in [`@nextrush/di`](../di/ARCHITECTURE.md).

## At a glance

|  |  |
| --- | --- |
| **Package** | `@nextrush/class` |
| **Layer** | `class` (top of the core stack — above `di`, below adapters/middleware/apps) |
| **Depends on** | [`@nextrush/core`](../core) · [`@nextrush/router`](../router) (peer) · [`@nextrush/di`](../di) · [`@nextrush/errors`](../errors) · [`@nextrush/types`](../types) |
| **Depended on by** | [`nextrush`](../nextrush) (`nextrush/class` subpath) and application code |
| **Public entry** | `src/index.ts` (barrel — exports only) |
| **Internal modules** | `decorators.ts`, `errors.ts`, `guard-context.ts`, `inspect.ts`, `module-bootstrap.ts`, `param-invoker.ts`, `pipeline-stages.ts`, `response-settler.ts`, `route-compiler.ts`, `types.ts`, `validation.ts` |
| **On the request hot path?** | **Yes** — Stack-First compiled handlers execute per request with zero reflection (`finishPlain`, `finishStatus`, fused `@Validate` + `@Body`, compact V8 hot helpers) |
| **Runtime coupling** | None — 100% Web-standard JS/TS; zero `node:*` APIs and zero runtime dependencies |
| **State model** | Boot-compiled immutable route graph + compiled DI container |

## Responsibilities

**This package owns:**

- ✓ The **decorator surface & builder** — `@Controller`, route decorators, `@Module` (`global: true`, `DynamicModule`), parameter decorators (`createParamDecorator`, `@Validated`), `@HttpCode`/`@Redirect`/`@SetHeader`, `@UseGuard`/`@UseInterceptor`/`@UseMiddleware`/`@UseFilter`/`@Catch`, `@SetMetadata` / `createMetadataDecorator`, `@Validate`, OpenAPI metadata decorators (`@Returns`, `@Tags`, `@Summary`, `@Deprecated`, `@Endpoint`), and zero-decorator `defineController()`
- ✓ **Zero-reflection registration** — WeakMap/Symbol metadata storage with `registerControllers()`, `registerModule()`, and `registerModuleAsync()`, enforcing module visibility (`ModuleVisibilityError`), sibling token collisions (`ModuleCollisionError`), and cross-paradigm duplicate route detection (`DuplicateRouteError`)
- ✓ **Route & pipeline compilation** — `compileRoute()` specializes each route into direct Tier 1/2/3 execution paths, fuses `@Validate({ body })` with `@Body()`, compiles `@Validate({ body, query, params, headers })`, freezes boot-merged route metadata maps for `guardCtx.getMetadata()`, defers `createSlots()` past failing guards/validators, and enforces response-settlement + `SuppressedError`-preserving `OnRequestEnd` invariants
- ✓ **Introspection & boot checks** — `reg.inspect()`, `formatInspectionText()`, `formatInspectionMermaid()`, and Django-style boot checks (`NR_CHECK_*`)
- ✓ **Typed validation & errors** — `ValidationError`, `GuardForbiddenError`, `DuplicateRouteError`, `ModuleCollisionError`, `ClassError`

**This package does NOT own:**

- ✗ The **DI container, tokens, scopes, and compilation** — owned by [`@nextrush/di`](../di) and re-exported here
- ✗ The **`Application`, middleware composition, and `Context`** — owned by [`@nextrush/core`](../core)
- ✗ **Route matching / the segment trie** — owned by [`@nextrush/router`](../router)
- ✗ **Filesystem controller scanning** — registration uses explicit `[Controller]` arrays or `@Module` graphs so `@nextrush/class` runs identically on Node, Bun, Deno, and Edge Workers

## Non-goals

The package intentionally does not:

- Replace the functional API — it is an additive authoring style on the same `Application`/router, not a fork
- Implement its own DI — it re-exports and drives [`@nextrush/di`](../di)
- Read decorator metadata **on the request path** — all reflection/WeakMap reads happen once at bootstrap
- Load `reflect-metadata` or `tsyringe`

## Constraints

Must remain:

- **Additive to the functional core** — never patch or fork `@nextrush/core`; only read `app.router` / `app.container` and register routes/lifecycle extensions
- **Zero reflection on the request path** — metadata is baked into an immutable graph at bootstrap; requests execute pre-built handlers
- **Fail-loud at boot** — unresolvable/circular dependencies, module visibility leaks, provider collisions, and duplicate routes (including functional-vs-controller collisions) throw at registration
- **Bounded arity specialization (W-5)** — manual register-direct arity closures in `param-invoker.ts` are capped at the 5 highest-frequency REST shapes (`0` params, `1` param, `2` params, `3` params, `1..3` body-fused shapes); rare combinations use a table-driven fallback
- **ESM-only**, public API sealed (ADR-0005)

## Position in the package hierarchy

`class` sits at the top of the core stack with zero third-party dependencies (`reflect-metadata` is not required).

```mermaid
block-beta
  columns 1
  block:stack
    columns 7
    types["types"]
    errors["errors"]
    core["core"]
    router["router"]
    runtime["runtime"]
    di["di"]
    cls["class (this package)"]
  end
  style cls fill:#2563eb,color:#fff,stroke:#1e40af
  style di fill:#e0e7ff,stroke:#6366f1
```

> [!IMPORTANT]
> Imports flow **downward only**. `@nextrush/class` imports from `core`, `router`, `di`, `errors`,
> and `types`, and MUST NOT be imported by any of them or import `node:*`.

**Dependency rules:**
- **Allowed:** `class -> core / router / di / errors / types`
- **Forbidden:** `class -> reflect-metadata / node:* / adapters / middleware / extensions / nextrush`

---

## Overview

Decorators are inert metadata recorders backed by WeakMaps / `Symbol.metadata`. Nothing executes until `registerControllers(app, controllers, options?)`, `registerModule(app, RootModule, options?)`, or `await registerModuleAsync(app, RootModule, options?)` walks the module graph, registers flat `ModuleProviderInput` providers, compiles the DI graph (`@nextrush/di`), validates module visibility + collisions + duplicate routes, compiles specialized per-route handlers via `compileRoute()`, and mounts them onto `app.router` alongside `app.extend` lifecycle hooks (`OnInit` / `OnShutdown({ timeout })`).

```mermaid
sequenceDiagram
  participant Req as Request
  participant G as Guards (LazyGuardContext + Metadata)
  participant V as Compiled Validator
  participant DI as Route Plan (none/tree/compact/full)
  participant P as Param Invoker + Interceptors + Method
  participant F as Filters & Response Settler
  participant D as OnRequestEnd Disposers

  Req->>G: canActivate(guardCtx)
  G->>V: validate body/query/params/headers
  V->>DI: allocate request slots (if needed)
  DI->>P: bind params & invoke handler
  P->>F: settle JSON/redirect/headers (catch -> @Catch filters)
  F->>D: dispose request resources (LIFO, SuppressedError-safe)
```

---

## Module structure

```text
src/
├── index.ts             # Public API barrel (exports only)
├── decorators.ts        # @Controller, @Module, @Get/..., @SetMetadata, @Returns, @Validate, defineController()
├── errors.ts            # ClassError, GuardForbiddenError, ModuleCollisionError
├── guard-context.ts     # LazyGuardContext with boot-merged frozen metadata Map
├── inspect.ts           # reg.inspect(), formatInspectionText(), formatInspectionMermaid(), NR_CHECK_* checks
├── module-bootstrap.ts  # registerControllers(), registerModule(), registerModuleAsync(), DuplicateRouteError
├── param-invoker.ts     # Boot-compiled zero-args-array parameter binding & fused @Body/@Validate
├── pipeline-stages.ts   # Guard, middleware, interceptor onion, and exception-filter stage runners
├── response-settler.ts  # Fast response settlement (finishPlain/finishStatus), headers & redirects
├── route-compiler.ts    # compileRoute(): Tier 1/2/3 specialization & slot-deferred pipeline assembly
├── types.ts             # Public & internal types (ModuleMetadata, DynamicModule, ApplicationInspection, ...)
└── validation.ts        # Boot-compiled Standard Schema validator (body, query, params, headers) + ValidatedBag
```

### Module responsibilities

| Module | Responsibility |
| --- | --- |
| `decorators.ts` | WeakMap/Symbol metadata recorders for classes, methods, params, validation, OpenAPI, and `defineController()`. |
| `errors.ts` | Typed class-runtime errors (`ClassError`, `GuardForbiddenError`, `ModuleCollisionError`). |
| `guard-context.ts` | Zero-allocation lazy adapter exposing request state and `getMetadata()` / `hasMetadata()` to guards. |
| `inspect.ts` | Builds `ApplicationInspection`, runs `NR_CHECK_*` boot diagnostics, and formats text/Mermaid output. |
| `module-bootstrap.ts` | Walks sync/async/dynamic `@Module` graphs, flattens providers, enforces visibility/duplicates, wires lifecycle. |
| `param-invoker.ts` | Compiles register-direct parameter extractors and `MethodInvoker` closures with bounded arity specialization. |
| `pipeline-stages.ts` | Executes guard chains, middleware chains, interceptor onions, and `@Catch` exception filter chains. |
| `response-settler.ts` | Applies `@HttpCode`, `@SetHeader`, `@Redirect`, and JSON settlement with minimal allocations. |
| `route-compiler.ts` | Selects the fastest valid pipeline tier per route and attaches `ROUTE_METADATA` for `@nextrush/openapi`. |
| `types.ts` | Defines `ModuleProviderInput`, `DynamicModule`, `ControllerDefinitionInput`, `CompiledRoute`, and inspection types. |
| `validation.ts` | Compiles sync-first Standard Schema validators for `body`, `query`, `params`, and `headers`. |
