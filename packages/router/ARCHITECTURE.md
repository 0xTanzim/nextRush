# @nextrush/router — Architecture

> Internal design of the segment trie, the static-route fast path, executor compilation, and the match hot path — how `@nextrush/router` resolves a request to a handler in time proportional to URL depth, not route count.

## At a glance

|  |  |
| --- | --- |
| **Package** | `@nextrush/router` |
| **Layer** | `router` (above `core`, below `runtime`) |
| **Depends on** | `@nextrush/types` (types only, erased at build) — no third-party runtime deps |
| **Depended on by** | `@nextrush/runtime`, `@nextrush/class`, adapters, the `nextrush` meta package |
| **Public entry** | `src/index.ts` (barrel — exports only) |
| **Internal modules** | 15 files · 2,086 LOC · largest `router.ts` 298 / `registration.ts` 291 (cap 300) |
| **On the request hot path?** | **Yes** — `match()` runs on every request |
| **Runtime coupling** | None — Web-standard JavaScript only; no `node:*` API |
| **State model** | App-scoped: mutated at registration, read-only during dispatch |

## Responsibilities

**This package owns:**

- ✓ Route **registration** — inserting `method + path + handler` into the trie or the static map
- ✓ Route **matching** — resolving `METHOD path` to a handler and captured params
- ✓ **Parameter and wildcard extraction** — decoding `:param` / `*` into `ctx.params`
- ✓ **Grouping and composition** — prefixes, group middleware, sub-router mounting
- ✓ **Redirects** and **`allowedMethods()`** (`405`/`Allow`) handling
- ✓ The **introspection registry** (`getRoutes()`) that renderers read off the hot path

**This package does NOT own:**

- ✗ The HTTP server or socket handling → `@nextrush/adapter-*`
- ✗ The middleware **execution engine** (`compose`) and `Context` creation → `@nextrush/core`
- ✗ Request body parsing → `@nextrush/body-parser`
- ✗ Validation of parameter *values* → the application handler

## Non-goals

The router intentionally does not:

- Parse request bodies, negotiate content, or manage sessions
- Authenticate or authorize requests
- Run the HTTP server or own the connection lifecycle
- Validate the *values* it extracts — it captures params; the handler validates them

## Constraints

Must remain:

- **Runtime-independent** — no `node:*` / `process` / runtime globals; Web-standard JavaScript only
- **Zero third-party dependency** — types-only dependency on `@nextrush/types`
- **ESM-only** — no CommonJS build
- **Public API sealed** — the exported surface is semver-guarded (ADR-0005)
- **Every module ≤300 LOC** — a structural forcing function (project-rules §1)

## Position in the package hierarchy

```mermaid
flowchart TB
    types --> errors --> core --> router --> runtime --> di --> class
    class --> adapters["adapter-*"] --> middleware["middleware / extensions"]
    router:::here
    classDef here fill:#2563eb,color:#fff,stroke:#1e40af;
```

> [!IMPORTANT]
> Imports flow **downward only**. `@nextrush/router` imports from `@nextrush/types` and MUST NOT be
> imported by `types`/`errors`/`core` (project-rules §1). `@nextrush/core` is an *optional* peer —
> the `Router` runs standalone; core is needed only for `app.route()` mounting.

**Dependency rules:**
- **Allowed:** `router → types`
- **Forbidden:** `router → core / runtime / adapters / middleware` (any higher or sibling layer)

---

## Overview

The router answers one question on every request — *which handler serves `METHOD path`?* — and it must answer it fast no matter how large the route table grows. The single organizing idea is a **segment trie**: a tree keyed by whole path segments (`users`, `:id`, `*`), so registering and matching both walk the tree one level per URL segment. Match cost is therefore O(k) in the number of segments `k`, completely independent of the number of registered routes.

