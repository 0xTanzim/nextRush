# security-boundaries

## Purpose

Defines the framework's cross-package security contract: the security semantics every
security-relevant middleware (`@nextrush/cookies`, `csrf`, `cors`, `helmet`, `static`, `rate-limit`,
`compression`) must obey, the secure-default set each must ship, the boot-time production audit that
refuses insecure configuration, and the fail-closed rules that govern every security decision. It
exists because these guarantees were previously unspecified and unowned — no capability described
what a NextRush application is protected from by default, which is how eleven findings in
`report/security-review.md` became possible.

The governing rule: **a security decision MUST NOT be made from a value another consumer normalized
for a different purpose, nor from a value an attacker controls.**

## Requirements

### Requirement: Security decisions fail closed

Every security middleware SHALL reject on missing, malformed, or ambiguous input rather than
allowing the request. A validation layer whose check an attacker can satisfy by omitting or forging a
header MUST NOT treat that condition as a pass.

#### Scenario: A missing signal is not a pass

- **WHEN** a security check depends on a request header that is absent
- **THEN** the check fails and the request is rejected, unless the absence is itself cryptographically
  or structurally unforgeable for the threat model that check defends against

#### Scenario: An unparseable value is rejected, not coerced

- **WHEN** a security-relevant value (origin, token, IP, path) fails to parse
- **THEN** the middleware rejects the request rather than falling back to a permissive default or the
  raw unparsed value

#### Scenario: An internal error in a security middleware denies the request

- **WHEN** a security middleware throws unexpectedly (crypto unavailable, store unreachable)
- **THEN** the request is denied with a 5xx and no downstream handler runs — the failure never
  degrades into skipping the check

### Requirement: CSRF token cookies persist as documented

`@nextrush/csrf` SHALL emit a `Max-Age` attribute only when `cookie.maxAge` is explicitly configured.
An omitted `maxAge` SHALL produce a session cookie with no `Max-Age` attribute, matching the
documented contract. A negative `maxAge` SHALL be rejected at construction time.

#### Scenario: Default configuration issues a usable session cookie

- **WHEN** `csrf()` is constructed without `cookie.maxAge` and a token is generated
- **THEN** the `Set-Cookie` header contains no `Max-Age` attribute and no `Expires` attribute

#### Scenario: Round trip succeeds under default configuration

- **WHEN** a token is issued on a `GET` under default options and the returned cookie plus token are
  submitted on a subsequent `POST`
- **THEN** validation succeeds — the default configuration is provably usable end to end

#### Scenario: An explicit maxAge is emitted verbatim

- **WHEN** `cookie.maxAge` is `3600`
- **THEN** the `Set-Cookie` header contains `Max-Age=3600`

#### Scenario: A negative or non-integer maxAge is refused at construction

- **WHEN** `csrf()` is constructed with `cookie.maxAge` of `-1`, `NaN`, or `Infinity`
- **THEN** construction throws an actionable error naming the offending value

### Requirement: CSRF origin validation is on by default and never trusts the Host header

`@nextrush/csrf` SHALL default `originCheck` to `true`. Origin validation SHALL compare the `Origin`
header against a configured allowlist of the application's own origins and SHALL NOT compare it
against the `Host` header. `Sec-Fetch-Site` SHALL be honored only as a reject signal. A missing
`Origin` on an unsafe method SHALL fail validation.

#### Scenario: Origin is validated against configuration, not Host

- **WHEN** a `POST` arrives with `Host: evil.example` and `Origin: https://evil.example`
- **THEN** validation fails because `https://evil.example` is not in the configured allowlist

#### Scenario: A missing Origin on an unsafe method fails

- **WHEN** a `POST` arrives with no `Origin` header and `originCheck` enabled
- **THEN** validation fails

#### Scenario: Sec-Fetch-Site never grants access

- **WHEN** a `POST` arrives with `Sec-Fetch-Site: none` (or `same-origin`) and an `Origin` outside the
  allowlist
- **THEN** validation fails — `Sec-Fetch-Site` does not override the allowlist result

#### Scenario: Sec-Fetch-Site cross-site rejects early

- **WHEN** a `POST` arrives with `Sec-Fetch-Site: cross-site`
- **THEN** validation fails before any token comparison or cryptographic work

#### Scenario: Enabling originCheck without an allowlist is refused

