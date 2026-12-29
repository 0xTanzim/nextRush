## ADDED Requirements

### Requirement: Bun native lowering (`SAFE_ROUTE_FIRST`) stays active with global middleware, telemetry, and load shedding
`@nextrush/adapter-bun` SHALL use `LoweringFlags.SAFE_ROUTE_FIRST` and `INLINE_JSON_BODY` on `CompiledApp` to keep `Bun.serve({ routes, fetch, maxRequestBodySize })` active alongside `bodyParser()`, `helmet()`, `cors()`, `telemetry`, and `loadShedding`, using a single `DeadlineScheduler` wheel, `Response.json()`, and lazy `node:os`.

#### Scenario: Bun server with `bodyParser()`, `helmet()`, and `cors()` lowers routes natively while enforcing security headers and body limits
- **GIVEN** a Bun server registering `helmet()`, `cors()`, `bodyParser({ limit: 1024 })`, `GET /ping`, and `POST /items`
- **WHEN** `GET /ping` and `POST /items` (valid `64 B` and oversized `4096 B`) are sent over real HTTP on Bun `1.5.0`
- **THEN** native `Bun.serve({ routes })` lowering remains enabled, `GET /ping` and `POST /items` include `helmet`/`cors` headers, and the oversized `POST` aborts boundedly with `413`

### Requirement: Deno uses `FrozenPlain` `ResponseInit` and Edge uses positional `(req, env, ctx)` with zero `/server` code
`@nextrush/adapter-deno` SHALL emit responses using `FrozenPlain` `ResponseInit` without a custom header-override class while keeping the default `1 MiB` `stream-bounded` limit. `@nextrush/adapter-edge` SHALL accept positional `(req, env, ctx)`, validate proxy config once at boot, and import zero modules from `@nextrush/runtime/server`.

#### Scenario: Deno conformance passes with `FrozenPlain` responses and Edge handler runs positional `(req, env, ctx)` cleanly
- **GIVEN** the Deno conformance suite on Deno `2.9.9` and an Edge handler invoked as `fetch(request, env, executionCtx)`
- **WHEN** both execute requests including multi-value `Set-Cookie`, `204`/`304` bodyless responses, `waitUntil`, and `> 1 MiB` uploads
- **THEN** Deno passes `97/97` conformance with `FrozenPlain` responses and `413` on `> 1 MiB` uploads, and Edge delivers `env`/`executionCtx` cleanly with `0 B` of `@nextrush/runtime/server`