Two design choices turn that idea into something production-grade. First, purely **static routes bypass the trie**: they're stored in a method-nested hash map for an O(1) lookup, because most routes in a real app have no parameters and shouldn't pay for tree traversal. Second, route execution **shares the unified stage executor** (`@nextrush/types/executor`) with compiled application dispatch: standalone dispatch slots are compiled once into a version-stamped snapshot and rebuilt only when the router mutates, so the hot path allocates no per-request closures and registration itself compiles nothing.

The public `Router` class is a deliberately thin facade. It holds the trie root, the static map, and options, and delegates registration, matching, dispatch, composition, and grouping to focused sibling modules — which is what keeps every file under the 300-line ceiling.

### Design principles

1. **Match cost tracks URL depth, not route count.** Enforced by the segment trie (`segment-trie.ts`) plus the O(1) static map — and guarded by `__tests__/match-hotpath-guard.test.ts` and `match-single-alloc.test.ts`.
2. **The hot path allocates nothing it doesn't have to.** Dispatch slots are pre-compiled into the version-stamped snapshot (`compileStageExecutor`); the static map is method-nested so no `` `${method} ${path}` `` key string is built per request (HP-9); a resolved promise is cached (`RESOLVED_PROMISE`).
3. **Introspection never touches dispatch.** Route metadata lives in a separate `routeDefinitions` registry read only by `getRoutes()` — never during `match()`. The merged metadata is *additionally* retained on the trie's `HandlerEntry` (registration-time state, write-only at registration) so `copyRoutes()` can re-emit it when the route is mounted into a parent router — dispatch still never reads it.
4. **The facade stays thin; modules stay small.** `Router` delegates to `registration`/`matching`/`dispatch`/`composition`/`group-router`; the 300-LOC cap is a structural forcing function.
5. **Untrusted input is handled defensively.** Parameter decoding and normalization are ReDoS- and prototype-pollution-aware (`matching.ts`, proven by `__tests__/match-safety.test.ts`).

---

## Module structure

```text
src/
├── index.ts             # Public API barrel (exports only)
├── router.ts            # Router facade class + createRouter; re-exports endpoint
├── registration.ts      # addRoute, path normalization, redirect registration, .all() consolidation
├── canonicalize.ts      # canonicalizePath — the single request-path normalization owner (folded path + case-preserved value path)
├── matching.ts          # Match hot path: fold/collapse, indexed node walk, param decode (ReDoS/pollution-safe)
├── segment-trie.ts      # TrieNode/NodeType/HandlerEntry/StaticRouteMap, createNode, parseSegments
├── walk-pool.ts         # Reused WalkFrame cursor + the pooled variant of the trie walk
├── match-route.ts       # resolveMatch — orchestrates static-map probe → trie walk
├── group-router.ts      # GroupRouter facade, runRouteGroup, prefix composition
├── find-node.ts         # findNode / findAllowedMethods trie descent
├── dispatch.ts          # createCompiledRoutesMiddleware (standalone dispatch over CompiledMatcher + types executor), createAllowedMethodsMiddleware
├── composition.ts       # copyRoutes — sub-router mounting
├── redirect.ts          # compileRedirectTarget, createRedirectHandler, RedirectStatus
├── route-metadata.ts    # endpoint() inline metadata + RouteDefinition
├── state.ts             # createRouterState, resolveRouterOptions (shared registration/match state, incl. mutation version)
└── constants.ts         # shared constants
```

### Module responsibilities

