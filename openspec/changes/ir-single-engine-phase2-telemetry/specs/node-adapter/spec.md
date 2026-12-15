## ADDED Requirements

### Requirement: Node adapter reports exact terminal status to telemetry across timeouts, formatted errors, destroyed sockets, and load shedding

`@nextrush/adapter-node` SHALL notify active request telemetry with the exact terminal HTTP status across `onNodeTimeout` (`504`), formatted `ctx.throw`/`setErrorHandler` errors (`404`/`422`), fallback `500` responses, and synchronous listener throws, MUST NOT emit orphan `onRequestEnd` calls when load shedding rejects a request (`503`) before dispatch, and MUST preserve zero telemetry overhead when telemetry is disabled.

#### Scenario: Node timeout `504`, custom `setErrorHandler(422)`, throwing formatter `500`, and destroyed socket all settle telemetry once
- **GIVEN** a live Node HTTP server with telemetry enabled and `timeout: 50` exposing routes that (a) hang past `50ms`, (b) throw `ctx.throw(404)` and `NextRushError(422)`, (c) hang inside an async `setErrorHandler` past `50ms`, (d) throw inside `setErrorHandler`, and (e) experience client TCP socket destruction mid-async-error-handler
- **WHEN** real TCP/HTTP clients exercise each route
- **THEN** telemetry records `504` (once, with late completion ignored) for both hung handler and hung `setErrorHandler`, `404` and `422` (never `500`) for formatted errors, `500` (once) for the throwing formatter, and cleanly finalizes without socket write errors or leaked deadline timers when the client destroys the TCP socket

#### Scenario: Node load shedding `503` before dispatch emits zero orphan `onRequestEnd` calls
- **GIVEN** a live Node HTTP server with telemetry enabled and `loadShedding` configured to shed excess concurrent requests with `503` before invoking the application handler
- **WHEN** an overloaded burst triggers load shedding
- **THEN** shed requests return `503` without invoking `onRequestEnd` for requests that never called `onRequestStart`, and non-shed requests continue recording complete telemetry lifecycles accurately
