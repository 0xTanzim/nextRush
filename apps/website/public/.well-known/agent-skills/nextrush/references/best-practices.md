# NextRush Best Practices

## Core design principles

1. Keep handlers thin: parse and validate input, call one service method, return status and body.
2. Keep services pure: no `ctx`, `Request`, or `Response` inside domain logic.
3. Let the framework handle routing, validation, error envelopes, and server lifecycle.
4. Keep `src/app.ts` free of `node:*` imports so it deploys on Bun, Node, Deno, Edge, and Lambda.
5. Fail closed in production: redact 5xx details, validate every input, and cap body sizes.

## App structure

```text
src/
  app.ts              # buildApp(): compose middleware, routers, and health checks
  index.ts            # adapter startup, env loading, gracefulShutdown, DB teardown
  config/env.ts       # @nextrush/config (env.*, Standard Schema v1, or custom validator)
  features/           # routes/controllers, services, repositories, schemas, tests
```

See `engineering-architecture.md` and `crud-db-pagination.md` for full layouts and worked code.

## Middleware order

1. `errorHandler({ isProduction, includeStack: false })`
2. `requestId()` and `logger()` (`config-logging-ops.md`)
3. `responseTime()` (optional, `@nextrush/telemetry`)
4. `health()` probes (`/livez`, `/readyz`) before auth
5. `helmet()` + `cors()` + `rateLimit({ window: '1m', max: 100, app })` (or `security({ csrf: { secret, getSessionIdentifier, allowedOrigins }, rateLimit: { window: '1m', max: 100, app } })` for cookie-session apps)
6. `compression()`
7. `bodyParser({ limit: '1mb' })` or per-route `formData({ limits: ... })`
8. Routes with `validate(...)`
9. `static`, `mountOpenApi(app, ...)`, `notFoundHandler()`

See `middleware-security.md` and `auth-and-security.md`.

## Validation

- Use `@nextrush/validation` with Zod (or Valibot / ArkType) at every route boundary.
- Coerce numeric query params with `z.coerce.number().int()` and allowlist `sort` fields with `z.enum([...])`.
- Never trust `ctx.body`, `ctx.query`, or `ctx.params` shapes without a schema.

## Errors

- Throw `NotFoundError`, `ConflictError`, `ForbiddenError`, `UnauthorizedError`, `ValidationError`, or subclasses of `NextRushError`.
- Native error format is `nextrush.error.v1` (see `error-contracts-rfc9457.md` for opt-in RFC 9457 `application/problem+json` wrappers).
- Never return error payloads with HTTP 200.
- Pass `isProduction: true` and `includeStack: false` to `errorHandler()` in production.

## Multi-runtime deployment

- Bun-first: `bun create nextrush`, `@nextrush/adapter-bun`.
- Also supports Node `>= 24` (`nextrush`), Deno (`@nextrush/adapter-deno`), Edge (`@nextrush/adapter-edge`), Lambda/FaaS (`@nextrush/adapter-serverless`), and Next.js App Router (`nextrush/nextjs`).
- Load secrets from runtime env or platform bindings inside `src/index.ts`, not inside shared route handlers.
- Use `ctx.platform` and capabilities instead of assuming Node globals.

## Serverless and Edge

- Create `const app = createApp()` at module scope to reuse compiled routes across warm invocations.
- Keep handlers stateless and store session data externally.
- Use `ctx.waitUntil()` for non-blocking background work on Edge platforms.
- Stream large responses with `ctx.sse` / `ctx.ndjson` / `ctx.stream`.
- Use `createLambdaStreamingHandler` for streamed AWS Lambda responses.

## Next.js App Router

- Mount a single catch-all route at `app/api/[[...route]]/route.ts`.
- Export a single composed `app` and align `app.route('/api', ...)` with the route prefix.
- Keep Next.js UI code separate from NextRush API services.

## Class track and DI

- Mark business services with `@Service()` and declare dependencies with `static readonly inject = [...] as const` (zero `reflect-metadata`).
- Use `@UseGuard` for authorization, `@UseFilter` for error mapping, and `@UseInterceptor` for response shaping.
- Group features with `@Module` + `registerModule()` and test with `createTestModule()`.
- Implement `onInit()` / `onShutdown()` methods when managing connections or clients.

## Local checks

```bash
bunx nextrush routes --plain
bunx nextrush inspect
bunx nextrush doctor
bunx nextrush request /livez --trace
bunx nextrush diff --base HEAD
```

See `ax-cli.md` for details.

## Performance

- Avoid unnecessary allocations in global middleware that runs on every route.
- Stream large uploads/downloads and cap buffered bodies with explicit limits.
- Register one body parser per content type instead of stacking duplicate parsers.
- Rely on the built-in router and parameter constraints instead of custom regex routing.

## Stateless API security baseline

```typescript
import { createApp, errorHandler, notFoundHandler } from 'nextrush';
import { apiHelmet } from '@nextrush/helmet';
import { cors } from '@nextrush/cors';
import { rateLimit } from '@nextrush/rate-limit';
import { bodyParser } from '@nextrush/body-parser';

const app = createApp();
app.use(errorHandler({ isProduction: true, includeStack: false }));
app.use(apiHelmet());
app.use(cors({ origin: ALLOWED_ORIGINS, credentials: false }));
app.use(rateLimit({ window: '1m', max: 100, app }));
app.use(bodyParser({ limit: '1mb' }));
// For cookie-session browser apps, use security({ csrf: { secret, getSessionIdentifier, allowedOrigins }, rateLimit: { window: '1m', max: 100, app } }).
app.use(notFoundHandler());
```

## Common pitfalls to avoid

- Do not invent APIs like `ctx.ok` or `windowMs` on `rateLimit()`.
- Do not call `listen()` inside Next.js route handlers.
- Do not import `node:fs` or `DiskStorage` into Edge-targeted `src/app.ts`.
- Do not omit `errorHandler()` or body size limits.
- Do not bypass `toFetchHandler(app)` (`nextrush/fetch`) or `createTestModule()` by mocking the whole framework in tests (`app.fetch` was removed in v5).
