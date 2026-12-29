---
"@nextrush/di": major
"@nextrush/class": major
"@nextrush/router": major
"@nextrush/adapter-bun": major
"@nextrush/adapter-deno": major
"@nextrush/adapter-edge": major
"@nextrush/dev": major
"@nextrush/types": major
"@nextrush/helmet": major
"@nextrush/request-id": major
"@nextrush/rate-limit": major
"nextrush": major
---

Remove legacy v4 compatibility shims and `@deprecated` surfaces for NextRush v5:

- **`@nextrush/di` / `@nextrush/class` / `nextrush/class`:** Removed the global singleton `container` export and legacy `reflect-metadata` `design:paramtypes` reader. Use `createContainer()` (or `app.container`) and `static readonly inject` / Stage 3 `@inject(Token)`.
- **`@nextrush/router` / `@nextrush/types`:** Removed `RouteMatch.executor` and `MatchState.matchExecutorCache`; use `router.routes()` or `router.compileMatcher()`. Removed `ServerAddress.hostname`; use `ServerAddress.host`.
- **`@nextrush/adapter-bun` & `@nextrush/adapter-deno`:** Removed `isBunRuntime` and `isDenoRuntime` aliases; use `isBun()` and `isDeno()`. Removed Deno flat `cert`/`key` TLS options; use `tls: { cert, key }`.
- **`@nextrush/adapter-edge`:** Removed `createHandler` alias; use `createFetchHandler`.
- **`@nextrush/dev`:** Removed `legacyDevCli`; use the `nextrush` CLI (`@nextrush/dev/cli`).
- **`@nextrush/helmet` & `@nextrush/request-id`:** Removed local `Middleware` / `HelmetMiddleware` type aliases; import `Middleware` from `@nextrush/types`.
- **`@nextrush/rate-limit`:** Removed `LEGACY_RATE_LIMIT_HEADERS`; use `STANDARD_RATE_LIMIT_HEADERS`.
