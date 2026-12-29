# core-middleware

## Purpose

The `@nextrush/core` middleware-composition engine (`compose()`) and its execution contract:
Koa-style onion ordering, the guarded `next()` (single-call detection, error propagation,
double-response warning), per-invocation state isolation under concurrency, and the
allocation-lighter single-middleware fast path — all held byte-identical across the general,
empty, and single-entry paths and across every adapter, since `compose()` is runtime-agnostic core.

## Requirements

### Requirement: `compose()` provides an allocation-lighter path for a single-middleware stack

`@nextrush/core`'s `compose()` SHALL provide a dedicated execution path when the composed stack
contains exactly one middleware (`len === 1`) that avoids allocating the recursive `dispatch`
function closure and the per-call index-comparison used by the general path, while remaining a
valid `ComposedMiddleware` with the `(ctx, next?) => Promise<void>` signature. The `len === 0`
empty path and the `len >= 2` general path SHALL be unchanged.

#### Scenario: A single middleware executes and produces its response
- **WHEN** `compose([mw])` is invoked with a context and `mw` writes a response
- **THEN** the response is produced and the composed function resolves, identical to the general path

#### Scenario: The fast path does not allocate the recursive dispatch closure
- **WHEN** the `len === 1` path is exercised under allocation instrumentation / a micro-benchmark
- **THEN** no recursive `dispatch` function closure is allocated per invocation (only the single guarded `next` thunk)

#### Scenario: The empty stack still uses the existing zero-middleware path
- **WHEN** `compose([])` is invoked
- **THEN** it behaves exactly as before this change (calls the tail `next` or resolves)

#### Scenario: A two-middleware stack still uses the unchanged general path
- **WHEN** `compose([a, b])` is invoked
- **THEN** it runs the general `dispatch`-based path with behavior unchanged from before this change

#### Scenario: The single middleware need not be the router
- **WHEN** the one middleware is an arbitrary user middleware (e.g. a lone `app.use(fn)` with no routes)
- **THEN** the fast path runs it correctly, not only when the middleware is `router.routes()`

### Requirement: `next()` call-count semantics are preserved on the fast path

On the single-middleware fast path, calling the `next` function MORE THAN ONCE SHALL reject with an
`Error` whose message is exactly `next() called multiple times`, and calling it zero or one time
SHALL behave identically to the general path. The multiple-call guard SHALL be tracked with
per-invocation state.

#### Scenario: next() called exactly once advances the chain
- **WHEN** the middleware calls `next()` once
- **THEN** the tail `next` runs (or the call resolves if there is no tail), and control returns to the middleware after it (onion before/after ordering preserved)

#### Scenario: next() called zero times settles without invoking the tail
- **WHEN** the middleware responds and never calls `next()`
- **THEN** the composed function resolves and the tail `next` is never invoked

#### Scenario: next() called twice synchronously rejects the second call
- **WHEN** the middleware calls `next()` twice in the same tick
- **THEN** the second call rejects with `Error('next() called multiple times')`

#### Scenario: next() called three times rejects every call after the first
- **WHEN** the middleware calls `next()` three times
- **THEN** the first advances the chain and both the second and third calls reject with `next() called multiple times`

#### Scenario: next() called n times (n greater than 3) rejects every call after the first
- **WHEN** the middleware calls `next()` n times for an arbitrary n greater than 3
- **THEN** exactly the first call advances the chain and all n minus one subsequent calls reject with `next() called multiple times`

#### Scenario: next() called twice with an await in between rejects the second call
- **WHEN** the middleware calls `await next()`, then calls `next()` again afterward
- **THEN** the second call rejects with `next() called multiple times`

#### Scenario: The rejection message is byte-identical to the general path
- **WHEN** a double-`next()` rejection occurs on both the fast path and the general path
- **THEN** both reject with an `Error` whose message string is exactly `next() called multiple times`

### Requirement: `ctx.next()` and the `next` argument advance the same guarded chain

On the fast path, `ctx.next()` (via `ctx.setNext`) and the `next` function passed as the
middleware's second argument SHALL resolve to the SAME guarded thunk, so a multiple-call is
detected regardless of which surface each call came through. A context that does not implement
`setNext` SHALL still execute correctly via the `next` argument.

#### Scenario: ctx.next() advances the same chain as the argument
- **WHEN** the middleware calls `ctx.next()` instead of the `next` argument
- **THEN** the tail chain advances exactly as if the `next` argument had been called

#### Scenario: A call via the argument then via ctx.next() is detected as a double-call
- **WHEN** the middleware calls the `next` argument once, then calls `ctx.next()`
- **THEN** the second call (`ctx.next()`) rejects with `next() called multiple times`

#### Scenario: A call via ctx.next() then via the argument is detected as a double-call
- **WHEN** the middleware calls `ctx.next()` once, then calls the `next` argument
- **THEN** the second call (the argument) rejects with `next() called multiple times`

#### Scenario: A context without setNext still runs via the argument
- **WHEN** the context does not implement `setNext`
- **THEN** the fast path invokes the middleware with the `next` argument and does not throw for the missing `setNext`

### Requirement: Error propagation is preserved on the fast path

On the fast path, a synchronous throw from the middleware SHALL become a rejected promise (never an
uncaught synchronous throw out of `compose()`), a returned rejected promise SHALL propagate, and a
thrown non-`Error` value SHALL be wrapped in `new Error(String(value))` — identical to the general
path.

#### Scenario: A synchronous throw becomes a rejected promise
- **WHEN** the middleware throws synchronously
- **THEN** the composed function returns a rejected promise (it does not throw synchronously)

#### Scenario: A returned rejected promise propagates
- **WHEN** the middleware returns a rejected promise
- **THEN** the composed function rejects with that same reason

#### Scenario: A thrown non-Error value is wrapped as an Error
- **WHEN** the middleware throws a non-`Error` (string, number, null, undefined, or object)
- **THEN** the rejection is an `Error` whose message equals `String(thrownValue)`, matching the general path

#### Scenario: An error from the tail next propagates back through the middleware
- **WHEN** the middleware calls `await next()` and the tail rejects
- **THEN** that rejection propagates back through the awaiting middleware and out of the composed function

#### Scenario: The rejection reaches the application error handler
- **WHEN** the fast path is used via `Application.callback()` and the middleware throws
- **THEN** the error is routed to the configured/default error handler, not left unhandled — regardless of whether `callback()` implements this via a `try`/`catch` or a `.then()` rejection handler

### Requirement: The double-response warning is preserved on the fast path

