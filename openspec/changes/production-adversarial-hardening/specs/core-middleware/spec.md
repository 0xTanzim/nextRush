# Spec Delta

## MODIFIED Requirements

### Requirement: Class runtime compile-before-ready rebinding and stage waterfall
`@nextrush/class` SHALL record controller compile descriptors before `app.ready()` so attaching a `TelemetryObserver` after `registerControllers()` but before `app.ready()` automatically recompiles class routes with all 11 canonical stages (`middlewares -> guards -> validators -> interceptors.before -> handler -> interceptors.after -> settle -> filters -> onRequestEnd`) and `@Span` / `@Metric` decorators. A throw from any stage SHALL short-circuit later pre-handler and post-handler stages while still running the exception filter and `onRequestEnd` exactly once, for both `Error` instances and non-`Error` thrown values.

#### Scenario: Telemetry attached after registerControllers() and before ready()
- **GIVEN** a class-based app where `registerControllers()` runs before `app.use(tel.middleware())` and before `app.ready()`
- **WHEN** `app.ready()` completes and a controller route executes
- **THEN** the controller route SHALL emit stage spans matching the 11-stage waterfall and `@Span`/`@Metric` annotations

#### Scenario: Non-Error primitive thrown from a guard or handler
- **GIVEN** a controller whose guard or handler throws `'boom'`, `null`, or `42`
- **WHEN** the route executes
- **THEN** the exception filter SHALL receive a normalized error carrying the original thrown value, `interceptors.after` SHALL NOT run, and `onRequestEnd` SHALL run exactly once with the recorded outcome

#### Scenario: Post-handler interceptor cleanup itself throws
- **GIVEN** a controller whose `interceptors.after` throws after the handler already produced a response
- **WHEN** the route settles
- **THEN** the response SHALL remain the handler's committed response, the cleanup failure SHALL be surfaced through the configured error boundary without a double send, and `onRequestEnd` SHALL run exactly once

## ADDED Requirements

### Requirement: Dependency graph resolution and bounded teardown
`@nextrush/di` SHALL reject unbroken dependency cycles with an ordered `CircularDependencyError`, preserve both the primary failure and a disposal failure in a `SuppressedError`, and bound `shutdown({ timeout })` so one hanging teardown hook cannot prevent the remaining hooks from running.

#### Scenario: Three-to-five node cycle and intersecting figure-8 hybrid
- **GIVEN** a compiled graph containing a 4-node cycle or two cycles sharing a hub node
- **WHEN** the container is compiled or resolved
- **THEN** it SHALL throw `CircularDependencyError` with `code === 'DI_CIRCULAR_DEPENDENCY'` and the exact ordered cycle path, without hanging

#### Scenario: Request-scoped asyncDispose and handler throw in one request
- **GIVEN** a request-scoped service with `[Symbol.asyncDispose]` whose handler also throws
- **WHEN** the request scope is disposed
- **THEN** both failures SHALL be preserved in a `SuppressedError`, the primary handler error SHALL remain inspectable, and disposal SHALL occur in reverse topological order

#### Scenario: One shutdown hook hangs past the timeout
- **GIVEN** shutdown hooks where the first hangs and the second throws synchronously
- **WHEN** `shutdown({ timeout })` runs
- **THEN** a `TeardownTimeoutError` with `code === 'DI_TEARDOWN_TIMEOUT'` SHALL be collected, every remaining hook SHALL still run, and the call SHALL settle within the configured bound

### Requirement: Ambient request context isolation
`@nextrush/cls` SHALL isolate ambient request context per async execution so that concurrent, nested, or rejected flows never observe another flow's keys, and access outside an active store SHALL follow the documented empty/fallback contract instead of leaking a previous context.

#### Scenario: Fifty concurrent jittered request flows
- **GIVEN** fifty concurrent `Promise.all` flows with non-monotonic timer and microtask delays
- **WHEN** each flow reads its ambient keys after the interleaving
- **THEN** every flow SHALL observe only its own exact tenant/request values by reference identity, with zero cross-flow bleed

#### Scenario: Nested scope mutates keys and rejects
- **GIVEN** an outer ambient scope with keys `{ tenant: 'a' }` and an inner scope that mutates the keys then rejects
- **WHEN** the inner flow settles
- **THEN** the outer scope SHALL still read the exact pre-nested values and SHALL NOT observe the inner mutation

#### Scenario: Access outside any active context
- **GIVEN** no active ambient store
- **WHEN** code reads, writes, or binds a context key
- **THEN** the package SHALL return its documented empty/fallback result and SHALL NOT throw an unhandled error or reuse a stale store

### Requirement: Event dispatch failure isolation
`@nextrush/events` SHALL deliver each listener at most once per `emit` even when listeners are added, removed, or registered as `once` during an active dispatch, and SHALL isolate synchronous throws and asynchronous rejections so later listeners still run.

#### Scenario: Listener set mutated during emit
- **GIVEN** an active synchronous or asynchronous `emit`
- **WHEN** a listener registers, removes, or once-registers another listener during dispatch
- **THEN** no sibling listener SHALL be skipped or invoked twice and dispatch SHALL terminate

#### Scenario: Mixed synchronous throw and asynchronous rejection
- **GIVEN** listeners where #1 throws synchronously and #2 rejects asynchronously
- **WHEN** the event is emitted
- **THEN** listener #3 SHALL still run and both failures SHALL be surfaced through the documented error channel without an unhandled rejection

#### Scenario: Unsubscribe and max-listener boundary
- **GIVEN** a subscription that is aborted or unsubscribed during dispatch
- **WHEN** the event is emitted again
- **THEN** the removed listener SHALL receive no further deliveries and the configured max-listener boundary SHALL be enforced deterministically
