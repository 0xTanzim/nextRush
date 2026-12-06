# Delta for security-boundaries

## ADDED Requirements

### Requirement: RFC 10008 safe-method defaults in CORS and CSRF middleware

`@nextrush/cors` SHALL include `QUERY` in `DEFAULT_METHODS` so browser `OPTIONS` preflights with `Access-Control-Request-Method: QUERY` succeed under default CORS presets. `@nextrush/csrf` SHALL include `'QUERY'` in `DEFAULT_IGNORED_METHODS` by default per RFC 10008 safe-method semantics, while continuing to enforce CSRF checks on `'QUERY'` when a caller explicitly removes `'QUERY'` via `csrf({ ignoredMethods })`.

#### Scenario: Browser `QUERY` CORS preflight succeeds under default CORS options
- **WHEN** an `OPTIONS` preflight arrives with `Access-Control-Request-Method: QUERY` and an allowed `Origin`
- **THEN** `@nextrush/cors` returns `Access-Control-Allow-Methods` containing `QUERY`

#### Scenario: `QUERY` is exempt by default in `@nextrush/csrf` and enforceable via override
- **WHEN** a `QUERY` request arrives without a CSRF token under default `csrf()`
- **THEN** validation passes; and when `csrf({ ignoredMethods: ['GET', 'HEAD', 'OPTIONS'] })` is configured, the same `QUERY` request without a token is rejected with `403`
