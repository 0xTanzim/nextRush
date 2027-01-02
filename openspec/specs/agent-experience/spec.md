# agent-experience Specification

## Purpose

Defines NextRush's package-native, CLI-independent Agent Experience (AX) contract: per-package offline knowledge manifests (`agent-manifest.json`), optional tree-shakeable `./ax` introspection subpaths, the unified `nextrush.model.v1` Runtime Application Model with four independent hashes and epistemic certainty states, the `nextrush.error.v1` wire and dual-channel operator diagnostic envelopes, single-engine execution tracing, and deterministic `nextrush.receipt.v1` verification receipts.

## Requirements

### Requirement: Package-native standalone AX subpaths without CLI or meta-package
Packages owning inspectable runtime state (`@nextrush/router`, `@nextrush/di`) SHALL expose optional tree-shakeable `./ax` subpaths (`@nextrush/router/ax`, `@nextrush/di/ax`), and application-level AX SHALL live in the standalone `@nextrush/ax` package (re-exported as `nextrush/ax`) with zero third-party runtime dependencies that execute without `@nextrush/dev` or `nextrush` installed, and add zero bytes to default `.` bundles when unimported.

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
`nextrush/ax` (`@nextrush/ax`) SHALL build a lazy, Web-portable `nextrush.model.v1` graph without invoking async `app.ready()` resource connections, tagging every node and diagnostic with `state: 'declared' | 'observed' | 'inferred' | 'unknown'` and `evidence[]`, projecting `ROUTE_METADATA` schemas, and computing four independent hashes (`apiHash`, `topologyHash`, `securityHash`, `modelHash`).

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

### Requirement: Web-portable statistical benchmark engine with injected memory probe
`@nextrush/ax` and `nextrush/ax` SHALL expose `benchmark()`, `compareBenchmarks()`, and `validateBenchmarkReport()` using Web Platform primitives only, with zero `node:*` imports and zero bytes added to default `.` bundles. Runtime-specific memory metrics MUST enter exclusively through an optional injected `MemoryProbe` capability, and `CAPABILITIES` SHALL register both `benchmark` and `compareBenchmarks`.

#### Scenario: Benchmark executes on Web-portable runtimes without MemoryProbe
- **GIVEN** an application running in an environment where no `MemoryProbe` is provided
- **WHEN** `benchmark(app, { samples: 5, durationMs: 100 })` runs against discovered GET routes
- **THEN** it SHALL return a `nextrush.benchmark.v1` report with per-route throughput, latencies, status counts, `quality`, `latencyQuality`, and `memory` omitted rather than throwing a runtime error

#### Scenario: Injected MemoryProbe records bounded memory delta
- **GIVEN** a caller providing a `MemoryProbe` returning `{ heapUsedBytes, rssBytes }`
- **WHEN** `benchmark(app, { memoryProbe })` executes
- **THEN** the report SHALL record `environment.memoryProbeName` and per-route `memory.heapDeltaBytes` without core importing any runtime-specific module

### Requirement: Strict top-down 5-state statistical verdict precedence
`compareBenchmarks()` SHALL evaluate route verdicts in a strictly ordered, mutually exclusive 6-step precedence: behavioral `REGRESSION` (`statusRegression`), `INSUFFICIENT_DATA`, statistical-and-practical `REGRESSION`, statistical-and-practical `IMPROVED`, CI-equivalence `UNCHANGED`, and catch-all `NOISE`. Statistical insignificance alone MUST NOT produce `UNCHANGED`.

#### Scenario: Behavioral 5xx regression overrides higher throughput
- **GIVEN** a route whose baseline returned HTTP `200` at 40,000 RPS and whose candidate returns HTTP `500` at 65,000 RPS
- **WHEN** `compareBenchmarks(baseline, candidate)` evaluates the route
- **THEN** the verdict SHALL be `REGRESSION` with `statusRegression: true` regardless of positive RPS delta

#### Scenario: Wide insignificant confidence interval yields NOISE rather than UNCHANGED
- **GIVEN** two benchmark reports whose 95% confidence interval spans `[-14%, +12%]` under a `10%` threshold
- **WHEN** `compareBenchmarks(before, after, { thresholdPct: 10 })` runs
- **THEN** the verdict SHALL be `NOISE` rather than `UNCHANGED`, whereas a 95% confidence interval contained strictly within `[-10%, +10%]` SHALL yield `UNCHANGED`

