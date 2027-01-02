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

### Requirement: Generic type-parameter parity on auth reader helpers
`getAuth()` and `requireAuth()` SHALL accept optional `<TRole extends string = string, TPermission extends string = string>` type parameters so typed `AuthInstance<TRole, TPermission>` consumers read narrow roles and permissions without unsafe type casts, while untyped callers remain backwards-compatible with default `string` parameters.

#### Scenario: Typed consumer reads narrow roles and permissions alongside untyped fallback
- **GIVEN** a consumer using `createAuth<Role, Permission>()` where `Role = 'admin' | 'teacher'` and `Permission = 'grades:write'`
- **WHEN** handlers call `getAuth<Role, Permission>(ctx)` and `requireAuth<Role, Permission>(ctx)` while another module calls untyped `getAuth(ctx)` and `requireAuth(ctx)`
- **THEN** TypeScript infers `readonly Role[]` and `readonly Permission[]` on the parameterized calls with zero type assertions, untyped calls infer `readonly string[]`, and runtime values remain identical and deeply frozen.
*(Boundary note: this requirement is compile-time type parameterization with zero runtime branching; the meaningful failure boundary is ensuring unauthenticated calls to `requireAuth<Role, Permission>(ctx)` still throw `401 AUTH_REQUIRED` rather than returning `undefined`.)*

### Requirement: Multi-stage authentication ordering across `READS_BODY` and `AuthZ`
Both zero-observer fast IR verification (`verifyStageList`) and full `PlanBuilder` verification (`checkOrder`) SHALL enforce `IR-INV-08` by requiring at least one `ENFORCES_AUTHN` gate before any `ENFORCES_AUTHZ` stage and before any `READS_BODY` stage (when `PlanBuilder` checks stage insertion), while permitting additional defense-in-depth or step-up `ENFORCES_AUTHN` stages after `READS_BODY` or `ENFORCES_AUTHZ` once a prior `ENFORCES_AUTHN` gate has already run.

#### Scenario: Defense-in-depth router AuthN+AuthZ plus route-level AuthN after `json()` compiles and executes cleanly
- **GIVEN** an application (tested both with zero observers and with a `PlanObserver` attached) whose route pipeline runs `AuthN+AuthZ (router) -> json() [READS_BODY] -> AuthN+AuthZ (route-level step-up) -> handler`
- **WHEN** `compileApp()` verifies the route IR and a client sends an authenticated JSON request through `toFetchHandler(app)`
- **THEN** compilation succeeds without throwing `IR-INV-08` on both fast and observer paths, and all stages execute in registration order.

#### Scenario: Unauthenticated `READS_BODY -> AuthN` and `AuthZ -> AuthN` with no prior AuthN fail closed
- **GIVEN** (a) a route pipeline ordering `AuthZ -> AuthN -> handler` with zero preceding `ENFORCES_AUTHN`, and (b) a `PlanBuilder` mutation inserting `ENFORCES_AUTHN` after `READS_BODY` (or inserting `READS_BODY` before `ENFORCES_AUTHN`) with zero preceding security gate
- **WHEN** `compileApp()` / `PlanBuilder` verifies each pipeline
- **THEN** every unguarded inversion MUST throw `NextRushError` with `code: 'NR_IR_INVARIANT_VIOLATION'` and `details.invariant === 'IR-INV-08'`.

### Requirement: Composable `auth.optional()` and stacked `auth.protect()` without state-slot crashes
`auth.optional()` SHALL declare `StageEffects.PARSES_IDENTITY` only (never `StageEffects.ENFORCES_AUTHZ`). Stacking `auth.protect()` after `auth.optional()`, after an earlier `auth.protect()`, or across a step-up provider SHALL compose cleanly without throwing `500 AUTH_STATE_MUTATION`, while direct `setAuth()` calls without `{ replace: true }` MUST still fail closed with `AUTH_STATE_MUTATION`.

#### Scenario: Global `auth.optional()` stacked with route-level `auth.protect(evaluator)` enforces auth and policy cleanly
- **GIVEN** an application with `createAuth({ provider, authority })` mounting `app.use(auth.optional())` globally and `router.post('/grades', auth.protect(canGrade), handler)` on a protected route
- **WHEN** (a) an unauthenticated client and (b) an authenticated teacher without `canGrade` and (c) an authenticated teacher with `canGrade` send `POST /grades`
- **THEN** `compileApp()` succeeds with zero `IR-INV-08` errors, request (a) returns `401 AUTH_REQUIRED` without invoking `provider.authenticate` a second time, request (b) returns `403 AUTHZ_DENIED` while reusing the authenticated principal and canonical authority, and request (c) returns `200` — zero `500 AUTH_STATE_MUTATION` errors occur.

#### Scenario: Router `auth.protect()` stacked with route `auth.protect(canGrade)` and cross-provider step-up auth
- **GIVEN** a protected router with `api.use(auth.protect())` containing (a) a route with same-provider `auth.protect(canGrade)` and (b) a sensitive route with a distinct `mfaAuth.protect({ reauthenticate: true })` step-up provider
- **WHEN** an authenticated client calls both routes (and a hostile middleware attempts raw `setAuth(ctx, spoofed)` without `{ replace: true }`)
- **THEN** route (a) reuses the same-provider authenticated context and canonical authority without redundant provider calls and evaluates `canGrade`, route (b) re-authenticates via `mfaAuth` with controlled slot replacement, and the hostile raw `setAuth()` call throws `500 AUTH_STATE_MUTATION`.