| Module | Responsibility (the one thing it owns) |
| ------ | -------------------------------------- |
| `router.ts` | The public chainable facade; holds root trie, static map, options; delegates everything else. |
| `registration.ts` | Insert a route: normalize the path, build trie nodes, populate the static map, bump the mutation version. |
| `canonicalize.ts` | The single owner of request-path normalization: reject dot segments, decide case-foldability once, and return both the folded path and the case-preserved value path. Every consumer that asks "what path is this request" calls it. |
| `matching.ts` | The read hot path: walk the segment trie, fold each segment for its child lookup, bind and safely decode params. |
| `segment-trie.ts` | The data structures (`TrieNode`, `HandlerEntry`, `StaticRouteMap`), node creation, and segment parsing. |
| `walk-pool.ts` | The reused `WalkFrame` cursor plus the pooled walk variant, so dispatch allocates no per-request stack. |
| `match-route.ts` | Orchestrate a match: try the static map, else walk the trie; assemble the `RouteMatch`. |
| `dispatch.ts` | Standalone `routes()` middleware: resolve through `CompiledMatcher`, execute pre-compiled slots from `@nextrush/types/executor`, forward misses/`405` handling for `allowedMethods()`. |
| `group-router.ts` | Prefix + middleware grouping, delegating registration back to the parent `Router`. |
| `composition.ts` | Copy one router's routes onto another under a prefix (`mount`/`use`), re-emitting each route's metadata so copies are introspection-lossless. |

## Component relationships

```mermaid
graph TD
    Router[Router facade] --> Registration[registration]
    Router --> Matching[matching / match-route]
    Router --> Dispatch[dispatch]
    Router --> Group[group-router]
    Router --> Composition[composition]
    Registration --> Trie[segment-trie]
    Matching --> Trie
    Registration --> Registry[route-metadata registry]
    Dispatch --> StageExec[compileStageExecutor<br/>@nextrush/types/executor]
```

---

## Request / execution lifecycle

The path a request takes from the app's middleware chain to a resolved handler:

```mermaid
sequenceDiagram
    participant App as core middleware chain
    participant MW as routes() middleware
    participant R as Router.match
    participant RM as resolveMatch
    participant SM as staticRoutes map
    participant Trie as segment trie
    App->>MW: ctx (method, path)
    MW->>MW: canonicalizePath(path) — folded path + case-preserved value path
    MW->>R: match(method, canonical)
    R->>RM: resolveMatch(state, hasParamRoutes, method, canonical)
    alt static-only or static hit
        RM->>SM: inner = map.get(method); inner.get(foldedPath)
        SM-->>RM: HandlerEntry | undefined  (O(1))
    else has params / no static hit
        RM->>Trie: descend the case-preserved path, folding each segment for the lookup
        Trie-->>RM: node + captured params  (O(k), original case)
    end
    RM-->>R: RouteMatch { handler, params, middleware } | null
    R-->>MW: RouteMatch | null
    alt matched
        MW->>MW: run pre-compiled executor (middleware → handler)
    else null
        MW->>App: ctx.status = 404; next()
    end
```

The ordering a reader would otherwise get wrong: the **static map is tried first** whenever it can be (`hasParamRoutes === false`, or the exact path is a known static route), because it's O(1) and covers the majority case. The trie walk is the fallback for parameterized and wildcard routes. Dispatch canonicalizes the target **once** and forwards both strings, so the matcher re-derives neither — the folded path it probes with and the case-preserved path it binds from are guaranteed to describe the same request. On a miss, `routes()` sets `404` and calls `next()` rather than responding — so downstream middleware like `allowedMethods()` can still turn a known-path/unknown-method into a `405`.

### Lifecycle states

```mermaid
stateDiagram-v2
    [*] --> Registering: createRouter()
    Registering --> Registering: get/post/group/mount
    Registering --> Sealed: routes() seals router middleware into executors
    Sealed --> Serving: match() per request (read-only)
    Serving --> Registering: reset()
    Sealed --> [*]
```

> [!NOTE]
> `match()` returns a plain `RouteMatch | null`; it never sends a response. Response behavior lives
> in the `dispatch.ts` middleware, which keeps the matcher pure and unit-testable in isolation.

## State ownership

| Owner | State it owns | Scope |
| ----- | ------------- | ----- |
| `Router` | trie root, method-nested static map, `routeDefinitions`, options, `_frozen` flag, version-stamped compiled snapshot (`state.version`, `compiledRoutesCache`, `matchExecutorCache`) | app — mutated at registration, read-only during dispatch |
| `resolveMatch` / `matching` | the captured-params object | per request — a fresh object per match |
| `Context` (owned by `core`) | request/response, `ctx.params` (populated from the match) | per request |