- **WHEN** `csrf()` is constructed with `originCheck: true` and no `allowedOrigins`
- **THEN** construction throws, because the only remaining comparison basis would be the
  attacker-controlled `Host` header

### Requirement: CSRF session binding is an explicit decision

`csrf()` SHALL require either a `getSessionIdentifier` function or an explicit
`sessionBinding: 'none'` acknowledgement. Construction SHALL throw when neither is supplied, so the
weaker unbound double-submit mode is never reached by omission.

#### Scenario: Omitting both options throws

- **WHEN** `csrf({ secret })` is constructed with neither `getSessionIdentifier` nor `sessionBinding`
- **THEN** construction throws an error explaining both options and the security difference

#### Scenario: A bound token is rejected under a different session

- **WHEN** a token minted for session `A` is submitted on a request whose session identifier is `B`
- **THEN** validation fails

#### Scenario: An undefined session identifier at generation and validation is consistent

- **WHEN** `getSessionIdentifier` returns `undefined` for both the generating and validating request
- **THEN** validation succeeds, and the token is not accepted for any request where it returns a
  defined identifier

### Requirement: Constant-time comparison uses an unpredictable per-process key and no per-request key import

Any HMAC-blinded comparison SHALL derive its blinding key from a cryptographically secure random
source once per process and SHALL cache the imported key. A blinding key SHALL NOT be a compile-time
constant. Cheap structural rejection (length, character-set shape) SHALL run before any
cryptographic operation on an unauthenticated request path.

#### Scenario: The blinding key is not a literal

- **WHEN** the comparison helper's key material is inspected
- **THEN** it is generated from `crypto.getRandomValues()` at module initialization, not a hardcoded
  string

#### Scenario: A rejected request performs minimal cryptographic work

- **WHEN** a state-changing request carries a submitted token that fails the hex/length shape check
- **THEN** the request is rejected performing no `crypto.subtle` operations

#### Scenario: A valid comparison imports no new key

- **WHEN** many requests are validated in sequence
- **THEN** the blinding key is imported once, not once per request

### Requirement: The CSRF token extractor does not read the query string

The default token extractor SHALL read the CSRF token from request headers and the parsed body only.
It SHALL NOT read the query string, so tokens do not reach access logs, `Referer` headers, or browser
history. Applications needing that behavior SHALL supply an explicit `getTokenFromRequest`.

#### Scenario: A query-string token is not accepted by default

- **WHEN** a `POST` supplies the token only as `?_csrf=<token>`
- **THEN** validation fails with a missing-token reason

#### Scenario: A custom extractor may still opt in

- **WHEN** an application supplies `getTokenFromRequest` reading the query string
- **THEN** that extractor is used and the token is accepted

### Requirement: Signed artifacts bind their signature to their context

Any HMAC-signed artifact the framework issues SHALL sign a length-prefixed tuple that includes the
artifact's name and issue time, not the value alone. Verification SHALL reject a value presented under
a different name and SHALL reject an artifact past its embedded expiry when one is configured.

#### Scenario: A signed value is not portable between cookie names

- **WHEN** a value signed for cookie `tier` is presented as cookie `user`
- **THEN** verification returns undefined (rejected)

#### Scenario: An expired signed value is rejected

- **WHEN** a signed cookie carrying an embedded issue time older than the configured `maxAge` is
  presented
- **THEN** verification returns undefined

#### Scenario: A value containing the separator round-trips correctly

- **WHEN** a value containing the signature separator character is signed and verified
- **THEN** verification succeeds and returns the original value byte-for-byte

#### Scenario: Legacy value-only signatures are accepted only behind an explicit flag

- **WHEN** a cookie signed under the previous value-only format is presented and
  `acceptLegacySignatures` is enabled
- **THEN** verification succeeds; **AND WHEN** the flag is absent, verification fails

### Requirement: Cookies default to Secure outside plaintext loopback

`@nextrush/cookies` SHALL default `secure` to `'auto'`: the `Secure` attribute is emitted unless the
request is demonstrably plaintext loopback. An explicit `secure: false` SHALL remain honored.

#### Scenario: An HTTPS request receives a Secure cookie by default

- **WHEN** a cookie is set with default options on a TLS request
- **THEN** the `Set-Cookie` header includes `Secure`