### Requirement: Cross-tenant 404 masking parity in `resolveAuthority()`
`resolveAuthority()` SHALL support `crossTenantDenialMode: '403' | '404'` (inherited from `createAuth({ defaults })` and overridable per `auth.protect()`). Under `'404'`, `not_member`, `inactive`, and `tenantId` scope-hint mismatches MUST emit the identical generic `404` masked wire error as `authorize()`, while preserving the true `reasonCode` and `crossTenant: true` in audit events.

#### Scenario: Non-member, inactive membership, and tenant-hint mismatch return byte-identical 404 wire responses under `'404'` mode
- **GIVEN** `createAuth({ provider, authority, defaults: { crossTenantDenialMode: '404', onDecision } })` protecting `GET /tenants/:tenantId/records`
- **WHEN** requests trigger (a) `authority` returning `{ status: 'not_member' }`, (b) `authority` returning `{ status: 'inactive' }`, and (c) `extractRequestedScope` returning a different `tenantId` than canonical `resolution.scope.tenantId`
- **THEN** all three HTTP responses return status `404` with identical generic `NOT_FOUND` wire bodies containing no `field`, `reason`, or `AUTHZ_SCOPE_DENIED` leakage, while `onDecision` receives the exact internal `reasonCode`, `httpStatus: 404`, and `crossTenant: true`.

#### Scenario: Default `'403'` mode preserves explicit `AUTHZ_SCOPE_DENIED` responses
- **GIVEN** `resolveAuthority()` with default `crossTenantDenialMode` (`'403'`)
- **WHEN** `not_member`, `inactive`, or a scope-hint mismatch occurs
- **THEN** the response returns `403` with `code: 'AUTHZ_SCOPE_DENIED'` (or explicit `resolution.statusCode` / `resolution.code`).

### Requirement: Strict scope-identifier validation and fail-closed `requireScope()`
`normalizeScope()`, `assertRequestedMatchesCanonical()`, and `requireScope()` SHALL enforce the single canonical `TenantScope` shape `{ tenantId, path, metadata? }` (removing `orgId`, `branchId`, `workspaceId`, `isLegacyCompatible()`, and two-way `isPrefixCompatible()`). Every `tenantId` and `ScopeNode` MUST be an own, non-empty, non-whitespace, non-proto string (`<= 128` chars, depth `<= 16`), and `requireScope()` MUST enforce strictly one-way ancestor containment.

#### Scenario: Empty, whitespace, prototype-pollution, and missing-param scope targets all fail closed
- **GIVEN** routes using `resolveAuthority({ extractRequestedScope })` and `auth.protect(requireScope(fn))`
- **WHEN** inputs supply `{ tenantId: '' }`, `{ tenantId: '   ' }`, `{ tenantId: '__proto__' }`, `{ tenantId: 't1', path: [{ kind: 'constructor', id: 'x' }] }`, an object inheriting `tenantId` or `path` from its prototype, or `{ tenantId: undefined }` (e.g. missing route parameter)
- **THEN** every invalid or empty scope input fails closed with `AUTHZ_SCOPE_DENIED` (or masked `404` under `crossTenantDenialMode: '404'`) without mutating `Object.prototype` and without ever allowing access by empty-loop fallthrough

#### Scenario: Removed legacy scope fields and narrow-to-broad scope targets fail closed
- **GIVEN** a principal authorized for `{ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }, { kind: 'branch', id: 'london' }] }`
- **WHEN** (a) a scope carries removed legacy fields (`{ tenantId: 'acme', orgId: 'o1' }`), or (b) the principal requests a route enforcing `requireScope({ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }] })` or `{ tenantId: 'acme', path: [] }`
- **THEN** both (a) and (b) fail closed with `403 AUTHZ_SCOPE_DENIED` (or masked `404`)

### Requirement: Minimum-entropy enforcement on configured `auditHashSalt`
Whenever `auditHashSalt` is provided (`auditHashSalt !== undefined`) to `createAuth`, `authenticate`, `resolveAuthority`, or `authorize`, the framework SHALL validate at construction time that it is a string with `trim().length >= 16`, throwing `AUTH_CONFIG_INVALID` if empty, whitespace-only, non-string, or shorter than 16 trimmed characters. Omitting `auditHashSalt` (`undefined`) remains valid and redacts minimized identifiers as `'[REDACTED]'`.

#### Scenario: Empty or low-entropy `auditHashSalt` fails fast at construction instead of silently degrading
- **GIVEN** a caller configuring `createAuth({ provider, defaults: { minimizeAuditIdentifiers: true, auditHashSalt } })`
- **WHEN** `auditHashSalt` is `''`, `'   '`, or `'short-salt'` (`10` chars)
- **THEN** construction throws `AuthError` with `code: 'AUTH_CONFIG_INVALID'` at boot time; **AND WHEN** `auditHashSalt` is a 16+ character secret (e.g. `'0123456789abcdef'`), construction succeeds and minimized identifiers hash deterministically with the `redacted:` prefix.

### Requirement: Request cancellation short-circuits across all three auth stages
If `ctx.signal?.aborted === true` before or immediately after awaiting `provider.authenticate()`, `authority.resolve()`, or `policy.evaluate()`, the auth middleware SHALL stop immediately without invoking `next()` so downstream handlers and mutations never execute for already-aborted requests.

#### Scenario: Client disconnect mid-authentication or mid-authority resolution prevents downstream mutation execution
- **GIVEN** a `POST /api/transfer` route protected by async `authenticate` -> async `resolveAuthority` -> async `authorize` -> mutating handler
- **WHEN** `AbortController.abort()` fires while `provider.authenticate()` or `authority.resolve()` is awaiting I/O
- **THEN** the middleware aborts without calling downstream stages or the mutating handler, leaving side-effect counters at `0` and cleanly rejecting/terminating without unhandled rejections.

