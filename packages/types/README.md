# @nextrush/types

> Pure compile-time TypeScript contracts every NextRush package is built on — `Context`, `Middleware`, the router, DI, extension, adapter, runtime, and streaming shapes — with zero runtime dependencies and zero runtime exports.

[![npm version](https://img.shields.io/npm/v/@nextrush/types.svg)](https://www.npmjs.com/package/@nextrush/types)
[![downloads](https://img.shields.io/npm/dm/@nextrush/types.svg)](https://www.npmjs.com/package/@nextrush/types)
[![types](https://img.shields.io/npm/types/@nextrush/types.svg)](https://www.npmjs.com/package/@nextrush/types)
[![ESM only](https://img.shields.io/badge/module/ESM--only-blue.svg)](https://nodejs.org/api/esm.html)
[![license](https://img.shields.io/npm/l/@nextrush/types.svg)](https://github.com/0xTanzim/nextRush/blob/main/LICENSE)

|  |  |
| --- | --- |
| **Purpose** | The single source of truth for NextRush's cross-package TypeScript contracts (`Context`, `Middleware`, `Router`, `Container`, `Extension`, adapter/runtime/stream shapes) |
| **Package type** | Core (types-only) |
| **Status** | Stable |
| **Included in `nextrush`?** | Yes — the contracts reach app code transitively (`createApp()` returns a typed `Context`). Install directly only when authoring a package that needs the shapes without a heavier dependency. |
| **Support tier** | Public — core (stable, semver-guarded) — see [ADR-0005](https://github.com/0xTanzim/nextRush/blob/main/docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md) |
| **Maintenance** | Active |
| **Runtime** | Universal — Node, Bun, Deno, Edge |
| **Requires** | Node `>=24`, ESM-only, TypeScript `>=7.x` |
| **Introduced** | `v3.0.0` |

## Highlights

- **Zero runtime dependencies** — the root of the package graph; it imports nothing
- **Zero runtime exports** — every export is erased at compile time (`Object.keys(typesApi)` is `[]`)
- **ESM-only**, tree-shakable, side-effect-free (`"sideEffects": false`)
- **Fully typed** — strict TypeScript, zero `any`; structural stream interfaces avoid coupling to any runtime

## Where runtime constants and symbols live

`@nextrush/types` emits no JavaScript values. Runtime constants and global `Symbol.for(...)` keys live with their canonical owners:

- **HTTP constants & wire symbols** (`HttpStatus`, `HTTP_METHODS`, `ContentType`, `OUTGOING_RESPONSE`, `BODY_READER`, `SET_TRUSTED_HEADERS`, `GET_RESPONSE_HEADER_KEY`, `REMOVE_RESPONSE_HEADER_KEY`) -> `@nextrush/http-codec` (`@nextrush/http-codec/http`, `@nextrush/http-codec/symbols`)
- **Stage metadata constants & symbols** (`RouteCaps`, `StageKind`, `StageEffects`, `SECURITY_CAPABILITIES`, `EXECUTION_TIERS`, `ROUTE_AUTH_POLICIES`, `CURRENT_IR_SCHEMA_VERSION`, `IR_COMPILER_VERSION`, `ROUTE_METADATA`, `DISPATCH_SETTLED_SYNC`, `SECURITY_AUDIT`, `STAGE_KIND`, `STAGE_EFFECTS`, `TELEMETRY_CARRIER_KEY`, `MIDDLEWARE_META`, `INSPECT_PROVIDER`, `DOCTOR_PROVIDER`) -> `@nextrush/stage-meta`
- **Error brand & trace fallback** (`NEXTRUSH_ERROR_BRAND`, `CAUGHT_ERROR_KEY`, `UNTRACEABLE_TRACE_ID`) -> `@nextrush/errors`
- **Package-local symbols** -> `@nextrush/core`, `@nextrush/runtime`, `@nextrush/stream`, `@nextrush/class`, `@nextrush/otel`, `@nextrush/ax`

Six key symbols (`OUTGOING_RESPONSE`, `BODY_READER`, `DISPATCH_SETTLED_SYNC`, `ROUTE_METADATA`, `SECURITY_AUDIT`, `NEXTRUSH_ERROR_BRAND`) are declared here as `export declare const X: unique symbol;` so interface-indexed properties stay nominally identical across packages while emitting zero runtime JS.

## Installation

```bash
pnpm add -D @nextrush/types
# npm i -D @nextrush/types | yarn add -D @nextrush/types | bun add -D @nextrush/types
```

## Quick start

```ts
import type { Context, Middleware } from '@nextrush/types';
import { HttpStatus } from '@nextrush/http-codec/http';

export const requestId: Middleware = async (ctx: Context, next) => {
  ctx.set('X-Request-Id', crypto.randomUUID());
  await next();
  if (!ctx.responded) {
    ctx.status = HttpStatus.NO_CONTENT;
  }
};
```

## Type exports by domain

All exports from `@nextrush/types` are type-only (`import type`).

| Domain | Exports |
| ------ | ------- |
| **Context** (`context.ts`) | `Context`, `ContextOptions`, `ContextState`, `RouteParams`, `QueryParams`, `Middleware`, `Next`, `RouteHandler` |
| **HTTP** (`http.ts`) | `HttpMethod`, `CommonHttpMethod`, `HttpStatusCode`, `ContentTypeValue`, `IncomingHeaders`, `OutgoingHeaders`, `ParsedBody`, `ResponseBody`, `ResponseHeaders`, `ResponseOptions`, `RawHttp`, `NodeStreamLike`, `WebStreamLike` |
| **Router** (`router.ts`) | `Router`, `Route`, `RouteMatch`, `RouterOptions`, `RoutePattern`, `RouteParam` |
| **Route metadata** (`route-metadata.ts`) | `ROUTE_METADATA` (type), `RouteMetadata`, `RouteAuthPolicy`, `RouteEntry`, `RouteMetaMarker`, `MetadataContribution` |
| **Compiled IR** (`app-ir.ts`) | `CompiledApp`, `CompiledAppIR`, `CompiledMatcher`, `CompiledRouteIR`, `CompiledRouteMatch`, `CompiledSlot`, `DirectStaticGetTable`, `ExecutionTier`, `GlobalStackStages`, `InlineRouteContract`, `IrDiagnostic`, `IrPass`, `IrPassAnalysisResult`, `IrPassContext`, `IrPassResult`, `AnalyzeIrPass`, `TransformIrPass`, `ParamConstraintIR`, `ParamConstraintKind`, `ParamDescriptorIR`, `RouteCapsMask`, `SecurityCapability`, `StageEffectsMask`, `StageIR`, `StageKindValue`, `TelemetryEnvelopeHooks`, `TelemetryIRPassResult`, `AppIntrospection`, `AllowedMethodsResult` |
| **DI** (`container.ts`) | `Container`, `Provider`, `ClassProvider`, `FactoryProvider`, `ValueProvider`, `Constructor`, `Token`, `Scope`, `ServiceOptions`, `RegisterOptions` |
| **Extensions** (`extension.ts`) | `Extension`, `ExtensionContext`, `ExtensionHost`, `TeardownContext` |
| **Adapters** (`adapter.ts`, `adapter-context.ts`) | `ServerAdapter`, `FetchAdapter`, `FetchHandler`, `HandlerOptions`, `FetchHandlerOptions`, `ServerAddress`, `ServerHandle`, `AdapterContext`, `FetchContext`, `AdapterContextFactory`, `AppSource`, `UniversalFetchHandler` |
| **Runtime** (`runtime.ts`) | `Runtime`, `RuntimeInfo`, `RuntimeCapabilities`, `BodySource`, `BodySourceOptions`, `PlatformId`, `ProxyTrust` |
| **Streaming** (`stream.ts`) | `SSEEvent`, `SSEConsumeOptions`, `SSEStreamOptions`, `StreamOptions`, `BaseStreamWriter`, `TextStreamWriter`, `SSEStreamWriter`, `NDJSONStreamWriter`, `StreamSource`, `StreamRun` |
| **Cookies** (`cookies.ts`) | `CookieCapability`, `SignedCookieCapability`, `CookieOptions`, `CookiePriority`, `ParsedCookies`, `SameSiteValue` |
| **Standard Schema** (`standard-schema.ts`) | `StandardSchemaV1`, `StandardSchemaProps`, `StandardSchemaResult`, `StandardSchemaIssue`, `StandardSchemaPathSegment`, `StandardJSONSchemaV1`, `StandardJSONSchemaProps`, `StandardJSONSchemaConverter`, `StandardJSONSchemaOptions`, `InferInput`, `InferOutput` |
| **Body Reader & Response** (`body-reader.ts`, `outgoing-response.ts`, `dispatch-marker.ts`, `security-audit.ts`) | `BODY_READER` (type), `BodyReaderCarrier`, `DeferredBodyReader`, `OUTGOING_RESPONSE` (type), `OutgoingResponseHandle`, `DISPATCH_SETTLED_SYNC` (type), `DispatchMarkerCarrier`, `SECURITY_AUDIT` (type), `SecurityAudited`, `SecurityAuditCheck`, `SecurityAuditVerdict`, `AuditableMiddleware` |
| **Telemetry** (`telemetry.ts`) | `PipelineStage`, `RouteTelemetryMeta`, `StageStartOptions`, `TelemetryCarrier`, `TelemetryObserver` |
| **Logger** (`logger.ts`) | `Logger` |
| **Agent Experience** (`ax.ts`) | `NEXTRUSH_ERROR_BRAND` (type), `NextRushErrorEnvelope`, `OperatorErrorRecord`, `NextRushDiagnosticError`, `ErrorChainEntry`, `ErrorSeverity`, `ReproStub`, `ReplayabilityLevel`, `KnowledgeState`, `DiagnosticEvidence`, `SourceOrigin`, `MiddlewareMeta`, `MiddlewareIdentity`, `DoctorCheck`, `DoctorReport`, `RouteExplainReport`, `AXFragment`, `SecurityProfile` |

## Compatibility

- **Node.js:** `>=24`, ESM-only
- **Runtimes:** Node, Bun, Deno, Edge — pure compile-time contracts with structural stream shapes
- **Peer dependencies:** none — root of the package graph

## Architecture

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for module layout, internal DAG, and invariants. Design history: [ADR-0005](https://github.com/0xTanzim/nextRush/blob/main/docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md).

---

MIT (c) [Tanzim Hossain](https://github.com/0xTanzim)