There is no shared mutable per-request state inside the router: matching only reads app-scoped structures and writes into a fresh params object it hands back.

---

## Core components

### Request paths — one canonicalization, two strings

`canonicalizePath()` is the only place request-path normalization is defined, and one pass over a
request target produces both strings a match needs:

- **`path`** — folded (unless `caseSensitive`), `query`-stripped, slash-collapsed, and
  trailing-slash-normalized per `strict`. Matching, mount-prefix tests, and `ctx.path` use this
  one: two requests that differ only in case are the same route.
- **`valuePath`** — the same segment and separator structure with the request's own casing
  preserved. Parameter and wildcard **values** are bound from this one, because a value is data
  the handler acts on — folding it would silently change what the application receives.

```mermaid
flowchart LR
    T["raw request target<br/>/Users/ABC123?page=2"] --> C["canonicalizePath()"]
    C -->|"contains a . or .. segment"| R["rejected — 400, never matched"]
    C --> P["path — folded<br/>/users/abc123"]
    C --> V["valuePath — case preserved<br/>/Users/ABC123"]
    P --> M["static-map probe<br/>+ trie child lookup<br/>+ mount-prefix tests + ctx.path"]
    V --> B["param / wildcard binding<br/>ctx.params = { id: 'ABC123' }"]
```

Two properties make this affordable rather than a second normalization pass:

- **One fold decision, at most two structural passes.** A `caseSensitive` router, or a path that
  is provably lowercase ASCII, means folding is a no-op — the two strings are then the *same*
  string, so the common all-lowercase request allocates nothing extra. Only a path a fold would
  actually change pays for the second pass.
- **The walk folds per segment, not per path.** `matchNodeIndexed` slices every segment out of
  `valuePath` and folds only the copy it hands to the child map (`foldSegment`). Value and
  position therefore come from the same string, so a fold that changes a character's *length*
  cannot shift a later binding into the wrong slice — the silent failure mode that indexing the
  folded path while slicing the original would produce. Folding per segment is also exactly what
  `parseSegments` does at registration, so the key built at request time is byte-identical to the
  key it is looked up against.

### Registration — building the trie and the fast path

```mermaid
flowchart TB
    A["router.get(path, ...entries)"] --> B["addRoute(method, path, entries)"]
    B --> C{"typeof path === 'string'?"}
    C -->|no| E["throw TypeError"]
    C -->|yes| D["normalizeRegistrationPath(path, prefix, strict)"]
    D --> F["parseSegments(path, caseSensitive)"]
    F --> G{"any :param or * ?"}
    G -->|no| H["insert into staticRoutes<br/>(method-nested map)"]
    G -->|yes| I["walk/create TrieNodes<br/>set hasParamRoutes = true"]
    H --> J["store HandlerEntry<br/>bump RouterState.version"]
    I --> J
    J --> K["record RouteDefinition (introspection)"]
```

Registration stores a plain `HandlerEntry` (handler + route middleware) and bumps the monotonic `RouterState.version`; it compiles **no** executor closure. Duplicate `method + path` registration throws immediately rather than silently overwriting.

### Standalone dispatch snapshot — the zero-per-request-allocation path

Standalone `routes()` dispatch lazily builds a version-stamped snapshot on first use (and rebuilds it whenever `version` changes): compiled routes become dense dispatch slots whose executors come from the shared `compileStageExecutor` in `@nextrush/types/executor` — the same executor compiled application dispatch uses. A snapshot hit costs one integer comparison. For the common **zero-middleware** route the executor is a direct handler call with no extra async frame, wrapping the return so a thenable is still awaited and a synchronous throw becomes a rejection (the "never throw synchronously" contract); with middleware it runs the guarded pipeline where `ctx.next()` and the `(ctx, next)` argument advance the same chain and calling `next()` twice rejects. `Router.match()` compiles its per-route executor lazily through the same executor, cached against the state version (derived HEAD shares the GET executor).

