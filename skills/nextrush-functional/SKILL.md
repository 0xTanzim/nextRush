---
name: nextrush-functional
description: >
  Pure Functional track skill for NextRush. Build runtime-independent TypeScript REST APIs, SaaS backends, and
  realtime streams with createApp, createRouter, app.route, :id<int> constraints, errorHandler, bodyParser,
  @nextrush/validation, helmet/cors/rateLimit, cookie-auth security(), ctx.sse, ctx.ndjson, and toFetchHandler(app) (nextrush/fetch) across Bun,
  Node >= 24, Deno, Cloudflare Workers, Vercel/Netlify Edge, AWS Lambda, GCF, Azure Functions, and Next.js App Router.
license: MIT
compatibility: Bun 1.1+ (recommended), Node.js 24+, Deno, Cloudflare Workers, Vercel/Netlify Edge, AWS Lambda, Next.js App Router. TypeScript 5+.
metadata:
  framework: nextrush
  author: "0xTanzim"
  track: functional
---

# NextRush Functional

Pure Functional API guidance using `createApp`, `createRouter`, and middleware functions.
Hub: [nextrush.dev/skills/nextrush](https://nextrush.dev/skills/nextrush) ([SKILL.md](https://nextrush.dev/.well-known/agent-skills/nextrush/SKILL.md)) | LLM feed: [nextrush.dev/llms-functional.txt](https://nextrush.dev/llms-functional.txt)

## Install

```bash
bun add nextrush @nextrush/config @nextrush/adapter-bun @nextrush/body-parser @nextrush/validation @nextrush/helmet @nextrush/cors @nextrush/rate-limit zod
bun add -D vitest
```

Or scaffold a starter app: `bun create nextrush my-api`

## Modular Folder Structure

```text
src/
├── index.ts          # Runtime entrypoint (Bun/Node serve, or export default app)
├── app.ts            # createApp(), middleware, errorHandler(), app.route()
├── routes/           # createRouter() HTTP handlers
├── services/         # Pure business logic (no Request/Response coupling)
├── repositories/     # Data access and external APIs
├── config/           # @nextrush/config validated env & remote secrets
└── schemas/          # Zod / Standard Schema validators (@nextrush/validation)
```

## App Wiring (`src/app.ts`)

```typescript
import { createApp, createRouter, errorHandler, NotFoundError } from 'nextrush';
import { bodyParser } from '@nextrush/body-parser';
import { cors } from '@nextrush/cors';
import { helmet } from '@nextrush/helmet';
import { rateLimit } from '@nextrush/rate-limit';
import { validate, validated } from '@nextrush/validation';
import { z } from 'zod';

const createUserSchema = z.object({ name: z.string().min(1) });
type CreateUser = z.infer<typeof createUserSchema>;
type User = CreateUser & { id: number };
const users = new Map<number, User>([[1, { id: 1, name: 'Ada' }]]);
let nextId = 2;

const usersRouter = createRouter();
usersRouter.get('/users/:id<int>', (ctx) => {
  const user = users.get(Number(ctx.params.id));
  if (!user) throw new NotFoundError('User not found');
  ctx.json(user);
});
usersRouter.post('/users', validate({ body: createUserSchema }), (ctx) => {
  const { body } = validated<{ body: CreateUser }>(ctx);
  const user: User = { id: nextId++, name: body.name };
  users.set(user.id, user);
  ctx.json(user, 201);
});
usersRouter.get('/events', (ctx) =>
  ctx.sse((writer) => writer.write({ event: 'ready', data: { ok: true } })),
);
usersRouter.get('/stream', (ctx) =>
  ctx.ndjson((writer) => writer.write({ step: 1 })),
);

export const app = createApp();
app.use(errorHandler());
app.use(helmet());
app.use(cors({ origin: ['https://app.example.com'] }));
app.use(rateLimit());
app.use(bodyParser());
app.get('/health', (ctx) => ctx.json({ ok: true }));
app.route(['/api', '/v1'], usersRouter);
```

For **cookie-authenticated web apps**, replace `helmet()` + `rateLimit()` with `security()` from `@nextrush/security` and pass explicit CSRF options: `security({ csrf: { secret: csrfSecret, getSessionIdentifier: (ctx) => (typeof ctx.state.sessionId === 'string' ? ctx.state.sessionId : undefined), allowedOrigins: ['https://app.example.com'] } })` (`secret` min 32 chars, or `sessionBinding: 'none'` to opt out). Never call bare `security()`.

For **decoupled authentication, tenant authority resolution, RBAC/ABAC authorization, Better Auth, JWKS/OIDC, and webhook HMAC**, load [nextrush-auth](../nextrush-auth/SKILL.md) (`@nextrush/auth`).

## Runtime Config & Secrets (`@nextrush/config` / `nextrush/config`)

Validate env once at boot with zero validator lock-in (built-in `env.*`, any Standard Schema v1 library, or custom TS function):

```typescript
import { defineConfig, env } from '@nextrush/config';
import { envFiles } from '@nextrush/config/files'; // Node/Bun/Deno only; omit on Edge

export const config = defineConfig(
  {
    NODE_ENV: env.enum(['development', 'test', 'production'], { default: 'development' }),
    PORT: env.port({ default: 8080 }),
    DATABASE_URL: env.url({ secret: true }),
    JWT_SECRET: env.secret({ minLength: 32 }),
  },
  { from: envFiles() }, // .env -> .env.<NODE_ENV> -> .env.local (skipped in test) -> runtime env
);
```

- Use `await loadConfig(...)` for async remote secret sources (`ctx.current`, `secret: true`, `timeoutMs`, `signal`).
- On Cloudflare Workers, omit `@nextrush/config/files` and use `const readEnv = defineConfig.fromBinding(schema);`.
- In tests, use `createTestConfig(schema, overrides)` from `@nextrush/config/testing`.
- Full recipe (Zod/Valibot/custom modes, redaction, error codes, `describeConfig()`): [config-logging-ops.md](../nextrush/references/config-logging-ops.md).

## Entrypoint (`src/index.ts`) and Runtime Table

```typescript
import { serve } from '@nextrush/adapter-bun';
import { app } from './app.js';
await serve(app, { port: 8080 });
```

| Target | Entrypoint (`src/index.ts` or `route.ts`) |
|---|---|
| **Bun** (default) | `import { serve } from '@nextrush/adapter-bun'; await serve(app, { port: 8080 });` |
| **Node >= 24** | `import { serve } from 'nextrush/serve'; await serve(app, { port: 8080 });` |
| **Universal Fetch** | `export default app;` (or `import { toFetchHandler } from 'nextrush/fetch'; export default toFetchHandler(app);`) |
| **Edge** (Cloudflare, Vercel, Netlify) | `import { createCloudflareHandler } from '@nextrush/adapter-edge'; export default createCloudflareHandler(app);` |
| **AWS Lambda** | `import { createLambdaHandler } from '@nextrush/adapter-serverless'; export const handler = createLambdaHandler(app);` |
| **Deno** | `import { serve } from '@nextrush/adapter-deno'; await serve(app, { port: 8080 });` (or `import { toFetchHandler } from 'nextrush/fetch'; Deno.serve(toFetchHandler(app));`) |
| **Next.js App Router** | `import { handle } from 'nextrush/nextjs'; export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(app);` |

Create `app` and adapter handlers at module scope for serverless cold-start reuse. Check `ctx.platform` on edge/serverless hosts instead of `ctx.runtime`.

## Errors, Validation Status & Reusable Guards

NextRush returns structured `nextrush.error.v1` JSON errors by default via `errorHandler()` and `notFoundHandler()`. If an external client requires RFC 9457 `application/problem+json`, see [error-contracts-rfc9457.md](https://nextrush.dev/.well-known/agent-skills/nextrush/references/error-contracts-rfc9457.md) or [nextrush.dev/docs/errors](https://nextrush.dev/docs/errors). Never return `{ error }` with status `200`.

```typescript
import { createApp, errorHandler, notFoundHandler, ValidationError } from 'nextrush';
import { createValidate } from '@nextrush/validation';
import { requestId } from '@nextrush/request-id';
import { logger } from '@nextrush/logger';

const validate422 = createValidate({ errorStatus: 422 });

const createGuard = (check: (ctx: Context) => void | Promise<void>) =>
  async (ctx: Context, next: () => Promise<void>) => {
    await check(ctx);
    return next();
  };

const app = createApp();
app.use(requestId());
app.use(logger()); // automatically reuses ctx.state.requestId (state -> header -> mint)
app.use(errorHandler({
  validationErrorStatus: 422,
  mapError: (err) =>
    err.name === 'DomainRuleError'
      ? new ValidationError([{ path: 'rule', message: err.message }], err.message, 422)
      : undefined,
}));
app.use(notFoundHandler({ render: (ctx) => ({ ok: false, error: 'Not found', path: ctx.path }) }));
```

For request timing headers, use `responseTime()` / `serverTiming()` from `@nextrush/telemetry` or `@nextrush/observe` (replaces removed `@nextrush/timer`).

## Multi-Tenancy (`@nextrush/tenancy`)

Resolve the tenant before auth with `@nextrush/tenancy` (or `nextrush/tenancy`). A `Tenant<TData, K>` is `{ tenantId, path, data, region?, cell?, version? }`, where `path` lists `{ kind, id }` scope nodes and `data` is strictly validated pure JSON.

```typescript
import { defineTenancy, okTenant, subdomain, tenantKey, tenantNotFound } from '@nextrush/tenancy';

const tenancy = defineTenancy()
  .from(subdomain({ rootDomain: 'example.com' }))
  .resolve(async ({ value, signal }) =>
    value === 'acme' ? okTenant('t-acme', { plan: 'pro' }) : tenantNotFound()
  )
  .cache({ ttlMs: 30_000 })
  .build();

app.use(tenancy.middleware());
app.get('/tenant', (ctx) => {
  const tenant = tenancy.require(ctx);
  ctx.json({ tenantId: tenant.tenantId, plan: tenant.data.plan, key: tenantKey(tenant, 'cache', 'home') });
});
```

- Selectors: `subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource`. Pass multiple to `.from(...)`.
- Builder methods: `.scopes(...)`, `.schema(std)`, `.regions(...)`, `.cells(...)`, `.resolve(...)`, `.resolveScope(...)`, `.admit(...)`, `.cache(...)`, `.cacheStore(store, opts?)`, `.limits(...)`, `.denyMode('403' | '404')`, `.skip(...)`, `.onEvent(...)`, `.build()`.
- Instance: `middleware({ optional?, bypassCache? })`, `narrow(kind, paramOrSelector, opts?)`, `load(tenantId, { path?, minVersion?, actorId?, signal? })`, `resolve(ref, signal?)`, `get(ctx)`, `require(ctx)`, `invalidate(tenantId?)`, `invalidateLocal(tenantId?)`.
- Rate-limit per tenant with `keyGenerator` returning `tenantKey(tenant, 'rl', ctx.ip || 'unknown')`. Keep RLS and other database isolation in your repository code.
- `@nextrush/tenancy/propagation` exports `createTenantSigner`, `createTenantVerifier`, `trustSigned`, `packTenantEnvelope`, `unpackTenantEnvelope`. Shared pools use `createTenantResourcePool()`.
- `@nextrush/auth` (`0.3.0-beta.0+`) enforces strictly one-way `ScopedGrant` containment against the active tenant path. See [nextrush-auth](../nextrush-auth/SKILL.md).

## Real-Pipeline Tests (`src/app.test.ts`)

```typescript
import { describe, expect, it } from 'vitest';
import { app } from './app.js';
describe('users routes', () => {
  it('returns 201 for a valid user payload', async () => {
    const fetchHandler = toFetchHandler(app);
    const res = await fetchHandler(new Request('http://localhost/api/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Grace' }) }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ name: 'Grace' });
  });
  it('returns 400 for an invalid user payload', async () => {
    const fetchHandler = toFetchHandler(app);
    const res = await fetchHandler(new Request('http://localhost/api/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '' }) }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ schema: 'nextrush.error.v1', status: 400 });
  });
  it('returns 404 when a user does not exist', async () => {
    const fetchHandler = toFetchHandler(app);
    const res = await fetchHandler(new Request('http://localhost/api/users/999'));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ schema: 'nextrush.error.v1', status: 404 });
  });
});
```

## Optional (when you have a terminal)

`bunx nextrush routes` | `bunx nextrush inspect --json` | `bunx nextrush doctor --json` | `bunx nextrush request /health --trace`