#### Scenario: A proxied HTTPS request receives a Secure cookie

- **WHEN** a cookie is set on a request whose TLS termination is upstream and whose forwarded
  protocol is trusted per the proxy trust specification
- **THEN** the `Set-Cookie` header includes `Secure`

#### Scenario: Plaintext localhost development is unaffected

- **WHEN** a cookie is set on a plaintext request from a loopback address
- **THEN** the `Set-Cookie` header omits `Secure`

#### Scenario: An untrusted forwarded-protocol header does not decide the attribute

- **WHEN** a plaintext non-loopback request carries `X-Forwarded-Proto: https` and proxies are not
  trusted
- **THEN** the header is ignored and `Secure` is emitted anyway (fail closed), never omitted on the
  attacker's say-so

### Requirement: CORS intersects requested headers against an allowlist

`@nextrush/cors` SHALL ship a conservative default `allowedHeaders` set and SHALL respond to a
preflight with the intersection of the requested headers and the allowlist. It SHALL NOT echo
`Access-Control-Request-Headers` back unchanged.

#### Scenario: An unlisted requested header is not allowed

- **WHEN** a preflight requests `X-Anything` under default options
- **THEN** `Access-Control-Allow-Headers` does not contain `X-Anything`

#### Scenario: Listed headers are returned

- **WHEN** a preflight requests `Content-Type` under default options
- **THEN** `Access-Control-Allow-Headers` contains `Content-Type`

#### Scenario: Authorization is allowed only with credentials enabled

- **WHEN** a preflight requests `Authorization` with `credentials: false`
- **THEN** `Authorization` is not in the response allowlist; **AND WHEN** `credentials: true`, it is

#### Scenario: An empty intersection omits the header rather than sending an empty value

- **WHEN** every requested header is outside the allowlist
- **THEN** `Access-Control-Allow-Headers` is omitted entirely

### Requirement: Static serving can neutralize untrusted content

`@nextrush/static` SHALL provide an `untrusted` mode that forces
`Content-Disposition: attachment`, a `Content-Security-Policy: sandbox; default-src 'none'` header,
and a neutral `application/octet-stream` content type for script-capable types including
`image/svg+xml` and `text/html`.

#### Scenario: An SVG under untrusted mode cannot execute

- **WHEN** an `.svg` file is served from a root configured with `untrusted: true`
- **THEN** the response carries `Content-Type: application/octet-stream`,
  `Content-Disposition: attachment`, and the sandbox CSP

#### Scenario: An HTML file under untrusted mode cannot execute

- **WHEN** an `.html` file is served from an `untrusted` root
- **THEN** the same neutralizing headers are applied

#### Scenario: Trusted roots are unchanged

- **WHEN** a root is configured without `untrusted`
- **THEN** content types and disposition are unchanged from today, with `nosniff` still applied

#### Scenario: Untrusted mode still applies to index and extension-fallback resolution

- **WHEN** an `untrusted` root resolves a directory index or an extension fallback to an `.html` file
- **THEN** the neutralizing headers are applied to that response too

### Requirement: Static file reads are not vulnerable to a symlink swap

`@nextrush/static` SHALL open a file handle and stat that handle, streaming from the same descriptor,
so the file inspected and the file sent are the same inode.

#### Scenario: A symlink swapped between stat and read is not followed

- **WHEN** a served path is replaced by a symlink pointing outside the root between the safety check
  and the read
- **THEN** the response is a 404 (or the configured miss behavior), never the linked file's content

#### Scenario: A file deleted mid-read terminates cleanly

- **WHEN** a file is unlinked while its response is streaming
- **THEN** the stream ends without an unhandled rejection and without leaking a descriptor

#### Scenario: Descriptors are released on client disconnect

- **WHEN** a client disconnects mid-stream
- **THEN** the open descriptor is closed

### Requirement: Stack traces are never emitted in production

Error serialization SHALL ignore a truthy `includeStack` configuration when the application is in
production, warning once that the setting was overridden.

#### Scenario: includeStack is overridden in production

- **WHEN** `errorHandler({ includeStack: true })` handles an error and the application is in
  production
- **THEN** the response body contains no `stack` key and a single warning is logged

#### Scenario: Development behavior is preserved

- **WHEN** the same handler runs outside production
- **THEN** the `stack` key is present as configured

