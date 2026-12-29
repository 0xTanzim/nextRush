## ADDED Requirements

### Requirement: Fetch invocation moves off `@nextrush/core` to `toFetchHandler(app)` and `testRequest(app)`
`@nextrush/core` SHALL NOT import `@nextrush/runtime/web` or expose `app.fetch` on `Application`. Fetch-API invocation SHALL live in `toFetchHandler(app)` (`@nextrush/runtime/web` and `nextrush/fetch`) and `testRequest(app)` (`@nextrush/testing`), and `nextrush` root SHALL NOT eagerly import `@nextrush/adapter-node`.

#### Scenario: Importing `createApp` from `@nextrush/core` or `nextrush` pulls zero Web runner or Node adapter code
- **GIVEN** an entry importing `{ createApp, createRouter }` from `nextrush` (or `@nextrush/core` + `@nextrush/router`)
- **WHEN** bundled with `esbuild --bundle --minify --metafile`
- **THEN** neither `@nextrush/runtime/web` nor `@nextrush/adapter-node` appears in the bundle metafile, while `toFetchHandler(app)` from `nextrush/fetch` serves Web `Request -> Response` identically

### Requirement: Streaming helpers are standalone pure functions in `@nextrush/stream`
`@nextrush/stream` SHALL expose standalone pure functions `stream(ctx, fn)`, `sse(ctx, fn)`, and `ndjson(ctx, fn)` so applications that do not stream pay `0 B` of `@nextrush/stream` without `loadCoreStreams()` in `@nextrush/core` or adapters.

#### Scenario: Non-streaming app bundles `0 B` of `@nextrush/stream` while streaming app delivers ordered SSE/NDJSON/byte streams
- **GIVEN** a plain JSON `GET /health` app and an SSE app calling `sse(ctx, async (w) => { ... })` from `@nextrush/stream`
- **WHEN** both are bundled and executed on Node, Bun, and Deno
- **THEN** the plain app's bundle contains `0 B` of `@nextrush/stream`, and the SSE app streams ordered events and cleans up on `ctx.signal` abort

### Requirement: Default `Application` is immutable after `close()` while `createRestartableApp()` provides opt-in reboot replay
By default, `Application.close()` SHALL run the full teardown DAG and mark the application permanently closed without bundling the router replay VM (`ADR-0044` Call 1 amendment). Applications requiring multi-cycle `ready() -> close() -> ready()` reboot SHALL opt into `createRestartableApp()`.

#### Scenario: Default closed app rejects subsequent `ready()` cleanly while `createRestartableApp()` restores baseline mounts across 3+ reboots
- **GIVEN** a default `createApp()` and an opt-in `createRestartableApp()` both registering extensions and mounted routers
- **WHEN** `ready()` then `close()` then `ready()` is invoked on each
- **THEN** the default app executes all `onClose`/destroy hooks and rejects the second `ready()` with a structured `NextRushError`, whereas `createRestartableApp()` replays baseline mounts cleanly across 3+ cycles

### Requirement: Cold compiler modules (`PlanBuilder`, `telemetry-envelope`, `inline-contract`, `@nextrush/schema`) are evicted from default `@nextrush/core`
A plain application importing `{ createApp }` from `@nextrush/core` without `@nextrush/core/compiler` SHALL NOT include `PlanBuilder`, `telemetry-envelope`, `inline-contract`, or `@nextrush/schema` in its production bundle while retaining always-on `IR-INV-01/02/03/04/07/08/09/10/11` verification.

#### Scenario: Plain `@nextrush/core` app bundles zero bytes of `PlanBuilder` or `@nextrush/schema` while still failing closed on `IR-INV-08`
- **GIVEN** a plain app with zero `@nextrush/core/compiler` imports
- **WHEN** bundled with `esbuild --bundle --minify --metafile` and tested with an `authz`-before-`authn` route
- **THEN** `plan-builder`, `telemetry-envelope`, `inline-contract`, and `@nextrush/schema` are absent from the bundle, and compilation still throws `NR_IR_INVARIANT_VIOLATION` (`IR-INV-08`)