When double-response warning is enabled (non-production), a middleware that has already committed a
response and then calls `next()` SHALL emit the same warning the general path emits (including the
index-0 reference). When disabled (production), no warning SHALL be emitted. A middleware that writes
a header or replaces the body after `await next()` SHALL NOT trigger this warning: a post-handler
write to a response the handler committed is the supported recorded-response case, not a second
response.

#### Scenario: Responding then calling next() warns in non-production
- **WHEN** `warnDoubleResponse` is enabled, the middleware sends a response, then calls `next()`
- **THEN** a warning is emitted whose text matches the general path's warning (referencing index 0)

#### Scenario: No warning is emitted in production
- **WHEN** `warnDoubleResponse` is disabled (production) and the middleware responds then calls `next()`
- **THEN** no warning is emitted

#### Scenario: A post-handler header write is not a double response
- **WHEN** a middleware calls `await next()`, the handler commits a response, and the middleware then
  sets a response header
- **THEN** no double-response warning is emitted, and the write reaches the flushed response

#### Scenario: A post-handler body rewrite is not a double response
- **WHEN** a middleware calls `await next()`, the handler commits a response, and the middleware then
  replaces the recorded body
- **THEN** no double-response warning is emitted, and the flushed response carries the new body

### Requirement: Per-request state is isolated across concurrent invocations

The fast path's multiple-`next()` guard SHALL be per-invocation state, never shared across
requests. Concurrent invocations of the same composed function SHALL not affect one another's
call-count tracking or response state.

#### Scenario: A double-caller does not corrupt a concurrent single-caller
- **WHEN** two invocations of the same composed function run concurrently, one calling `next()` twice and one calling it once
- **THEN** only the double-caller's second call rejects; the single-caller resolves normally, with no cross-talk

#### Scenario: High-concurrency mix keeps guards independent
- **WHEN** many invocations run interleaved, half of them calling `next()` twice and half once
- **THEN** exactly the double-callers reject and exactly the single-callers succeed, with per-invocation counts independent

#### Scenario: Interleaved async execution keeps state isolated
- **WHEN** invocation A calls `await next()` into a slow tail while invocation B runs to completion
- **THEN** A's and B's guard/response state remain independent and neither observes the other's state

### Requirement: The fast path is behaviorally identical to the general path

For every scenario expressible on both paths, the single-middleware fast path SHALL produce
observably identical results to the general path — the same resolution/ordering, the same rejection
messages, and the same warning text. This parity SHALL be asserted by a shared test matrix that
runs the same middleware behaviors through both paths.

#### Scenario: The same behavior yields identical results on both paths
- **WHEN** a given middleware behavior is run through the fast path (a one-entry stack) and through the general path (a forced multi-entry stack with a transparent passthrough)
- **THEN** the observable outcome — resolved value, execution ordering, any rejection message, any warning text — is identical

#### Scenario: The parity matrix covers call-count, error, and warning cases
- **WHEN** the parity matrix runs the next()-count, error-propagation, and double-response cases through both paths
- **THEN** each case produces identical observable results on both paths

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
- **THEN** the router's shared stage executor (`@nextrush/stage/exec`) rejects that double-call independently of the app-level fast path

#### Scenario: Behavior is identical across adapters
- **WHEN** the same single-middleware app behavior is exercised on each supported adapter (Node/Bun/Deno/Edge)
- **THEN** the observable middleware behavior is identical, since `compose()` is shared core

### Requirement: The optimization is validated by benchmark and coverage gates

The change SHALL be accepted only when its performance claim is measured and its correctness is
covered. A no-measurable-gain result SHALL park or revert the change rather than merge it on
aesthetics.

#### Scenario: An allocation micro-benchmark documents the closure removal
- **WHEN** the allocation micro-benchmark runs against the `len === 1` path
- **THEN** it shows the recursive `dispatch` closure is no longer allocated per invocation

#### Scenario: Response parity is unaffected
- **WHEN** `pnpm bench:validate` runs across all benchmark servers
- **THEN** response bodies and Content-Type remain byte-identical (the fast path changes no output)

#### Scenario: The full-profile A/B shows no regression
- **WHEN** `pnpm bench:compare --profile full` (5 runs, CPU-pinned) is run before and after on Hello World and Route Params
- **THEN** there is no RPS regression beyond stddev; a regression fails the gate

#### Scenario: Coverage is maintained and the new branch is covered
- **WHEN** the test suite runs with coverage
- **THEN** per-package line coverage stays at or above 90% and the new `len === 1` branch is covered

### Requirement: Composed middleware never drops a thenable return

`compose()` MAY return a shared already-resolved promise instead of a freshly-allocated one when a
middleware returns `undefined`, but it SHALL NOT substitute a resolved promise for any other return
value. A return value that is a promise, a non-Promise thenable, or any defined non-thenable value
SHALL be adopted such that the composed promise settles only after that value has settled.

Testing a middleware's return with `instanceof Promise` (or any check that classifies a non-Promise
thenable as "not a promise") is forbidden, because it would discard that thenable's pending work and
resolve the request early.

#### Scenario: A non-Promise thenable's work is awaited

- **WHEN** a middleware returns a non-Promise thenable that settles asynchronously
- **THEN** the composed middleware's promise does not settle until that thenable has settled, and
  any side effect the thenable performs before settling has already happened

#### Scenario: A falsy-but-defined return is preserved, not collapsed

- **WHEN** a middleware returns `null`, `false`, `0`, or `''`
- **THEN** the composed promise resolves with that exact value — it is not treated as `undefined`
  and not replaced with a shared resolved promise

#### Scenario: An undefined return still yields a resolved promise

- **WHEN** a synchronous middleware returns `undefined`
- **THEN** the composed middleware returns an already-resolved promise whose resolved value is
  `undefined`, and awaiting it completes without an extra observable delay beyond one microtask

#### Scenario: Reusing a resolved sentinel across concurrent requests is safe

- **WHEN** many concurrent composed invocations each return the same shared resolved promise
- **THEN** each caller's continuation runs exactly once, and no caller observes another caller's
  continuation or ordering

### Requirement: `ctx.cookies` is a first-class, always-present Context capability

The `Context` contract SHALL expose `cookies` as a required (never optional, never `undefined`)
property typed as the cookie capability: `get`, `set`, `delete`, `all`, `has`, and a nested `signed`
sub-capability with `get`, `set`, `delete`. The property MUST exist on every context built by every
adapter (Node, Bun, Deno, Edge) before any cookie middleware runs, and merely reading or inspecting
the property MUST NOT throw. The capability is activated when the `cookies()` middleware runs; the
type system MUST require no cast for `ctx.cookies.get/set/delete/all/has`.

