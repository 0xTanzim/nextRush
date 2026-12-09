# RFC: Request-Scoped Dependency Injection

**Status:** ✅ Accepted & Shipped — implemented on `@nextrush/di`'s zero-reflection Allocation Plan engine.
**Date:** 2026-07-08 (modernized 2026-12)
**Author:** NextRush Core Team
**Packages:** `@nextrush/types`, `@nextrush/di`, `@nextrush/class`, `@nextrush/cls`
**Framework impact:** Additive, non-breaking. A new `'request'` value on `Scope`. `singleton`/`transient` behavior is unchanged. Per-request overhead is incurred **only** when a request scope is actually in play for a given controller.

---

## 0. Relationship to prior DI work

This RFC builds on **RFC-NEXTRUSH-DI-CONTAINER-OWNERSHIP** (per-app container + opt-in `isolate`) and the eager service-graph walk. `@nextrush/di` is 100% in-house with zero runtime dependencies (zero `tsyringe`, zero `reflect-metadata`). Request-scoped DI compiles the reachable graph at boot into Allocation Plans (`none`, `tree`, `compact`, `full`), avoiding per-request child-container overhead for singleton paths and eliminating `tsyringe` entirely. For ambient request context without parameter bubbling, `@nextrush/cls` (and the peer-guarded `nextrush/cls` subpath) provides zero-bubbling `AsyncLocalStorage` request context.

---

## 1. Problem

Services have two lifecycles today: `singleton` (one shared instance) and `transient` (a fresh instance on every resolve). Neither models **one instance per HTTP request** — the natural scope for request-correlated state such as a per-request identity, a unit-of-work / DB transaction, a correlation ID, or an audit accumulator.

- `singleton` caches one instance for the process lifetime — request state would leak across requests.
- `transient` is fresh on *every resolve* — two collaborators in the same request that both depend on the service get **different** instances, so they cannot share request state.

The missing lifecycle is: **fresh per request, shared within a request.**

## 2. Goals / Non-goals

**Goals**
- Add `'request'` to `Scope`. A `@Service({ scope: 'request' })` yields a different instance across requests, and the *same* instance for all collaborators within one request.
- **Scope bubbling**: a singleton (or transient) that transitively depends on a request-scoped service must itself become request-scoped, otherwise a singleton controller would cache one request's instances forever.
- **Zero added per-request cost** when request scope is not used: purely-singleton controllers keep the existing lazy-memoized singleton fast path.

**Non-goals**
- Injecting the request `Context` into a service constructor. Services access the request via a method parameter decorator (`@Ctx`) on the controller, then pass what they need. Constructor-injected request context is future work.
- Changing `singleton`/`transient` semantics or the functional (`nextrush`) DI-free entry.

## 3. Design

### 3.1 The `'request'` scope via compiled Allocation Plans

`@nextrush/di` compiles the dependency graph at boot into four Allocation Plans based on effective scope and topology:

- **`none` (Plan A):** Singleton-only graphs; zero per-request allocation.
- **`tree` (Plan B):** Register-only request tree for request-scoped graphs without container-view requirements.
- **`compact` (Plan C):** Contiguous local slots for fast, low-overhead per-request resolution.
- **`full` (Plan D):** Scoped `CONTAINER` view when full container semantics are required per request.

`@Service({ scope: 'request' })` records `di:scope='request'` metadata without registering a singleton. Actual graph compilation and registration are performed at boot by `@nextrush/class`, which computes the *effective* scope.

### 3.2 Scope bubbling (effective scope)

At registration time `@nextrush/class` walks each controller's dependency graph and computes an **effective scope** for every reachable class:

> A node's effective scope is `'request'` if its declared `di:scope` is `'request'` **or** any of its transitive dependency classes is effectively `'request'`. Otherwise it is the node's declared scope.

Each node is then compiled into the appropriate Allocation Plan: request-effective nodes instantiate once per request and are shared across all collaborators within that request; others keep their declared `singleton`/`transient` lifecycle. Bubbling is mandatory — without it a singleton controller depending on a request-scoped service would resolve and cache one request's instance permanently.

### 3.3 Per-request resolution (boot-time decision)

The route handler decides **once, at boot time**, whether its controller is effectively request-scoped:

- **Yes** → on *each* request, resolve the controller using the compiled request Allocation Plan (`tree`, `compact`, or `full`). Request-scoped dependencies are fresh per request and shared within it; singletons remain shared across requests. The controller instance is **not** memoized.
- **No** → keep the Plan A (`none`) lazy-memoized singleton path. Zero per-request allocation or overhead.

Guards, interceptors, and filters continue to resolve from the app container (unchanged).

### 3.4 Isolated vs shared container wiring

Under per-app container isolation (`isolate: true`), the fresh container has no prior registration, so request-effective nodes are registered cleanly. In shared-container mode, the class runtime registers the effective scope on the app container so the request lifecycle takes precedence.

## 4. Public API

```typescript
@Service({ scope: 'request' })
class RequestContextHolder {
  readonly id = crypto.randomUUID();
}
```

`Scope` is now `'singleton' | 'transient' | 'request'`. No other surface changes.

## 5. Alternatives considered

- **Per-resolution-tree scoping** — one instance per *resolution tree*, not per request; a second resolve in the same request (e.g. a guard resolving the controller, then the handler resolving it) would get a different instance. Rejected.
- **External `tsyringe` child containers** — `tsyringe` + `reflect-metadata` added runtime dependency overhead, required `emitDecoratorMetadata`, and allocated a full child container per request even for simple graphs. Replaced by `@nextrush/di`'s zero-dependency Allocation Plans (`none`, `tree`, `compact`, `full`).
- **Manual per-request `Map` everywhere** — bypasses compiled slot/tree plans and dependency wiring. Rejected in favor of Allocation Plans (with `@nextrush/cls` `AsyncLocalStorage` available for ambient request context).

## 6. Test plan

1. `@Service({ scope: 'request' })` → different instance across two requests, same instance within one request.
2. A singleton service is shared across requests.
3. Scope bubbling: a singleton-declared controller depending on a request-scoped service gets a fresh controller **and** service per request.
4. A purely-singleton controller creates no per-request child (memoize path holds — resolve-once).
5. `transient` remains fresh per resolve.
6. DI-level: compiled Allocation Plans (`none`, `tree`, `compact`, `full`) and scoped views provide isolated per-request instances.

## 7. Rollout

`@nextrush/types` minor, `@nextrush/di` minor, `@nextrush/class` minor. Non-breaking; existing suites stay green.