### Requirement: `verifyWebhook()` raw-body coexistence with global `bodyParser({ rawBody: true })`
When `getRawBody` is not explicitly provided and `ctx.bodySource.consumed === true`, `verifyWebhook()` SHALL inspect `ctx.rawBody` (`Uint8Array`) if present and verify the HMAC signature against those exact raw bytes. If neither `getRawBody`, an unconsumed `ctx.bodySource`, nor a `Uint8Array` `ctx.rawBody` is available, `verifyWebhook()` MUST fail closed with `500 AUTH_WEBHOOK_BODY_CONSUMED`.

#### Scenario: Global `bodyParser({ rawBody: true })` coexists with `verifyWebhook()` while raw-body-less parsing still fails closed
- **GIVEN** (a) an app with global `bodyParser({ rawBody: true })` before `verifyWebhook()`, and (b) an app with global `json()` (`rawBody: false`) before `verifyWebhook()`
- **WHEN** a validly signed webhook POST arrives at both apps (and a tampered-body webhook arrives at app (a))
- **THEN** app (a) verifies the valid signature against `ctx.rawBody` (`200`) and rejects the tampered payload (`401 AUTH_WEBHOOK_SIGNATURE_INVALID`), while app (b) fails closed with `500 AUTH_WEBHOOK_BODY_CONSUMED`.

### Requirement: Normalized authentication context is a frozen discriminated union on request state
`@nextrush/auth` SHALL represent request auth state as a discriminated union (`authenticated: true` with non-null `subject`/`provider`/`scheme`/`actorId`, or `authenticated: false` with null fields) stored at non-enumerable `ctx.state[AUTH_CONTEXT_KEY]`. Normalized fields SHALL be deep-frozen, untrusted claims MUST strip prototype-pollution keys, vendor `raw` SHALL NOT be frozen, and overwrites without `{ replace: true }` SHALL fail with `500`.

#### Scenario: Vendor raw session containing Proxy traps and getters attaches cleanly while normalized fields stay immutable
- **GIVEN** an authentication provider returning a normalized subject plus a vendor `raw` object backed by a `Proxy` with throwing `defineProperty` traps and getter properties, alongside hostile claims containing `{"__proto__": {"polluted": true}}`
- **WHEN** `authenticate(provider)` executes on a request across either Functional `Context` or Class `LazyGuardContext`
- **THEN** attachment SHALL succeed without throwing, `Object.prototype` SHALL remain unpolluted, `Object.keys(ctx.state)` and `JSON.stringify(ctx.state)` SHALL omit the auth context, attempting to mutate `auth.subject.roles` or `auth.scope` SHALL throw in strict mode, and `auth.raw` SHALL remain accessible untouched

#### Scenario: Silent context overwrite without explicit replacement fails closed
- **GIVEN** a request that already has an attached `AuthContext`
- **WHEN** downstream middleware attempts to attach a second `AuthContext` without passing `{ replace: true }`
- **THEN** the framework SHALL throw a `NextRushError` with status `500` and code `AUTH_STATE_MUTATION_ERROR`, and the original `AuthContext` SHALL remain intact

---

### Requirement: Authentication separates required vs optional modes and blocks silent fallback downgrade
`AuthProvider.authenticate()` SHALL return `'authenticated' | 'unauthenticated' | 'abstain'`. `composeProviders()` SHALL advance ONLY on `'abstain'`; `'unauthenticated'` MUST reject immediately with HTTP `401`. `authenticate()` SHALL default to `mode: 'required'` (rejecting `'unauthenticated'` and `'abstain'` with `401`); in `mode: 'optional'`, `'abstain'` SHALL attach an unauthenticated context while `'unauthenticated'` SHALL STILL reject with `401`.

#### Scenario: Expired Bearer JWT in a multi-provider chain never falls through to cookie session or anonymous access
- **GIVEN** `composeProviders([jwksProvider, sessionProvider])` mounted in `authenticate(composed, { mode: 'optional' })` and a request carrying both an expired `Authorization: Bearer <expired>` header and a valid session cookie
- **WHEN** `jwksProvider` returns `{ status: 'unauthenticated', reason: 'Token expired' }`
- **THEN** `sessionProvider` SHALL NOT be invoked, the request SHALL fail with HTTP `401` (`schema: 'nextrush.error.v1'`), and the response envelope SHALL omit raw token values

#### Scenario: Public personalized route allows unauthenticated abstain in optional mode and enriches authenticated callers
- **GIVEN** a `GET /catalog` route using `authenticate(provider, { mode: 'optional' })`
- **WHEN** a request arrives with no credentials (`provider` returns `'abstain'`) followed by a second concurrent request with valid credentials (`'authenticated'`)
- **THEN** the first request SHALL observe `auth.authenticated === false` and `auth.subject === null`, while the second concurrent request SHALL observe `auth.authenticated === true` with its own frozen `subject` and zero cross-request leakage

---

### Requirement: Live authority resolution is separate from authentication and canonically replaces token permissions
Optional `resolveAuthority(resolver, extractRequestedScope?)` SHALL run after `authenticate()`, returning `'active' | 'inactive' | 'not_member'`. On `'inactive'` or `'not_member'`, it SHALL fail closed with `403`. On `'active'`, its returned roles, permissions, entitlements, `activeScope`, and `authzVersion` SHALL canonically replace token-derived permissions on a new frozen context (never silently merging stale claims), and `requested` hints MUST NOT override `authorized` scope.

