## MODIFIED Requirements

### Requirement: A request is never left unanswered

When the error path itself fails to produce a response, the framework SHALL supply a minimal `500` response rather than leaving a hanging socket or empty body, serialize hostile error payloads safely, restore stripped mount prefixes on `ctx.path` before `app.setErrorHandler` runs, and keep handler deadlines armed during async error handling across timeout-capable adapters.

#### Scenario: An error handler that forgets to respond still answers the client

- **WHEN** a custom error handler completes without writing a response
- **THEN** the client receives a 500 with a JSON body

#### Scenario: A failing error handler still answers the client

- **WHEN** the error handler itself throws while writing its response
- **THEN** the framework supplies the minimal 500 body and the client is answered

#### Scenario: No path produces an empty 200

- **WHEN** any of the failure paths above is exercised on any adapter
- **THEN** the status is not 200, the body is not empty, and the response arrives promptly rather
  than after a socket timeout

#### Scenario: Structured error detail is hostile but serializable
- **GIVEN** a thrown error whose exposed detail object contains a `BigInt`, a circular reference, or a throwing getter
- **WHEN** the default error responder serializes it
- **THEN** it SHALL NOT throw, the client SHALL receive the original error status and a JSON body, and the response SHALL NOT degrade to a bodyless response or a generic 500

#### Scenario: Mounted route async throw restores `ctx.path` before `app.setErrorHandler` observes it across all adapters
- **GIVEN** an application mounting a sub-router at `/api/v1` with an async route `GET /orders/:id` that rejects after an awaited tick, and an `app.setErrorHandler()` returning `{ observedPath: ctx.path }` with status `500`
- **WHEN** `GET /api/v1/orders/99` executes across Node, Bun (native & fallback), Deno, and Edge conformance drivers
- **THEN** every adapter restores `ctx.path` before invoking `app.setErrorHandler()` and responds with `{ observedPath: '/api/v1/orders/99' }`

#### Scenario: Hung async `app.setErrorHandler` respects the handler timeout across timeout-capable adapters
- **GIVEN** an application configured with a short handler timeout (`handlerTimeout504`) and an async `app.setErrorHandler()` that stalls beyond the timeout before attempting to write a response
- **WHEN** a failing route executes on any timeout-capable conformance driver (Node, Bun, Deno, Edge)
- **THEN** the deadline fires with `504` before the stalled error handler completes, and the late error-handler completion triggers zero duplicate writes or unhandled rejections
