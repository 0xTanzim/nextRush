/**
 * @nextrush/types - NextRush Framework Type Definitions
 *
 * This package provides shared TypeScript types for the NextRush framework.
 * It has zero runtime dependencies and is used by all other NextRush packages.
 *
 * @packageDocumentation
 * @module @nextrush/types
 */

export {
  ContentType,
  HTTP_METHODS,
  HttpStatus,
  type CommonHttpMethod,
  type ContentTypeValue,
  type HttpMethod,
  type HttpStatusCode,
  type IncomingHeaders,
  type NodeStreamLike,
  type OutgoingHeaders,
  type ParsedBody,
  type RawHttp,
  type ResponseBody,
  type ResponseHeaders,
  type ResponseOptions,
  type WebStreamLike,
} from './http';

export {
  type Context,
  type ContextOptions,
  type ContextState,

  type Middleware,
  type Next,
  type QueryParams,
  type RouteHandler,
  type RouteParams,
} from './context';

// Deferred Request-Body Reader Contract (RFC-047, internal)
// The slot a lazy body parser installs on a context and `Context.readBody()`
// delegates to. Marked `@internal`: a protocol between the body parser and the
// context, not documented application surface.

export {
  BODY_READER,
  type BodyReaderCarrier,
  type DeferredBodyReader,
} from './body-reader';

// Cookie Capability Contracts (RFC-034) — implemented by @nextrush/cookies
export {
  type CookieCapability,
  type CookieOptions,
  type CookiePriority,
  type ParsedCookies,
  type SameSiteValue,
  type SignedCookieCapability,
} from './cookies';

// Adapter Context Contracts (F-13) — additive supersets of Context
export {
  type AdapterContext,
  type AdapterContextFactory,
  type FetchContext,
} from './adapter-context';

// Adapter Conformance Contract (F-01) — light `satisfies` shapes
export {
  type AppSource,
  type FetchAdapter,
  type FetchHandler,
  type FetchHandlerOptions,
  type HandlerOptions,
  type ServerAdapter,
  type ServerAddress,
  type ServerHandle,
  type UniversalFetchHandler,
} from './adapter';

// Extension Types (see docs/RFC/class-runtime/005-plugin-system.md)
export {
  type Extension,
  type ExtensionContext,
  type ExtensionHost,
} from './extension';

export { type Logger } from './logger';

export {
  type ClassProvider,
  type Constructor,
  type Container,
  type FactoryProvider,
  type Provider,
  type RegisterOptions,
  type Scope,
  type ServiceOptions,
  type Token,
  type ValueProvider,
} from './container';

export {
  type Route,
  type RouteMatch,
  type RouteParam,
  type RoutePattern,
  type Router,
  type RouterOptions,
} from './router';

export {
  type BodySource,
  type BodySourceOptions,
  type PlatformId,
  type ProxyTrust,
  type Runtime,
  type RuntimeCapabilities,
  type RuntimeInfo,
} from './runtime';

export {
  type BaseStreamWriter,
  type NDJSONStreamWriter,
  type SSEConsumeOptions,
  type SSEEvent,
  type SSEStreamOptions,
  type SSEStreamWriter,
  type StreamOptions,
  type StreamRun,
  type StreamSource,
  type TextStreamWriter,
} from './stream';

// Standard Schema Contract (shared by validation, route metadata, openapi)
export {
  type InferOutput,
  type StandardSchemaIssue,
  type StandardSchemaPathSegment,
  type StandardSchemaProps,
  type StandardSchemaResult,
  type StandardSchemaV1,
} from './standard-schema';

// Route Metadata Contracts (source of truth for OpenAPI & future renderers)
export {
  ROUTE_METADATA,
  type MetadataContribution,
  type RouteDefinition,
  type RouteEntry,
  type RouteMetadata,
  type RouteMetaMarker,
} from './route-metadata';

// Security Audit Contribution Contract (`security-boundaries` capability)
export {
  SECURITY_AUDIT,
  type AuditableMiddleware,
  type SecurityAuditCheck,
  type SecurityAudited,
  type SecurityAuditVerdict,
} from './security-audit';

// Recorded Outgoing Response Contract (internal)
// `@nextrush/runtime` owns the record; this is the symbol a context exposes it
// under and the shape a response-aware middleware may rely on. Marked
// `@internal`: no semver guarantee and not part of the documented `Context`
// surface.

export {
  OUTGOING_RESPONSE,
  type OutgoingResponseHandle,
} from './outgoing-response';

// Synchronous Dispatch Marker (internal)
// Set by a route executor whose handler settled without leaving work pending,
// read by the Web runner to answer without awaiting. Marked `@internal`: it is a
// protocol between the router and the adapters, not public application surface.

export { DISPATCH_SETTLED_SYNC, RESOLVED_PROMISE, type DispatchMarkerCarrier } from './dispatch-marker';

export { SET_TRUSTED_HEADERS, hdrBit } from './trusted-headers';