#### Scenario: Same valid session token succeeds in active tenant and fails closed in suspended tenant without merging stale token claims
- **GIVEN** a user holding an unexpired JWT claiming `permissions: ['students:delete']` who is `'active'` with `['students:read']` in Tenant A and `'inactive'` (suspended) in Tenant B
- **WHEN** the user requests Tenant A then Tenant B with the same token through `authenticate()` -> `resolveAuthority()`
- **THEN** the Tenant A request SHALL observe `subject.permissions` strictly equal to `['students:read']` (excluding stale `'students:delete'`), and the Tenant B request SHALL fail with HTTP `403` (`AUTHZ_MEMBERSHIP_INACTIVE`)

#### Scenario: Tampered branch-switcher header is rejected against authorized ActiveScope
- **GIVEN** a single-branch user authorized only for `branchId: 'branch-1'`
- **WHEN** the client sends `X-Active-Branch: branch-2` or `?branchId=all` as a `requested` scope hint
- **THEN** `resolveAuthority()` SHALL fail closed with HTTP `403` (`AUTHZ_SCOPE_DENIED`) and no route handler SHALL execute

---

### Requirement: Authorization separates evaluation, timeouts, failures, and anti-enumeration enforcement
`authorize(evaluator, options?)` SHALL accept `{ evaluate }` or a plain function with a composed `AbortSignal`. Denials SHALL emit `403` (or `404` when `crossTenant` and `crossTenantDenialMode === '404'`), timeouts `503` (`AUTHZ_EVALUATOR_TIMEOUT`, no retries), and throws `500` (`AUTHZ_EVALUATION_FAILED`). `ScopeConstraint` MUST be validated against application field allowlists.

#### Scenario: Hung external authorization provider times out with 503 and aborts signal without retrying
- **GIVEN** an async external evaluator that awaits `signal` and never resolves on its own, configured with `timeoutMs: 50`
- **WHEN** an authenticated request reaches `authorize(externalEval, { timeoutMs: 50 })`
- **THEN** `signal.aborted` SHALL become `true`, the evaluator SHALL be invoked exactly once (zero automatic retries), and the request SHALL fail with HTTP `503` and error code `AUTHZ_EVALUATOR_TIMEOUT`

#### Scenario: Cross-tenant object denial masks HTTP response as 404 while emitting accurate internal audit event
- **GIVEN** a route configured with `crossTenantDenialMode: '404'` and an `onDecision` audit hook
- **WHEN** a Tenant A user requests a Tenant B resource ID and the evaluator returns `{ allow: false, code: 'CROSS_TENANT_ACCESS_DENIED', crossTenant: true }`
- **THEN** the HTTP client SHALL receive status `404` (preventing resource-ID enumeration), while `onDecision` SHALL receive `decision: 'deny'` and `reasonCode: 'CROSS_TENANT_ACCESS_DENIED'` with zero raw tokens or secrets

#### Scenario: Unexpected evaluator failure fails closed as 500 instead of 403 or allow
- **GIVEN** an external authorization client that throws `new Error('ECONNREFUSED')`
- **WHEN** `authorize(externalEval)` executes
- **THEN** the request SHALL fail closed with HTTP `500` (`AUTHZ_EVALUATION_FAILED`), never returning `403` and never invoking the downstream route handler

---

### Requirement: Impersonation enforces fail-closed expiry, non-nesting, and permission ceilings
`ImpersonationContext` SHALL require a finite UTC epoch `expiresAt` and non-empty `reason`; missing, non-finite, or expired `expiresAt` SHALL fail with `401` (`AUTH_IMPERSONATION_EXPIRED`). Nested impersonation SHALL fail closed (`403`) by default, and `allowedActions` SHALL be deny-by-default unless explicit `'*'` or `mode: 'full'` is declared.

#### Scenario: Expired, nested, or out-of-ceiling impersonation fails closed
- **GIVEN** an impersonated session with (a) `expiresAt: Date.now() - 1000`, (b) omitted `allowedActions` attempting a write action, or (c) `allowImpersonation: false` on a billing route
- **WHEN** each request passes through `authenticate()` and `authorize()`
- **THEN** (a) SHALL fail with HTTP `401` (`AUTH_IMPERSONATION_EXPIRED`), and (b) and (c) SHALL fail with HTTP `403` (`AUTHZ_IMPERSONATION_BLOCKED`)

---

### Requirement: Minimal `createAuth` facade preserves identical fail-closed invariants without duplicating logic
`createAuth({ provider, authority?, defaults? })` SHALL compose `authenticate`, `resolveAuthority`, and `authorize` without duplicating logic, exposing `auth.optional()`, `auth.protect(...)`, and `auth.guard(...)`. `getAuth(ctx)` SHALL return `AuthContext` without exposing `AUTH_CONTEXT_KEY`, and `AuthenticatedAuth` SHALL alias `AuthenticatedAuthContext`. All fail-closed checks SHALL match the primitives.

#### Scenario: `createAuth` facade matches low-level primitive behavior on optional invalid credentials, canonical replacement, and mandatory audit
- **GIVEN** `createAuth({ provider, authority, defaults: { mandatoryAudit: true, onDecision } })` and a second instance configured with `mandatoryAudit: true` and no `onDecision`
- **WHEN** the second instance is constructed and the first handles an `optional` request with an expired token plus a `protect` request for a user with stale token permissions
- **THEN** constructing the second instance SHALL throw synchronously, the `optional` request with an expired token SHALL return HTTP `401`, `getAuth(ctx)` on an `abstain` optional request SHALL return `{ authenticated: false, subject: null, ... }`, and the `protect` request SHALL canonically replace stale token permissions identically to composing the primitives directly

---

### Requirement: Mandatory audit fails fast at construction and fails closed at runtime
Configuring `mandatoryAudit: true` without an `onDecision` callback SHALL throw synchronously at middleware construction time. When `mandatoryAudit: true` is configured and `onDecision` throws at runtime, the request SHALL fail closed (`500`) without executing downstream handlers, and emitted events SHALL never leak raw secrets.