#### Scenario: A non-HttpError still never exposes its message in production

- **WHEN** a plain `Error` with an internal message propagates in production
- **THEN** the response body carries a generic status message and no internal detail

### Requirement: Path-based security exemptions match canonical paths with exact wildcard depth

Any path-based exemption or allowlist in a security middleware SHALL match against the canonical
request path defined by the `router` capability. A `/*` suffix SHALL match exactly one remaining
segment; a `/**` suffix SHALL match any depth.

#### Scenario: Single-star matches one segment only

- **WHEN** an exemption pattern `/api/webhooks/*` is tested against `/api/webhooks/stripe`
- **THEN** it matches; **AND WHEN** tested against `/api/webhooks/stripe/deep`, it does not match

#### Scenario: Double-star matches any depth

- **WHEN** `/api/webhooks/**` is tested against `/api/webhooks/a/b/c`
- **THEN** it matches

#### Scenario: A non-canonical path cannot reach an exemption

- **WHEN** a request target that would canonicalize differently (dot segments, mixed case, repeated
  slashes) is tested against an exemption
- **THEN** matching uses the canonical path, so no encoded or cased variant widens the exemption

#### Scenario: A prefix that is not a segment boundary does not match

- **WHEN** `/api/web/*` is tested against `/api/webhooks/x`
- **THEN** it does not match

### Requirement: Rate limiting derives its key from the trusted client IP

`@nextrush/rate-limit` SHALL derive its default key from the framework-resolved client IP governed by
the proxy trust specification. It SHALL NOT read proxy headers directly and SHALL NOT accept a
client-supplied header in preference to the trusted resolution.

#### Scenario: A rotating forwarded header does not mint new keys

- **WHEN** requests arrive with a varying `X-Forwarded-For` value from the same untrusted peer
- **THEN** every request maps to the same rate-limit key

#### Scenario: Alternative vendor headers are not consulted

- **WHEN** a request supplies `cf-connecting-ip`, `x-real-ip`, `true-client-ip`, or
  `x-cluster-client-ip` and the peer is not trusted for that header
- **THEN** none of them influences the rate-limit key

#### Scenario: Allow and deny lists use the trusted value

- **WHEN** a request forges a whitelisted IP in a proxy header from an untrusted peer
- **THEN** the whitelist does not match and the limiter applies normally

### Requirement: Production configuration is audited at boot

The framework SHALL run a security audit when the application boots in production and SHALL refuse or
loudly warn on configuration that is known-unsafe: legacy boolean proxy trust, `includeStack: true`,
`cors({ origin: true, credentials: true })`, static `dotfiles: 'allow'`, and cookies configured with
`secure: false`.

#### Scenario: Legacy boolean proxy trust refuses to boot

- **WHEN** an application boots in production with `proxy: true`
- **THEN** boot throws an actionable error naming the hop-count and trusted-peer replacements

#### Scenario: Reflected origin with credentials is refused

- **WHEN** an application boots in production with `cors({ origin: true, credentials: true })`
- **THEN** boot throws

#### Scenario: A warned-but-permitted setting boots with a single warning

- **WHEN** an application boots in production with static `dotfiles: 'allow'`
- **THEN** boot succeeds and logs exactly one warning naming the setting and its risk

#### Scenario: Development boot is unaffected

- **WHEN** the same configuration boots outside production
- **THEN** no error is thrown and warnings are advisory

### Requirement: A composite security preset exists

The framework SHALL expose a single `security()` composition applying helmet, strict cookie defaults,
CSRF, and rate limiting with production-safe defaults, so the secure configuration is the shortest
path.

#### Scenario: The preset applies every layer

- **WHEN** `app.use(security({ csrf: { secret, getSessionIdentifier } }))` is applied and a request
  is served
- **THEN** the response carries the helmet header set, and a state-changing request without a CSRF
  token is rejected

#### Scenario: The preset refuses incomplete required configuration

- **WHEN** `security()` is called without the configuration its CSRF layer requires
- **THEN** it throws at construction, not at first request

#### Scenario: Individual layers remain independently configurable

- **WHEN** the preset is given per-layer overrides
- **THEN** those overrides are applied and no layer is silently dropped

### Requirement: Security-relevant parsers are fuzz-hardened

