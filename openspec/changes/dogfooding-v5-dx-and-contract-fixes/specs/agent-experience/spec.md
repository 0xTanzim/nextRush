## ADDED Requirements

### Requirement: ValidationError exposes bounded issue-derived default messages and preserves messages across status remapping
`ValidationError` SHALL derive a bounded, human-readable default `message` from its `issues` (formatting only `path` and `message`, capped in count and length, never echoing `received` values) when no explicit message is supplied, and SHALL expose `formatIssues()`. Explicit caller-supplied messages SHALL be returned unchanged, and validation middleware SHALL preserve `ValidationError.message` when remapping status codes (such as `400` to `422`).

#### Scenario: Multi-issue validation failure remapped from 400 to 422 preserves field-level diagnostics
- **GIVEN** a route configured with `validate({ body: schema, query: querySchema }, { errorStatus: 422 })` behind `errorHandler()`
- **WHEN** a client sends a request with both an invalid body field (`email`) and an invalid query parameter (`page`)
- **THEN** the HTTP response SHALL return status `422` with `schema: 'nextrush.error.v1'`, `code: 'VALIDATION_ERROR'`, an `issues` array containing both failures, and a `message` summarizing both `body.email` and `query.page` failures rather than generic `'Validation failed'`

#### Scenario: Explicit custom message survives status remapping
- **GIVEN** a `ValidationError` created with an explicit message (e.g. `'Checkout payload rejected'`) and status `400`
- **WHEN** validation middleware remaps the failure to `errorStatus: 422`
- **THEN** the rejected `ValidationError` SHALL preserve `status: 422`, the original `issues`, and `message: 'Checkout payload rejected'`

#### Scenario: Oversized issue lists and sensitive received values are bounded and excluded from message text
- **GIVEN** a `ValidationError` constructed with `50` issues whose entries include `received: 'sk_live_secret_value'` and very long `message` strings
- **WHEN** `error.message` and `error.formatIssues()` are read or serialized via `toErrorEnvelope()`
- **THEN** the formatted message SHALL remain bounded within the documented maximum length with a truncation indicator for omitted issues and SHALL NOT contain the `received` secret value

### Requirement: errorHandler supports typed subclass handlers and safe domain-error mapping
`ErrorHandlerOptions.handlers` SHALL accept concrete and abstract `Error` subclasses with arbitrary constructor parameters without unsafe casts. `ErrorHandlerOptions` SHALL support an optional `mapError(error, ctx)` callback running before logging and status selection; returned or thrown errors SHALL pass through existing production redaction and `ctx.responded` guards, and `errorHandler()` SHALL propagate safe `ctx.state.requestId` when absent.

#### Scenario: Typed subclass handler and mapError run together with production 5xx redaction
- **GIVEN** an application running with `errorHandler({ isProduction: true, handlers, mapError })` where `handlers` registers a subclass `new (id: string) => DomainNotFoundError` without casts, and `mapError` maps `DomainRuleError` to a `422` error while leaving unexpected `DatabaseError` unmapped
- **WHEN** one route throws `DomainNotFoundError('u_1')`, a second throws `DomainRuleError('Quota exceeded')`, and a third throws `DatabaseError('SELECT password FROM users')`
- **THEN** the first route SHALL invoke its typed handler cleanly, the second SHALL return `422` with `'Quota exceeded'` in the `nextrush.error.v1` envelope, and the third SHALL fail closed as `500` with `message: 'Internal Server Error'` and zero leaked SQL details

#### Scenario: Throwing mapError fails closed without bypassing redaction or double-responding
- **GIVEN** an application with `errorHandler({ isProduction: true, mapError })` where `mapError` throws an unexpected internal `Error('mapper crash')` (or where the response has already been sent)
- **WHEN** a route handler throws a domain error
- **THEN** `errorHandler()` SHALL NOT enter infinite recursion, SHALL NOT emit a second response if `ctx.responded` is already `true`, and otherwise SHALL respond with a redacted `500` `nextrush.error.v1` envelope

### Requirement: notFoundHandler supports optional custom response rendering without overwriting answered requests
`notFoundHandler()` SHALL remain backwards-compatible with `notFoundHandler(message?: string)` and accept `{ message?: string; render?: (ctx: Context) => unknown }` as the single owner for custom unmatched-`404` envelopes. Custom rendering SHALL run only when `!ctx.responded && ctx.status === 404`, skip auto-writing `ctx.json(undefined)` if the renderer already wrote the response, propagate throwing renderers to `errorHandler()`, and attach safe `ctx.state.requestId` on default envelopes.

#### Scenario: Unmatched route uses custom 404 envelope while matched 200 and handled 404 are untouched
- **GIVEN** an application with `errorHandler()`, `notFoundHandler({ render: (ctx) => ({ ok: false, error: 'Not found', path: ctx.path }) })`, a route returning `200`, and a route explicitly answering `ctx.json({ custom: true }, 404)`
- **WHEN** clients request an unmatched path, the `200` route, and the route that already answered `404`
- **THEN** the unmatched path SHALL receive `404` with `{ ok: false, error: 'Not found', path: ... }`, the `200` route SHALL return its `200` response unchanged, and the route that already answered `404` SHALL keep `{ custom: true }` with zero double-response errors

#### Scenario: String overload preserves canonical nextrush.error.v1 404 envelope
- **GIVEN** an application configured with `notFoundHandler('Route missing')`
- **WHEN** a client requests an unmatched path
- **THEN** the response SHALL be `404` with `schema: 'nextrush.error.v1'`, `code: 'NOT_FOUND'`, `message: 'Route missing'`, and active `traceId` when available

### Requirement: Functional-track guidance documents global validation status, error mapping, and reusable guards
`skills/nextrush-functional/SKILL.md` SHALL document `createValidate({ errorStatus })`, `errorHandler({ validationErrorStatus, mapError })`, `notFoundHandler()`, and a concise `createGuard()` middleware pattern so consumers can enforce uniform status codes and authorization checks without duplicating wrapper functions per route module.

#### Scenario: Guidance covers the golden path without referencing removed packages
- **GIVEN** a reader or agent consulting `skills/nextrush-functional/SKILL.md`
- **WHEN** they follow the error, validation, and guard examples
- **THEN** the examples SHALL use current v5 APIs (`createValidate`, `errorHandler`, `notFoundHandler`, `@nextrush/telemetry` / `@nextrush/observe`), contain zero references to removed `@nextrush/timer`, and demonstrate reusable guard composition
