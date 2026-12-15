## MODIFIED Requirements

### Requirement: Asynchronous Node request settlement preserves timeout, streaming, single-response, and lazy-raw contracts

`@nextrush/adapter-node` SHALL run in runner-managed error mode invoking `app.formatDispatchError(error, ctx)` while keeping the handler deadline armed (when `timeout > 0` and headers are unsent), enforcing single-settle-per-context isolation, destroyed-socket and `res.headersSent` guards, deferred-step latching, `timeout: 0` bypass, hostile non-`Error` throw resilience, and unmaterialized `ctx.raw`.

#### Scenario: Timeout firing after streaming response headers are already flushed never writes a spurious `504`
- **GIVEN** a Node HTTP server configured with a `50ms` request timeout and an async streaming route that flushes HTTP `200` headers and chunk 1 at `10ms`, then writes chunk 2 and ends the stream at `80ms`
- **WHEN** a real HTTP client requests that route and the `50ms` timeout fires mid-stream while `res.headersSent === true`
- **THEN** the timeout callback detects `res.headersSent` before attempting to claim a `504` response, emits no `ERR_HTTP_HEADERS_SENT` error, and the client receives the complete `200` response body (chunk 1 + chunk 2) cleanly

#### Scenario: Unhandled async rejection on a POST route settles once with `500`, cancels its deadline, and leaves `ctx.raw` unmaterialized
- **GIVEN** a Node HTTP server configured with a `500ms` request timeout and an async `POST /fail` handler that reads JSON via `ctx.body` without ever accessing `ctx.raw` and then rejects with an unhandled error
- **WHEN** a real HTTP client sends `POST /fail` with a JSON payload
- **THEN** the client receives a single formatted `500` JSON error response without hanging, the armed deadline timer is cancelled on settle (no lingering timer firing `500ms` later), and `ctx.raw` remains unallocated for that request

#### Scenario: `timeout: 0` disables deadline arming and deferred-step responses settle without duplicate writes
- **GIVEN** a Node HTTP server configured with `timeout: 0` and an async handler that commits a `201` response and then awaits an additional post-commit step before resolving
- **WHEN** a real HTTP client sends a request to that route
- **THEN** no deadline wheel entry is registered, the client receives `201` exactly once, and the deferred post-commit resolution triggers no duplicate write or unanswered-response fallback

#### Scenario: Runner-managed Node error settlement formats `ctx.throw`, `NextRushError`, sync/async `setErrorHandler`, and hostile throws once
- **GIVEN** a Node HTTP server configured with custom `app.setErrorHandler()` and routes throwing `ctx.throw(404, 'missing')`, `NextRushError(422)`, a raw string `'boom'`, a `Symbol('err')`, `null`, and an object with a throwing `message` getter, plus a route whose `setErrorHandler` itself throws
- **WHEN** real HTTP clients request each route
- **THEN** `ctx.throw(404)` and `NextRushError(422)` produce their exact custom statuses and bodies, hostile non-`Error` payloads and a throwing `setErrorHandler` each settle exactly once to `500` with both original and handler errors logged, `ctx.raw` remains unmaterialized, and zero `unhandledRejection` events occur

#### Scenario: Hung async `setErrorHandler` times out with `504` while deadline remains armed and late completion becomes a no-op
- **GIVEN** a Node HTTP server with `timeout: 60` and an async `app.setErrorHandler()` that awaits `200ms` before attempting to write `ctx.status = 418; ctx.json({ late: true })`
- **WHEN** a real HTTP client requests a failing route while headers are unsent
- **THEN** the handler deadline stays armed during async error formatting, fires at `60ms` responding with `504 Gateway Timeout`, and when the error handler finishes at `200ms`, the late settlement is a clean no-op with zero `ERR_HTTP_HEADERS_SENT` errors

#### Scenario: Client socket destruction mid-async-error-handler and `options.fetch.onError` on Node fail cleanly without double-write or double-log
- **GIVEN** (a) a Node server where a client destroys its TCP socket while an async `setErrorHandler` is still running, and (b) a Node server configured with `options.fetch.onError` and no `_errorHandler`
- **WHEN** the async error handler finishes or times out on the destroyed socket, and when a failing route hits the `fetch.onError`-configured Node app
- **THEN** the destroyed-socket path skips writing to the ended/destroyed stream cleanly with zero uncaught errors and cancels its deadline, and the `fetch.onError`-configured Node app logs the rejection once and answers `500`