#### Scenario: Zero-variance, invalid, or noisy baselines are handled safely
- **GIVEN** a baseline containing `NaN`, non-finite numbers, fewer than 5 samples, or `cvPct > 20%`
- **WHEN** `validateBenchmarkReport()` or `compareBenchmarks()` processes it
- **THEN** invalid structures SHALL fail with `NR_BENCH_INVALID_BASELINE`, and valid low-quality measurements SHALL yield `INSUFFICIENT_DATA` without `NaN` verdicts

### Requirement: Two-level sampling separation without cross-level pooling
Benchmark reports SHALL separate within-process windows (`samples`, default `5`) from independent process runs (`processRepetitions`, default `1` standalone and `3` for comparisons). Cross-revision inference MUST NOT pool `runs * samples` windows into an inflated sample count; when `processRepetitions >= 3`, inference SHALL use independent process-run summaries, and `quickMode: true` or `processRepetitions < 3` MUST mark `releaseGateEligible: false`.

#### Scenario: Three process runs of five windows are not pooled as fifteen samples
- **GIVEN** two benchmark reports each collected across `processRepetitions: 3` and `samples: 5`
- **WHEN** `compareBenchmarks()` performs Welch's t-test
- **THEN** inference SHALL run on the 3 independent process-run medians while reporting `withinProcessCvPct` and `betweenProcessCvPct` separately, preserving all raw `processRuns[i].samples[j]` observations

#### Scenario: Quick mode marks report ineligible for release gates
- **GIVEN** a benchmark report produced with `quickMode: true` or `processRepetitions < 3`
- **WHEN** its quality metadata is inspected
- **THEN** `releaseGateEligible` SHALL be `false` and `quality.processVarianceCaptured` SHALL be `false` when `processRepetitions < 3`

### Requirement: Linear R-7 percentiles with per-percentile reliability floors
`benchmark()` SHALL compute latency percentiles using R-7 linear interpolation (`method: 'linear-r7'`) and emit `latencyQuality` specifying observation count and reliability flags for `p50` (`>= 50`), `p75` (`>= 100`), `p95` (`>= 500`), and `p99` (`>= 1,000`). Tail-latency (`p99`) regression claims MUST be suppressed and annotated whenever `reliable.p99` is `false`.

#### Scenario: Low observation count flags p99 unreliable instead of claiming tail regression
- **GIVEN** a route measured over `250` total observations where `p99` shifts from `4ms` to `18ms`
- **WHEN** `benchmark()` and `compareBenchmarks()` report latency metrics
- **THEN** `latencyQuality.reliable.p99` SHALL be `false`, `latencyQuality.notes` SHALL state that `p99` lacks `1,000` observations for a reliable comparison, and no p99 regression claim SHALL be raised

### Requirement: Hard safety bounds, streaming cancellation, and non-gateable forced comparisons
`benchmark()` SHALL enforce configurable hard limits on per-request timeout (`5_000ms`), response body drain (`1_048_576` bytes), total wall-clock duration (`60_000ms`), and per-sample request/reservoir counts (`250_000` requests / `100_000` latency samples), cancel SSE/NDJSON streams cleanly under `streamingPolicy`, honor `AbortSignal`, and mark `--force-compare` results `forcedComparison: true` and `releaseGateEligible: false`.

#### Scenario: Hanging route and infinite SSE stream terminate within configured bounds
- **GIVEN** an application with a route that never resolves and an SSE route that streams indefinitely
- **WHEN** `benchmark()` runs with `requestTimeoutMs: 100`, `maxResponseBodyBytes: 65536`, and `streamingPolicy: 'first-chunk'`
- **THEN** the hanging route SHALL record timeout failures within the timeout budget, the SSE route SHALL cancel after the first chunk with `streaming: true`, and `benchmark()` SHALL terminate predictably

#### Scenario: Forced comparison across mismatched modes never becomes a release gate pass
- **GIVEN** one benchmark recorded in `inproc-fresh-process` mode and another in `wire-loopback` mode
- **WHEN** `compareBenchmarks(before, after, { forceCompare: true })` executes
- **THEN** the diff report SHALL mark `comparable: false`, `forcedComparison: true`, and `releaseGateEligible: false`