---

## Data structures

```ts
// The trie node — branches on WHOLE segments, not characters (that choice is what
// makes it a segment trie, not a radix tree).
interface TrieNode {
  segment: string;
  type: NodeType;                          // STATIC | PARAM | WILDCARD (const enum → inlined, no runtime object)
  children: Map<string, TrieNode>;         // static children keyed by the whole segment ("users")
  paramName?: string;                      // set on PARAM nodes; original case preserved
  handlers: Map<HttpMethod, HandlerEntry>; // per-method handler at this node
  wildcardChild?: TrieNode;
  paramChild?: TrieNode;
}

// Static-route fast path (HP-9): OUTER map picks the method, INNER map probes the
// normalized path — so no `${method} ${path}` key string is allocated per request.
type StaticRouteMap = Map<HttpMethod, Map<string, HandlerEntry>>;

// The handler bundle — plain registration data; executors are compiled
// lazily into the version-stamped dispatch snapshot / match cache.
interface HandlerEntry {
  handler: RouteHandler;
  middleware: Middleware[];
  autoHeadSource?: HandlerEntry; // derived HEAD points back at its GET entry
}
```

The shape choices are deliberate: `children` is a `Map` keyed by the segment string (not a first-character index) because segments are the unit of branching; the static map is **method-nested** specifically to avoid building a composite key string on every request; and `NodeType` is a `const enum` so it inlines to integer literals with no runtime object.

---

## Performance characteristics

| Path | Complexity | Allocations | Notes |
| ---- | ---------- | ----------- | ----- |
| Static route match | O(1) | none per request | Method-nested map probe; no key string built |
| Dynamic (param/wildcard) match | O(k), k = segments | params object only | Trie descent, one level per segment |
| Registration | O(k) per route | node creation (one-time) | No executor compiled here; snapshot rebuilt lazily on version change |
| Dispatch (matched) | — | none beyond the handler's own | Pre-compiled slot executor invoked directly |

**Memory model:**
- **Shared (one copy, app-scoped):** the trie, the static map, `routeDefinitions`, the version-stamped compiled dispatch snapshot.
- **Per request:** the captured-params object and whatever the handler itself allocates — nothing else.

The load-bearing property: **route count does not appear in match complexity.** A static-only router skips the trie entirely; a parameterized route costs the depth of its URL.

