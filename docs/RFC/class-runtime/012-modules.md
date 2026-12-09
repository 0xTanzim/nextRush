# RFC: Module System

**Status:** ✅ Accepted & Shipped — modernized for `@nextrush/class` with enforced module visibility (`ModuleVisibilityError`), `ModuleCollisionError`, `DynamicModule`, `@Module({ global: true })`, `registerModuleAsync()`, `@SetMetadata`/`createMetadataDecorator`, and `inspect()` / `nextrush inspect`.
**Date:** 2026-07-08 (modernized 2026-12)
**Author:** NextRush Core Team
**Packages:** `@nextrush/class`, `@nextrush/di`
**Framework impact:** Additive, non-breaking. A new `@Module` decorator and a new `registerModule` registrar. `registerControllers` is unchanged; every existing caller keeps working.

---

## 0. Relationship to prior class-based work

This RFC builds on the controller registrar shipped across the class-based waves:
**RFC-NEXTRUSH-DI-CONTAINER-OWNERSHIP** (per-app container + opt-in `isolate`),
**RFC-NEXTRUSH-LIFECYCLE-HOOKS** (`OnInit`/`OnShutdown`), and
**RFC-NEXTRUSH-REQUEST-SCOPE** (scope bubbling). A module does not reimplement any
of that machinery — it **composes** controllers and providers and hands the
flattened set to the *existing* `registerControllers` pipeline. Route building,
eager DI validation, guard validation, lifecycle-hook bridging, and
isolate/request-scope support are reused verbatim, not duplicated.

---

## 1. Problem

The class-based API registers controllers either by filesystem auto-discovery
(`root`) or by an explicit `controllers: [...]` array. Neither expresses **the
feature boundary** — the natural unit an application grows in. A "users" feature
is a controller *plus* the services it needs *plus* the sub-features it composes.
Today those are wired in three disconnected places: services register themselves
at import time (`@Service`), controllers are listed flat, and there is no single
artifact that says "this is the users feature and here is everything it owns."

Frameworks that scale (Angular, NestJS) solve this with a **module**: one
declaration that groups the feature's controllers, its providers, and the other
modules it depends on, exposed through a single registration entry point.

## 2. Goals / Non-goals

**Goals**

- A `@Module({ imports, controllers, providers, exports })` class decorator that
  records the feature's composition as metadata.
- A `registerModule(app, RootModule, options?)` registrar that recursively walks
  `imports`, registers every module's `providers` into the DI container, and
  registers **all** controllers across the whole module graph through the
  existing `registerControllers` pipeline.
- Deterministic, safe graph traversal: duplicate/diamond imports are registered
  once, and an import cycle is guarded (no infinite loop).
- Provider ergonomics: flat `ModuleProviderInput` (`{ provide, useValue | useClass | useFactory, inject?, scope?, multi? }`) as well as bare classes.
- Enforced module visibility (`ModuleVisibilityError`), collision detection (`ModuleCollisionError`), global modules (`@Module({ global: true })`), dynamic modules (`DynamicModule` via `forRoot`/`forRootAsync`/`forFeature`), and async registration (`registerModuleAsync()`).
- Custom metadata & introspection: `@SetMetadata`, `createMetadataDecorator`, `guardCtx.getMetadata()`, `reg.inspect()`, `compiled.inspect()`, and `nextrush inspect`.
- `registerModule` honors the same options as `registerControllers` where
  sensible: `prefix`, `middleware`, `container`, `isolate`, `validate`, `debug`.

**Non-goals (initial wave; since shipped in `@nextrush/class`)**

- Changing `registerControllers` behavior or the functional (`nextrush`) entry.

## 3. Design

### 3.1 `@Module` metadata

`@Module(options)` stores a normalized `ModuleMetadata` record on the class
(`imports`, `controllers`, `providers`, `exports`, `global`, each defaulted appropriately) without requiring `reflect-metadata`. Two readers back it: `isModule(cls)` and `getModuleMetadata(cls)`.

```typescript
@Module({
  imports: [BillingModule],
  controllers: [UserController],
  providers: [UserService, { provide: 'CONFIG', useValue: cfg }],
  exports: [UserService],
})
class UserModule {}
```

`ModuleProviderInput` supports bare classes as well as provider configs:

