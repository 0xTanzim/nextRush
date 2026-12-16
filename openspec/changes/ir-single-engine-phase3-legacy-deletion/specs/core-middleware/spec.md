# Core Middleware Specification Delta

## ADDED Requirements

### Requirement: Unified leaf stage and middleware executor preserves core execution semantics across all consumers

The shared middleware and stage executor SHALL preserve identical observable execution semantics whether consumed through `@nextrush/core` or `@nextrush/router`, including onion ordering, tagged before/after stage execution, compile-time `SKIP_ON_BODYLESS` filtering, return-value and thenable settlement, double-response warnings when enabled, synchronous settlement marker propagation, and per-request `next()` isolation.

#### Scenario: Composite onion, `SKIP_ON_BODYLESS`, thenable settlement, and after-stage execution match identically across core and router consumers
- **GIVEN** a route pipeline combining an outer onion middleware, a body parser marked with `SKIP_ON_BODYLESS`, a handler returning a custom thenable resolving to `{ ok: true }`, and an after-stage hook
- **WHEN** both `GET` (bodyless) and `POST` (body-bearing) requests execute through `@nextrush/core` compiled dispatch and standalone `@nextrush/router` dispatch
- **THEN** `GET` skips the bodyless-marked parser while `POST` runs it, the after-stage executes after handler settlement in both cases, the settled JSON response and status match identically, and double-response warnings emit when `warnDoubleResponse` is enabled and stay silent when disabled

#### Scenario: Concurrent double-`next()` invocation and synchronous throws stay isolated per request
- **GIVEN** a composed pipeline serving three concurrent requests where request A invokes `next()` twice, request B throws synchronously inside a middleware stage, and request C completes normally
- **WHEN** all three requests execute concurrently
- **THEN** request A rejects with the multiple-`next()` error, request B returns a rejected promise without escaping synchronously, and request C settles cleanly with `200` and zero cross-request state leakage

### Requirement: Unbaked custom router fallback preserves error delegation, telemetry observation, bodyless skipping, and mount ordering

Applications configured with an unbaked custom `Routable` that omits compiled route tables and compiled matchers SHALL continue dispatching requests with full parity for `SKIP_ON_BODYLESS` filtering, runner-owned vs callback-owned error delegation, telemetry request envelopes, and middleware ordering without requiring the deleted legacy application pipeline compiler.

#### Scenario: Custom `Routable` with `SKIP_ON_BODYLESS`, custom error handler, and telemetry observer preserves full dispatch parity
- **GIVEN** an application created with a custom `Routable` implementing only `routes()` (without `compileRoutes` or `compileMatcher`), a `SKIP_ON_BODYLESS` middleware, a custom `setErrorHandler` returning `418`, and an attached telemetry observer
- **WHEN** requests arrive for (a) `GET /ok`, (b) `POST /ok`, and (c) `GET /fail` throwing an error across both `app.fetch` and `app.callback()`
- **THEN** `GET /ok` skips the bodyless middleware and returns `200`, `POST /ok` executes the bodyless middleware and returns `200`, `GET /fail` reaches the `418` error handler on both entry points with zero unhandled rejection, and the telemetry observer records `onRequestStart` and `onRequestEnd` with the exact final status (`200`/`418`)

#### Scenario: Interleaved middleware around mounted routes maintains security isolation without the legacy pipeline compiler
- **GIVEN** an application registering a global authentication guard, mounting a protected sub-router, and registering a post-mount middleware
- **WHEN** an unauthenticated request targets a route inside the mounted sub-router and an authenticated request targets the same route
- **THEN** the unauthenticated request is rejected by the guard before the sub-router runs and the authenticated request traverses guard -> sub-router -> post-mount middleware in exact registration order

### Requirement: Shared thenable detection and error-coercion helpers preserve domain-specific error contracts

Centralizing thenable detection and canonical error coercion in the shared types layer SHALL preserve hostile-getter safety and structured metadata (`message`, `status`, `code`, `cause`) for core and error consumers while strictly preserving domain-specific error contracts in telemetry span recording, Node request-body handling, stream writes, and dependency-injection lifecycle teardown.

#### Scenario: Hostile getters and non-Error values coerce safely without throwing during inspection
- **GIVEN** thrown non-Error inputs including primitives (`'boom'`, `42`, `null`), a plain object `{ message: 'bad', status: 422, code: 'E_INVALID' }`, and a hostile object whose `message`, `status`, and `code` getters throw
- **WHEN** canonical error coercion converts each thrown value into an `Error`
- **THEN** every input returns an `Error` instance without throwing during property inspection, preserving `message`, `status`, `code`, and original `cause` when readable and falling back safely when getters throw

#### Scenario: Domain-specific error boundaries retain exact message, `name`, `statusCode`, and `cause` semantics
- **GIVEN** non-Error throws occurring inside (a) telemetry span error recording (`{ name: 'CustomFault', message: 'span fail', statusCode: 503, cause: inner }`), (b) Node adapter request-body reading (`{ secret: 'raw' }`), (c) stream controller write failure (`{ raw: 1 }`), and (d) DI teardown hooks
- **WHEN** each subsystem converts the thrown value through its error boundary
- **THEN** telemetry preserves `wrapped.name === 'CustomFault'`, `status === 503`, and nested `cause === inner`; Node request-body reading emits the sanitized `'Request body read failed'` message; stream write failure emits the sanitized `'Stream write failed'` message; and DI teardown preserves its existing error wrapping and `di-leaf` bundle isolation

## MODIFIED Requirements

### Requirement: Integration through the real adapter and router stack is unregressed

With the fast path active, an application whose stack is a single mounted router SHALL serve all
route outcomes correctly through the real Node adapter, and the router's own per-route
multiple-`next()` detection SHALL remain independent and intact. Behavior SHALL be identical across
all adapters, since `compose()` is runtime-agnostic core.

#### Scenario: The single-middleware app serves all route outcomes
- **WHEN** an app mounted as `app.route('/', router)` (single-middleware stack) receives requests for a static route, a param route, a POST route, and an unmatched path
- **THEN** it returns the correct 200 responses (with correct body/params) and a correct 404 for the unmatched path

#### Scenario: 404 fall-through works through the fast path
- **WHEN** the mounted router does not match and calls its tail `next()` once, setting status 404
- **THEN** the single `next()` call resolves (no tail present at the app root) and the adapter finalizes a 404 response

#### Scenario: The router's own multiple-next detection is unaffected
- **WHEN** a route registered with per-route middleware has a layer that calls `next()` twice
- **THEN** the router's shared stage executor (`@nextrush/types/executor`) rejects that double-call independently of the app-level fast path

#### Scenario: Behavior is identical across adapters
- **WHEN** the same single-middleware app behavior is exercised on each supported adapter (Node/Bun/Deno/Edge)
- **THEN** the observable middleware behavior is identical, since `compose()` is shared core