`parseCookies`, `parseUrlEncoded` / `setNestedValue`, `parseRange`, and `extractBoundary` SHALL be
covered by property-based tests asserting that for any input they never throw an unhandled error,
never write to `Object.prototype`, never produce a path outside the configured root, and always
terminate within bounded time and allocation.

#### Scenario: No input escapes the prototype guard

- **WHEN** the property suite generates arbitrary parameter keys including prototype-related names in
  arbitrary bracket nestings
- **THEN** `Object.prototype` is unmodified after every run

#### Scenario: No input causes an unhandled throw

- **WHEN** the property suite feeds arbitrary byte strings to each parser
- **THEN** each returns a value or a typed framework error, never an unhandled exception

#### Scenario: No input causes unbounded work

- **WHEN** the property suite feeds pathological inputs (deep nesting, maximum repetition, very long
  single tokens)
- **THEN** each parser terminates within its documented limits

### Requirement: Malformed HTTP requests are covered by a raw-socket suite

The framework SHALL ship a raw-socket test suite exercising protocol-level malformed requests against
the Node adapter, establishing the baseline evidence for request-smuggling and desynchronization
review.

#### Scenario: Conflicting length framing is rejected

- **WHEN** a request carries both `Content-Length` and `Transfer-Encoding: chunked`
- **THEN** the connection is rejected or closed without dispatching a handler, and the observed
  behavior is asserted rather than assumed

#### Scenario: Duplicate Content-Length is rejected

- **WHEN** a request carries two differing `Content-Length` headers
- **THEN** the request is rejected

#### Scenario: Missing or duplicated Host is handled deterministically

- **WHEN** an HTTP/1.1 request arrives with no `Host` header, or with two `Host` headers
- **THEN** the response is a deterministic 400 and the behavior is pinned by assertion

#### Scenario: Slow header and body transmission times out

- **WHEN** a client sends headers or body one byte at a time beyond the configured timeout
- **THEN** the connection is closed by the server within a bounded time

#### Scenario: An oversized header block is rejected

- **WHEN** a request sends a header block exceeding the configured maximum
- **THEN** the server responds 431 or closes the connection without dispatching

### Requirement: Security review scope is explicit about what has and has not been reviewed

The framework's security-review process SHALL make explicit, in a durable artifact, which
packages and surfaces have been reviewed for security findings and which remain outstanding — a
change that resolves a fixed set of findings SHALL NOT be read as certifying the security posture
of surface it never examined.

#### Scenario: A prior security review named specific surface as out of scope

- **WHEN** `harden-security-boundaries`'s proposal explicitly lists Node request parsing beyond
  its own new raw-socket suite, `@nextrush/form-data`'s parser/scanner/storage, `body-parser`'s
  JSON charset handling, `@nextrush/template` auto-escaping, `@nextrush/class` guards/interceptors,
  and `websocket`/`stream`/`openapi`/`logger` as surface it did not review
- **THEN** a follow-up change SHALL exist that investigates exactly that named surface, and its
  findings SHALL be recorded in a report artifact separate from, and cross-referenced with, the
  prior review's own remediation index — so neither document silently absorbs the other's scope

#### Scenario: An investigation-only change produces no findings requiring a fix

- **WHEN** this audit's investigation of the named surface concludes with no P1-P4 finding for a
  given package
- **THEN** that conclusion SHALL be stated explicitly in the report with the evidence checked
  (files read, tests run, behavior observed) — an absence of findings is a stated, verified
  conclusion, never an implicit default from skipping the package

#### Scenario: An investigation-only change produces a genuine finding in some packages but not others

- **WHEN** this audit's investigation of the named surface concludes with a real P1-P4 finding for
  some packages (e.g. a path-traversal-check gap, a permissive default) while other packages in
  the same review come back clean
- **THEN** each package's conclusion SHALL be reported independently with its own evidence — a
  finding in one package SHALL NOT be read as implying an unstated finding in another, and a clean
  result in one package SHALL NOT be read as implying the whole review found nothing

### Requirement: Client-error responses carry a truthful, non-disclosing error code

A client-error response body SHALL carry a truthful `code`. When the raised error carries a string
code, that code SHALL be used; otherwise the code SHALL be derived from the response status. A 5xx
response SHALL keep reporting the framework's internal error code with a masked message, and the code
of an internal failure SHALL never be exposed to a client.

#### Scenario: A parser error keeps its own code

