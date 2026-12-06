# Delta for router

## ADDED Requirements

### Requirement: Dense routeId and routePattern metadata on matched routes
`@nextrush/router` SHALL assign a dense `uint16` `routeId` (`0 = UNMATCHED`, `1 = DYNAMIC_OVERFLOW`, `2..65534` registered `(method, routePattern)` pairs) and `routePattern` string to every compiled `HandlerEntry` via `packages/router/src/route-id.ts` (`<= 100 LOC`), reusing `autoHead` IDs on explicit `HEAD` replacement, remapping `routeIdOffset` on mounted sub-routers, resetting cleanly on `Router.reset()`, and emitting `observer?.onRouteMatched` only when a request telemetry token is present.

#### Scenario: Matched route and unmatched 404 route telemetry metadata
- **GIVEN** a router with `GET /users/:id` and a mounted sub-router at `/v1` with `QUERY /invoices/search`
- **WHEN** requests match `/users/42`, `/v1/invoices/search`, and an unknown `/wp-login.php`
- **THEN** the router SHALL supply distinct non-zero `routeId`s with `'/users/:id'` and `'/v1/invoices/search'` for the matched routes and `routeId = 0` (`UNMATCHED`) for `/wp-login.php` with zero per-request string allocation