#### Scenario: The capability exists on every adapter before any middleware runs
- **WHEN** a request context is built by the Node, Bun, Deno, or Edge adapter and no cookie middleware has run
- **THEN** `ctx.cookies` is a defined object on all four adapters and reading the property does not throw

#### Scenario: The type is never optional
- **WHEN** application code accesses `ctx.cookies` under strict TypeScript
- **THEN** the type is non-optional, and `ctx.cookies.get('x')` typechecks without a cast or optional chaining

#### Scenario: Inspecting the uninitialized capability is safe
- **WHEN** application code logs or inspects `ctx.cookies` (e.g. `console.log(ctx.cookies)`) without the cookie middleware
- **THEN** no error is thrown; only invoking an operation (see the diagnostic requirement) throws

### Requirement: Uninitialized cookie operations throw an actionable diagnostic

When no `cookies()` middleware has run for the request, every operation on `ctx.cookies` —
`get`, `set`, `delete`, `all`, `has`, and every `signed` operation — SHALL throw a
`CapabilityNotInitializedError` (a `NextRushError`) whose `code` is `COOKIES_NOT_INITIALIZED`
and whose `message` answers four things: WHAT was called, WHY the capability is unavailable,
HOW to fix it (register `cookies()`), and WHERE to learn more (the cookies reference docs). The
error SHALL carry HTTP status `500` and `expose: false`, and MUST never serialize installation
instructions or internal paths to the client.

#### Scenario: get() throws the diagnostic when cookies() never ran
- **WHEN** a handler calls `ctx.cookies.get('session')` and no cookie middleware ran for the request
- **THEN** it throws `CapabilityNotInitializedError` with `code === 'COOKIES_NOT_INITIALIZED'`

#### Scenario: set() throws the diagnostic when cookies() never ran
- **WHEN** a handler calls `ctx.cookies.set('a', 'b')` and no cookie middleware ran for the request
- **THEN** it throws `CapabilityNotInitializedError` with `code === 'COOKIES_NOT_INITIALIZED'`

#### Scenario: delete(), all(), and has() throw the diagnostic when cookies() never ran
- **WHEN** a handler calls `ctx.cookies.delete('a')`, `ctx.cookies.all()`, or `ctx.cookies.has('a')` with no cookie middleware
- **THEN** each call throws `CapabilityNotInitializedError` with `code === 'COOKIES_NOT_INITIALIZED'`

#### Scenario: The diagnostic names the called operation and the fix
- **WHEN** `ctx.cookies.get('session')` throws the diagnostic
- **THEN** the message includes the operation that was called (e.g. `ctx.cookies.get("session")`), states that no cookie middleware ran, shows the fix (`import { cookies } from '@nextrush/cookies'; app.use(cookies());`), lists likely causes (not registered, registered after the route, conditionally skipped), and includes the docs URL

#### Scenario: The diagnostic is a developer error, never client-visible
- **WHEN** the diagnostic error propagates to the framework error handler
- **THEN** the client response is a generic 500 with `expose: false` and contains none of the diagnostic's message text

#### Scenario: The same diagnostic fires when the middleware was registered after the route
- **WHEN** the middleware chain for the request runs without the cookie middleware (e.g. it is registered after a route that already handled the request)
- **THEN** any cookie operation in that handler throws the same `COOKIES_NOT_INITIALIZED` diagnostic

### Requirement: The signed sub-capability has its own activation and diagnostic

The `signed` member of `ctx.cookies` SHALL start uninitialized and be activated only by the
`signedCookies()` middleware. Using a `signed` operation when `cookies()` ran but `signedCookies()`
did not SHALL throw `CapabilityNotInitializedError` with `code === 'SIGNED_COOKIES_NOT_INITIALIZED'`.
Running `signedCookies()` when `cookies()` never ran SHALL throw the `COOKIES_NOT_INITIALIZED`
diagnostic naming `cookies()` as the prerequisite.

#### Scenario: signed.get() throws when signedCookies() never ran
- **WHEN** `cookies()` is registered but `signedCookies()` is not, and a handler awaits `ctx.cookies.signed.get('user')`
- **THEN** it throws `CapabilityNotInitializedError` with `code === 'SIGNED_COOKIES_NOT_INITIALIZED'`

#### Scenario: signed.set() and signed.delete() throw when signedCookies() never ran
- **WHEN** a handler calls `ctx.cookies.signed.set('u', 'v')` or `ctx.cookies.signed.delete('u')` with only `cookies()` registered
- **THEN** each throws `CapabilityNotInitializedError` with `code === 'SIGNED_COOKIES_NOT_INITIALIZED'`

#### Scenario: signedCookies() without cookies() fails at request time with the prerequisite named
- **WHEN** `signedCookies()` is registered but `cookies()` is not, and a request arrives
- **THEN** the request throws `CapabilityNotInitializedError` with `code === 'COOKIES_NOT_INITIALIZED'` and a message stating that `signedCookies` requires `cookies()` to be registered first

### Requirement: `cookies()` activates the capability with unchanged parsing semantics

The `cookies()` middleware SHALL activate `ctx.cookies` with a per-request cookie store that
parses the incoming `Cookie` header exactly once, joins repeated Cookie headers with `; `,
applies RFC 6265 first-occurrence-wins for duplicate names, URL-decodes values (retaining the raw
value when decoding fails), strips CRLF/control characters, enforces the 50-cookie parse cap, and
distinguishes an empty value (`name=`) from a missing cookie. A custom `decode` option SHALL be
re-sanitized after decoding, and a decode failure SHALL be recorded in observable state rather
than throwing.

#### Scenario: get() returns the parsed value after activation
- **WHEN** a request carries `Cookie: session=abc; theme=dark` and `cookies()` is registered
- **THEN** `ctx.cookies.get('session')` returns `'abc'` and `ctx.cookies.get('theme')` returns `'dark'`

#### Scenario: The header is parsed once per request
- **WHEN** a handler calls `ctx.cookies.get('a')`, `get('b')`, and `get('c')` in sequence
- **THEN** the raw Cookie header is read and parsed exactly once for the request, and all three values are served from the same parse

#### Scenario: Repeated Cookie headers are joined before parsing
- **WHEN** the runtime surfaces the Cookie header as an array (e.g. `['a=1', 'b=2']`)
- **THEN** both `a` and `b` are parsed as if the header were `a=1; b=2`