- **WHEN** a request body fails to parse and the parser raises an error carrying the code
  `INVALID_JSON`
- **THEN** the response body's `code` is `INVALID_JSON` and not `INTERNAL_ERROR`

#### Scenario: A client error without a code derives one from the status

- **WHEN** an error with a 404 status and no string code reaches the default handler
- **THEN** the response body's `code` is the code for that status, not `INTERNAL_ERROR`

#### Scenario: Other client-error codes are preserved

- **WHEN** a request is rejected for an oversized entity or an unsupported content type
- **THEN** the response body's `code` is `ENTITY_TOO_LARGE` or `UNSUPPORTED_CONTENT_TYPE`
  respectively

#### Scenario: A 5xx body is unchanged

- **WHEN** an internal failure occurs, including one whose error object carries a string code
- **THEN** the response body's `code` remains the framework's internal error code and its message
  remains masked, byte-identical to today

#### Scenario: One contract serves every surface

- **WHEN** the default error handler and the framework's error middleware produce a body for the same
  error
- **THEN** the derived code agrees, so there is a single client-visible error contract

#### Scenario: The code is identical across adapters

- **WHEN** the conformance suite triggers the same client error on every adapter
- **THEN** every adapter responds with the same body, code included

### Requirement: RFC 10008 safe-method defaults in CORS and CSRF middleware

`@nextrush/cors` SHALL include `QUERY` in `DEFAULT_METHODS` so browser `OPTIONS` preflights with `Access-Control-Request-Method: QUERY` succeed under default CORS presets. `@nextrush/csrf` SHALL include `'QUERY'` in `DEFAULT_IGNORED_METHODS` by default per RFC 10008 safe-method semantics, while continuing to enforce CSRF checks on `'QUERY'` when a caller explicitly removes `'QUERY'` via `csrf({ ignoredMethods })`.

#### Scenario: Browser `QUERY` CORS preflight succeeds under default CORS options
- **WHEN** an `OPTIONS` preflight arrives with `Access-Control-Request-Method: QUERY` and an allowed `Origin`
- **THEN** `@nextrush/cors` returns `Access-Control-Allow-Methods` containing `QUERY`

#### Scenario: `QUERY` is exempt by default in `@nextrush/csrf` and enforceable via override
- **WHEN** a `QUERY` request arrives without a CSRF token under default `csrf()`
- **THEN** validation passes; and when `csrf({ ignoredMethods: ['GET', 'HEAD', 'OPTIONS'] })` is configured, the same `QUERY` request without a token is rejected with `403`

### Requirement: Fail-closed W3C baggage and default PII redaction
`@nextrush/telemetry` SHALL drop inbound `baggage` headers by default (`acceptInbound: false`), throw `TELEMETRY_UNSAFE_BAGGAGE` in production if `acceptInbound === true` lacks `isTrustedRequest` or `allowKeys`, redact sensitive headers (`authorization`, `cookie`, `set-cookie`, `x-api-key`) plus query strings and `QUERY` bodies by default, cap attribute values at `1024` chars, and replace failing redactors with `"[REDACTED_ERROR]"`.

#### Scenario: Untrusted inbound baggage and secret header redaction
- **GIVEN** default telemetry security configuration in production
- **WHEN** an external request arrives with `baggage: tenant.id=victim,tier=enterprise`, `Authorization: Bearer secret`, and `?token=abc`
- **THEN** the `baggage` header SHALL be dropped, `Authorization` and `?token=abc` SHALL be excluded from exported spans, and any throwing `redactAttribute` hook SHALL fail closed with `"[REDACTED_ERROR]"`

### Requirement: Production endpoint authorization and profiler single-flight guards
In production (`NODE_ENV === 'production'`), `/_nextrush/metrics`, `/_nextrush/traces/stream`, and `/_nextrush/profile` SHALL require an explicit `authorize` predicate (throwing `TELEMETRY_ENDPOINT_UNPROTECTED` at boot if omitted), and `/_nextrush/profile` SHALL default `allowInProduction: false` (`403 DISABLED_IN_PRODUCTION`), enforce a single-flight mutex (`409 Conflict`), cap capture duration (`maxCaptureDurationMs: 30_000`), and enforce cooldown (`cooldownMs: 60_000`, `429 Retry-After`).

