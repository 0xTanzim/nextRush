# Spec Delta

## ADDED Requirements

### Requirement: Next.js App Router catch-all, body, cancellation, and multi-cookie parity
`@nextrush/adapter-nextjs` SHALL preserve NextRush routing and response contracts across App Router edge cases: optional catch-all params, pre-consumed or empty request bodies, mid-stream reader cancellation, multiple `Set-Cookie` values, and trusted versus untrusted proxy hops.

#### Scenario: Optional catch-all parameter normalization
- **GIVEN** a route mounted through `[[...route]]` at the root, at a single segment, and at multiple segments
- **WHEN** the handler receives `undefined`, `[]`, `['a']`, or `['a', 'b']`, including URL-encoded `%2F` and trailing slashes
- **THEN** NextRush SHALL derive the same normalized path and params it derives for the equivalent direct request, without stripping or duplicating mount prefixes

#### Scenario: Pre-consumed or empty request body
- **GIVEN** a `POST` whose `Request` body was already consumed by upstream code, or a `POST` with an empty body
- **WHEN** the handler reads the body
- **THEN** it SHALL observe the documented empty/consumed result without an unhandled "body already used" error and without hanging the request

#### Scenario: Client cancels a streaming response
- **GIVEN** a streaming handler and a client that aborts mid-stream
- **WHEN** the `ReadableStream` reader is cancelled or the `AbortSignal` fires
- **THEN** cancellation SHALL propagate to the handler, stream cleanup SHALL run once, and the adapter SHALL NOT throw after the response is closed

#### Scenario: Multiple Set-Cookie values survive translation
- **GIVEN** a handler that sets more than one `Set-Cookie` header
- **WHEN** the response crosses the Next.js bridge
- **THEN** every cookie value SHALL be preserved as a separate `Set-Cookie` entry and none SHALL be comma-joined into a corrupted value

#### Scenario: Proxy hop trust is explicit
- **GIVEN** requests carrying `x-forwarded-for` from an untrusted peer and from a peer inside the configured trusted hop list
- **WHEN** the adapter resolves `ctx.ip`
- **THEN** the untrusted header SHALL NOT be believed, the trusted hop SHALL be resolved per the documented rule, and the behavior SHALL match the other Web adapters

#### Scenario: Malformed URL and header input
- **GIVEN** a malformed request URL or hostile header values
- **WHEN** the route handler runs
- **THEN** the adapter SHALL answer with a defined error response rather than throwing an unhandled exception or leaving the request unanswered
