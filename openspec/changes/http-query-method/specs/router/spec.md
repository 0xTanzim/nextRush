# Delta for router

## ADDED Requirements

### Requirement: First-class HTTP `QUERY` route registration and DOD/trie dispatch

`@nextrush/router` SHALL support `router.query(path, ...entries)` (and `group.query(...)`), `router.route('QUERY', ...)`, and `router.all(...)` matching `QUERY`, dispatching both static and parametric/wildcard `QUERY` routes through the DOD table (`methodId = 9`, `byMethod` length 10) without auto-registering `HEAD` and without regressing `GET`/`POST` dispatch paths.

#### Scenario: Parametric `QUERY` routes dispatch via the DOD table
- **WHEN** `router.query('/tenants/:tenantId/search', handler)` is registered with no wildcard fallback and `/tenants/acme/search` is requested with method `QUERY`
- **THEN** the route matches with `params.tenantId === 'acme'` and executes `handler`

#### Scenario: `router.query()` never auto-registers `HEAD`
- **WHEN** `router.query('/search', handler)` is registered and no `HEAD` or `GET` route exists on `/search`
- **THEN** `router.match('HEAD', '/search')` returns `null`

#### Scenario: `307` and `308` redirects include `QUERY`
- **WHEN** `router.redirect('/old-search', '/new-search', 307)` or `308` is registered
- **THEN** a `QUERY` request to `/old-search` matches the redirect handler

### Requirement: `Accept-Query` discovery and `415 Unsupported Media Type` enforcement

When a route declares `RouteMetadata.acceptQuery`, `allowedMethods()` SHALL emit the `Accept-Query` response header on `OPTIONS` and `405 Method Not Allowed` responses. The `acceptQuery(mediaTypes)` middleware SHALL attach `acceptQuery` route metadata, set `Accept-Query`, and reject `QUERY` requests whose `Content-Type` does not match any declared media type with `415 Unsupported Media Type` and the `Accept-Query` header.

#### Scenario: `OPTIONS` and `405` responses emit `Accept-Query` when declared
- **WHEN** `QUERY /search` declares `acceptQuery: ['application/json', 'application/graphql']`
- **THEN** `OPTIONS /search` and `POST /search` (`405`) via `allowedMethods()` include `Allow` containing `QUERY` and `Accept-Query: application/json, application/graphql`

#### Scenario: Unsupported `Content-Type` on `QUERY` fails closed with `415`
- **WHEN** a `QUERY` request with `Content-Type: text/plain` reaches a route guarded by `acceptQuery(['application/json'])`
- **THEN** the response status is `415` and `Accept-Query` is set to `application/json`
