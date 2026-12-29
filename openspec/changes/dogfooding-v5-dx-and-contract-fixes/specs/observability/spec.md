## ADDED Requirements

### Requirement: Request logger reuses validated request-id state without mutating incoming headers
`logger()` and `attachLogger()` SHALL check own-property string values from `ctx.state[stateKey]` (default `'requestId'`) FIRST, then incoming request headers, then mint a new ID (if enabled), without mutating `ctx.headers`. State values MUST pass correlation-ID safety validation before use, and unsafe `stateKey` names (`__proto__`, `prototype`, `constructor`) SHALL be rejected at construction.

#### Scenario: Pairing requestId() with logger() or attachLogger() emits one consistent ID
- **GIVEN** an application mounting `requestId()` followed by `logger()` (and separately `requestId({ stateKey: 'correlationId' })` followed by `attachLogger({ stateKey: 'correlationId', correlationIdHeader: 'x-correlation-id' })`)
- **WHEN** a client sends a request with no incoming `x-request-id` header
- **THEN** `ctx.state.requestId`, `ctx.log.getCorrelationId()`, emitted log records, and the response `x-request-id` header SHALL all carry the exact same generated ID, and incoming `ctx.headers` SHALL NOT be mutated

#### Scenario: Upstream requestId state defeats spoofed incoming headers while unsafe state values are rejected
- **GIVEN** a request carrying a spoofed incoming header `'x-request-id': 'attacker-spoofed'` alongside trusted `ctx.state.requestId = 'server-minted-id'`, and a second request with no incoming header where `ctx.state.requestId` contains CRLF (`'bad\r\nid'`) or exceeds `128` characters
- **WHEN** `logger()` runs on both requests
- **THEN** the first request SHALL preserve `'server-minted-id'` (state precedence defeats spoofing when `requestId({ trustIncoming: false })` ran), and the second request SHALL reject the unsafe state value, generate a fresh safe correlation ID, and emit zero CRLF characters in headers or logs

#### Scenario: Dangerous stateKey is rejected at construction
- **GIVEN** a caller passing `stateKey: '__proto__'`, `'prototype'`, or `'constructor'` to `logger()` or `attachLogger()`
- **WHEN** the middleware is constructed
- **THEN** construction SHALL throw an explicit configuration error before any request is handled

#### Scenario: Concurrent requests keep requestId-derived correlation IDs isolated
- **GIVEN** `20` concurrent requests passing through `requestId()` and `logger()` with distinct IDs
- **WHEN** handlers complete out of order and log asynchronously
- **THEN** each response header and log entry SHALL contain only its own request's ID with zero cross-request bleed

### Requirement: Removed @nextrush/timer package carries an explicit migration notice to @nextrush/telemetry
The deprecation and release documentation for NextRush v5 SHALL record that `@nextrush/timer` is removed and direct consumers to `responseTime()` / `serverTiming()` in `@nextrush/telemetry` or `@nextrush/observe`, with the corresponding npm deprecation command recorded in the release checklist.

#### Scenario: Release and migration guidance identify the replacement API accurately
- **GIVEN** a consumer migrating from `@nextrush/timer@1.0.2` (pinned to `@nextrush/types@^4.1.0`) to NextRush v5
- **WHEN** they consult the migration docs or `nextrush/errors.json` migrations metadata
- **THEN** the documentation SHALL state `@nextrush/timer` was removed in v5 and name `responseTime()` and `serverTiming()` from `@nextrush/telemetry` (or `@nextrush/observe`) as the replacement
