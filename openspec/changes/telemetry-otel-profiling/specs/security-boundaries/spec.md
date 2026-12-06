# Delta for security-boundaries

## ADDED Requirements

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
