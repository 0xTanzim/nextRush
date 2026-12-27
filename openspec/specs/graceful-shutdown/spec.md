# graceful-shutdown

## Purpose

Opt-in, signal-wired graceful shutdown for `serve()`: an optional `gracefulShutdown` field on
`ServeOptions` that wires `SIGTERM`/`SIGINT` (or a specified signal set) to the server's existing
connection-drain `close()` logic, draining in-flight requests within a configurable timeout and
removing its own handler after completing — with zero behavioral change when the option is omitted.

## Requirements

### Requirement: `serve()` supports opt-in signal-wired graceful shutdown
`serve()` SHALL accept an optional `gracefulShutdown` field on `ServeOptions` (boolean, or an
object specifying `signals` and/or `timeout`) that, when truthy, wires `SIGTERM`/`SIGINT` (or the
specified signal set) to the server's existing connection-drain `close()` logic. When the option
is omitted, no signal handler SHALL be installed — behavior identical to today.

#### Scenario: A SIGTERM triggers a clean drain when opted in
- **WHEN** `serve()` is called with `gracefulShutdown: true` and the process later receives
  `SIGTERM`
- **THEN** the server stops accepting new connections, allows in-flight requests to complete
  (up to the configured timeout), then exits — with zero dropped in-flight requests

#### Scenario: No signal handler is installed by default
- **WHEN** `serve()` is called without the `gracefulShutdown` option
- **THEN** no `SIGTERM`/`SIGINT` handler is registered, and the process's default signal
  behavior is unchanged from before this feature existed

#### Scenario: The signal set and timeout are overridable
- **WHEN** `serve()` is called with `gracefulShutdown: { signals: ['SIGTERM'], timeout: 5000 }`
- **THEN** only the specified signal(s) trigger the drain, using the specified timeout instead
  of the default

#### Scenario: The handler is removed after shutdown completes
- **WHEN** a graceful shutdown completes (drain finished, process about to exit)
- **THEN** the signal handler registered for that `serve()` call is removed, so a subsequent
  `serve()` call in the same process does not accumulate duplicate handlers

### Requirement: Application teardown is bounded by a shutdown budget
`app.close()` SHALL bound teardown by one shared monotonic budget, and `serve()`'s drain path SHALL
apply `shutdownTimeout` to both socket drain and teardown. On expiry, `app.close()` MUST resolve,
abort the shared teardown signal, report started units as `TeardownTimeoutError`
(`NR_CORE_TEARDOWN_TIMEOUT`), and report unstarted blocked units as `TeardownBlockedError`
(`NR_CORE_TEARDOWN_BLOCKED`).

#### Scenario: A hung teardown does not hang the process past the budget
- **WHEN** an extension `destroy()` (or a class `onShutdown()`) never resolves and `app.close()` is
  invoked with a teardown budget
- **THEN** `app.close()` resolves within the budget and its result identifies the teardown that
  timed out

#### Scenario: The adapter drain applies the budget to teardown, not only the socket drain
- **WHEN** `serve({ shutdownTimeout })` triggers a drain and a downstream teardown hangs
- **THEN** the overall `close()` returned by `serve()` completes within a bounded multiple of
  `shutdownTimeout` rather than hanging indefinitely, so the process can exit

#### Scenario: Normal teardown completes without waiting out the budget
- **WHEN** all teardown hooks complete promptly
- **THEN** `app.close()` resolves as soon as they finish, without waiting for the budget to elapse

#### Scenario: A single shared monotonic deadline governs chained dependent teardowns
- **GIVEN** extensions `db`, `repo` (`needs: ['db']`), and `worker` (`needs: ['repo']`) are booted,
  each `destroy()` takes 40 ms when not aborted, and `app.close({ timeout: 60 })` is called