#### Scenario: Duplicate names resolve first-occurrence-wins
- **WHEN** the header is `session=first; session=second`
- **THEN** `ctx.cookies.get('session')` returns `'first'`

#### Scenario: An empty value is distinguishable from a missing cookie
- **WHEN** the header is `empty=` (no `missing` cookie)
- **THEN** `ctx.cookies.get('empty')` returns `''`, `ctx.cookies.has('empty')` returns `true`, and `ctx.cookies.get('missing')` returns `undefined`

#### Scenario: The 50-cookie cap bounds parsing
- **WHEN** the header contains more than 50 distinct cookie names
- **THEN** only the first 50 distinct names are present in `ctx.cookies.all()`

#### Scenario: Read-after-write is visible within the same request
- **WHEN** a handler calls `ctx.cookies.set('a', '1')` and then `ctx.cookies.get('a')`
- **THEN** `get('a')` returns `'1'` without re-reading the request header

#### Scenario: delete() removes the value from the request's cookie set
- **WHEN** a handler parses `Cookie: a=1`, then calls `ctx.cookies.delete('a')` and `ctx.cookies.has('a')`
- **THEN** `has('a')` returns `false` and `get('a')` returns `undefined`

### Requirement: `set()`/`delete()` preserve eager Set-Cookie emission and security hardening

After activation, `set()` SHALL serialize and emit the `Set-Cookie` header immediately (in the same
call), and repeated `set()` calls SHALL accumulate multiple `Set-Cookie` headers without collapsing
into one comma-separated value. `delete()` SHALL emit an expiring cookie (epoch expiry, `Max-Age=0`).
All existing security semantics SHALL be preserved: `secure: 'auto'` resolution (emit `Secure`
except on plaintext loopback), `__Secure-`/`__Host-` prefix enforcement, CRLF/control-character
sanitization, a 4096-byte size limit that throws, `maxAge < 0` rejection, and `SameSite=None`
requiring `Secure`. A non-string value passed to `set()` SHALL be sanitized to an empty cookie
value without throwing (existing documented behavior, unchanged).

#### Scenario: set() emits the Set-Cookie header immediately
- **WHEN** a handler calls `ctx.cookies.set('a', '1', { httpOnly: true })` and then sends a response
- **THEN** the response carries exactly one `Set-Cookie` header for `a` with `HttpOnly`, emitted at set() time (not deferred)

#### Scenario: Multiple set() calls accumulate distinct Set-Cookie headers
- **WHEN** a handler calls `set('a', '1')` and `set('b', '2')`
- **THEN** the response carries two distinct `Set-Cookie` headers (one for `a`, one for `b`), not one comma-joined value

#### Scenario: delete() emits an expiring cookie with matching scope
- **WHEN** a handler calls `ctx.cookies.delete('session', { path: '/' })`
- **THEN** the response `Set-Cookie` for `session` has an epoch `Expires` and `Max-Age=0` with `Path=/`

#### Scenario: secure: 'auto' emits Secure except on plaintext loopback
- **WHEN** a cookie is set with no explicit `secure` option on a plaintext `127.0.0.1`/`localhost` request
- **THEN** the emitted cookie has no `Secure` attribute; on any other request (TLS, trusted forwarded https, non-loopback plaintext) `Secure` is emitted

#### Scenario: __Host- prefix constraints are enforced at set() time
- **WHEN** `set('__Host-a', '1', { domain: 'example.com' })` or with `path` other than `/` or without `secure` resolving true
- **THEN** a `SecurityError` is thrown naming the violated constraint

#### Scenario: An oversized cookie throws
- **WHEN** `set()` produces a serialized cookie longer than 4096 bytes
- **THEN** a `RangeError` is thrown and no `Set-Cookie` header is emitted for it

#### Scenario: SameSite=None without Secure is rejected
- **WHEN** `set('a', '1', { sameSite: 'none' })` resolves to a non-secure cookie
- **THEN** a `SecurityError` is thrown

#### Scenario: A negative maxAge is rejected
- **WHEN** `set('a', '1', { maxAge: -1 })` is called
- **THEN** a `RangeError` is thrown

#### Scenario: A non-string value becomes an empty cookie value without throwing
- **WHEN** `set('a', { token: 'x' })` (an object) or `set('a', undefined)` is called
- **THEN** the emitted cookie value is the empty string, no exception is thrown, and the behavior matches the pre-existing `ctx.state.cookies` semantics

### Requirement: `ctx.state.cookies` remains a working deprecated alias for one release

The deprecated `ctx.state.cookies` and `ctx.state.signedCookies` SHALL be attached alongside
`ctx.cookies` during the deprecation window, behave identically to the new property, and emit a
warning at most once per process. The warning MUST point to `ctx.cookies` as the replacement.

#### Scenario: The alias serves the same store
- **WHEN** `cookies()` is registered and a handler uses `ctx.state.cookies.get('a')` after `ctx.cookies.set('a', '1')`
- **THEN** `ctx.state.cookies.get('a')` returns `'1'` (same store, same read-after-write)

#### Scenario: The deprecation warning is emitted once per process
- **WHEN** multiple requests run through the cookie middleware
- **THEN** exactly one deprecation warning about `ctx.state.cookies` is emitted for the process lifetime

#### Scenario: The warning names the replacement
- **WHEN** the deprecation warning is emitted
- **THEN** the message points to `ctx.cookies` and the cookies reference docs

### Requirement: `signedCookies()` activation preserves signing, verification, and rotation semantics

The `signedCookies()` middleware SHALL activate `ctx.cookies.signed` with the existing signing
contract: `set()` signs the value (name-bound HMAC-SHA256 with issue time), `get()` verifies and
returns the original value or `undefined` — indistinguishably for missing, malformed, tampered,
name-mismatched, or expired signatures. Verification SHALL try the current secret first, then each
previous secret in order, with at most 10 previous secrets accepted (more SHALL throw at
configuration time). `acceptLegacySignatures` SHALL enable the legacy value-only format as a
fallback with a once-per-process warning.

#### Scenario: signed.set() then signed.get() round-trips within the request
- **WHEN** `await ctx.cookies.signed.set('user', 'u1')` is followed by `await ctx.cookies.signed.get('user')` in the same request
- **THEN** `get` returns `'u1'`

#### Scenario: A tampered signed cookie returns undefined
- **WHEN** a client sends a signed cookie whose value was modified after signing
- **THEN** `await ctx.cookies.signed.get('user')` returns `undefined`

