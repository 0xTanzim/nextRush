---
name: nextrush
description: >
  Consumer-first hub skill for NextRush. Build TypeScript REST APIs, SaaS backends, auth, CRUD, file uploads,
  realtime SSE/NDJSON streams, and edge/serverless/Next.js apps across Bun, Node >= 24, Deno, Cloudflare Workers,
  Vercel/Netlify Edge, AWS Lambda, GCF, and Azure Functions. Routes you to pure nextrush-functional or nextrush-class.
license: MIT
compatibility: Bun 1.1+ (recommended), Node.js 24+, Deno, Cloudflare Workers, Vercel/Netlify Edge, AWS Lambda, Next.js App Router. TypeScript 5+.
metadata:
  framework: nextrush
  author: "0xTanzim"
---

# NextRush

Build fast, portable TypeScript backends with minimal setup. Pick one track before writing app code.

## Pick One Track First

Never mix Functional and Class-Based APIs in the same feature. If your repo imports `nextrush/class`, pick **nextrush-class**; otherwise pick **nextrush-functional**.

| Track | Hosted Skill | LLM Feed | Install |
|---|---|---|---|
| **Functional** (`createApp`, `createRouter`) | [nextrush.dev/skills/nextrush-functional](https://nextrush.dev/skills/nextrush-functional) | [llms-functional.txt](https://nextrush.dev/llms-functional.txt) | `npx skills add 0xTanzim/nextrush --skill nextrush-functional` |
| **Class-Based** (`@Module`, `@Controller`, DI) | [nextrush.dev/skills/nextrush-class](https://nextrush.dev/skills/nextrush-class) | [llms-class.txt](https://nextrush.dev/llms-class.txt) | `npx skills add 0xTanzim/nextrush --skill nextrush-class` |
| **Auth Companion** (`@nextrush/auth`, both tracks) | [nextrush.dev/skills/nextrush-auth](https://nextrush.dev/skills/nextrush-auth) | [docs/auth](https://nextrush.dev/docs/auth) | `npx skills add 0xTanzim/nextrush --skill nextrush-auth` |
| **Dogfooding & Feedback** (issues, reports & PRs) | [nextrush-dogfood](https://github.com/0xTanzim/nextRush/blob/main/skills/nextrush-dogfood/SKILL.md) | [GitHub Issues](https://github.com/0xTanzim/nextRush/issues) | `npx skills add 0xTanzim/nextrush --skill nextrush-dogfood` |

Direct skill definitions: [nextrush-functional](https://nextrush.dev/.well-known/agent-skills/nextrush-functional/SKILL.md) | [nextrush-class](https://nextrush.dev/.well-known/agent-skills/nextrush-class/SKILL.md) | [nextrush-auth](https://nextrush.dev/.well-known/agent-skills/nextrush-auth/SKILL.md)

## Minimal Working Bun API

```typescript
import { createApp, errorHandler } from 'nextrush';
import { serve } from '@nextrush/adapter-bun';
import { bodyParser } from '@nextrush/body-parser';
import { cors } from '@nextrush/cors';
import { helmet } from '@nextrush/helmet';
import { rateLimit } from '@nextrush/rate-limit';

export const app = createApp();
app.use(errorHandler());
app.use(helmet());
app.use(cors({ origin: ['https://app.example.com'] }));
app.use(rateLimit());
app.use(bodyParser());
app.get('/health', (ctx) => ctx.json({ ok: true }));
app.post('/items', (ctx) => ctx.json({ item: ctx.body }, 201));

await serve(app, { port: 8080 });
```

Scaffold a new project: `bun create nextrush my-api`

## App-Building Blueprint

1. **Layer by responsibility:** keep HTTP (`routes/` or `controllers/`), business logic (`services/`), and data access (`repositories/`) separate. Keep `app.ts` strictly for wiring middleware, routes/modules, and error handling.
2. **Validate every boundary:** parse untrusted `body`, `query`, and `params` with `@nextrush/validation` and Zod (or any Standard Schema library). TypeScript types do not validate runtime JSON.
3. **Match security to your auth model:**
   - **Stateless Bearer/JWT JSON APIs:** use `helmet()` (`@nextrush/helmet`) + `cors()` (`@nextrush/cors`) + `rateLimit()` (`@nextrush/rate-limit`).
   - **Cookie-authenticated web apps:** use `security()` (`@nextrush/security`) with explicit CSRF config: `security({ csrf: { secret: csrfSecret, getSessionIdentifier: (ctx) => (typeof ctx.state.sessionId === 'string' ? ctx.state.sessionId : undefined), allowedOrigins: ['https://app.example.com'] } })` (`secret` min 32 chars, or `sessionBinding: 'none'` to opt out of session binding). Never call bare `security()`.
4. **Return structured errors:** NextRush returns `nextrush.error.v1` JSON errors by default via `errorHandler()` and `NextRushError` subclasses (`BadRequestError`, `UnauthorizedError`, `NotFoundError`, etc.). If an external client needs RFC 9457 `application/problem+json`, see [references/error-contracts-rfc9457.md](references/error-contracts-rfc9457.md) or [nextrush.dev/docs/errors](https://nextrush.dev/docs/errors).
5. **Keep shared code portable:** stick to Web primitives (`Request`, `Response`, `ReadableStream`, `AbortSignal`, `URL`, `crypto.subtle`) inside shared app logic. Keep `node:*`, `process`, `Buffer`, `Deno`, and `Bun` inside runtime entrypoints.
6. **Test the real pipeline:** exercise middleware, routing, validation, and errors via `toFetchHandler(app)` from `'nextrush/fetch'` (`const res = await fetchHandler(new Request(...))`). Note: `app.fetch` was removed in v5.

## Top-10 Common Mistakes

| # | Avoid | Use Instead |
|---|---|---|
| 1 | Bare `security()` | `helmet()` + `cors()` + `rateLimit()` for Bearer APIs, or `security({ csrf: { secret, getSessionIdentifier \| sessionBinding: 'none', allowedOrigins } })` for cookie auth |
| 2 | `ctx.headers.get('authorization')` | `ctx.get('authorization')` (`ctx.headers` is a plain record) |
| 3 | `ctx.ok()` or `ctx.created()` | `ctx.status = 201; ctx.json(data)` or `ctx.json(data, 201)` |
| 4 | Unbounded `request.arrayBuffer()` | `bodyParser()` or bounded `await ctx.readBody()` |
| 5 | `errorHandler()` after routes | Register `app.use(errorHandler())` first (outermost) |
| 6 | Plural `@UseGuards` / `@UseFilters` | Singular `@UseGuard`, `@UseInterceptor`, `@UseFilter`, `@UseMiddleware` |
| 7 | `reflect-metadata` or implicit DI | `static readonly inject = [...] as const` |
| 8 | `onDispose` or `onModuleDestroy` | `onInit`, `onShutdown`, `onRequestEnd` |
| 9 | `stream.send()` | `ctx.sse()`, `ctx.ndjson()`, `ctx.stream()`, or `ctx.sendStream()` |
| 10 | Returning `{ error }` with HTTP `200` | Throw `NextRushError` / `HttpError` subclasses |

## Deploy Targets

| Target | Package / Entry | Export Shape |
|---|---|---|
| **Bun** (default) | `@nextrush/adapter-bun` or `Bun.serve` | `await serve(app, { port })` / `export default app` |
| **Node >= 24** | `nextrush/serve` (or `nextrush/node`) | `await serve(app, { port })` |
| **Universal Fetch** | `nextrush/fetch` | `export default toFetchHandler(app)` |
| **Edge** (Cloudflare, Vercel, Netlify) | `@nextrush/adapter-edge` | `export default createCloudflareHandler(app)` |
| **Serverless** (Lambda, GCF, Azure) | `@nextrush/adapter-serverless` | `export const handler = createLambdaHandler(app)` |
| **Deno** | `@nextrush/adapter-deno` or `Deno.serve` | `await serve(app, { port })` / `Deno.serve(toFetchHandler(app))` |
| **Next.js App Router** | `nextrush/nextjs` | `export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(app)` |

Create `app` and adapter handlers at module scope for serverless cold-start reuse. Check `ctx.platform` on edge/serverless hosts instead of `ctx.runtime`.

## Recipes Index

Load only the recipe you need:

| Area | Reference |
|---|---|
| Pre-auth multi-tenancy (`@nextrush/tenancy`: `defineTenancy()`, `narrow()`, fenced L1/L2 cache, propagation, pools) | [nextrush-tenancy](../nextrush-tenancy/SKILL.md) |
| Decoupled auth (`@nextrush/auth`, Better Auth, JWKS, webhooks) & automatic `@nextrush/tenancy` scope binding | [nextrush-auth](../nextrush-auth/SKILL.md) |
| Auth, JWT, cookies, CSRF, CORS | [references/auth-and-security.md](references/auth-and-security.md) |
| CRUD, databases, pagination | [references/crud-db-pagination.md](references/crud-db-pagination.md) |
| Config (`@nextrush/config` / `nextrush/config`), logging, health, ops | [references/config-logging-ops.md](references/config-logging-ops.md) |
| File uploads and OpenAPI docs | [references/uploads-and-openapi.md](references/uploads-and-openapi.md) |
| Middleware order and security preset | [references/middleware-security.md](references/middleware-security.md) |
| `nextrush.error.v1` and opt-in RFC 9457 | [references/error-contracts-rfc9457.md](references/error-contracts-rfc9457.md) |
| Modular layering and boundaries | [references/engineering-architecture.md](references/engineering-architecture.md) |
| Runtime adapters and capabilities | [references/adapters.md](references/adapters.md) |
| Edge, Lambda, GCF, Azure Functions | [references/serverless-edge.md](references/serverless-edge.md) |
| Next.js App Router integration | [references/nextjs.md](references/nextjs.md) |
| `Context` API reference | [references/context.md](references/context.md) |
| Error classes and `errorHandler()` | [references/errors.md](references/errors.md) |
| Functional routing and composition | [references/functional-api.md](references/functional-api.md) |
| Class decorators, modules, and DI | [references/class-api.md](references/class-api.md) |
| SSE, NDJSON, and streams | [references/streaming.md](references/streaming.md) |
| Testing with `toFetchHandler(app)` (`nextrush/fetch`) and `createTestModule` | [references/testing.md](references/testing.md) |
| Continuation-Local Storage (`nextrush/cls` / `@nextrush/cls`) | [references/cls.md](references/cls.md) |
| Cron & scheduling (`@nextrush/schedule`, BullMQ/SQS/Cloudflare/multi-tenant) | [references/schedule.md](references/schedule.md) |
| Observability, OTel & Profiling (`@nextrush/observe`, `@nextrush/otel`, `@nextrush/profiler`) | [references/observability.md](references/observability.md) |
| AX CLI & programmatic `@nextrush/ax` (`nextrush/ax`) | [references/ax-cli.md](references/ax-cli.md) |
| Project scaffolding (`bun create nextrush`) | [references/scaffolding.md](references/scaffolding.md) |
| Production checklist | [references/best-practices.md](references/best-practices.md) |

## Optional (when you have a terminal)

```bash
bunx nextrush routes
bunx nextrush inspect --json
bunx nextrush doctor --json
bunx nextrush request /health --trace
```

Docs & feeds: [nextrush.dev/docs/auth](https://nextrush.dev/docs/auth) | [nextrush.dev/docs/errors](https://nextrush.dev/docs/errors) | [nextrush.dev/llms.txt](https://nextrush.dev/llms.txt) | [nextrush.dev/errors.json](https://nextrush.dev/errors.json)
