# @nextrush/types — Architecture

> Internal design of NextRush's pure compile-time contract package: how shared TypeScript shapes are organized across modules, why the package emits zero runtime JavaScript, and why it sits at the bottom of the dependency graph with zero dependencies.

## At a glance

|  |  |
| --- | --- |
| **Package** | `@nextrush/types` |
| **Layer** | `types` — root of the package graph |
| **Depends on** | none — zero dependencies |
| **Depended on by** | Every `@nextrush/*` package |
| **Public entry** | `src/index.ts` (type-only barrel — zero runtime exports) |
| **On the request hot path?** | **No** — erased completely at compile time (`Object.keys(typesApi)` is `[]`) |
| **Runtime coupling** | None — no `node:*`, no runtime globals; stream shapes are structural |
| **State model** | Stateless — compile-time declarations only |

## Responsibilities

**This package owns:**

- The **`Context` contract** and **`Middleware` / `Next` / `RouteHandler`** signatures
- **HTTP primitive types** (`HttpMethod`, `CommonHttpMethod`, `HttpStatusCode`, `ContentTypeValue`, header and body unions, `RawHttp`)
- **Cross-package interface contracts** (`Router`, `Container`, `Extension`, `Logger`, adapter conformance shapes, compiled IR shapes)
- **Standard Schema** (`StandardSchemaV1` and `StandardJSONSchemaV1` vendored contracts)
- **Nominal `unique symbol` declarations** (`declare const`) for the 6 symbols used as interface keys (`OUTGOING_RESPONSE`, `BODY_READER`, `DISPATCH_SETTLED_SYNC`, `ROUTE_METADATA`, `SECURITY_AUDIT`, `NEXTRUSH_ERROR_BRAND`)

**This package does NOT own:**

- Any **runtime value, constant table, or `Symbol.for(...)` allocation** — those live in their canonical owner packages (`@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/errors`, `@nextrush/core`, `@nextrush/runtime`, `@nextrush/stream`, `@nextrush/class`, `@nextrush/otel`, `@nextrush/ax`)
- Any **runtime behavior or helper functions**

## Module structure

```text
src/
├── index.ts             # Type-only public barrel (export type only)
├── http.ts              # HttpMethod, HttpStatusCode, ContentTypeValue, headers, body, RawHttp
├── context.ts           # Context contract, Middleware, Next, RouteHandler, ContextOptions
├── adapter-context.ts   # AdapterContext, FetchContext, AdapterContextFactory
├── adapter.ts           # ServerAdapter, FetchAdapter, ServerAddress, ServerHandle
├── app-ir.ts            # CompiledRouteIR, CompiledAppIR, CompiledSlot, CompiledMatcher, IrPass
├── ax.ts                # Diagnostic envelope, Doctor, Explain, NEXTRUSH_ERROR_BRAND (declare const)
├── body-reader.ts       # DeferredBodyReader, BodyReaderCarrier, BODY_READER (declare const)
├── container.ts         # Container, Provider, Token, Scope
├── cookies.ts           # CookieCapability, SignedCookieCapability, cookie options
├── dispatch-marker.ts   # DispatchMarkerCarrier, DISPATCH_SETTLED_SYNC (declare const)
├── extension.ts         # Extension, ExtensionContext, ExtensionHost, TeardownContext
├── logger.ts            # Logger
├── outgoing-response.ts # OutgoingResponseHandle, OUTGOING_RESPONSE (declare const)
├── route-metadata.ts    # RouteMetadata, RouteAuthPolicy, RouteEntry, ROUTE_METADATA (declare const)
├── router.ts            # Router, Route, RouteMatch, RouterOptions
├── runtime.ts           # Runtime, PlatformId, ProxyTrust, BodySource
├── security-audit.ts    # SecurityAudited, SecurityAuditCheck, SECURITY_AUDIT (declare const)
├── standard-schema.ts   # StandardSchemaV1, StandardJSONSchemaV1, InferInput, InferOutput
├── stream.ts            # Stream writers and options
└── telemetry.ts         # TelemetryObserver, TelemetryCarrier, PipelineStage
```

## Key design decisions

### Pure compile-time surface

`src/index.ts` uses `export type { ... }` exclusively. `tsdown` builds `dist/index.js` with zero exported bindings so importing `@nextrush/types` adds zero runtime code or module evaluation cost.

### Ambient `unique symbol` bridging

Six symbols serve as computed keys on shared interfaces (`Context[OUTGOING_RESPONSE]`, `BodyReaderCarrier[BODY_READER]`, `DispatchMarkerCarrier[DISPATCH_SETTLED_SYNC]`, `RouteMetaMarker[ROUTE_METADATA]`, `SecurityAudited[SECURITY_AUDIT]`, `NextRushDiagnosticError[NEXTRUSH_ERROR_BRAND]`).

- `@nextrush/types` declares each as `export declare const X: unique symbol;` (zero JS emitted).
- Each canonical owner imports the symbol key type via `import type` and types its `Symbol.for(...)` constant as `typeof KEY`.

This keeps nominal `unique symbol` identity identical across all packages while maintaining zero runtime exports in `@nextrush/types`.

```mermaid
flowchart LR
  types["@nextrush/types (declare const unique symbol)"]
  httpCodec["@nextrush/http-codec/symbols"]
  stageMeta["@nextrush/stage-meta/symbols"]
  errors["@nextrush/errors/structured"]
  httpCodec -- "import type" --> types
  stageMeta -- "import type" --> types
  errors -- "import type" --> types
```

## Architectural invariants

- **Zero dependencies:** `@nextrush/types` imports no other package.
- **Zero runtime exports:** `Object.keys(typesApi)` is strictly `[]` (enforced by `__tests__/public-surface.test.ts`).
- **No runtime globals:** no `node:*`, `process`, `Deno`, `Bun`, or DOM globals.
- **`Context.body` is `unknown`, never `any`.**
- **Adapter context surfaces are additive supersets of `Context`.**
- **Sealed surface:** guarded by `__tests__/public-surface.test.ts` and ADR-0005.