#### Scenario: A value signed under one name does not verify under another
- **WHEN** a signature issued for cookie name `tier` is presented as the value of cookie `role`
- **THEN** `await ctx.cookies.signed.get('role')` returns `undefined`

#### Scenario: Rotation verifies current first, then previous keys in order
- **WHEN** a cookie was signed with an old secret and verification is configured with a new current secret plus `previousSecrets: [old]`
- **THEN** `get` verifies successfully using the previous key, and new `set()` calls sign with the current key

#### Scenario: More than 10 previous secrets are rejected at configuration time
- **WHEN** `signedCookies({ secret, previousSecrets: [ ...11 entries ] })` is constructed
- **THEN** a configuration-time error is thrown

#### Scenario: Legacy signatures are accepted only behind the explicit flag
- **WHEN** a value in the pre-RFC-031 format (`value.signature`) is presented
- **THEN** `get` returns `undefined` by default and returns the value only when `acceptLegacySignatures: true`, emitting a once-per-process warning

### Requirement: The cookie capability is identical across all adapters with no allocation regression

The activated and uninitialized cookie behaviors SHALL be observable-identical on Node, Bun, Deno,
and Edge, pinned by the conformance suite. The uninitialized capability SHALL be a process-shared
object so a request that never touches cookies allocates no per-request cookie object, and the
initialized path SHALL allocate the same single store object it allocates today.

#### Scenario: Uninitialized behavior is identical across adapters
- **WHEN** the conformance suite exercises a handler using `ctx.cookies` without the middleware on Node, Bun, Deno, and Edge
- **THEN** each adapter throws the same `COOKIES_NOT_INITIALIZED` error with the same code and message shape

#### Scenario: Activated behavior is identical across adapters
- **WHEN** the conformance suite exercises `set`/`get`/`delete`/`all`/`has` and `signed` operations with the middleware on all four adapters
- **THEN** observable responses (headers, multiple Set-Cookie accumulation, parsed values) are identical

#### Scenario: The uninitialized path allocates nothing per request
- **WHEN** requests that never access cookies run under allocation instrumentation
- **THEN** no per-request cookie-related object is allocated (the uninitialized capability is shared)

#### Scenario: The activated path allocates no more than before
- **WHEN** requests that use cookies run under allocation instrumentation
- **THEN** the per-request allocation count for the cookie store is unchanged from the pre-change baseline

### Requirement: The error path answers whenever the recorded response is still uncommitted

The composed handler SHALL treat a recorded-but-unflushed response as uncommitted for the purpose of
error handling: a failure after the handler wrote the record SHALL still be answerable by the
application error handler, and a failure after the flush SHALL leave the flushed response in place
without a second write attempt.

#### Scenario: An uncommitted record can still be replaced by an error response

- **WHEN** a post-handler middleware throws after the handler wrote the record and before the flush
- **THEN** the error handler writes its response, the client receives the error response, and no
  second response is flushed

#### Scenario: A flushed response is not overwritten by the error path

- **WHEN** an error occurs after the response was flushed
- **THEN** the flushed response stands, the error is logged, and no additional bytes are written

#### Scenario: A failed flush still answers the client

- **WHEN** the flush path itself fails before any byte was written
- **THEN** the framework answers with the last-resort error body rather than leaving the request
  unanswered

### Requirement: Compile-time TelemetryObserver seam with zero unobserved overhead
`@nextrush/core` SHALL accept an optional `TelemetryObserver` via `createApp({ telemetry })`, `setTelemetryObserver()`, or `app.use(tel.middleware())` (throwing `TELEMETRY_ALREADY_SEALED` if attached after `app.ready()`), branching once at pipeline compile time so unobserved pipelines execute zero telemetry wrapper code and observed pipelines finalize sync, async, `fetch.onError` rejections, non-`Error` throws, and `ctx.signal` aborts through a single `finalizeOnce()` guard.

#### Scenario: Unobserved vs observed pipeline compilation
- **GIVEN** an application compiled without a `TelemetryObserver`
- **WHEN** a request is dispatched
- **THEN** no telemetry wrapper closure SHALL execute on the request path, whereas an observed application SHALL record middleware stages (using `MIDDLEWARE_NAME_KEY`), handler settlement, and `fetch.onError` rejections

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

### Requirement: Streaming TTFT exclusion of heartbeats and abort-safe finalization
`@nextrush/stream` SHALL guard telemetry hooks behind `streamObs !== undefined`, exclude `SSEWriter.comment()` heartbeats from TTFT (`onStreamFirstToken`), track `_telemetryFirstTokenSent` independently of `_onFirstWrite`, pass `writeBatch` logical item counts, compute UTF-8 byte lengths when observed, and keep the root span and `inFlight` counter open until `_finishStream()` or `onCancel()` (with eager `_attachBaseListener()` for silent idle disconnects).

#### Scenario: Aborted SSE stream after heartbeat comments
- **GIVEN** an observed SSE stream that sends 2 comment heartbeats before the client aborts without receiving a data event
- **WHEN** the client disconnects
- **THEN** TTFT SHALL NOT have been recorded, `inFlight` SHALL decrement to `0`, and the root stream span SHALL finalize cleanly without listener leaks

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

### Requirement: Interleaved mount isolation and shared route ownership across compiled dispatch

Compiled dispatch MUST evaluate global middleware and mounted sub-router segments in registration order using the same route-ownership calculation as boot guards, never dispatching later-mount routes early or letting empty mounts absorb unrelated routes. Interleaved mount guards MUST restore context on unowned matches and fail closed with `400` on dot-segment traversals before intervening middleware runs.

#### Scenario: Middleware registered between two mounts blocks unauthenticated access to the later mount while allowing the earlier mount
- **GIVEN** an application that mounts a public router at `/public` (`GET /status` -> `200 { ok: true }`), then registers `app.use(requireAuth)` (rejecting missing `Authorization` header with `401`), and then mounts an admin router at `/admin` (`GET /secret` -> `200 { secret: 'classified' }`)
- **WHEN** the application is compiled and receives an unauthenticated `GET /admin/secret`, an authenticated `GET /admin/secret`, and an unauthenticated `GET /public/status`
- **THEN** unauthenticated `GET /admin/secret` returns `401` and the `/admin/secret` handler invocation count is `0`; authenticated `GET /admin/secret` returns `200` with `{ secret: 'classified' }`; and unauthenticated `GET /public/status` returns `200` without invoking `requireAuth`