```typescript
type ModuleProviderInput = Constructor | ModuleProviderConfig;

interface ModuleProviderConfig {
  provide: Token;
  useClass?: Constructor;
  useValue?: unknown;
  useFactory?: (...args: unknown[]) => unknown;
  inject?: Token[];   // deps for useFactory
  scope?: Scope;      // singleton (default) | transient | request
  multi?: boolean;
}
```

### 3.2 Module-graph collection

`collectModuleGraph(root)` performs a depth-first, **post-order** walk over
`imports`:

- **Post-order** → an imported (feature) module's providers/controllers are
  collected before the importer's, so a root module that imports a feature module
  registers the feature first.
- **Dedupe** via a `seen` set → a module imported through two paths (diamond) or
  listed twice is collected exactly once.
- **Cycle guard** via a `visiting` set → a back-edge to an in-progress module is
  skipped, so a cycle (`A imports B imports A`) terminates instead of recursing
  forever.
- A non-`@Module` class in `imports` (or as the root) throws `NotAModuleError`.

### 3.3 Provider registration

For each module in graph order, every provider is registered into the container:

- **Bare class** → registered as `{ useClass }` with its declared `@Service`
  scope (`getServiceScope`), or `singleton` if undecorated, and only if not
  already registered (its `@Service` decorator may have registered it at import
  time already).
- **Provider config** → `container.register(provide, provider, { scope })` with
  the matching provider kind (`useValue` / `useFactory` + `inject` / `useClass`).
  Value providers ignore scope; class/factory providers default to `singleton`.

### 3.4 Delegation to the existing pipeline

`registerModule` selects the container **once** (an explicit `options.container`
wins; otherwise `isolate` gets a fresh `createContainer()`; otherwise
`app.container` → the global container), registers all providers into it, then
calls `registerControllers(app, { ...options, container, controllers })` with the
flattened, deduped controller list. Passing the container explicitly means it
wins inside `registerControllers` even under `isolate: true`, so providers and the
controller graph share one container. Everything downstream — route building,
`validate`, guard validation, `OnInit`/`OnShutdown` bridging, request-scope
bubbling — is the existing code path, unchanged.

## 4. Execution flow

```
registerModule(app, RootModule, options)
  → select container (explicit | isolate | app | global)
  → collectModuleGraph(RootModule)          // post-order, deduped, cycle-guarded
  → for each module: register its providers into the container
  → collectModuleControllers(modules)       // flattened, deduped
  → registerControllers(app, { ...options, container, controllers })
       → bindRequestScopes → registry.registerAll → registerRoutes
       → validate → registerLifecycleExtension
```

## 5. Shipped encapsulation, dynamic modules, and introspection

`@nextrush/di` is 100% in-house with zero runtime dependencies (zero `tsyringe`, zero `reflect-metadata`), compiling graphs at boot into Allocation Plans (`none`, `tree`, `compact`, `full`). Building on that foundation, `@nextrush/class` ships full module encapsulation and ergonomics:

- **Enforced module visibility (`ModuleVisibilityError`):** A module's providers are private unless listed in `exports` (or provided by a `@Module({ global: true })` module). Cross-module access to unexported providers fails fast with `ModuleVisibilityError`.
- **Collision detection (`ModuleCollisionError`):** Conflicting provider registrations across modules are caught deterministically at boot.
- **Dynamic & async modules:** `DynamicModule` (`forRoot` / `forRootAsync` / `forFeature`) and `registerModuleAsync()` support async factory configuration and reusable feature modules.
- **Metadata & introspection:** `@SetMetadata`, `createMetadataDecorator`, and `guardCtx.getMetadata()` enable declarative guard/route metadata, while `reg.inspect()`, `compiled.inspect()`, and `nextrush inspect` expose the resolved module and DI graph.

## 6. Alternatives considered

- **Enforce encapsulation now via child containers.** Rejected for this wave: the
  per-module-container + export-resolution machinery is large and risks
  regressing the shared-container fast path that every existing caller depends on.
  Shipping composition first delivers the majority of the value with zero risk to
  the current pipeline.
- **A second parallel registrar that duplicates route building.** Rejected:
  violates the "reuse, do not duplicate" rule. Flattening to the existing
  `registerControllers` keeps one code path for routes/validation/lifecycle.

## 7. Backward compatibility

Fully additive. No existing type, function, or behavior changes. `@Module`,
`registerModule`, and the module types are net-new exports; `registerControllers`
and the functional entry are untouched.