#### Scenario: Mandatory audit fails fast at construction and fails closed at runtime
- **GIVEN** `authorize(check, { mandatoryAudit: true })` without `onDecision`, and a second middleware with `mandatoryAudit: true` whose `onDecision` throws
- **WHEN** the first middleware is constructed and the second handles a request
- **THEN** construction of the first SHALL throw synchronously, and the second SHALL deny the request with HTTP `500` without executing the downstream handler

---

### Requirement: JWKS/OIDC adapter enforces strict Web Crypto token profile and key rotation
`@nextrush/auth/jwks` SHALL verify JWTs via Web Crypto enforcing signature validation, strict asymmetric algorithm allowlist (`RS256`, `ES256`, `EdDSA`; rejecting `alg: 'none'`), `iss`, `aud` (string or `string[]`), `exp`/`nbf`/`iat`/`maxTokenAgeMs`/`clockSkewSeconds`, JWK `use`/`key_ops`/`alg` checks, unsupported `crit` header rejection, ID-token confusion rejection, and bounded single-flight key rotation.

#### Scenario: Adversarial JWT attacks (alg none, unsupported crit, wrong aud, ID-token confusion) are rejected with 401
- **GIVEN** a `./jwks` provider configured with `issuer`, `audience: 'api://nextrush'`, and `expectedTokenUse: 'access'`
- **WHEN** requests arrive with (a) `alg: 'none'`, (b) an unsupported `crit: ['x-ext']` JOSE header, (c) a valid signature carrying an OIDC ID token (`nonce` / `token_use: 'id'`), or (d) an `aud` array excluding `'api://nextrush'`
- **THEN** every request SHALL be rejected with HTTP `401` and zero raw token material in the error envelope

---

### Requirement: Webhook adapter enforces HMAC, atomic replay protection, secret rotation, and non-user isolation
`@nextrush/auth/webhook` SHALL verify raw-body constant-time HMAC-SHA256/512 with timestamp validation, replay window, optional atomic `ReplayStore.claim()` deduplication inside the window, and multi-secret rotation (`secrets: readonly string[]`). It SHALL tag `['webhook-hmac']` and emit a dedicated non-user `WebhookVerificationContext` rather than a human `AuthSubject`.

#### Scenario: Webhook replay within timestamp window is rejected atomically while rotated secrets verify cleanly
- **GIVEN** a `./webhook` guard configured with `secrets: ['new-secret', 'old-secret']`, `toleranceSeconds: 300`, and a `ReplayStore`
- **WHEN** a valid webhook signed with `'old-secret'` arrives twice within 2 seconds with the same `deliveryId`, followed by a third request where `ReplayStore.claim()` throws
- **THEN** the first request SHALL pass with `WebhookVerificationContext` (`keyIndex: 1`, not an `AuthSubject`), the second duplicate SHALL be rejected (`AUTH_WEBHOOK_REPLAYED`) because `claim()` returns `false`, and the third SHALL fail closed (`500`)

---

### Requirement: `@nextrush/class` `@Public` and `@AuthPolicy` enforce deterministic inheritance and conflict checks
`@nextrush/class` SHALL provide dual Legacy + Stage 3 `@AuthPolicy(policy)` and `@Public()` decorators with `Base Controller -> Child Controller -> Base Method -> Child Method` precedence, idempotent identical repeats, and fail-closed `ClassError` on same-target conflict. `@Public()` SHALL declare static `authPolicy: 'public'` without bypassing arbitrary custom `@UseGuard` middleware.

#### Scenario: Five-case `@Public` and `@AuthPolicy` inheritance and conflict matrix resolves deterministically
- **GIVEN** inherited class controllers testing (1) Base `authorized` overridden by Child `public`, (2) Controller `public` overridden by Method `authorized`, (3) Base method `public` overridden by Child method `authorized`, (4) repeated `@Public()` + `@Public()` on one method, and (5) conflicting `@Public()` + `@AuthPolicy('authorized')` on one method
- **WHEN** controller metadata is resolved and compiled
- **THEN** cases (1)–(3) SHALL emit the most-specific `authPolicy` as a plain own data property on `ROUTE_METADATA`, case (4) SHALL resolve cleanly to `'public'`, and case (5) SHALL throw a `ClassError` fail-closed at decoration time

---

### Requirement: `@nextrush/class` guards propagate security metadata and enforce 401/403 parity across all paths
`@nextrush/class` guard compilation SHALL propagate `StageEffects` and `SecurityCapabilities` from constructors, `prototype.canActivate`, and instances across singleton, request-scoped, lowered, and non-lowered paths. Returning `false` SHALL emit `401` (`GuardUnauthorizedError`) for `ENFORCES_AUTHN`-only or `[GUARD_DENY_STATUS_KEY] = 401` guards, `404` (`GuardNotFoundError`) for `[GUARD_DENY_STATUS_KEY] = 404`, and `403` (`GuardForbiddenError`) otherwise across all four execution paths.

#### Scenario: Request-scoped AuthN class guard and webhook capability guard behave identically across unobserved and telemetry-observed paths
- **GIVEN** a request-scoped `CanActivate` class tagged on its constructor with `StageEffects.ENFORCES_AUTHN` returning `false`, and a route with a guard tagged `['webhook-hmac']` alongside an interceptor (`!lowerToStageIr`)
- **WHEN** both routes execute with and without telemetry observation enabled
- **THEN** the AuthN-only guard SHALL return HTTP `401` on all four execution paths (`direct`, `async`, `composed`, `telemetry-observed`), and the compiled route IR SHALL expose both `ENFORCES_AUTHN` and `webhook-hmac` to `@nextrush/ax`