#### Scenario: Explicitly empty mount before a guarded mount never absorbs downstream routes
- **GIVEN** an application that mounts an empty router at `/empty`, then registers `app.use(requireAuth)` (`401`), and then mounts an admin router at `/admin` (`GET /panel`)
- **WHEN** an unauthenticated request arrives for `GET /admin/panel` through compiled dispatch
- **THEN** the empty mount owns zero routes, dispatch proceeds through `requireAuth`, and the client receives `401` rather than bypassing auth into `/admin/panel`

#### Scenario: Pre-routing middleware rewriting `ctx.path` before route matching routes to the rewritten target
- **GIVEN** an application with a pre-routing middleware that rewrites `ctx.path` from `/legacy/items` to `/v2/items`, followed by compiled routes `GET /v2/items` and `GET /legacy/items`
- **WHEN** a client requests `GET /legacy/items` through compiled dispatch
- **THEN** the pre-routing middleware executes before route matching and the request is dispatched to `GET /v2/items`, preserving rewrite semantics by construction without a dual-mode dispatch switch

#### Scenario: Interleaved dynamic mount dispatches owned routes and leaves context pristine for unowned routes
- **GIVEN** a case-insensitive compiled application with `/public` (`GET /items/:id`), followed by `app.use(inspectAndAuth)` recording `ctx.path`, `ctx.originalPath`, and `Object.keys(ctx.params)` before calling `next()`, followed by `/admin` (`GET /Users/:userId`)
- **WHEN** an authenticated request arrives for `GET /ADMIN/Users/Alice` and another request arrives for `GET /public/items/42`
- **THEN** `/public/items/42` dispatches with `ctx.params.id === '42'` and stripped `ctx.path === '/items/42'`; on `GET /ADMIN/Users/Alice`, the `/public` guard does not mutate `ctx.path` or `ctx.params`, `inspectAndAuth` observes the pristine unmutated path and empty params, and the `/admin` handler receives `ctx.params.userId === 'Alice'` and stripped `ctx.path === '/users/alice'`

#### Scenario: Dot-segment traversal targeting an interleaved mount fails closed with `400` before intervening middleware executes
- **GIVEN** a compiled application with `/public` (`GET /items/:id`), followed by `app.use(auditAndAuth)` incrementing an invocation counter, followed by `/admin` (`GET /secret`)
- **WHEN** an attacker sends `GET /public/../admin/secret` or `GET /public/%2e%2e/admin/secret` on a raw-target runtime
- **THEN** compiled dispatch rejects both requests immediately with `400 Bad Request` before `auditAndAuth` runs (`auditAndAuth` invocation count `=== 0`, `/admin/secret` invocation count `=== 0`)

### Requirement: Synchronous single-handler settlement with strict `next()` isolation and default-parameter arity safety

Compiled stage execution SHALL preserve Koa-style onion ordering, single-call `next()` enforcement (`Error('next() called multiple times')`), and per-request isolation across onion-wrapped pipelines of any length. Synchronous single-handler routes SHALL mark `DISPATCH_SETTLED_SYNC`, while multi-stage onion handlers MUST NOT mark `DISPATCH_SETTLED_SYNC` prematurely before async post-`next()` work finishes, and onion pipelines MUST always pass guarded `next` as arg 2.

#### Scenario: Middleware with a default `next` parameter executes downstream and unwinds in onion order across short and long pipelines
- **GIVEN** a 4-stage compiled pipeline and a 5-stage compiled pipeline, each including a middleware declared as `async (ctx, next = async () => {}) => { trace.push('before'); await next(); trace.push('after'); }`
- **WHEN** a request is dispatched through each pipeline
- **THEN** in both cases the middleware receives the real guarded downstream `next` as its second argument, the downstream handler executes, and the observed trace unwinds in strict onion order (`['before', ..., 'handler', ..., 'after']`)

#### Scenario: Stashed `next()` invoked after a delay under high concurrency never corrupts a sibling request
- **GIVEN** a compiled route with a hostile middleware that calls `await next()` and also schedules `setTimeout(() => { void next().catch(recordError); }, 5)` while 50 concurrent requests with uneven async delays (0ms to 25ms) execute against the same compiled route
- **WHEN** all 50 concurrent requests and delayed stashed callbacks run to completion
- **THEN** every stashed delayed `next()` call rejects with `Error('next() called multiple times')`, every valid concurrent request completes with its own correlation ID and exact expected response, and zero sibling requests experience duplicate handler execution or state cross-talk

#### Scenario: Single-stage synchronous route handler settles synchronously while preserving synchronous throw rejection
- **GIVEN** a compiled route with a single synchronous handler (`(ctx) => { ctx.json({ ok: true }); }`) and no middleware stages
- **WHEN** a request is dispatched to that route
- **THEN** dispatch marks synchronous settlement (`DISPATCH_SETTLED_SYNC`) and resolves immediately with the shared resolved sentinel promise, while a synchronous throw in that handler still rejects into error handling

#### Scenario: Async onion route middleware completes post-`next()` work before Web response finalization
- **GIVEN** an application with no global middleware whose compiled plan reports `syncDispatchSafe === true` and a route guarded by an async onion middleware `async (ctx, next) => { await next(); await delay(5); ctx.set('x-after', 'done'); }` wrapping a synchronous inner handler `(ctx) => { ctx.json({ ok: true }); }`
- **WHEN** a steady-state request is dispatched via `app.fetch`
- **THEN** the inner handler does NOT mark `DISPATCH_SETTLED_SYNC` prematurely, the response waits for `delay(5)` to complete, and the client receives `200 {"ok":true}` with header `x-after: done`

### Requirement: Compile-time bodyless resolution, mount-prefix restoration, and runner-owned error delegation

Compiled route slots SHALL resolve bodyless rules from the route's fixed HTTP method at compile time, restore stripped mount prefixes across sync/async return and throw exits, reset prior route-miss `404` status on a subsequent route match, convert synchronous throws to rejected promises in runner-managed mode, and share one mode-agnostic compiled cache across `app.compile()`, `app.callback()`, and `app.compileRunnerCallback()`.

#### Scenario: Mounted route throwing asynchronously still restores `ctx.path` before outer error and post-middleware run
- **GIVEN** an application with an outer observability middleware reading `ctx.path` in a `finally` block and a sub-router mounted at `/api/v1` whose route `GET /orders/:id` observes stripped `ctx.path === '/orders/99'` and then rejects asynchronously with an error
- **WHEN** a request arrives for `GET /api/v1/orders/99`
- **THEN** the handler observes `ctx.path === '/orders/99'`, the outer middleware's `finally` block observes the restored `ctx.path === '/api/v1/orders/99'`, and the error propagates cleanly to the error handler

