# @nextrush/di — Architecture

> Internal design of the zero-dependency, boot-compiled DI container: how `compile()` validates graphs and module visibility, maps scopes (`singleton`, `transient`, `request`) to execution plans (Plan A/B/C/D), runs `OnInit` / `OnRequestEnd` / `OnShutdown` lifecycles, and turns resolution failures into actionable errors.

## At a glance

|  |  |
| --- | --- |
| **Package** | `@nextrush/di` |
| **Layer** | `di` (above `runtime`, below `class`) |
| **Depends on** | Zero runtime dependencies (`@nextrush/types` types-only at compile time) |
| **Depended on by** | `@nextrush/class` (re-exports it), and any app resolving from a container |
| **Public entry** | `src/index.ts` (barrel — exports only) |
| **Internal modules** | `compiler.ts`, `container.ts`, `decorators.ts`, `errors.ts`, `graph-analyzer.ts`, `lifecycle.ts`, `metadata.ts`, `route-planner.ts`, `thunk-compiler.ts`, `token.ts`, `types.ts` |
| **On the request hot path?** | **Partial** — singleton graphs resolve once at boot (Plan A); `request`-scoped routes use zero-slot trees (Plan B), per-route slot tables (Plan C), or scoped `CONTAINER` views (Plan D) |
| **Runtime coupling** | None — pure Web-standard JS/TS; zero `node:*` / runtime globals |
| **State model** | Boot-compiled immutable plan + singleton slots + per-request scoped instances when needed |

## Responsibilities

**This package owns:**

- ✓ The **boot-compiled container** (`container` / `createContainer` / `compile()`) implementing registration, dynamic `resolve()`, lifecycle (`init()`, `dispose()`), and per-route plan compilation (`compileRoutePlan()`)
- ✓ **Zero-reflection metadata & typed tokens** — `createToken<T>()`, `isToken()`, `static readonly inject`, `@inject(token)`, `@Optional()`, `delay()`, and dual Stage 3 / legacy decorators (`@Service`, `@Repository`, `@Config`, `@Injectable`)
- ✓ **Graph & module visibility analysis** — cycle detection, missing-dependency diagnostics, request-scope bubbling, and module encapsulation checks (`ModuleVisibilityError`) including `global: true` modules
- ✓ **Introspection** — `compiled.inspect()` returning deterministic `ContainerInspection` metadata (tokens, declared vs effective scopes, scope-bubbling origins, and lifecycle flags)
- ✓ **Lifecycle orchestration** — topological `OnInit`, reverse-topological `OnShutdown` with `TeardownTimeoutError`, and per-request `OnRequestEnd` teardown (with `SuppressedError` aggregation)
- ✓ The **DI error hierarchy** — `DIError`, `DependencyResolutionError`, `CircularDependencyError`, `InvalidProviderError`, `MissingDependencyMetadataError`, `ModuleVisibilityError`, `TeardownTimeoutError`

**This package does NOT own:**

- ✗ **Route/controller decorators** and HTTP handler compilation → [`@nextrush/class`](../class)
- ✗ **AST synthesis of `static readonly inject`** from TypeScript constructor types → [`@nextrush/dev`](../dev)

## Non-goals

The package intentionally does not:

- Depend on `tsyringe` or `reflect-metadata`
- Auto-discover or scan the filesystem for services

## Constraints

Must remain:

- **Runtime-independent & zero-dependency** — no `node:*` / `process` / runtime globals, no runtime npm dependencies
- **ESM-only** — no CommonJS build
- **Fail-loud on bad graphs** — cycles, async non-singleton factories, module visibility violations, and missing tokens throw typed errors at boot
- **Public API sealed** — the exported surface is semver-guarded (ADR-0005)

## Position in the package hierarchy

`di` sits above `runtime` and below `class` with zero runtime dependencies.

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
    di["di (this package)"]
    cls["class"]
  end
  cls --> di
  style di fill:#2563eb,color:#fff,stroke:#1e40af
  style cls fill:#e0e7ff,stroke:#6366f1
