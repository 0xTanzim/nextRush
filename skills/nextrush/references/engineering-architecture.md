# Application Architecture Guide

Organize NextRush apps by domain feature and keep your app logic portable across Bun, Node, Deno, Edge, and serverless runtimes.

## Recommended folder layout

```text
src/
  app.ts                      # buildApp(): createApp, global middleware, mounts (no node:* imports)
  index.ts                    # runtime entrypoint only (Bun / Node / Deno / Edge / Lambda)
  config/
    env.ts                    # Zod-validated startup configuration
  features/
    users/
      users.routes.ts         # or users.controller.ts (class track)
      users.service.ts        # business rules, no ctx dependency
      users.repository.ts     # DB / external API calls
      users.schema.ts         # Zod / Standard Schema request & response schemas
      users.test.ts           # tests via toFetchHandler(app) or createTestModule()
  shared/
    middleware/               # reusable auth, logging, or error wrappers
    errors/                   # custom domain errors extending NextRushError
```

## Layering rules

```text
routes | controllers  ->  services  ->  repositories
```

- **Routes / controllers**: validate input, call one service method, and return HTTP status and JSON body.
- **Services**: hold business rules and orchestration. Accept dependencies explicitly (constructor arguments or `static readonly inject = [...] as const`). Never import `Context`, `Request`, or `Response`.
- **Repositories**: execute parameterized queries, return domain records, and translate database constraint errors into domain errors (`ConflictError`, `NotFoundError`).

See `crud-db-pagination.md` for a full worked example.

## Keep `src/app.ts` runtime-portable

Use standard Web APIs (`Request`, `Response`, `Headers`, `URL`, `ReadableStream`, `AbortSignal`, `crypto.randomUUID()`) in `src/app.ts`, middleware, routes, and services. Avoid `node:*`, `process`, `Buffer`, `Bun`, or `Deno` imports inside shared app modules so the same `buildApp()` deploys to:

- Bun (`@nextrush/adapter-bun`)
- Node `>= 24` (`nextrush` / `@nextrush/adapter-node`)
- Cloudflare Workers, Vercel Edge, Netlify Edge (`@nextrush/adapter-edge`)
- AWS Lambda, Google Cloud Functions, Azure Functions (`@nextrush/adapter-serverless`)
- Deno (`@nextrush/adapter-deno`)
- Next.js App Router (`nextrush/nextjs`)

Put server startup, env loading, DB pool creation, and `gracefulShutdown` wiring inside `src/index.ts` (see `config-logging-ops.md` and `adapters.md`).

## Security and boundary rules

- Validate every untrusted input (`body`, `query`, `params`, env vars, webhooks) at runtime with Zod or another Standard Schema library.
- Run authentication and rate limiting before reading request bodies.
- Return consistent errors through `errorHandler({ isProduction: true, includeStack: false })` so 5xx responses fail closed (see `error-contracts-rfc9457.md`).
- Store secrets in runtime environment variables or platform bindings, never in source files.

## Streaming vs buffering

- Stream large downloads, SSE, and NDJSON (`ctx.sse`, `ctx.ndjson`, `ctx.stream`).
- Bound buffered request bodies explicitly (`bodyParser({ limit: '1mb' })`, `formData({ limits: { maxBodySize: '6mb' } })`).
- Forward `ctx.signal` to downstream `fetch()` calls and cancellable DB queries so client disconnects cancel ongoing work.

## Testing your app

1. **HTTP boundary tests with `toFetchHandler(app)` (`nextrush/fetch`)**: fastest end-to-end tests through your real middleware, validation, routing, and error handling (`app.fetch` was removed in v5).
2. **Class DI tests with `createTestModule`**: test controllers, guards, and filters with provider overrides (see `testing.md`).
3. **Optional local checks**: run `bunx nextrush doctor` and `bunx nextrush request /health --trace` (see `ax-cli.md`).

## Related recipes

- Auth, bearer guards, CORS, rate limit, and cookie-session CSRF: `auth-and-security.md`
- CRUD layering, Zod query coercion, and pagination: `crud-db-pagination.md`
- Env validation, request IDs, logging, health probes, and graceful shutdown: `config-logging-ops.md`
- Multipart file uploads and OpenAPI 3.1 docs: `uploads-and-openapi.md`
