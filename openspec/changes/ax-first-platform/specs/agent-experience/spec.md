# agent-experience Specification

## Purpose

Defines NextRush's package-native, CLI-independent Agent Experience (AX) contract: per-package offline knowledge manifests (`agent-manifest.json`), optional tree-shakeable `./ax` introspection subpaths, the unified `nextrush.model.v1` Runtime Application Model with four independent hashes and epistemic certainty states, the `nextrush.error.v1` wire and dual-channel operator diagnostic envelopes, single-engine execution tracing, and deterministic `nextrush.receipt.v1` verification receipts.

## ADDED Requirements

### Requirement: Package-native standalone AX subpaths without CLI or meta-package
Packages owning inspectable runtime state (`@nextrush/router`, `@nextrush/di`, `@nextrush/core`, and `nextrush`) SHALL expose optional tree-shakeable `./ax` subpaths (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`) with zero third-party runtime dependencies that execute without `@nextrush/dev` or `nextrush` installed, and add zero bytes to default `.` bundles when unimported.

#### Scenario: Standalone router inspection in an isolated package install
- **GIVEN** a project that installs only `@nextrush/router` with neither `nextrush` nor `@nextrush/dev`
- **WHEN** application code imports `@nextrush/router/ax` and inspects a router with nested mounts, groups, and `ROUTE_METADATA`
- **THEN** it SHALL return a deterministic JSON structure describing routes, mounts, groups, and route resolution explanations without requiring any other NextRush package

#### Scenario: Unimported AX subpath adds zero bytes to default production bundle
- **GIVEN** an application importing only `@nextrush/core` and `@nextrush/router` root `.` entrypoints
- **WHEN** the application is bundled and minified for production
- **THEN** none of the `./ax` inspection, doctor, trace, batch, or receipt modules SHALL be included in the output bundle

### Requirement: Per-package offline agent knowledge manifests
Every publishable NextRush package SHALL include a build-generated, version-matched `agent-manifest.json` in its published tarball (`files` and `./agent-manifest.json` export), and `nextrush` SHALL additionally ship `llms.txt`, `AGENTS.md`, and `errors.json` (including a machine-readable `migrations` deprecation map) synchronized against built exports in CI.

#### Scenario: Offline agent reads installed package manifest without network access
- **GIVEN** an offline environment with `@nextrush/router` and `nextrush` installed from packed tarballs
- **WHEN** an agent reads `@nextrush/router/agent-manifest.json` and `nextrush/errors.json`
- **THEN** every listed public export and version SHALL match the installed `.d.ts` surface and `errors.json` SHALL contain structured remediation and deprecation mappings

### Requirement: Unified nextrush.error.v1 wire envelope and brand matching
Framework errors across NextRush packages SHALL carry `Symbol.for('nextrush.error.v1')` (`NEXTRUSH_ERROR_BRAND`) and serialize to `schema: 'nextrush.error.v1'` with `error`, `code`, `message`, and `status`, while keeping leaf packages (`@nextrush/router`, `@nextrush/di`) free of new runtime dependencies and preserving native `TypeError`/`RangeError` where Web specifications require them.

#### Scenario: Cross-package error brand recognition and HTTP serialization
- **GIVEN** a branded error thrown by `@nextrush/di` or `@nextrush/router` or a plain `Error` / `404` handled by the default error boundary
- **WHEN** the error is serialized to JSON or handled by `errorHandler()` / `notFoundHandler()`
- **THEN** the HTTP JSON body SHALL include `schema: 'nextrush.error.v1'`, `code`, `status`, `message`, JSON-safe details when exposed, and active `traceId` when available

### Requirement: Dual-channel production error isolation
In production (`env === 'production'`), unhandled `5xx` responses (`expose: false`) SHALL fail closed on the public HTTP wire—omitting stack traces, internal paths, and internal `fix` prose—while simultaneously emitting a redacted `OperatorErrorRecord` (`schema: 'nextrush.error.v1'`, `fingerprint`, `stage`, `routePattern`, `causeChain`, `fix`) to structured operator logs and authorized telemetry sinks.

#### Scenario: Production 500 masks wire output while informing operator logs
- **GIVEN** an application running with `env: 'production'` where a route handler throws an internal database error
- **WHEN** a client requests the failing endpoint
- **THEN** the HTTP response SHALL return `500` with `message: 'Internal Server Error'` and zero internal details, while `app.logger.error` receives the redacted `OperatorErrorRecord` with `fingerprint` and `causeChain`

### Requirement: Canonical Runtime Application Model with split hashes and epistemic states
`nextrush/ax` (`@nextrush/core/ax`) SHALL build a lazy, Web-portable `nextrush.model.v1` graph without invoking async `app.ready()` resource connections, tagging every node and diagnostic with `state: 'declared' | 'observed' | 'inferred' | 'unknown'` and `evidence[]`, projecting `ROUTE_METADATA` schemas, and computing four independent hashes (`apiHash`, `topologyHash`, `securityHash`, `modelHash`).

#### Scenario: Internal DI or middleware refactor preserves apiHash
- **GIVEN** an application whose internal helper service or logging middleware order changes while public routes, methods, and `ROUTE_METADATA` schemas remain identical
- **WHEN** `buildApplicationModel(app)` runs before and after the refactor
- **THEN** `apiHash` SHALL remain identical while `topologyHash` and `modelHash` change deterministically

#### Scenario: Opaque custom middleware is reported as unknown rather than guessed
- **GIVEN** an application registering an untagged third-party middleware function or opaque routable
- **WHEN** `buildApplicationModel(app)` inspects the topology
- **THEN** the node SHALL record `state: 'unknown'` rather than inferring behavior from minified function names

### Requirement: Single-engine execution trace with 4xx attribution, bug detection, and stream bounds
`trace()` SHALL execute through the same `composePipeline` dispatch semantics as production, redact sensitive headers (`authorization`, `cookie`, `set-cookie`, `x-api-key`) by default, bound streaming (`text/event-stream`, `application/x-ndjson`) and body payloads (`maxEvents`, `timeoutMs`, `maxBodyBytes`), attribute `400`/`401`/`403`/`404`/`405` failures, and flag unawaited `next()`, double responses, and hanging middleware.

#### Scenario: Valid tail-call passthrough middleware is not flagged as unawaited next()
- **GIVEN** a synchronous passthrough middleware `(ctx, next) => next()` alongside an buggy `async (ctx, next) => { next(); }` middleware
- **WHEN** `trace()` executes a request through both middlewares
- **THEN** the tail-call passthrough SHALL pass cleanly while the unawaited async middleware SHALL be flagged with `unawaitedNext: true` and behavioural output SHALL match `app.request()`

#### Scenario: SSE streaming endpoint terminates cleanly under trace bounds
- **GIVEN** an infinite `ctx.sse()` endpoint emitting periodic events
- **WHEN** `trace()` runs with `maxEvents: 3` and `timeoutMs: 2000`
- **THEN** it SHALL capture 3 events and `ttfbMs`, abort the stream cleanly without hanging, and report `streaming: true`

### Requirement: Non-mutating test overrides and truthful verification receipts
`withOverrides(app, { di, state })` SHALL execute requests with temporary DI and `ctx.state` overrides without mutating source code, and `createReceipt()` SHALL emit `nextrush.receipt.v1` distinguishing `PASS`, `FAIL`, `NOT_RUN`, and `SKIPPED` while stamping `overridesUsed: true` whenever overrides were active.

#### Scenario: Protected route tested with overrides marks receipt honestly
- **GIVEN** an auth-protected route exercised via `withOverrides(app, { state: { user: { id: 'u1' } } })`
- **WHEN** a verification receipt is generated from that run and an unexecuted Deno conformance check
- **THEN** the receipt SHALL record `overridesUsed: true`, mark the executed check `PASS`, and mark Deno conformance `NOT_RUN` rather than `PASS`