#### Scenario: Runner-managed error mode delivers unhandled async rejections once without double error formatting
- **GIVEN** an application compiled with runner-managed error ownership enabled and a route handler that throws asynchronously after an awaited step
- **WHEN** the runner dispatches a request to that route
- **THEN** the rejection reaches the runner's error boundary directly without an intermediate error-swallowing wrapper, and the client receives exactly one formatted `500` error response

#### Scenario: Public compiled dispatch slot contract stays additive and runtime-consumable
- **GIVEN** a compiled application artifact produced by `app.compile()`
- **WHEN** a runtime adapter inspects the compiled artifact's dense slot table at boot
- **THEN** each dense route identifier (`>= 2`) maps to an executable compiled slot carrying its route metadata and execution callback, while sentinel indices `0` and `1` remain unassigned

#### Scenario: Calling `compile()`, `callback()`, and `compileRunnerCallback()` in any order never pollutes error mode or recurses
- **GIVEN** a booted application (including a subclass overriding `callback()` via `super.callback()`, and an application with an options-differing unbaked mounted sub-router) with a custom `app.setErrorHandler()` returning `418`
- **WHEN** `app.compile()`, `app.callback()`, and `app.compileRunnerCallback()` are invoked in every permutation
- **THEN** zero stack recursion occurs, `app.callback()` always handles errors internally (`418`), `app.compileRunnerCallback()` and `compiled.execute` always propagate rejections to the runner, and attaching a telemetry observer prior to boot invalidates any previously cached compilation

#### Scenario: Matched compiled route resets sticky route-miss `404` status after an earlier unbaked router misses
- **GIVEN** an application with an unbaked mounted child router (different matching options or standalone `app.use(sub.routes())`) that misses and sets `ctx.status = 404` before calling `next()`, followed by a compiled route matching the same request (across static, dynamic, interleaved-guard, overflow, or direct `executeRoute` dispatch)
- **WHEN** a request misses the earlier router and matches the downstream compiled route whose handler writes `ctx.json({ ok: true })` without explicitly setting `ctx.status`
- **THEN** the compiled dispatch resets the route-miss status to `200` before invoking the handler and the client receives `200 {"ok":true}` rather than `404`

#### Scenario: Synchronous throw in runner-managed compiled dispatch converts to a rejected promise and reaches `setErrorHandler` on Web runners
- **GIVEN** an application with a custom `app.setErrorHandler()` returning `422` and a route or middleware that throws synchronously (`throw new Error('sync boom')`)
- **WHEN** a request is dispatched through `app.fetch` or `compiled.execute` / `compiled.executeRoute` / `compiled.executeFallback`
- **THEN** the synchronous throw is caught and returned as a rejected promise rather than escaping synchronously, reaching the runner's error formatting boundary so the client receives `422` instead of bypassing to a hardcoded `500`

#### Scenario: Unbaked mount throw restores outer params and original path before the error handler runs
- **GIVEN** an options-differing unbaked mounted sub-router whose handler mutates `ctx.params` in place and then throws, plus a root-mounted sub-router whose dispatch rewrites `ctx.path` before missing downstream
- **WHEN** requests are dispatched through `app.callback()`
- **THEN** the application error handler observes the outer `ctx.params` and `ctx.originalPath` with no leaked child mutations, downstream of a root mount miss observes the outer `ctx.path`, and an outer onion middleware wrapping a successful unbaked hit still observes the child route params after `next()` settles

### Requirement: Default application dispatch runs standard, telemetry, and routerless applications through the compiled dispatch plan

Default `app.callback()` and `app.compileRunnerCallback()` SHALL dispatch standard, telemetry-observed, and routerless applications through `CompiledDispatchPlan` and a single core-owned telemetry envelope, running pre-compilation telemetry passes before materializing executors, matchers, and diagnostics, while preserving routerless and bare custom observer parity.

#### Scenario: Routerless and manually mounted standalone-router applications preserve legacy dispatch parity
- **GIVEN** (a) an empty `createApp()`, (b) a middleware-only `createApp().use(mw)`, (c) `createApp().use(router.routes()).use(router.allowedMethods())` without `{ router }`, and (d) an unbooted routerless app snapshotting `app.callback()` before adding another middleware
- **WHEN** requests execute through `app.callback()` and `app.fetch`
- **THEN** every configuration matches expected `composePipeline` status codes (`200`/`404`/`405`), `Allow` headers, and snapshot-at-call-time semantics identically

#### Scenario: Full telemetry observer, bare custom observer, observer swap, and unbaked custom router all execute through the single core envelope
- **GIVEN** (a) an application with full telemetry attached, (b) an application with a bare custom `{ onRequestStart, onRequestEnd }` observer carrying no IR pass, (c) an application that attaches a full telemetry observer pre-boot and swaps it to a bare custom observer before `ready()`, and (d) an application with an option-differing unbaked mounted sub-router alongside telemetry (while non-conforming custom routers lacking `compileRoutes`/`compileMatcher` fail closed with `NR_CORE_UNCOMPILABLE_ROUTER`)
- **WHEN** requests execute across `app.fetch` and `app.callback()` on each application
- **THEN** the full telemetry application executes through compiled dispatch with route/stage/CLS spans and zero legacy telemetry compiler usage; the bare custom observer invokes `onRequestStart` and `onRequestEnd` once per request; the swapped application retains zero stale compiler state from the prior observer; and the option-differing unbaked mounted sub-router still records full request start/end telemetry without silent degradation

#### Scenario: Pre-compilation IR pass updates compiled model hash and route diagnostics accurately for opted-out routes
- **GIVEN** two otherwise identical telemetry-observed applications where one marks `GET /health` with `{ trace: false }` and the other leaves it traced, plus a route `GET /users/:id` with default tracing
- **WHEN** `app.compile()` and `inspectCompiledIR(app)` run on both applications
- **THEN** the two applications produce distinct `modelHash` digests; `/health` clears its route telemetry capability bit and is NOT reported with `'HAS_TELEMETRY'` in `deoptReasons` while `/users/:id` retains `'HAS_TELEMETRY'`; and app-level `hasTelemetry` remains `true` on both applications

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

### Requirement: Application compilation derives dispatch ownership directly from ordered pipeline segments without boot-time guard splicing

Application boot and compilation SHALL preserve exact registration ordering across global middleware, baked mounted sub-routers, option-differing unbaked sub-routers, error handlers, and root routes directly from an ordered pipeline model without splicing synthetic mount-guard middlewares into user middleware arrays, and failed-boot rollback MUST leave zero stale pipeline entries.

