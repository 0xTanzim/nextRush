## ADDED Requirements

### Requirement: Compiled route dispatch records accurate route identity and selective stage spans

Telemetry-observed compiled applications SHALL report matched route identity post-guard and pre-handler using the runtime HTTP method for every matched route (including `trace: false`, automatic `HEAD`, and `ALL` routes), while emitting compile-time stage spans only for traced, non-class-observed stages and eliding redundant global telemetry middleware only when safely envelope-managed without `Server-Timing`.

#### Scenario: Interleaved auth guard short-circuit vs matched route, `trace: false`, `autoHead`, and `ALL` route identity
- **GIVEN** a telemetry-observed application with an interleaved auth guard rejecting unauthenticated requests to `/admin/*` with `401`, a public `GET /health` route marked `{ trace: false }`, a `GET /items/:id` route with automatic `HEAD` derivation, and an `ALL /wildcard` route
- **WHEN** requests hit `/admin/secret` (unauthenticated `401`), `GET /health`, `HEAD /items/42`, and `POST /wildcard`
- **THEN** the blocked `/admin/secret` request NEVER fires a speculative or premature `onRouteMatched` for `/admin/secret` (it aggregates as unmatched); `GET /health` records Tier-1 `onRouteMatched` metrics for `/health` while emitting zero child stage spans; `HEAD /items/42` reports the `HEAD` method ID; and `POST /wildcard` reports the `POST` method ID

#### Scenario: Duplicate-span prevention across class controllers, `childStageSpans: 'none'`, shared middleware, and multiple telemetry instances
- **GIVEN** (a) a telemetry-observed application mixing class-decorated controller routes with functional routes and a shared middleware registered at two distinct pipeline positions with distinct custom names, (b) an instance configured with `childStageSpans: 'none'`, and (c) an application registering a second telemetry middleware instance or a router-level telemetry middleware with `serverTiming: true`
- **WHEN** sampled requests execute across each configuration
- **THEN** class controller routes emit zero duplicate handler spans while preserving service CLS parent trace linkage; `childStageSpans: 'none'` emits zero child stage spans; the shared middleware preserves its per-position name and return/sync behavior without cross-position corruption; and neither the second telemetry instance, router-level telemetry middleware, nor `Server-Timing` header injection is elided

### Requirement: Request telemetry finalizes exactly once with exact settlement status under timeouts, errors, streams, and aborts

Telemetry request lifecycle settlement SHALL invoke `onRequestEnd` at most once per request with the actual terminal status (`404`, `422`, `418`, `499`, `504`, `500`, or `2xx`), MUST isolate pooled carrier state against concurrent requests when a handler resolves late after timeout or abort, MUST detach sampled disconnect listeners without leaks, MUST support stream ownership on both sampled and unsampled requests, and MUST skip sentinel all-zero `traceId` exemplars.

#### Scenario: Timeout `504` racing late handler resolution and concurrent traffic never double-finalizes or corrupts pooled carriers
- **GIVEN** a telemetry-observed application with a `30ms` handler timeout where request A hangs for `100ms` before resolving (or rejecting) while 20 concurrent fast requests execute immediately after the `30ms` timeout fires
- **WHEN** request A times out at `30ms` and later settles at `100ms` concurrently with the fast requests
- **THEN** request A invokes `onRequestEnd` exactly once with status `504`, its late resolution at `100ms` is a clean no-op with zero duplicate `onRequestEnd` calls, and none of the 20 concurrent requests suffer overwritten `token`, `routeId`, or `streamTokens` fields from premature carrier reuse

#### Scenario: Sampled vs unsampled streaming ownership, client disconnect `499`, throwing observer cleanup, and tail-promoted sentinel exemplars
- **GIVEN** (a) sampled (`ratio: 1`) and unsampled (`ratio: 0`) SSE/NDJSON streaming routes, (b) a sampled async route aborted mid-flight by the client, (c) a custom observer whose `onRequestEnd` throws an error, and (d) an unsampled request promoted on slow/error tail sampling with an all-zero sentinel `traceId`
- **WHEN** each scenario executes to completion
- **THEN** both sampled and unsampled streaming routes claim stream ownership so `onRequestEnd` waits for stream completion and records TTFT/stream metrics; the aborted sampled route records `499` and detaches all disconnect listeners leaving zero leaked handles; the throwing `onRequestEnd` still detaches its carrier and listeners inside `finally` while preserving error propagation; and the tail-promoted unsampled request records its metric latency without storing an all-zero `000...` exemplar link

### Requirement: Active telemetry trace identity correlates into error envelopes and structured logs without phantom dispatches

Active sampled telemetry requests SHALL expose their real `traceId` to `@nextrush/errors` error envelopes and `@nextrush/logger` structured records without mock context injection, MUST omit the all-zero sentinel `traceId` on unsampled requests, and Next.js development `404` mount-mismatch diagnostics SHALL inspect routing read-only without emitting phantom telemetry lifecycles.

#### Scenario: Real `createTelemetry()` request correlates sampled `traceId` and suppresses unsampled all-zero sentinel across errors and logs
- **GIVEN** an application wired with real `createTelemetry()` (no manual mock symbol injection), `@nextrush/logger`, and a failing route producing an error envelope under both `ratio: 1` (sampled) and `ratio: 0` (unsampled)
- **WHEN** requests fail on the sampled and unsampled configurations
- **THEN** under `ratio: 1` both the error envelope `traceId` and structured log `trace_id` match the active non-zero W3C trace ID; and under `ratio: 0` neither the error envelope nor structured log emits `'00000000000000000000000000000000'`

#### Scenario: Next.js development `404` mount-mismatch probe emits zero phantom telemetry spans or handler side effects
- **GIVEN** a non-production Next.js adapter wrapping a telemetry-observed application mounted with `GET /items` where `/api/items` triggers a `404` mount-mismatch check
- **WHEN** a client requests `/api/items` in development mode
- **THEN** the client receives `404` and the mount-mismatch warning is logged, while `onRequestStart` and `onRequestEnd` are invoked exactly once (for the real `/api/items` request only) and the `/items` handler is NOT executed as a side-effecting probe