#### Scenario: Masked tenancy guard (`GUARD_DENY_STATUS_KEY = 404`) returning `false` emits uniform `404` envelope across all four class execution paths
- **GIVEN** a controller guard tagged with `[GUARD_DENY_STATUS_KEY] = 404` (such as `TenancyGuard` configured with `denyMode('404')`) returning `false` synchronously and asynchronously on routes with and without interceptors or telemetry observation
- **WHEN** requests execute through all four class dispatch paths (`direct`, `async`, `composed`, `telemetry-observed`)
- **THEN** every path SHALL emit HTTP `404` with the canonical `nextrush.error.v1` `NOT_FOUND` envelope (`GuardNotFoundError` when an exception filter catches it, or `DEFAULT_NOT_FOUND_BODY` when short-circuited), never downgrading `404` to `403`

---

### Requirement: Single multi-tenant `ScopedGrant` model with strictly one-way containment and fail-closed unscoped boundary
Multi-tenant authorization in `@nextrush/auth` SHALL use `grants: readonly ScopedGrant[]` (`<= 256`, requiring `tenantId` and explicit `path`; mixing `roles` and `grants` throws `AUTH_CONFIG_INVALID`). Effective `roles`/`permissions` SHALL project one-way via `bindingCoversPath()`, `grantedScopes()` SHALL list matching paths, JWKS SHALL emit `ScopeNode[]`, and unscoped auth SHALL fail closed on ambient tenants unless `allowCrossTenantAmbient: true`.

#### Scenario: Multi-company ERP principal never bleeds roles across sibling companies or upward to parent routes
- **GIVEN** an authenticated ERP principal with two `ScopedGrant` entries:
  1. `{ tenantId: 'acme', path: [{ kind: 'company', id: 'comp-a' }], roles: ['HR_ADMIN'], permissions: ['hr:write'], inherit: true }`
  2. `{ tenantId: 'acme', path: [{ kind: 'company', id: 'comp-b' }, { kind: 'branch', id: 'london' }], roles: ['PAYROLL_VIEWER'], permissions: ['payroll:read'], inherit: false }`
- **WHEN** the principal sends requests to:
  (a) `/companies/comp-a/branches/berlin/employees` guarded by `requireRole('HR_ADMIN')`,
  (b) `/companies/comp-a/branches/berlin/payroll` guarded by `requireRole('PAYROLL_VIEWER')`,
  (c) `/companies/comp-b/branches/london/payroll` guarded by `requireRole('PAYROLL_VIEWER')`,
  (d) `/companies/comp-b/branches/london/teams/t1` guarded by `requireRole('PAYROLL_VIEWER')` (`inherit: false`),
  (e) `/companies/comp-b/branches/paris/payroll` guarded by `requireRole('PAYROLL_VIEWER')`, and
  (f) `/tenant-settings` (`path: []`) guarded by `requireRole('HR_ADMIN')`
- **THEN** (a) and (c) succeed (`200`), while (b), (d), (e), and (f) ALL fail closed with `403` (or byte-identical `404` under `crossTenantDenialMode: '404'`), and `grantedScopes(auth, { permission: 'payroll:read' })` returns exclusively `[{ tenantId: 'acme', path: [{ kind: 'company', id: 'comp-b' }, { kind: 'branch', id: 'london' }] }]`

#### Scenario: Grant bound to Tenant A is never matched on Tenant B even when `path` nodes are identical
- **GIVEN** a principal holding `{ tenantId: 'tenant-a', path: [{ kind: 'company', id: 'hq' }], roles: ['ADMIN'], permissions: ['*'] }`
- **WHEN** the principal calls `tenant-b.erp.com/companies/hq/settings` (ambient `tenantId: 'tenant-b'`, `path: [{ kind: 'company', id: 'hq' }]`)
- **THEN** `bindingCoversPath()` rejects the grant and the request fails closed with `403` (or masked `404`)

#### Scenario: Unscoped single-tenant auth works standalone but fails closed when an ambient tenant is mounted
- **GIVEN** a provider returning `okAuth({ principal, roles: ['admin'], permissions: ['posts:write'] })` with no `grants`
- **WHEN** (a) mounted in a single-tenant app without `@nextrush/tenancy`, (b) mounted in a multi-tenant app with `@nextrush/tenancy` resolving `acme` and default options, and (c) mounted on a platform-admin route with `allowCrossTenantAmbient: true`
- **THEN** (a) and (c) succeed (`200`), while (b) fails closed with `403 AUTHZ_SCOPE_DENIED` (or masked `404`), and supplying both top-level `roles` and `grants` throws `AUTH_CONFIG_INVALID`

---

### Requirement: Deterministic tenancy-before-auth ordering, narrowing rebind hook, and symmetric cross-tenant opt-out
On `@nextrush/class` routes, registering an auth guard ahead of a tenancy guard SHALL fail at route compilation (`TENANT_CONFIG_INVALID`). When functional `narrow()` runs after auth, it SHALL invoke `AUTH_REBIND_HOOK_KEY` to recompute effective roles from `grants` synchronously (or fail closed `500` if absent). `allowCrossTenantAmbient: true` SHALL use `ALLOW_CROSS_TENANT_AMBIENT_KEY` symmetrically in both tenancy-first and auth-first mount orders.

#### Scenario: Inverted Class guard ordering fails at route compilation instead of mid-request
- **GIVEN** a `@Controller('/companies/:companyId')` declaring `@UseGuard(AuthGuard)` before `@UseGuard(erp.Guard)`
- **WHEN** `registerModule()` / `app.compile()` compiles the route
- **THEN** compilation throws `TENANT_CONFIG_INVALID` naming the route and the inverted guard order before any HTTP request is served