- **WHEN** the chained teardowns execute sequentially under the shared deadline
- **THEN** the elapsed time of `app.close()` is bounded by the single 60 ms budget (not 120 ms or
  180 ms), the shared `TeardownContext.signal` is aborted when the budget elapses, the active unit
  at expiry is reported as a `TeardownTimeoutError` (`code: 'NR_CORE_TEARDOWN_TIMEOUT'`), and any
  downstream dependency that never started is reported as a `TeardownBlockedError`
  (`code: 'NR_CORE_TEARDOWN_BLOCKED'`) identifying the blocking unit(s)

#### Scenario: Remaining budget is forwarded through the `@nextrush/class` lifecycle bridge
- **GIVEN** a `@nextrush/class` module with a service implementing `OnShutdown` is registered on an
  application alongside an earlier-tearing-down extension that consumes 40 ms before settling, and
  `app.close({ timeout: 200 })` is invoked
- **WHEN** the class lifecycle extension's `destroy(ctx)` invokes `compiled.shutdown(...)`
- **THEN** `compiled.shutdown` receives a finite `timeout` strictly greater than `0` and strictly
  less than the original `200` ms budget (matching `ctx.remainingMs()` at handoff), rather than
  receiving a `TeardownContext` object or an unreduced budget

#### Scenario: Omitted timeout provides an unbounded non-aborted teardown context
- **GIVEN** an extension registers `destroy(ctx)` inspecting `ctx.signal.aborted`, `ctx.deadlineMs`,
  and `ctx.remainingMs()`
- **WHEN** `app.close()` is called without a `timeout`
- **THEN** `ctx.signal.aborted` is `false`, `ctx.deadlineMs` is `Infinity`, `ctx.remainingMs()` is
  `Infinity`, and `app.close()` awaits completion without installing a timeout timer

### Requirement: Each teardown hook runs in isolation
Teardown units SHALL run isolated from one another per the dependency graph and `onUnitRejection`
policy. Under default `'release-dependents'`, a settled rejection releases dependencies; under
`'block-dependents'`, it blocks them with `reason: 'dependency-rejected'`. A timed-out unit MUST
block its own unstarted dependencies (`reason: 'dependency-timeout'`) without stalling independent
chains, and all teardown errors SHALL be collected and reported.

#### Scenario: A throwing onShutdown does not strand later teardowns
- **WHEN** several services implement `onShutdown()` and the first one invoked throws
- **THEN** every remaining service's `onShutdown()` still runs, and the thrown error is collected
  and reported rather than aborting the teardown loop

#### Scenario: Teardown errors are collected, not swallowed
- **WHEN** one or more teardown hooks reject
- **THEN** `app.close()` reports the collected errors to the caller (and/or the logger) instead of
  discarding them

#### Scenario: Default rejection policy releases dependencies after a dependent throws
- **GIVEN** extension `db` and dependent `worker` (`needs: ['db']`) are booted, and
  `worker.destroy()` rejects with `Error('worker boom')`
- **WHEN** `app.close()` is called without overriding `onUnitRejection`
- **THEN** `db.destroy()` still executes after `worker.destroy()` rejects, and the returned error
  array contains `Error('worker boom')` without any `TeardownBlockedError`

#### Scenario: Strict rejection policy blocks dependencies after a dependent throws
- **GIVEN** extension `db`, dependent `worker` (`needs: ['db']`), and independent extension `cache`
  are booted, and `worker.destroy()` rejects with `Error('worker boom')`
- **WHEN** `app.close({ onUnitRejection: 'block-dependents' })` is called
- **THEN** `db.destroy()` does NOT execute, `cache.destroy()` DOES execute and completes, and the
  returned errors include both `Error('worker boom')` and a `TeardownBlockedError` for `db` with
  `code: 'NR_CORE_TEARDOWN_BLOCKED'`, `blockedBy: ['worker']`, and `reason: 'dependency-rejected'`

#### Scenario: A timed-out dependent blocks its own dependency but does not stall independent chains
- **GIVEN** two independent chains `worker -> db` and `cache -> redis` are booted, `worker.destroy()`
  never resolves, and `cache.destroy()` and `redis.destroy()` resolve within 5 ms each