### Requirement: RFC-6265 cookie jar and default status semantics in batch execution
`batch()` SHALL maintain an RFC-6265-aligned per-run cookie jar supporting multiple `Set-Cookie` headers (`getSetCookie()` with fallback split), cookie replacement, deletion via `Max-Age=0` or past `Expires`, `Domain` and `Path` scoping, `Secure` enforcement on plain `http://`, and explicit per-step `Cookie` header precedence. Steps omitting `expect` SHALL pass on `2xx`/`3xx` responses.

#### Scenario: Session cookie is scoped by Path, updated on rotation, and deleted on logout
- **GIVEN** a multi-step `batch()` workflow performing login (`Set-Cookie: sid=a; Path=/api`), token rotation (`Set-Cookie: sid=b; Path=/api`), an out-of-scope request (`/public`), and logout (`Set-Cookie: sid=; Max-Age=0; Path=/api`)
- **WHEN** `batch()` executes the sequence
- **THEN** `/api` requests SHALL send `sid=a` then `sid=b`, `/public` SHALL NOT receive `sid`, and requests after logout SHALL send no `sid` cookie

#### Scenario: Explicit step Cookie header takes precedence over jar values
- **GIVEN** a cookie jar containing `sid=jar-value`
- **WHEN** a subsequent batch step specifies `headers: { cookie: 'sid=override-value' }`
- **THEN** the outgoing request SHALL carry `sid=override-value` for `sid`

### Requirement: IR schema v2 projections and security analysis recognize request-security effects and fused handler guards
`SemanticAppProjection` and `CompiledIRDiagnostic` SHALL type `irSchemaVersion` as `typeof CURRENT_IR_SCHEMA_VERSION` (`2`) and populate it dynamically from `ir.irSchemaVersion`. `@nextrush/ax` `SECURITY_EFFECT_MASK` MUST include `StageEffects.ENFORCES_REQUEST_SECURITY`, and `analyzeSecurityPolicy()` MUST include `StageEffects` attached to the first `StageKind.HANDLER` stage while continuing to exclude post-handler stages.

#### Scenario: Guard-protected route with fused handler effects emits no false-positive unauthenticated mutation warning
- **GIVEN** a compiled `POST /items` route whose `StageKind.HANDLER` stage carries fused `StageEffects.ENFORCES_AUTHN` (matching `@nextrush/class` and `@nextrush/router` compilation) and a second `POST /unsafe` route whose `StageEffects.ENFORCES_AUTHN` appears only on a post-handler `StageKind.AFTER` stage
- **WHEN** `analyzeSecurityPolicy()` analyzes both routes
- **THEN** `POST /items` emits zero `NR_SEC_UNAUTHENTICATED_MUTATION` findings, whereas `POST /unsafe` still emits `NR_SEC_UNAUTHENTICATED_MUTATION`

#### Scenario: Projection, compiler diagnostics, and `securityHash` reflect schema v2 and `ENFORCES_REQUEST_SECURITY`
- **GIVEN** a compiled application containing a route protected by `csrf().protect` or `cors()` under `CURRENT_IR_SCHEMA_VERSION` (`2`)
- **WHEN** `toSemanticProjection()`, `inspectCompiledIR()`, and `buildApplicationModel()` execute
- **THEN** both `SemanticAppProjection.irSchemaVersion` and `CompiledIRDiagnostic.irSchemaVersion` equal `2` (matching `ir.irSchemaVersion`), and `ENFORCES_REQUEST_SECURITY` contributes to `model.hashes.securityHash` and `effectNames`

### Requirement: ValidationError exposes bounded issue-derived default messages and preserves messages across status remapping
`ValidationError` SHALL derive a bounded, human-readable default `message` from its `issues` (formatting only `path` and `message`, capped in count and length, never echoing `received` values) when no explicit message is supplied, and SHALL expose `formatIssues()`. Explicit caller-supplied messages SHALL be returned unchanged, and validation middleware SHALL preserve `ValidationError.message` when remapping status codes (such as `400` to `422`).