#### Scenario: Interleaved global middleware, baked mounts, option-differing unbaked mounts, and error handlers preserve exact execution order and `middlewareCount`
- **GIVEN** an application that registers `mwBefore`, mounts a same-options sub-router `app.route('/public', pub)`, registers `authGuard`, mounts a same-options sub-router `app.route('/admin', admin)`, mounts a case-sensitive sub-router `app.route('/Strict', strictChild)` (differing from parent `caseSensitive: false`), registers `mwAfter`, and configures `app.setErrorHandler()`
- **WHEN** `app.ready()` boots and requests arrive for `GET /public/info`, `GET /admin/panel`, `GET /Strict/Case`, `GET /strict/case`, and a throwing route
- **THEN** `/public/info` executes `mwBefore` -> `pub` -> `mwAfter` without `authGuard`; `/admin/panel` executes `mwBefore` -> `authGuard` -> `admin`; `/Strict/Case` matches `strictChild` while `/strict/case` misses with `404`; throwing routes reach `setErrorHandler`; and `app.middlewareCount` reflects only registered middleware stages with zero synthetic mount-guard entries

#### Scenario: Failed extension setup during `app.ready()` rolls back pipeline state cleanly with zero duplicate stages on retry
- **GIVEN** an application with global middleware, a mounted sub-router, and an extension whose `setup()` fails on the first `app.ready()` call and succeeds on the second call
- **WHEN** `app.ready()` rejects on attempt 1 and succeeds on attempt 2, followed by a request to the mounted route
- **THEN** rollback leaves zero stale root or mount entries, attempt 2 boots cleanly without duplicating any middleware or mount execution, and each middleware runs exactly once per request

#### Scenario: Routerless `app.callback()` snapshot isolation and class controller rebinding remain intact without boot-time stack splicing
- **GIVEN** (a) an unbooted routerless application that captures `const snap = app.callback()` before calling `app.use(lateMw)` and (b) an application with class controllers bound via pre-boot rebinding alongside telemetry
- **WHEN** requests execute through `snap` and through the booted class application
- **THEN** `snap` executes only the middleware registered prior to the snapshot (never running `lateMw`), and the class application binds and dispatches every controller route with intact stage ordering and telemetry observation

### Requirement: Non-conforming routers without compile capabilities fail closed at registration and compilation

`Router` implementations supplied to an application MUST provide both `compileRoutes()` and `compileMatcher()`. Supplying a router object lacking either method SHALL fail closed with a structured `NextRushError` carrying code `NR_CORE_UNCOMPILABLE_ROUTER` and actionable fix guidance rather than falling back to a duplicate runtime matcher or legacy pipeline compiler.

#### Scenario: Passing a custom object implementing only `routes()` fails closed with `NR_CORE_UNCOMPILABLE_ROUTER`
- **GIVEN** a custom object implementing `{ routes() }` without `compileRoutes()` or `compileMatcher()`
- **WHEN** a caller passes it to `createApp({ router })` or mounts it via `app.route('/custom', router)` and boots or compiles the application
- **THEN** the framework throws a `NextRushError` with `code === 'NR_CORE_UNCOMPILABLE_ROUTER'` naming the missing compile capability and actionable fix guidance, rather than silently executing through a legacy fallback

#### Scenario: Standard child router with differing matching options mounts cleanly without triggering `NR_CORE_UNCOMPILABLE_ROUTER`
- **GIVEN** a parent application router with `caseSensitive: false` and a standard child `createRouter({ caseSensitive: true })` implementing `compileRoutes()` and `compileMatcher()`
- **WHEN** the child router is mounted via `app.route('/Exact', child)` and receives `GET /Exact/Item` and `GET /exact/item`
- **THEN** mounting succeeds without error, `/Exact/Item` resolves to `200` with stripped and restored `ctx.path`, and `/exact/item` returns `404` preserving the child router's `caseSensitive: true` contract

### Requirement: Cold compiler observers, inline contracts, and telemetry envelopes load only when needed via `@nextrush/core/compiler` and typed `HostInspectionPort`
`@nextrush/core` SHALL keep `PlanBuilder`, `inline-contract`, and `telemetry-envelope` off the default plain-application compile path by isolating them under `@nextrush/core/compiler` while exposing a typed `HostInspectionPort` contract in `@nextrush/types` for `@nextrush/class`, `@nextrush/ax`, `@nextrush/telemetry`, and `@nextrush/middleware/openapi` (replacing direct access to underscored internal fields `_segments`, `_compiledApp`, `_telemetryObserver`, and `Object.create(app)`).

#### Scenario: `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/ax`, and `@nextrush/middleware/openapi` operate through `HostInspectionPort` while plain apps pay zero `PlanBuilder` cost
- **GIVEN** (a) a plain `createApp()` with `GET /` and zero observers/telemetry, and (b) a `@nextrush/class` + `@nextrush/telemetry` + `@nextrush/openapi` application
- **WHEN** both applications compile and handle requests
- **THEN** the plain app compiles without instantiating `PlanBuilder`, cloning metadata, or loading `telemetry-envelope`, while the class/telemetry/openapi app observes full route metadata, late handler wrapping (`addPlanObserver`), span instrumentation (`observePlan`), and complete OpenAPI route discovery through `HostInspectionPort`

### Requirement: Bodyless-skip global middleware (`bodyParser()`) preserves `directGet` static dispatch
When compiling dispatch plans, `compileApp()` SHALL evaluate `directGet` / `directStaticGet` eligibility against global pre-stages that actually run on `GET`/`HEAD` requests (`!hasBodylessGlobalPre`) rather than disabling `directGet` whenever any global pre-stage exists (`hasGlobalPre` / `anyBodylessSkip`).

#### Scenario: Global `app.use(bodyParser())` keeps `GET /ping` on the direct static `GET` fast path while still parsing `POST /items`
- **GIVEN** an application registering `app.use(bodyParser())`, `app.get('/ping', (ctx) => ctx.json({ ok: true }))`, and `app.post('/items', (ctx) => ctx.json({ got: ctx.body }))`
- **WHEN** the application compiles and handles both `GET /ping` and `POST /items` with `{"name":"a"}`
- **THEN** `compiled.directStaticGet` remains active for `GET /ping`, `GET /ping` responds `200 {"ok":true}` without executing `bodyParser()`, and `POST /items` parses JSON and responds `200 {"got":{"name":"a"}}`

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