- **WHEN** `app.close({ timeout: 60 })` is called
- **THEN** both `cache.destroy()` and `redis.destroy()` complete in order (`cache` before `redis`)
  without waiting for `worker` to time out, `db.destroy()` is NOT started, and `app.close()`
  resolves within the budget returning a `TeardownTimeoutError` for `worker` and a
  `TeardownBlockedError` for `db` (`blockedBy: ['worker']`, `reason: 'dependency-timeout'`,
  `remainingMs: 0`)

### Requirement: Long-lived services are disposed by the application lifecycle
A long-lived resource owned by an extension or a registered subsystem (a heartbeat interval, a
background timer, a connection pool) SHALL be released as part of `app.close()`. The application
SHALL expose a teardown-registration hook (`app.onClose(hook)`) that stateful middleware and
subsystems use to register deterministic cleanup, run under the same bounded, isolated teardown as
extension `destroy()`. Any interval or timer that outlives a single request MUST NOT, on its own,
keep the event loop alive (e.g. it is `unref()`'d), so a completed graceful shutdown allows the
process to exit.

#### Scenario: A WebSocket heartbeat is released on shutdown so the process exits
- **WHEN** a WebSocket server with an active heartbeat is used, a graceful shutdown runs to
  completion, and no other work is pending
- **THEN** the heartbeat interval is cleared as part of the app lifecycle and the process exits
  without requiring a manual, out-of-band `close()` call

#### Scenario: Stateful middleware cleanup runs on close
- **WHEN** a stateful middleware (e.g. an in-memory rate-limit store owning a cleanup interval)
  registers cleanup via `app.onClose`, and `app.close()` runs
- **THEN** its cleanup executes deterministically as part of teardown

#### Scenario: An undisposed background timer does not by itself block exit
- **WHEN** a framework-owned interval/timer that outlives a request is created
- **THEN** it is `unref()`'d, so even if a disposal path is missed it does not on its own keep the
  process alive after shutdown

### Requirement: Idle keep-alive connections are released at the start of the drain
When a graceful drain begins, the adapter SHALL close idle keep-alive connections immediately
(rather than only at the force-close timeout) and SHALL advertise connection close on responses
completed during the drain, so an idle keep-alive client does not extend the drain to the full
`shutdownTimeout`.

#### Scenario: An idle keep-alive client does not delay the drain
- **WHEN** a client holds an idle keep-alive connection and a graceful drain begins with no
  in-flight requests
- **THEN** the drain completes promptly (idle connections are closed at drain start) rather than
  waiting for the force-close timeout

#### Scenario: In-flight responses during drain advertise connection close
- **WHEN** a request completes while the server is draining
- **THEN** its response advertises `Connection: close` so the socket is not kept alive for reuse
  during shutdown

### Requirement: Shutdown progress is observable
The shutdown path SHALL surface observable lifecycle signals — at minimum a `draining` state
transition when the drain begins, and, on completion, the teardown outcome (which hooks completed,
and which failed or timed out) — through the application logger and/or an events surface, so an
operator can diagnose a slow or failed shutdown.

#### Scenario: The draining transition is observable
- **WHEN** a graceful drain begins
- **THEN** a `draining` state transition is surfaced (via the logger and/or an events surface) that
  a readiness check or operator tooling can observe

#### Scenario: A timed-out teardown is reported at completion
- **WHEN** a teardown hook times out during shutdown
- **THEN** the shutdown completion surfaces which hook timed out, rather than exiting silently

### Requirement: Bounded telemetry flush and worker termination on shutdown
When telemetry is attached to an application, `app.onClose()` SHALL flush pending telemetry batches within a bounded `2–3 s` deadline (`clearTimeout` in `finally`) and `.unref()` all background flush/watchdog intervals so they never pin the event loop. `@nextrush/telemetry` SHALL NOT spawn a Telemetry Worker Thread or require worker-thread termination on shutdown.

#### Scenario: Shutdown with a blackholed OTLP collector
- **GIVEN** a running application with `@nextrush/otel` exporting to an unresponsive collector
- **WHEN** `SIGTERM` triggers `app.close()`
- **THEN** the telemetry shutdown hook SHALL abort the stalled export at the bounded flush deadline, clear its timeout handle, leave zero pinned background timers, and allow the process to exit cleanly

### Requirement: Extension teardown enforces dependency order over an immutable full-extension graph
The application SHALL snapshot every registered extension (`name`, deduplicated `needs`, order,
`destroy`) at `app.extend()`, including extensions without `destroy()`. At `app.close()`, no
dependency's `destroy()` may start until all direct and transitive dependents settle. Top-level
`app.onClose()` hooks SHALL act as reverse-registration barriers, and cycles MUST fail explicitly
with `TeardownCycleError` (`NR_CORE_TEARDOWN_CYCLE`).

#### Scenario: Async dependent teardown completes before its dependency starts
- **GIVEN** extension `database` and extension `queue` (`needs: ['database']`) are booted, and
  `queue.destroy()` awaits 30 ms before recording `queue:end` while `database.destroy()` records
  `database:start` immediately
- **WHEN** `app.close()` executes
- **THEN** `database:start` is recorded strictly after `queue:end` (never concurrently), and
  `app.close()` returns `[]`

#### Scenario: Diamond dependency waits for every dependent before tearing down the shared root
- **GIVEN** `db` is needed by both `auth` and `billing`, and `api` needs both `auth` and `billing`
  with asynchronous `destroy()` durations where `auth` resolves slower than `billing`
- **WHEN** `app.close()` executes
- **THEN** `api` finishes before either `auth` or `billing` starts, `auth` and `billing` run
  concurrently, and `db` starts only after both `auth` and `billing` have finished

#### Scenario: Transitive dependency ordering holds across an extension without `destroy()`
- **GIVEN** `db` defines `destroy()`, `bus` declares `needs: ['db']` with no `destroy()`, and
  `worker` declares `needs: ['bus']` with an async `destroy()`
- **WHEN** `app.close()` executes
- **THEN** `db.destroy()` does NOT start until `worker.destroy()` has finished, even though `bus`
  has no `destroy()` callback of its own

#### Scenario: Duplicate `needs` entries and post-registration array mutation do not corrupt shutdown
- **GIVEN** a caller passes a mutable array `const deps = ['db', 'db']` as `worker.needs` to
  `app.extend(worker)`, and then mutates `deps.length = 0` before `app.ready()` and `app.close()`
- **WHEN** `app.close()` executes
- **THEN** `worker` is still treated as depending on `db` exactly once, `db.destroy()` runs strictly
  after `worker.destroy()`, and `db.destroy()` is not stranded by an un-deduplicated dependency count

#### Scenario: Top-level `onClose()` hooks preserve combined reverse-registration barrier order
- **GIVEN** an application registers `ext-1`, top-level `hook-1`, `ext-2`, and top-level `hook-2`
  in that order (with no `needs` crossing the barriers)
- **WHEN** `app.ready()` and `app.close()` complete
- **THEN** the observed teardown execution order is exactly `['hook-2', 'ext-2', 'hook-1', 'ext-1']`

#### Scenario: Cyclic extension dependencies report `TeardownCycleError` instead of hanging
- **GIVEN** extension `alpha` declares `needs: ['beta']` and extension `beta` declares
  `needs: ['alpha']`, and `app.ready()` was never called
- **WHEN** `app.close()` is invoked
- **THEN** `app.close()` logs the unbooted-extensions warning, detects the dependency cycle without
  hanging, and returns an error array containing a `TeardownCycleError` with
  `code: 'NR_CORE_TEARDOWN_CYCLE'`

### Requirement: Cooperative `TeardownContext` is delivered to extension `destroy()` on shutdown and rollback
`Extension.destroy` SHALL accept a `TeardownContext` argument providing `signal: AbortSignal`,
`deadlineMs: number`, and `remainingMs(): number`, while continuing to accept existing 0-argument
`destroy()` implementations. `TeardownContext` MUST be supplied both during `app.close()` and during
failed-boot rollback so extensions that inspect `ctx.signal` or `ctx.remainingMs()` never receive
`undefined`.

#### Scenario: Extension `destroy(ctx)` observes abort signal and decremented remaining budget
- **GIVEN** an extension defines `destroy(ctx)` that awaits `ctx.signal`'s `abort` event and
  records `ctx.remainingMs()` before and at abort
- **WHEN** `app.close({ timeout: 50 })` triggers timeout expiry
- **THEN** `ctx.signal.aborted` transitions to `true` when the shared deadline elapses,
  `ctx.remainingMs()` reaches `0`, the extension can clean up cooperatively, and `app.close()`
  resolves within the budget

#### Scenario: Failed boot rollback supplies an unbounded `TeardownContext` to completed extensions
- **GIVEN** extension `extA` defines `destroy(ctx)` that accesses `ctx.signal.aborted` and
  `ctx.remainingMs()` and completes `setup()`, and extension `extB` throws during `setup()`
- **WHEN** `app.ready()` rolls back `extA`
- **THEN** `extA.destroy(ctx)` receives a valid `TeardownContext` with `ctx.signal.aborted === false`
  and `ctx.remainingMs() === Infinity`, throws no `TypeError`, and runs exactly once (a subsequent
  `app.close()` does not invoke `extA.destroy` a second time)

#### Scenario: Existing zero-argument `destroy()` extensions remain compatible
- **GIVEN** an extension implements `destroy()` with zero parameters (such as `@nextrush/websocket`'s
  `createWebSocketExtension()`)
- **WHEN** it is passed to `app.extend()` and `app.close()` executes
- **THEN** TypeScript typechecking succeeds without edits and `destroy()` executes at shutdown in
  dependency order

### Requirement: Extension-owned `onClose()` hooks stay bound to their owning extension across shutdown and rollback
When `app.onClose(hook)` is invoked synchronously or asynchronously while an extension's `setup()`
is executing, that hook SHALL be bound to the owning extension's teardown node rather than appended
as a free top-level barrier. It MUST run in reverse registration order alongside that extension's
`destroy()` only after all dependents of that extension have settled, and MUST be executed and
cleared in reverse order if boot fails and rolls back that extension.

#### Scenario: `onClose()` registered inside `db.setup()` runs after dependent `worker.destroy()`
- **GIVEN** extension `db` calls `host.onClose(() => trace.push('db:onClose'))` inside `setup()`
  and defines `destroy(() => trace.push('db:destroy'))`, and extension `worker` declares
  `needs: ['db']` with `destroy(() => trace.push('worker:destroy'))`
- **WHEN** `app.ready()` completes and `app.close()` executes
- **THEN** `worker:destroy` runs strictly BEFORE both `db:onClose` and `db:destroy`

#### Scenario: Owned `onClose()` hooks execute on failed boot rollback and do not leak to retry
- **GIVEN** extension `db` calls `host.onClose(closePool)` inside `setup()`, a later extension
  `failing` throws during `setup()`, and the caller retries `app.ready()` after fixing `failing`
- **WHEN** the first `app.ready()` rolls back `db` and the subsequent reboot completes and closes
- **THEN** `closePool` is called once during the rollback of the first boot, is NOT retained in the
  app's top-level teardown list for the second boot, and the second boot's `app.close()` does not
  invoke the stale `closePool` hook a second time

### Requirement: Shutdown resets telemetry shutdown registration so reboot re-wires cleanly
When `app.close()` completes cleanup of an application instance, internal telemetry-shutdown
registration state SHALL be reset so that attaching telemetry or rebooting the application instance
does not silently skip registering a new shutdown hook.

#### Scenario: Rebooting an app after `close()` does not suppress telemetry shutdown wiring
- **GIVEN** an application was configured with telemetry shutdown wiring, booted via `app.ready()`,
  and shut down via `app.close()`
- **WHEN** telemetry shutdown wiring is re-attached for a subsequent lifecycle and `app.close()` runs
  again
- **THEN** the newly attached telemetry shutdown hook executes during the second `app.close()`