#### Scenario: Functional route narrowing after prior auth rebinds effective grants and fails closed if rebind is absent
- **GIVEN** (a) global `erp.middleware()` -> `auth.protect()` (with `grants` for `comp-a` only) -> sub-router `erp.narrow('company', 'companyId')` -> `auth.protect(requireRole('HR_ADMIN'))`, and (b) a synthetic pre-authenticated `AUTH_CONTEXT_KEY` with no `AUTH_REBIND_HOOK_KEY`
- **WHEN** requests hit `/companies/comp-a/hr`, `/companies/comp-b/hr`, and case (b)
- **THEN** `comp-a` rebinds synchronously and passes (`200`), `comp-b` rebinds to empty roles and denies (`403` / masked `404`), and case (b) fails closed with `500`

#### Scenario: `allowCrossTenantAmbient: true` succeeds identically in both tenancy-first and auth-first mount orders
- **GIVEN** an admin route configured with `allowCrossTenantAmbient: true` where an admin authenticated in `platform-tenant` inspects `customer-acme`
- **WHEN** mounted as (a) `tenancy -> auth` and (b) `auth -> tenancy`
- **THEN** both mount orders honor `ALLOW_CROSS_TENANT_AMBIENT_KEY` and succeed (`200`), while routes without `allowCrossTenantAmbient: true` fail closed (`403` / masked `404`) in both orders

---

### Requirement: Tenant resource pools enforce hard live-entry admission, lifecycle timeouts, shutdown abort, and safe invalidation drain
`createTenantResourcePool()` SHALL bound total live resources (`entries` + `draining` + unsettled timed-out drivers) by `maxLiveEntries` (default `maxEntries`), awaiting idle LRU victim disposal before rejecting active saturation with `503 TENANT_POOL_OVERLOADED`. It SHALL support `createTimeoutMs`, `disposeTimeoutMs`, `idleTtlMs`, `onError`, and `invalidateMatch`, abort active initializers on `close()`, dispose late-created resources, and auto-drain exclusively-owned entries on `Tenancy` invalidation.

#### Scenario: Concurrent tenant burst respects hard `maxLiveEntries` cap, awaits idle victim disposal, and rejects active saturation with `503 TENANT_POOL_OVERLOADED`
- **GIVEN** `createTenantResourcePool(tenancy, { maxEntries: 2, key: (t) => t.tenantId, create, dispose })` where `maxLiveEntries` defaults to `2`
- **WHEN** (a) Tenants A and B hold active leases in `use()` and Tenant C concurrently calls `use()`, (b) Tenant A finishes its lease (becoming idle) and Tenant C retries `use()` while `dispose` is async, and (c) 10 concurrent cold misses for distinct tenants arrive while 2 entries are initializing
- **THEN** in (a) Tenant C rejects immediately with `503 TENANT_POOL_OVERLOADED` without invoking `create()` for C; in (b) Tenant A's idle entry is evicted and disposed before C's `create()` runs so peak live resources never exceed `2`; and in (c) at most `2` `create()` calls run concurrently while the remaining 8 callers reject with `503 TENANT_POOL_OVERLOADED`

#### Scenario: `close()` aborts hung initializers, bounds hung disposers via `disposeTimeoutMs`, reports errors via `onError`, and disposes late-resolving resources
- **GIVEN** a resource pool configured with `createTimeoutMs: 50`, `disposeTimeoutMs: 50`, and an `onError` callback
- **WHEN** (a) Tenant A's `create()` ignores `signal` and stays pending until 100 ms, (b) Tenant B's active entry has a `dispose()` that hangs past 50 ms (or throws an error), and (c) `pool.close()` is called while both are in flight
- **THEN** `close()` immediately aborts Tenant A's `initController.signal`, resolves within bounded timeout rather than deadlocking, invokes `onError` with the timeout/dispose failures, keeps unsettled timed-out drivers counted toward `maxLiveEntries` until settled, and when Tenant A's late `create()` resolves at 100 ms the pool invokes `dispose()` on that late resource immediately so zero handles leak

#### Scenario: `tenancy.invalidate(tenantId)` drains exclusively-owned pools without thrashing shared multi-tenant shard pools and detaches cleanly on `pool.close()`
- **GIVEN** a `Tenancy` instance wired to two pools: Pool 1 keyed per tenant (`t.tenantId`) and Pool 2 keyed by shared shard (`t.data.shard`), where Tenant A and Tenant B both used `shard-1` in Pool 2 and Tenant A used `tenant-a` in Pool 1
- **WHEN** `tenancy.invalidate('tenant-a')` (or `tenancy.invalidateLocal('tenant-a')`) is called, followed later by `pool1.close()` and another `tenancy.invalidate('tenant-a')`
- **THEN** Pool 1 drains and disposes `tenant-a` automatically once its leases drop to `0`, Pool 2 leaves `shard-1` active because multiple tenants share it (unless `invalidateMatch('tenant-a', 'shard-1')` explicitly returns `true`), full `tenancy.invalidate()` drains both pools, and after `pool1.close()` the tenancy holds no strong reference to the closed pool

#### Scenario: Idle TTL drains unused pool entries without blocking process exit and cancels when re-acquired
- **GIVEN** a pool configured with `idleTtlMs: 40`
- **WHEN** Tenant A completes `use()` and stays idle for 50 ms while Tenant B completes `use()` and is re-acquired at 20 ms before its idle timer fires
- **THEN** Tenant A's entry is evicted and disposed after the idle TTL elapses, Tenant B's timer is canceled on re-acquire so Tenant B is NOT evicted while active, and any scheduled idle timer is cleared on `pool.close()`