#### Scenario: Unauthenticated or concurrent production profiler access
- **GIVEN** a production server with `/_nextrush/metrics` or `/_nextrush/profile` mounted
- **WHEN** `authorize` is omitted at boot, or a concurrent capture is requested while one is active
- **THEN** boot SHALL throw `TELEMETRY_ENDPOINT_UNPROTECTED` when `authorize` is missing, and concurrent `/_nextrush/profile` requests SHALL return `409 Conflict`

### Requirement: Native pipeline compilation preserves interleaved-mount authentication isolation and dot-segment traversal defenses

Replacing boot-time mount-guard splicing with typed pipeline segments and deleting the fallback structural matcher SHALL preserve exact interleaved-mount authentication isolation across baked, multi-prefix, nested, and option-differing sub-routers, and MUST continue rejecting raw and percent-encoded dot-segment traversal paths with `400 Bad Request` before invoking any route handler.

#### Scenario: Interleaved authentication guard blocks unauthenticated mounted access identically to the pre-migration baseline
- **GIVEN** an application interleaving `app.route('/public', pub)`, `app.use(requireAuth)` (rejecting missing `Authorization` with `401`), `app.route(['/admin', '/internal'], admin)` (including nested sub-routers and an option-differing sub-router), and a post-mount middleware
- **WHEN** unauthenticated and authenticated requests arrive across static, parametric, multi-prefix, nested, and case-variant paths
- **THEN** every unauthenticated request to `/admin/*`, `/internal/*`, or post-guard mounts terminates with `401` before any protected handler executes, `/public/*` remains accessible without `requireAuth`, and effective stage ordering, status, headers, and `ctx.path` match the `origin/main` `88794f36` golden differential oracle across all seeded fuzz cases

#### Scenario: Raw and percent-encoded dot-segment traversal paths fail closed with `400` after fallback structural matcher removal
- **GIVEN** a compiled application with `GET /admin/secret` and `GET /files/*` registered and the fallback structural matcher deleted
- **WHEN** requests arrive targeting `/files/../admin/secret`, `/files/%2e%2e/admin/secret`, `/files/.%2e/admin/secret`, and `/%2e/admin/secret`
- **THEN** every traversal request terminates immediately with `400 Bad Request` before reaching `/admin/secret` or `/files/*`, while legitimate non-traversal paths such as `/files/v1..2/report%2F2026.pdf` continue matching normally

### Requirement: Request-side HTTP security gates are separated from response-header hardening and forbidden after handlers
`StageEffects` SHALL define `ENFORCES_REQUEST_SECURITY` (`1 << 7`), `STAGE_EFFECTS_ALL_MASK` (`0xff`), and `EFFECTS_FORBIDDEN_AFTER_HANDLER` (`0xdf`). `csrf().protect` and `cors()` MUST carry `ENFORCES_REQUEST_SECURITY | HARDENS_HTTP`, while `csrf().tokenProvider` and `helmet()` MUST remain `HARDENS_HTTP`. `verifyIR` SHALL reject any effect in `0xdf` strictly after `StageKind.HANDLER` with `IR-INV-08`, while continuing to allow response-side `HARDENS_HTTP` in `StageKind.AFTER`.

#### Scenario: Post-handler request-security gate is rejected while post-handler header hardening remains valid
- **GIVEN** a compiled route placing a stage tagged with `StageEffects.ENFORCES_REQUEST_SECURITY` (such as `csrf().protect` or `cors()`) after `StageKind.HANDLER`, and a second route placing a `StageKind.AFTER` stage tagged solely with `StageEffects.HARDENS_HTTP` (such as `helmet()`)
- **WHEN** `verifyIR()` validates both routes
- **THEN** the first route throws `NextRushError` with `code: 'NR_IR_INVARIANT_VIOLATION'` and `details.invariant === 'IR-INV-08'`, while the second route passes verification

#### Scenario: CSRF protect and tokenProvider carry distinct security masks
- **GIVEN** a middleware instance constructed via `csrf(options)` and presets returned by `cors()`, `devCors()`, `simpleCors()`, `strictCors()`, `internalCors()`, and `staticAssetsCors()`
- **WHEN** `classifyStageEffects()` and `toStageIR()` inspect each middleware
- **THEN** `csrf().protect` and every `cors` middleware/preset report `StageEffects.ENFORCES_REQUEST_SECURITY | StageEffects.HARDENS_HTTP`, whereas `csrf().tokenProvider` and `helmet()` report `StageEffects.HARDENS_HTTP` only