> [!NOTE]
> Point throughput numbers are intentionally omitted — the repo's published benchmarks are being
> re-measured on a hardened harness. Run [`apps/benchmark`](https://github.com/0xTanzim/nextRush/tree/main/apps/benchmark)
> for figures on your own hardware. Allocation behavior is regression-tested by
> `__tests__/match-single-alloc.test.ts`.

## Concurrency & edge behaviour

- **Shared, immutable after startup:** the trie, static map, and `routeDefinitions`. Registration mutates them; request-time `match()` only *reads* them — safe for concurrent requests without locks.
- **Per-request, never shared:** each match captures params into a fresh object; there is no shared mutable per-request state.
- **Untrusted input:** `matching.ts` decodes parameters and normalizes paths without ReDoS-prone patterns, verified by `__tests__/match-safety.test.ts`.

> [!WARNING]
> Do not mutate the route table after the router is serving (after `seal()` sets `_frozen`, or
> after the first request has been handled). `routes()` captures a version-stamped compiled
> snapshot that is rebuilt whenever a mutation funnel bumps `state.version`; mutating before
> `seal()` is supported and invalidates the snapshot, but registering new routes on a live router
> is not a supported concurrency pattern. Use `reset()` (which clears the trie, static map,
> middleware, introspection registry, caches, and `_frozen`) for test isolation or hot-reload
> re-registration.

## Trust boundaries

```text
adapter (untrusted method + path)
   │
   ▼
matching.ts ── normalize + decode (ReDoS- / pollution-safe)   ← the boundary the router enforces
   │
   ▼
ctx.params (values still untrusted) ── handler validates      ← the boundary the router relies on
   │
   ▼
business logic
```

The router treats the incoming `method` and `path` as untrusted and decodes them defensively, but it deliberately does **not** validate parameter *values* — that is the handler's responsibility. Wildcard captures hand the handler an attacker-controlled remainder; serving files from one must go through `@nextrush/static`, which guards against path traversal.

## Extension points

**Supported extension points:**

- **Sub-router composition** (`composition.ts`, `mount`/`use`) — routers are meant to be built independently and mounted, carrying their own router-level middleware onto copied routes. Copies are metadata-lossless: each copied route re-enters registration with its merged metadata re-emitted as a pure marker entry, so mounted routes document identically to directly registered ones.
- **Route metadata** (`endpoint()` / `getRoutes()`) — the introspection registry is the sanctioned seam for renderers like `@nextrush/openapi` and SDK/RPC generators.
- **A pluggable router contract** — [RFC-015](https://github.com/0xTanzim/nextRush/blob/main/docs/RFC/runtime-adapters/015-router-radix.md) defines the shared `Router` contract a future opt-in `@nextrush/router-radix` would implement, with a conformance parity harness.

**Forbidden (sealed):**

- The **match hot path** (`matching.ts` / `match-route.ts`) — tuned for allocation behavior; not an extension surface.
- The **trie node shape** and **static-map layout** — internal, may change without notice.

---

## Architectural invariants

These are part of the router's architecture. They do not change without an RFC:

- **`match()` is pure** — it returns `RouteMatch | null` and never sends a response.
- **Executors compile lazily into a version-stamped snapshot** — registration compiles nothing; dispatch allocates no middleware-chain closures on the hot path.
- **Introspection never touches dispatch** — `routeDefinitions` is read only by `getRoutes()`, never during `match()`.
- **The static map is method-nested** — no `` `${method} ${path}` `` composite key is built per request.
- **Duplicate `method + path` throws at registration** — no silent last-wins shadowing.
- **Mutations invalidate the dispatch snapshot** — every registration funnel bumps `RouterState.version`; `seal()` freezes the router, `reset()` drops all cached dispatch state.
- **The trie branches on whole segments, not characters** — this is what makes it a segment trie, not a radix tree.
- **Matching decisions use the folded path; bound values use the case-preserved one** — both come from one `canonicalizePath()` pass, so a value can never describe a different request than the route it matched, and a consumer that wants a folded identifier folds it itself.
- **The package imports no runtime API** — Web-standard JavaScript only, so every adapter behaves identically.

## Engineering decisions

| Decision | Chosen | Trade-off accepted | Reference |
| -------- | ------ | ------------------ | --------- |
| Match structure | Segment trie (branch on whole segments) | Slightly more memory than a char-compressed radix tree for huge static tables | [RFC-015](https://github.com/0xTanzim/nextRush/blob/main/docs/RFC/runtime-adapters/015-router-radix.md) |
| Static routes | Separate O(1) method-nested map | A second structure to keep in sync with the trie | HP-9 (source) |
| Request-path normalization | One owner returning both a folded path and a case-preserved value path | A second string to carry (and one extra structural pass) whenever a fold actually applies | [RFC-029](https://github.com/0xTanzim/nextRush/blob/main/docs/RFC/request-data/029-canonical-request-path.md) |
| Executor | Shared `compileStageExecutor` compiled into a version-stamped snapshot | First request after a mutation pays the rebuild | `dispatch.ts`, `@nextrush/types/executor` |
| `Router` class | Thin facade delegating to modules | More files to navigate | project-rules §1 |
| Introspection | Separate `routeDefinitions` registry | Metadata stored twice (trie + registry) | `router.ts` |

## Rejected alternatives

### Character-level radix tree
Rejected as the default: prefix-compression on characters complicates param/wildcard handling for a payoff most apps never measure. The segment trie is O(k) in segments without that complexity. Kept as an *opt-in* future package behind a shared contract ([RFC-015](https://github.com/0xTanzim/nextRush/blob/main/docs/RFC/runtime-adapters/015-router-radix.md)).

### One trie for everything (no static map)
Rejected: most routes are static and shouldn't pay for a tree walk. A dedicated O(1) map for static routes is the common-case fast path.

### `compose()` per request
Rejected: rebuilding the middleware chain on every request allocates closures on the hot path. Compiling slots into the version-stamped snapshot removes that cost entirely.

---

## Testing strategy

- **Unit:** segment parsing, registration, path normalization, param decoding, redirects, allowed-methods.
- **Invariant / differential:** `oracle-differential-matrix.test.ts` asserts legacy match, the compiled matcher, and the core structural matcher agree with an independent reference oracle (`__tests__/reference-oracle.ts`) across the option matrix (caseSensitive/strict/decode, strict trailing slash, dot-segment and `%5c` rejection, param-name validation, HEAD/ALL, mounts); `find-node-differential.test.ts` pins deep-path and findAllowed fidelity.
- **Safety & allocation:** `match-safety.test.ts` (ReDoS / prototype-pollution / decode edge cases) and `match-single-alloc.test.ts` (hot-path allocation regressions guarding the invariants above).
- **Public surface:** `public-surface.test.ts` locks the sealed export set (ADR-0005).
- **Cross-adapter parity:** N/A directly — the router uses no runtime API; adapter parity is proven in `packages/adapters/conformance`.
- **Coverage:** ≥90% lines/functions (CI-enforced).

## Evolution strategy

- **Stable (semver-guarded):** the sealed public surface (`createRouter`, `Router` methods, `endpoint`, re-exported type contracts) — ADR-0005.
- **May change without notice:** internal module layout, the trie node shape, the static-map representation.
- **Changes only via RFC:** the match structure, the architectural invariants above, and any pluggable-router contract.

**Timeline:** `3.0` — hybrid segment trie + static-map matcher → `3.1` — `endpoint()` / `getRoutes()` introspection for OpenAPI → *future* — opt-in `@nextrush/router-radix` behind the RFC-015 contract.

## Contributor notes

Before changing this package, read: [RFC-015 (router-radix)](https://github.com/0xTanzim/nextRush/blob/main/docs/RFC/runtime-adapters/015-router-radix.md), [ADR-0005 (package tiers)](https://github.com/0xTanzim/nextRush/blob/main/docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md), the differential corpus + `match-safety` + `match-single-alloc` tests, and the [`apps/benchmark`](https://github.com/0xTanzim/nextRush/tree/main/apps/benchmark) suite. Anything touching `matching.ts` or `segment-trie.ts` must keep the allocation guards green.

## Architecture checklist

Before changing this package, confirm:

- [ ] Does this preserve the architectural invariants above?
- [ ] Does this increase coupling or cross a dependency rule (router → types only)?
- [ ] Does this affect the match hot path (allocations / complexity)? If so, do the guard tests still pass?
- [ ] Does this change the sealed public API (semver / ADR-0005)?
- [ ] Does it need an RFC (match structure, invariants, router contract)?

---

## References & see also

- **README (how to use it):** [`./README.md`](./README.md)
- **Governing RFC:** [`docs/RFC/runtime-adapters/015-router-radix.md`](https://github.com/0xTanzim/nextRush/blob/main/docs/RFC/runtime-adapters/015-router-radix.md)
- **ADR:** [`ADR-0005 — package tiers & sealed surface`](https://github.com/0xTanzim/nextRush/blob/main/docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md)
- **OpenSpec capability:** [`openspec/specs/router`](https://github.com/0xTanzim/nextRush/tree/main/openspec/specs/router)
- **Documentation site:** [nextRush docs](https://nextrush.dev/docs)
- **Benchmarks:** [`apps/benchmark`](https://github.com/0xTanzim/nextRush/tree/main/apps/benchmark)