#### Scenario: Multi-issue validation failure remapped from 400 to 422 preserves field-level diagnostics
- **GIVEN** a route configured with `validate({ body: schema, query: querySchema }, { errorStatus: 422 })` behind `errorHandler()`
- **WHEN** a client sends a request with both an invalid body field (`email`) and an invalid query parameter (`page`)
- **THEN** the HTTP response SHALL return status `422` with `schema: 'nextrush.error.v1'`, `code: 'VALIDATION_ERROR'`, an `issues` array containing both failures, and a `message` summarizing both `body.email` and `query.page` failures rather than generic `'Validation failed'`

#### Scenario: Explicit custom message survives status remapping
- **GIVEN** a `ValidationError` created with an explicit message (e.g. `'Checkout payload rejected'`) and status `400`
- **WHEN** validation middleware remaps the failure to `errorStatus: 422`
- **THEN** the rejected `ValidationError` SHALL preserve `status: 422`, the original `issues`, and `message: 'Checkout payload rejected'`

#### Scenario: Oversized issue lists and sensitive received values are bounded and excluded from message text
- **GIVEN** a `ValidationError` constructed with `50` issues whose entries include `received: 'sk_live_secret_value'` and very long `message` strings
- **WHEN** `error.message` and `error.formatIssues()` are read or serialized via `toErrorEnvelope()`
- **THEN** the formatted message SHALL remain bounded within the documented maximum length with a truncation indicator for omitted issues and SHALL NOT contain the `received` secret value

### Requirement: errorHandler supports typed subclass handlers and safe domain-error mapping
`ErrorHandlerOptions.handlers` SHALL accept concrete and abstract `Error` subclasses with arbitrary constructor parameters without unsafe casts. `ErrorHandlerOptions` SHALL support an optional `mapError(error, ctx)` callback running before logging and status selection; returned or thrown errors SHALL pass through existing production redaction and `ctx.responded` guards, and `errorHandler()` SHALL propagate safe `ctx.state.requestId` when absent.

#### Scenario: Typed subclass handler and mapError run together with production 5xx redaction
- **GIVEN** an application running with `errorHandler({ isProduction: true, handlers, mapError })` where `handlers` registers a subclass `new (id: string) => DomainNotFoundError` without casts, and `mapError` maps `DomainRuleError` to a `422` error while leaving unexpected `DatabaseError` unmapped
- **WHEN** one route throws `DomainNotFoundError('u_1')`, a second throws `DomainRuleError('Quota exceeded')`, and a third throws `DatabaseError('SELECT password FROM users')`
- **THEN** the first route SHALL invoke its typed handler cleanly, the second SHALL return `422` with `'Quota exceeded'` in the `nextrush.error.v1` envelope, and the third SHALL fail closed as `500` with `message: 'Internal Server Error'` and zero leaked SQL details

#### Scenario: Throwing mapError fails closed without bypassing redaction or double-responding
- **GIVEN** an application with `errorHandler({ isProduction: true, mapError })` where `mapError` throws an unexpected internal `Error('mapper crash')` (or where the response has already been sent)
- **WHEN** a route handler throws a domain error
- **THEN** `errorHandler()` SHALL NOT enter infinite recursion, SHALL NOT emit a second response if `ctx.responded` is already `true`, and otherwise SHALL respond with a redacted `500` `nextrush.error.v1` envelope

### Requirement: notFoundHandler supports optional custom response rendering without overwriting answered requests
`notFoundHandler()` SHALL remain backwards-compatible with `notFoundHandler(message?: string)` and accept `{ message?: string; render?: (ctx: Context) => unknown }` as the single owner for custom unmatched-`404` envelopes. Custom rendering SHALL run only when `!ctx.responded && ctx.status === 404`, skip auto-writing `ctx.json(undefined)` if the renderer already wrote the response, propagate throwing renderers to `errorHandler()`, and attach safe `ctx.state.requestId` on default envelopes.

#### Scenario: Unmatched route uses custom 404 envelope while matched 200 and handled 404 are untouched
- **GIVEN** an application with `errorHandler()`, `notFoundHandler({ render: (ctx) => ({ ok: false, error: 'Not found', path: ctx.path }) })`, a route returning `200`, and a route explicitly answering `ctx.json({ custom: true }, 404)`
- **WHEN** clients request an unmatched path, the `200` route, and the route that already answered `404`
- **THEN** the unmatched path SHALL receive `404` with `{ ok: false, error: 'Not found', path: ... }`, the `200` route SHALL return its `200` response unchanged, and the route that already answered `404` SHALL keep `{ custom: true }` with zero double-response errors