---

### Requirement: Tenant L2 cache I/O is deadline-bounded, byte-capped, finite-clock guarded, and version-refreshed across pods
L2 `TenantStore` `get()`/`set()` calls SHALL be bounded by `limits.timeoutMs` and `maxRecordBytes` (`65_536` UTF-8 bytes default) before `JSON.parse()`. `load(tenantId, { minVersion })` SHALL write refreshed envelopes back to L2 through the pending-write fence. `Tenancy` SHALL expose `invalidateLookup(ref)` / `invalidateLookupLocal(ref)` to clear one lookup key without wiping the negative LRU, and `cache.clock()` SHALL fail closed on non-finite timestamps.

#### Scenario: `load({ minVersion })` refreshes L2 for sibling pods while concurrent `invalidate()` still wins the write fence
- **GIVEN** Pod A and Pod B sharing an L2 `TenantStore` containing tenant `acme` at `version: 3`, while the origin DB now holds `version: 4`
- **WHEN** (a) Pod A calls `load('acme', { minVersion: 4 })` and Pod B subsequently calls `load('acme')`, and (b) during a second `minVersion: 5` reload whose L2 `set()` is paused in flight, `tenancy.invalidate('acme')` is called
- **THEN** in (a) Pod A refreshes origin (`v4`), writes `v4` back to L2, and Pod B reads `v4` from L2 without hitting origin; in (b) `invalidate('acme')` waits for the pre-invalidation L2 write to settle (bounded by `timeoutMs`) and then deletes `acme` from L2 so stale data is never resurrected

#### Scenario: Hung or oversized L2 `TenantStore` responses fail safely according to `onStoreError` before `JSON.parse()`
- **GIVEN** two tenancy instances with `limits({ timeoutMs: 40 })` and `cacheStore(store, { maxRecordBytes: 1024, onStoreError })` — Instance A with `'bypass-to-resolve'` and Instance B with `'fail-closed'`
- **WHEN** (a) `store.get()` never resolves (or caller `AbortSignal` aborts at 10 ms), (b) `store.get()` returns a 10 KiB string, and (c) `store.set()` hangs during `invalidate()`
- **THEN** in (a) both instances abort within ~40 ms (or immediately on caller abort with `499`), Instance A falls back to origin while Instance B throws `503 TENANT_CACHE_FAILED`; in (b) the 10 KiB string is rejected before `JSON.parse()` runs, emitting a store error event and obeying `onStoreError`; and in (c) `store.set()` times out cleanly so `drainWrites()` never hangs `invalidate()`

#### Scenario: `invalidateLookup(ref)` clears a newly provisioned subdomain's negative cache entry (and positive L2 entries) without wiping DDoS negative cache entries
- **GIVEN** a tenancy with `cache({ ttlMs: 30_000, negativeTtlMs: 10_000 })` holding 200 unknown subdomains in its negative LRU plus a cached `404` for `{ source: 'subdomain', value: 'shop-new' }`
- **WHEN** `shop-new` is provisioned in origin and the app calls `await tenancy.invalidateLookup({ source: 'subdomain', value: 'shop-new' })`
- **THEN** the very next request for `shop-new` bypasses the cleared negative entry and resolves `200`, positive L2 entries for an invalidated lookup are cleared as well, and all 200 unrelated unknown subdomains remain negatively cached with zero origin calls

#### Scenario: Non-finite `cache.clock()` fails closed instead of making cached entries immortal
- **GIVEN** a tenancy configured with `cache({ ttlMs: 30_000, clock })` where `clock()` returns `Number.NaN` or `Number.POSITIVE_INFINITY`
- **WHEN** a request reads or writes L1 positive, negative, or scope caches
- **THEN** cached entries are treated as expired/uncacheable rather than staying valid indefinitely, and requests fall through to live resolution

---

### Requirement: Route-level scope narrowing coalesces concurrent cold lookups, honors shared `maxInFlight` backpressure, and preserves the sync L1 fast path
On an L1 scope-cache hit with sync or absent `admit()`, `tenancy.narrow(...)(ctx, next)` SHALL return `next()` directly without allocating a `Promise`. Cold `resolveScope()` misses SHALL coalesce per scope key when `limits.coalesce` is `true`, share the coordinator's `maxInFlight` cap (`503 TENANT_RESOLVER_OVERLOADED`), honor ref-counted waiter cancellation, and emit `TENANT_RESOLVER_STALE_ABANDONED` if hung.

#### Scenario: Concurrent cold `narrow()` misses coalesce into one `resolveScope()` call, enforce `maxInFlight`, and preserve zero-Promise sync L1 hits
- **GIVEN** an ERP tenancy with `.scopes('company', 'branch')`, `.cache({ ttlMs: 30_000 })`, `.limits({ timeoutMs: 200, maxInFlight: 2, coalesce: true })`, and synchronous `admit()`
- **WHEN** (a) 20 concurrent requests hit cold `/companies/c1/branches/b1` and 1 caller aborts early, (b) 3 distinct cold branch lookups arrive simultaneously exceeding `maxInFlight: 2`, and (c) after cache warm-up, a subsequent request invokes `narrow('branch', 'branchId')(ctx, () => undefined)`
- **THEN** in (a) `resolveScope()` executes exactly once, the aborted caller rejects with `499 TENANT_REQUEST_ABORTED`, and the remaining 19 succeed; in (b) the 3rd distinct lookup rejects immediately with `503 TENANT_RESOLVER_OVERLOADED`; and in (c) `narrow()` returns `undefined` (not a `Promise`/thenable) while applying `admit()`, auth rebind, and narrowed tenant storage