```

> [!IMPORTANT]
> Imports flow **downward only**. `@nextrush/di` MUST NOT import from `class`, adapters, middleware, or `node:*`.

**Dependency rules:**
- **Allowed:** `di → @nextrush/types` (types only)
- **Forbidden:** `di → tsyringe / reflect-metadata / class / adapters / middleware / node:*`

---

## Overview

`@nextrush/di` compiles provider graphs once at boot (`container.compile()`) into flat indexed slot thunks and per-route allocation plans (`Plan A` zero-cost singleton, `Plan B` inline recursive tree without slot allocation, `Plan C` indexed slot table for DAG/shared request dependencies + transient disposers, `Plan D` full scoped container view when `CONTAINER` is explicitly injected). Singletons run topological `onInit()` via `init()` and reverse-topological `onShutdown()` via `dispose()`. Per-request disposables (`OnRequestEnd`) run after response settlement with primary-error preservation (`SuppressedError`).

```mermaid
flowchart LR
  Reg["register() + WeakMap/static inject"] --> Analyze["graph-analyzer.ts: Cycles, Scope Bubbling & Module Visibility"]
  Analyze --> Thunks["thunk-compiler.ts: Indexed Slot Thunks"]
  Thunks --> Plan["route-planner.ts: Plan A / B / C / D"]
  Plan --> Runtime["Request Hot Path (0 reflection)"]
```

### Design principles

1. **Boot-compiled, zero reflection.** All dependency metadata (`static readonly inject`, `@inject`, `@Optional`, `delay()`) is resolved into integer slot indices once during `compile()`.
2. **Data-oriented per-route plans.** Pure singleton routes (`Plan A`) pay zero per-request allocation; tree-shaped request subgraphs (`Plan B`) pass instances in JS registers without a slot array; shared DAGs/disposers (`Plan C`) allocate a compact contiguous local array; only dynamic `CONTAINER` callers (`Plan D`) materialize a scoped view.
3. **Encapsulated modules with `global: true` escape hatch.** `graph-analyzer.ts` validates that non-exported private providers cannot be injected across module boundaries (`ModuleVisibilityError`), while `global: true` exports are visible everywhere.
4. **Fail loud at boot.** Cycles (`CircularDependencyError`), missing metadata (`MissingDependencyMetadataError`), async non-singleton factories (`InvalidProviderError`), and scope-bubbling violations (`strictScopes: 'error'`) fail deterministically before traffic is served.
5. **Safe lifecycle & teardown.** Topological `OnInit`, reverse-topological `OnShutdown` with bounded `timeout` (`TeardownTimeoutError`), and LIFO `OnRequestEnd` disposal preserve primary handler errors via `SuppressedError`.

---

## Module structure

```text
src/
├── index.ts           # Public API barrel (exports only)
├── compiler.ts        # compile(): slot assignment, singleton init/shutdown, inspect(), route plans
├── container.ts       # Container registry, dynamic resolve(), child containers
├── decorators.ts      # @Service, @Repository, @Config, @Injectable, @inject, @Optional, delay()
├── errors.ts          # DIError hierarchy with actionable fix messages
├── graph-analyzer.ts  # Cycle detection, effective-scope bubbling, module visibility validation
├── lifecycle.ts       # OnInit, OnRequestEnd, OnShutdown duck-type guards & bounded runners
├── metadata.ts        # WeakMap + Symbol.metadata readers/writers (zero reflect-metadata)
├── route-planner.ts   # Per-route Plan A/B/C/D selection & compact local slot compiler
├── thunk-compiler.ts  # Boot-compiled constructor/factory thunks & delayed cycle proxies
├── token.ts           # createToken<T>(), isToken(), formatToken()
└── types.ts           # Public/internal contracts (Token, Provider, Scope, ContainerInspection, ...)
```

### Module responsibilities

| Module | Responsibility |
| --- | --- |
| `compiler.ts` | Compiles the registered graph into an immutable `CompiledContainer`, runs lifecycle, and exposes `inspect()`. |
| `container.ts` | Stores provider registrations, creates child containers, and handles dynamic `resolve()` / `resolveAsync()`. |
| `decorators.ts` | Dual Stage 3 + legacy class/parameter decorators writing to WeakMap/Symbol stores. |
| `errors.ts` | Typed DI error hierarchy (`CircularDependencyError`, `ModuleVisibilityError`, `TeardownTimeoutError`, etc.). |
| `graph-analyzer.ts` | Computes topological order, detects cycles, bubbles effective scopes, and enforces module `exports`/`global`. |
| `lifecycle.ts` | Implements topological `init()`, bounded `shutdown({ timeout })`, and LIFO `OnRequestEnd` teardown. |
| `metadata.ts` | Centralizes WeakMap and `Symbol.metadata` storage without `reflect-metadata`. |
| `route-planner.ts` | Analyzes each route's transitive dependencies and compiles the lowest-cost allocation plan (`none`/`tree`/`compact`/`full`). |
| `thunk-compiler.ts` | Generates flat indexed factory/class thunks and safe `delay()` proxies for circular references. |
| `token.ts` | Creates collision-free typed Symbol tokens (`createToken<T>`) and formats token labels for diagnostics. |
| `types.ts` | Defines `Provider`, `Scope`, `CompileOptions`, `CompiledContainer`, `ContainerInspection`, and lifecycle types. |