#### Scenario: String overload preserves canonical nextrush.error.v1 404 envelope
- **GIVEN** an application configured with `notFoundHandler('Route missing')`
- **WHEN** a client requests an unmatched path
- **THEN** the response SHALL be `404` with `schema: 'nextrush.error.v1'`, `code: 'NOT_FOUND'`, `message: 'Route missing'`, and active `traceId` when available

### Requirement: Functional-track guidance documents global validation status, error mapping, and reusable guards
`skills/nextrush-functional/SKILL.md` SHALL document `createValidate({ errorStatus })`, `errorHandler({ validationErrorStatus, mapError })`, `notFoundHandler()`, and a concise `createGuard()` middleware pattern so consumers can enforce uniform status codes and authorization checks without duplicating wrapper functions per route module.

#### Scenario: Guidance covers the golden path without referencing removed packages
- **GIVEN** a reader or agent consulting `skills/nextrush-functional/SKILL.md`
- **WHEN** they follow the error, validation, and guard examples
- **THEN** the examples SHALL use current v5 APIs (`createValidate`, `errorHandler`, `notFoundHandler`, `@nextrush/telemetry` / `@nextrush/observe`), contain zero references to removed `@nextrush/timer`, and demonstrate reusable guard composition

### Requirement: Multi-stage AuthN and rate-limit ordering accuracy in `NR_SEC_BODY_BEFORE_AUTH`
The AX security analyzer SHALL treat `READS_BODY` as auth-gated when an `ENFORCES_AUTHN` gate precedes or coincides with it, permitting secondary `ENFORCES_AUTHN` or `RATE_LIMITS` stages after `READS_BODY`. It MUST still emit `NR_SEC_BODY_BEFORE_AUTH` when any unguarded `ENFORCES_AUTHN` or `RATE_LIMITS` runs after `READS_BODY` or when a non-public, non-webhook route reads the body without prior `ENFORCES_AUTHN`.

#### Scenario: Defense-in-depth AuthN and post-body rate limiting after prior AuthN emit zero false warnings
- **GIVEN** routes ordered (a) `AuthN -> json() [READS_BODY] -> StepUpAuthN -> validate({ body }) -> handler`, and (b) `AuthN -> json() [READS_BODY] -> routeRateLimit -> validate({ body }) -> handler`
- **WHEN** `analyzeSecurityPolicy()` inspects both routes
- **THEN** neither route emits `NR_SEC_BODY_BEFORE_AUTH`.

#### Scenario: Unguarded body reads and late public rate limits continue emitting `NR_SEC_BODY_BEFORE_AUTH`
- **GIVEN** three routes: (a) non-public `POST /a` ordered `json() [READS_BODY] -> AuthN -> handler`, (b) `authPolicy: 'public'` `POST /b` ordered `json() [READS_BODY] -> RATE_LIMITS -> validate({ body }) -> handler`, and (c) non-public `POST /c` ordered `RATE_LIMITS -> json() [READS_BODY] -> validate({ body }) -> handler`
- **WHEN** `analyzeSecurityPolicy()` inspects all three routes
- **THEN** every one of `POST /a`, `POST /b`, and `POST /c` emits `NR_SEC_BODY_BEFORE_AUTH` with exact target matching.

### Requirement: Accurate `NR_SEC_UNVALIDATED_BODY` for bodyless `DELETE` routes under global body parsers
The AX security analyzer SHALL NOT emit `NR_SEC_UNVALIDATED_BODY` on `DELETE` routes when every pre-handler `READS_BODY` stage originates exclusively from a `skipOnBodyless: true` global parser (such as global `json()` or `bodyParser()`), while continuing to flag `DELETE` routes carrying an explicit non-bodyless body reader and continuing to flag `POST`, `PUT`, and `PATCH` routes that read an unvalidated body.

#### Scenario: Global eager `json()` on `DELETE` produces zero false warnings while `POST`/`PATCH` and explicit `DELETE` body readers stay flagged
- **GIVEN** an application mounting global eager `json()` (`skipOnBodyless: true`, `READS_BODY`) with: (a) `DELETE /api/items/:id` (auth-protected, no body validator), (b) `POST /api/items` (auth-protected, no body validator), and (c) `DELETE /api/bulk` carrying a custom non-`skipOnBodyless` `READS_BODY` stage without `VALIDATES_INPUT`
- **WHEN** `analyzeSecurityPolicy()` inspects all three routes
- **THEN** `DELETE /api/items/:id` emits zero `NR_SEC_UNVALIDATED_BODY` findings, whereas both `POST /api/items` and `DELETE /api/bulk` emit `NR_SEC_UNVALIDATED_BODY`.