### Requirement: Stage tagging and IR verification fail closed on invalid bitmasks, float stage kinds, invalid tiers, and illegal `fallbackStages`
`@nextrush/stage-meta`, `@nextrush/stage/exec`, and `@nextrush/core` SHALL validate masks via 31-bit checks and tiers via allowlist. `tagStage()` and `tagStageEffects()` MUST throw `RangeError` on invalid inputs, `classifyStageKind()` MUST reject floats, and `compileApp()` / `PlanBuilder` MUST enforce route and fallback stage grammars even with zero observers.

#### Scenario: Float stage kinds, `2**32` wraparound masks, and invalid execution tiers fail closed
- **GIVEN** callers invoke `tagStage(fn, 2.5)`, `tagStageEffects(fn, 2 ** 32)`, `tagStageEffects(fn, Number.NaN)`, or compile routes with `caps: 2 ** 32`, `effects: 2 ** 32`, or `executionTier: 'bogus-tier'`
- **WHEN** tagging and compilation run (both with zero observers and with `PlanBuilder` observers attached)
- **THEN** `tagStage()` and `tagStageEffects()` throw `RangeError` without mutating the target function, `classifyStageKind()` returns `StageKind.ONION` for an untrusted raw `2.5` symbol value, and compilation throws `NR_IR_INVARIANT_VIOLATION` for every invalid cap, effect, kind, or execution tier

#### Scenario: `fallbackStages` forbids `HANDLER` and `FILTER` while preserving route-stage rules
- **GIVEN** an application whose fallback pipeline contains a `StageKind.HANDLER` or `StageKind.FILTER` stage or an invalid `stage.effects` mask, alongside a valid route whose `StageKind.HANDLER` carries fused `StageEffects.ENFORCES_AUTHN`
- **WHEN** `compileApp()` validates the pipeline (with or without plan observers)
- **THEN** every illegal fallback stage throws `NR_IR_INVARIANT_VIOLATION`, while the valid route with fused `StageEffects.ENFORCES_AUTHN` on `StageKind.HANDLER` compiles cleanly

### Requirement: Core security invariants (`IR-INV-01/07/08/09`) remain always-on when `PlanBuilder` is skipped
Even when zero plan observers, telemetry, or inline contracts are registered, `compileApp()` SHALL fail closed on invalid route/stage identity or ordering (`IR-INV-01`), dual guard ownership (`IR-INV-07`), authz-before-authn or post-handler security effects (`IR-INV-08`), and mount prefix misalignment (`IR-INV-09`).

#### Scenario: Plain app with zero observers still rejects `authz`-before-`authn` and post-handler security effects
- **GIVEN** an application with zero telemetry and zero registered plan observers that registers a route placing an `ENFORCES_AUTHZ` middleware before an `ENFORCES_AUTHN` middleware (or placing an `ENFORCES_AUTHN` stage after the terminal `HANDLER`)
- **WHEN** `app.compile()` executes on the fast path without invoking cold `PlanBuilder`
- **THEN** compilation fails closed with `NextRushError` (`code: 'NR_IR_INVARIANT_VIOLATION'`, `details.invariant === 'IR-INV-08'`)

### Requirement: Shared security and codec helper families have one canonical owner enforced by CI
The 8 shared helper families (lazy ALS, prototype-key guards, `TextDecoder`/bounded LRU caches, RFC 9110 header guards, IP/CIDR validation, safe path decoding, HTTP status reason phrases, and single-pass JSON depth/escape scanning) MUST live in their single canonical owner (`@nextrush/http-codec` or `@nextrush/errors`), enforced by `validate:architecture-boundaries`.

#### Scenario: Reintroducing a duplicate prototype-key, ALS, or decoder helper in another package fails CI
- **GIVEN** a developer adds a local `isForbiddenProtoKey`, `ensureBootSetupAls`, `ensureObserveAls`, `getDecoder`, `STATUS_TEXT`, or `safeDecodeSegmentAlias` copy outside its canonical owner
- **WHEN** `pnpm validate:architecture-boundaries` runs
- **THEN** the validator fails with a non-zero exit code naming the offending file and canonical owner