### Requirement: Multi-guard class routes preserve per-guard trace attribution and opaque-guard soundness
`@nextrush/class` lowered compilation SHALL emit one named `StageKind.GUARD` stage per `@UseGuard(...)` entry (stamping `MIDDLEWARE_NAME_KEY`, `StageEffects`, and `SecurityCapabilities` individually). `@nextrush/ax` `trace()` SHALL report the exact blocking guard name, and `doctor()` SHALL still emit `NR_SEC_OPAQUE_GUARD` for any untagged guard paired with a tagged guard.

#### Scenario: Tagged AuthN guard paired with an untagged custom guard still flags the untagged guard in AX doctor and names culprits in trace
- **GIVEN** a class controller route decorated with `@UseGuard(AuthNGuard, MysteryCustomGuard)` where `AuthNGuard` carries `StageEffects.ENFORCES_AUTHN` and `MysteryCustomGuard` carries zero stage effects
- **WHEN** `doctor(app, { profile: 'strict-api' })` and `trace(app, '/items', { method: 'POST' })` run
- **THEN** `doctor()` SHALL emit `NR_SEC_OPAQUE_GUARD` pinpointing `MysteryCustomGuard` by stage index and name (not suppressed by `AuthNGuard`'s bitmask), and `trace()` SHALL report individual guard hop names and exact blocking `culprit`

---

### Requirement: AX security diagnostics state capability-declaration boundaries honestly
Documentation, skills, and AX diagnostic prose for `@nextrush/auth` and `@nextrush/ax` SHALL distinguish declared security capabilities (`ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `SecurityCapabilities`), missing coverage, opaque guards, and track parity from mathematical proof of authorization callback business logic.

#### Scenario: Permissive tagged authorization callback is classified honestly as declared capability without opaque-guard warning
- **GIVEN** a mutating route protected by `authenticate(provider)` and `authorize(() => true)`
- **WHEN** `doctor(app, { profile: 'strict-api' })` and `matrix(app)` inspect the application
- **THEN** `doctor()` SHALL report `0` `NR_SEC_UNAUTHENTICATED_MUTATION` and `0` `NR_SEC_OPAQUE_GUARD` warnings because security capabilities are declared, while `skills/nextrush-auth/SKILL.md` and package docs SHALL explicitly warn that AX certifies declared coverage rather than proving callback predicate correctness

---

### Requirement: `errorHandler({ logMinStatus })` filters low-severity error logs using effective HTTP status
`@nextrush/errors` `errorHandler()` SHALL accept optional `logMinStatus?: number` (integer in `[100, 599]`, throwing `RangeError` if invalid, default `undefined`). Effective HTTP status (including `ValidationError` + `validationErrorStatus` and `mapError`) SHALL be computed before deciding whether to log, while still writing the HTTP response normally.

#### Scenario: `logMinStatus: 500` silences expected 4xx errors while respecting validationErrorStatus overrides
- **GIVEN** `errorHandler({ logger, validationErrorStatus: 422, logMinStatus: 423 })` and a second handler with `logMinStatus: 422`
- **WHEN** a `ValidationError` (default `400`, overridden to `422`) and an `InternalServerError` (`500`) are thrown
- **THEN** the `423` handler SHALL suppress `logger` for the `422` validation error while still writing the `422` JSON envelope, the `422` handler SHALL invoke `logger` once for the `422` validation error, and both SHALL invoke `logger` for the `500` error

---

### Requirement: `@nextrush/auth` ships a dedicated standalone Agent Skill for on-demand discovery
The repository SHALL ship a standalone Agent Skill at `skills/nextrush-auth/SKILL.md` (cross-linked from `skills/nextrush*/SKILL.md`) teaching the minimal progressive-disclosure golden path (`createAuth`, `getAuth`, `AuthenticatedAuth`) first and the low-level 4-contract primitives second, alongside adapter golden paths, `ActiveScope` and `ScopeConstraint` allowlist rules, `@Public`/`@AuthPolicy`, honest AX boundaries, and security anti-patterns without bloating core skills.

#### Scenario: Agent working on auth loads dedicated skill with source-verified golden paths
- **GIVEN** `skills/nextrush-auth/SKILL.md` and the cross-links in `skills/nextrush*/SKILL.md`
- **WHEN** documentation link checks and export-alignment checks run
- **THEN** every referenced symbol, error code, and subpath in `skills/nextrush-auth/SKILL.md` SHALL match the built `@nextrush/auth` and `@nextrush/class` `.d.ts` surfaces with zero broken links

### Requirement: Application model and security matrix project route-level tenancy coverage
`@nextrush/ax` SHALL project `tenantScoped?: boolean` onto compiled `ApplicationModel['routes'][number]` (true when any effective stage up to and including `StageKind.HANDLER` satisfies `isTenancyStage(stage.fn)`), include `rsec:<method>:<path>:tenant-scoped` in `hashes.securityHash`, and expose additive `tenantScoped: boolean` on `SecurityMatrixRow` and `tenantScoped: number` on `SecurityMatrixSummary` under `nextrush.matrix.v1`.

#### Scenario: Functional and Class tenant-scoped routes appear in matrix() and securityHash
- **GIVEN** an application with a Functional route behind `tenancy.middleware()`, a Class route behind `@UseGuard(tenancy.Guard)` (both lowered and fused), and a public health route with no tenancy stage
- **WHEN** `buildApplicationModel(app)` and `matrix(app)` execute
- **THEN** the Functional and Class tenant routes SHALL report `tenantScoped: true`, the health route SHALL report `tenantScoped: false`, `matrix(app).summary.tenantScoped` SHALL equal the exact count of tenant-scoped routes, and removing `tenancy.middleware()` SHALL deterministically change `model.hashes.securityHash`

#### Scenario: Non-tenant routes report tenantScoped false and existing matrix consumers remain compatible
- **GIVEN** an existing application that does not use `@nextrush/tenancy`
- **WHEN** `matrix(app)` and `matrix(app, { format: 'markdown' })` execute
- **THEN** `schema` SHALL remain `'nextrush.matrix.v1'`, `summary.tenantScoped` SHALL equal `0`, every row SHALL report `tenantScoped: false`, and existing `SecurityMatrixRow` fields and markdown columns SHALL remain intact

### Requirement: AX security analyzer detects auth stages executing before tenancy resolution
`analyzeSecurityPolicy()` (`doctor(app)`) SHALL emit `NR_SEC_AUTH_BEFORE_TENANCY` when any effective pre-handler stage enforcing authentication or authorization (`ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `'authn'`, or `'authz'`) executes at a strictly earlier stage index than an effective stage satisfying `isTenancyStage(stage.fn)` (including `StageKind.HANDLER` for fused Class routes), using `policySeverity` (`'warning'` by default, `'error'` under `strict: true`).

#### Scenario: Functional auth-before-tenancy and mixed global-auth before Class tenancy guard emit NR_SEC_AUTH_BEFORE_TENANCY
- **GIVEN** (a) a Functional router mounting `auth.protect()` before `tenancy.middleware()` (directly or wrapped via `forwardStageMeta`), and (b) an application mounting global `app.use(auth.protect())` before a Class controller decorated with `@UseGuard(tenancy.Guard)` (in both lowered and fused compilation modes)
- **WHEN** `doctor(app)` and `doctor(app, { strict: true })` run
- **THEN** every misordered route SHALL emit `NR_SEC_AUTH_BEFORE_TENANCY` naming the route target and offending stage order with remediation instructions to place tenancy resolution before authentication, with severity `'warning'` by default and `'error'` under `strict: true`

#### Scenario: Valid tenancy-before-auth on functional, lowered Class, and fused Class routes emits zero false positives
- **GIVEN** (a) a Functional router mounting `tenancy.middleware()` before `auth.protect()`, (b) a lowered Class route decorated with `@UseGuard(tenancy.Guard, AuthGuard)`, and (c) a fused Class route (with request-scoped DI or exception filter) decorated with `@UseGuard(tenancy.Guard, AuthGuard)`
- **WHEN** `doctor(app, { strict: true })` runs
- **THEN** none of the three valid routes SHALL emit `NR_SEC_AUTH_BEFORE_TENANCY`
