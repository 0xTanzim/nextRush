---
name: nextrush
description: >
  Build backend APIs with NextRush — runtime-independent, web-standards-first TypeScript framework.
  Use whenever the user mentions NextRush, nextrush, createApp, createRouter, @Controller, @Get/@Post,
  registerControllers, nextrush/class, nextrush/nextjs, adapter-edge, adapter-serverless, adapter-nextjs,
  createLambdaHandler, createCloudflareHandler, createVercelHandler, ctx.sse, ctx.ndjson, websocket rooms, create-nextrush,
  or asks to build/debug/deploy a NextRush app on Node, Bun, Deno, Cloudflare Workers, Vercel (Edge & Node.js Serverless),
  Netlify Edge, AWS Lambda, GCF, Azure Functions, or inside a Next.js App Router route.ts.
  Also use for NextRush middleware (cors, helmet, body-parser, validation, rate-limit, openapi),
  DI/guards/interceptors, streaming SSE/NDJSON, testing with createTestModule, or scaffold CLI.
license: MIT
metadata:
  framework: nextrush
  version: "1.1"
---

# NextRush Framework Skill

Teach agents how to build, configure, test, and deploy NextRush applications across every supported runtime and host — including Next.js App Router, edge, and serverless.

> **Also present: `AGENTS.md` in this folder.** Many agent hosts auto-load `AGENTS.md` into
> context when the skill is installed. That file is the short standing-orders layer; this
> `SKILL.md` is the full body. Keep both files in sync on public-API changes.

## Framework Identity

NextRush is a **runtime-independent, web-standards-first** TypeScript backend framework.

- **Web Platform foundation**: `Request` / `Response` / `ReadableStream` / `AbortSignal` / `URL` / `crypto.subtle`
- **Core imports no runtime API**: no `node:*`, `process`, `Buffer`, `Deno`, or `Bun` in core/router/middleware
- **Behavior by capability, never runtime identity**: do not branch on `if (runtime === 'x')` for features
- **Dual paradigm**: functional API (`nextrush`) + class-based DI/decorators (`nextrush/class`)
- **Adapters own the host**: Node, Bun, Deno, Edge, Serverless, Next.js — same app code

## Which Surface? (decision table)

| Goal | Package / entry |
|------|-----------------|
| Universal Fetch (Cloudflare, Bun, Deno, Vercel Edge) | `export default app;` or `export default { fetch: app.fetch };` |
| Standalone API (Node default) | `nextrush` → `serve` / `listen` |
| Bun / Deno dedicated process | `Bun.serve(app)` / `Deno.serve(app.fetch)` or `@nextrush/adapter-bun` / `adapter-deno` |
| Specialized Edge bindings / timeouts | `@nextrush/adapter-edge` |
| AWS Lambda / GCF / Azure Functions | `@nextrush/adapter-serverless` |
| Mount inside Next.js App Router | `nextrush/nextjs` → `handle(app)` |
| Controllers + DI | `nextrush/class` |
| Zero-bubbling ambient context | `@nextrush/cls` (`ClsModule.forRoot`, `clsMiddleware`, `CLS_STORE`) |
| SSE / NDJSON / text stream | `ctx.sse` / `ctx.ndjson` / `ctx.stream` (`@nextrush/stream`) |
| Bidirectional realtime (Node only) | `@nextrush/websocket` |
| Typed app events | `@nextrush/events` |
| Class-module unit tests | `@nextrush/testing` |
| Scaffold project | `pnpm create nextrush` |

**Next.js is NOT a separate skill.** It is one adapter. Keep Next.js work in this skill via `references/nextjs.md`.

## Scaffold First

```bash
pnpm create nextrush my-api
# or: npx create-nextrush@latest my-api
cd my-api && pnpm dev
```

> ⚠️ pnpm 11.x / Deno can resolve `@latest` to an old version for version-gap packages
> ([pnpm#8659](https://github.com/pnpm/pnpm/issues/8659)). If the scaffold looks stale,
> use `npm create nextrush` or `bun create nextrush` instead.

Templates: functional | class-based | full. Runtimes: node | bun | deno. Flags: `--yes --no-git --no-install`.

Dev toolkit (`@nextrush/dev`):

```bash
nextrush dev                 # multi-runtime dev server
nextrush build               # production build
nextrush g controller user   # also: service, middleware, guard, route
nextrush inspect --json      # boot DI graph, allocation plans & checks
```

## Functional Quickstart

```typescript
import { createApp, createRouter, serve, errorHandler } from 'nextrush';
import { bodyParser } from '@nextrush/body-parser';

const app = createApp();
const router = createRouter();

app.use(errorHandler()); // outermost
app.use(bodyParser());

app.get('/health', (ctx) => ctx.json({ ok: true }));

router.get('/users', (ctx) => ctx.json([{ id: 1, name: 'Alice' }]));
router.get('/users/:id', (ctx) => {
  ctx.assert(ctx.params.id, 400, 'id required');
  ctx.json({ id: ctx.params.id });
});
router.post('/users', (ctx) => {
  ctx.json({ created: true, data: ctx.body }, 201);
});

// Multi-prefix mounting: mount the router simultaneously at /api and /v1
app.route(['/api', '/v1'], router);

// Option A: Node.js long-running server
await serve(app, { port: 8080 });

// Option B: Universal Fetch (Cloudflare Workers, Bun, Deno, Vercel Edge)
// export default app;
// or: export default { fetch: app.fetch };
```

`createApp()` from `nextrush` wires a default router so `app.get` / `app.post` work out of the box. Import `createApp` from `@nextrush/core` only when you want a bare engine (bring-your-own router).

## Class-Based Quickstart

```typescript
import { createApp, serve, errorHandler } from 'nextrush';
import { bodyParser } from '@nextrush/body-parser';
import {
  Controller, Get, Post, Body, Param, Service,
  registerControllers, UseGuard,
} from 'nextrush/class';
import { NotFoundError } from 'nextrush';

@Service()
class UserService {
  findById(id: number) { return { id, name: 'Alice' }; }
  create(data: { name: string }) { return { id: 1, ...data }; }
}

@Controller('/users')
class UserController {
  static readonly inject = [UserService] as const;
  private readonly users: UserService;

  constructor(users: UserService) {
    this.users = users;
  }

  @Get('/:id')
  findById(@Param('id', { transform: Number }) id: number) {
    const user = this.users.findById(id);
    if (!user) throw new NotFoundError('User not found');
    return user; // auto-JSON
  }

  @Post()
  create(@Body() data: { name: string }) {
    return this.users.create(data);
  }
}

const app = createApp();
app.use(errorHandler());
app.use(bodyParser());
registerControllers(app, [UserController], { prefix: '/api' });
await serve(app, { port: 8080 });
```

Class exports live under `nextrush/class` (or `@nextrush/class`). Functional entry does **not** pull DI (`@nextrush/class` / `@nextrush/di`). Zero `reflect-metadata` required.

- **Flat providers & typed tokens:** `{ provide: DB, useValue | useClass | useFactory, inject?, scope?, multi? }` with `createToken<T>('DB')` (no nested `{ provider }` wrapper).
- **Declarative metadata & OpenAPI:** `@SetMetadata(k, v)` / `createMetadataDecorator(...)` (read via `guardCtx.getMetadata(k)`), plus `@Returns(status, schema)` + `@Validate` + controller `@Tags` + `@HttpCode` for OpenAPI 3.1.
- **Dynamic & global modules + introspection:** `DynamicModule` (`forRoot`/`forFeature`/`global: true`), `registerModuleAsync()`, and `reg.inspect()` / `nextrush inspect`.

## Context (accurate surface)

```typescript
// Request
ctx.method, ctx.path, ctx.url, ctx.query, ctx.params, ctx.body
ctx.headers, ctx.get('authorization'), ctx.ip
ctx.runtime   // 'node' | 'bun' | 'deno' | 'edge' | 'cloudflare-workers' | 'vercel-edge' | ...
ctx.platform  // 'lambda' | 'gcf' | 'azure' | 'vercel' | 'cloudflare-workers' | 'vercel-edge' | 'netlify-edge' | undefined
ctx.signal    // AbortSignal (client disconnect + timeout)
ctx.state      // per-request bag
ctx.env       // edge bindings (Cloudflare KV/D1/R2 when using createCloudflareHandler)

// Response
ctx.status = 201                                        // carried status (default 200)
ctx.set('X-Custom', 'v')
ctx.json(data, statusOrOptions?)                        // application/json
ctx.send(data, statusOrOptions?)                        // ResponseBody, auto content type
ctx.html(html, statusOrOptions?)                        // text/html
// statusOrOptions: 201  |  { status: 201, headers: { Location: '/x' } }
ctx.redirect(url, 302)
ctx.stream(async (w) => { await w.write('chunk'); })
ctx.sse(async (w) => { await w.write({ data: token }); })
ctx.ndjson(async (w) => { await w.write({ event: 'step', data }); })
ctx.sendStream(readableStream)

// Errors
ctx.throw(404, 'missing')
ctx.assert(user, 404, 'User not found')

// Edge / serverless background work
ctx.waitUntil?.(promise)  // when platform provides execution context
```

**Never invent helpers** like `ctx.ok()` / `ctx.created()` — pass the status to the response call
(`ctx.json(data, 201)`) or set `ctx.status = 201` first. Supplied headers merge with recorded ones,
and `Content-Length` in the options throws because the framework derives it.

Full detail: `references/context.md`.

## Adapter Decision Guide

```
Universal Fetch host (no adapter needed)?
  Cloudflare Workers → export default app; (or export default { fetch: app.fetch })
  Bun / Deno         → export default app; or Bun.serve(app) / Deno.serve(app.fetch)
  Vercel Edge        → export default app; (with config.runtime = 'edge')

Need listen()/own process (Node.js)?
  Node → nextrush (adapter-node re-export: serve(app) / listen(app))
  Bun  → @nextrush/adapter-bun (serve(app))
  Deno → @nextrush/adapter-deno (serve(app))

Advanced Edge bindings & custom timeouts?
  Cloudflare Workers → createCloudflareHandler(app) from '@nextrush/adapter-edge'
  Vercel Edge        → createVercelHandler(app) from '@nextrush/adapter-edge'
  Netlify Edge       → createNetlifyHandler(app) from '@nextrush/adapter-edge'

FaaS event shapes?
  AWS Lambda (URL / APIGW v1/v2) → createLambdaHandler(app)
  Lambda response streaming      → createLambdaStreamingHandler(app)
  Google Cloud Functions         → createGoogleHandler(app)
  Azure Functions v4             → createAzureHandler(app)
  Vercel Serverless (Node.js)    → createVercelHandler(app) from '@nextrush/adapter-serverless'

Inside Next.js App Router?
  app/api/[[...route]]/route.ts → handle(app) from 'nextrush/nextjs'
```

### Critical adapter rules

1. **Build app at module scope** on serverless (once per cold start), never inside the handler. When async initialization (e.g. database connections, async controllers) is needed, pass an async factory `createLambdaHandler(async () => { ...; return app; })` to eliminate top-level `await` crashes (`ERR_REQUIRE_ASYNC_MODULE`).
2. On serverless/edge via these adapters, `ctx.runtime` is often `'edge'` — use **`ctx.platform`** to know provider (`'lambda' | 'gcf' | 'azure' | 'vercel' | ...`).
3. **Background tasks (`ctx.waitUntil`)**: Serverless adapters automatically drain background tasks before returning to the runtime (or bridge to `@vercel/request-context` on Vercel), preventing premature container freeze and dropped telemetry.
4. Next.js: only App Router. Pages Router unsupported. Mount paths live on the **app** (`app.route('/api', router)`), not the bridge.
5. WebSocket package is **Node-only**. Edge/Bun/Deno: use platform native WS or SSE via `@nextrush/stream`.
6. **Runtime Guarding & Clean Calling**: `@nextrush/adapter-bun` and `@nextrush/adapter-deno` handlers have optional second arguments (`await handler(request)` without dummy servers). In non-Bun/Deno runtimes (e.g., Vercel without `bunVersion`), calling `serve()` throws `ServerStartError` with code `'ERR_RUNTIME_NOT_DETECTED'` and actionable migration advice. Both re-export `isBun` / `isDeno` and `ServerStartError`.
7. **Zero Forced `.mts` Conversion**: Always write standard `.ts` files (`src/index.ts`). Never force `.mts` renaming. For serverless deployments, `nextrush build --serverless` automatically emits a companion `dist/package.json` (`"type": "module"`) and `dist/index.mjs` bridge to prevent cloud CommonJS syntax errors. For standalone package users compiling with `tsdown`, `tsc`, or `esbuild`, use `npx nextrush-serverless-prep dist` or `prepareServerlessPackage()`.

Details: `references/adapters.md`, `references/nextjs.md`, `references/serverless-edge.md`.

## Next.js (in this skill)

```typescript
// src/server/app.ts
import { createApp, createRouter } from 'nextrush';
const app = createApp();
const api = createRouter();
api.get('/hello', (ctx) => ctx.json({ ok: true }));
app.route('/api', api);
export { app };

// app/api/[[...route]]/route.ts
import { app } from '@/server/app';
import { handle } from 'nextrush/nextjs';
export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(app);
```

Class/DI apps: pass async factory to `handle(() => bootApp())` so boot is memoized. See `references/nextjs.md`.

## Middleware (install separately)

```typescript
import { cors } from '@nextrush/cors';
import { helmet } from '@nextrush/helmet';
import { bodyParser } from '@nextrush/body-parser';
import { validate, validated, createValidate } from '@nextrush/validation';
import { rateLimit } from '@nextrush/rate-limit';
import { compression } from '@nextrush/compression';
import { cookies } from '@nextrush/cookies';
import { csrf } from '@nextrush/csrf';
import { logger } from '@nextrush/logger';
import { requestId } from '@nextrush/request-id';
import { responseTime } from '@nextrush/telemetry';
import { health } from '@nextrush/health';
import { openapi } from '@nextrush/openapi';
import { staticMiddleware } from '@nextrush/static';
import { z } from 'zod';

app.use(errorHandler({ validationErrorStatus: 422 })); // optional: remap default 400 validation errors to 422
app.use(requestId());
app.use(responseTime());
app.use(logger());
app.use(helmet());
app.use(cors());
app.use(compression());
app.use(bodyParser());
app.use(rateLimit({ windowMs: 60_000, max: 100 }));

const CreateUser = z.object({ name: z.string().min(1), email: z.string().email() });
app.post('/users', validate(CreateUser), (ctx) => {
  ctx.json(ctx.body, 201);
});

// Coerced query/params via validated(ctx) or validated.query/params(ctx):
const QuerySchema = z.object({ limit: z.coerce.number().int().min(1) });
app.get('/items', validate({ query: QuerySchema }, { errorStatus: 422 }), (ctx) => {
  const { query } = validated(ctx);
  ctx.json({ limit: query.limit });
});

app.use(openapi({ router: app.router /* or your router */, info: { title: 'API', version: '1.0' } }));
```

Order rule: **errorHandler outermost**; bodyParser before anything reading `ctx.body`; validation after bodyParser. Full catalog: `references/middleware.md`.

## Streaming vs WebSocket vs Events

| Need | Use |
|------|-----|
| One-way server→client (LLM tokens, logs) | `ctx.sse` / `ctx.ndjson` / `ctx.stream` |
| Bidirectional chat/rooms (Node process) | `@nextrush/websocket` Extension |
| In-process typed pub/sub | `@nextrush/events` Extension |

```typescript
// SSE (Node, Bun, Deno, Cloudflare Workers / app.fetch)
app.post('/chat', async (ctx) => {
  await ctx.sse(
    async (writer) => {
      if (writer.lastEventId) await writer.comment(`resume:${writer.lastEventId}`);
      for await (const token of tokens) {
        await writer.write({ data: token });
      }
      // Also available: writer.writeBatch(events), writer.consume(events, { mode: 'events' })
    },
    { heartbeatMs: 15_000, flushHeaders: false }
  );
});

// WebSocket (Node)
import { createWebSocketExtension } from '@nextrush/websocket';
const app = createApp().extend(createWebSocketExtension());
await app.ready();
app.wss.on('/chat', (conn) => {
  conn.join('general');
  conn.on('message', (msg) => conn.broadcast('general', msg));
});
app.use(app.wss.upgrade());
const { server } = await listen(app, 8080);
await app.wss.attach(server);
```

See `references/streaming.md`, `references/websocket-events.md`.

## Errors

```typescript
import { NotFoundError, createError, errorHandler, isHttpError } from 'nextrush';

app.use(errorHandler({ includeStack: process.env.NODE_ENV !== 'production' }));

app.get('/x/:id', (ctx) => {
  if (!found) throw new NotFoundError('missing');
  // or: ctx.throw(404, 'missing'); createError(418, "teapot");
});
```

Classes: `BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `UnprocessableEntityError`, `TooManyRequestsError`, `InternalServerError`, `ValidationError`, … Full list: `references/errors.md`.

## Testing (class modules)

```typescript
import { createTestModule } from '@nextrush/testing';

const ref = await createTestModule({
  controllers: [UserController],
  providers: [UserService],
})
  .override(UserService)
  .useValue(fakeUsers)
  .compile();

const res = await ref.request('GET', '/users/1');
// res.status, res.body
await ref.close();
```

See `references/testing.md`.

## Architecture Mental Model

```
Your routes / controllers / services
        ↓
   Application (compose middleware + router)
        ↓
   Context (WebContextBase) — Request/Response wrapper
        ↓
   Adapter (node | bun | deno | edge | serverless | nextjs)
        ↓
   Host runtime
```

Request path: middleware chain → match route → handler → build Response. Errors bubble to outermost `errorHandler`. Class path inserts guards → interceptors → handler → filters.

Deeper diagrams & package hierarchy: `references/architecture.md`.

## Best Practices (agents MUST follow)

1. **Prefer golden path**: `createApp` + middleware + routes + `serve` / `handle` / `createLambdaHandler` — minimal config.
2. **Thin handlers**: validate at boundary, call one service, return data. No business logic in controllers/route files.
3. **errorHandler first**, bodyParser before body use, specific routes before wildcards.
4. **Same app, many hosts**: write against Context; pick adapter only at the entry file.
5. **Capability over identity**: branch on `ctx.platform` / explicit options, not `ctx.runtime === 'node'`.
6. **Serverless**: module-scope app; no per-request mutable globals; per-request data on `ctx.state`.
7. **Next.js**: one `src/server/app.ts` export; route.ts is only the bridge; App Router catch-all.
8. **Class vs functional**: small/service = functional; growing domain + DI/guards = class. Hybrid OK.
9. **Do not import Node APIs into shared app code** destined for edge.
10. **ESM-only** packages — use `"type": "module"`.
11. **OpenAPI**: attach `endpoint({...})` + `validate(schema)`; mount `openapi({ router })`.
12. **Test directly with `app.fetch`**: call `await app.fetch(new Request('http://localhost/path'))` for pure in-memory end-to-end testing without opening network ports; use `@nextrush/testing` for class DI modules; use `app.callback()` with a mock `Context` for low-level middleware pipeline unit testing.

Expanded checklist: `references/best-practices.md`.

## Meta-Package (`nextrush`) vs Raw Packages (`@nextrush/core`)

NextRush is architected as a modular ecosystem:
- **`nextrush`** is the standard, batteries-included meta-package. It bundles `@nextrush/router` into `createApp()` so `app.get()`, `app.post()`, and router shortcuts work directly.
- **`@nextrush/core`** is the router-agnostic micro-core. It includes `Application`, middleware composition, and universal fetch (`app.fetch`), but **no router** by default.
  - If an app or agent calls `app.get(...)` on a bare `@nextrush/core` instance, it will throw:
    `"No router configured. Create your app with createApp() from nextrush (batteries-included), or pass one: createApp({ router: createRouter() })"`.
  - When using standalone packages, pair `@nextrush/core` with `@nextrush/router`:
    ```typescript
    import { createApp } from '@nextrush/core';
    import { createRouter } from '@nextrush/router';

    const router = createRouter();
    router.get('/health', (ctx) => ctx.json({ ok: true }));

    const app = createApp({ router }); // or app.route(['/api', '/v1'], router);
    export default app; // Universal fetch works out of the box!
    ```

## Package Map

```
nextrush                 # functional meta: createApp, router, listen/serve, errors, types
nextrush/class           # @Controller, DI, guards, interceptors, modules
nextrush/nextjs          # handle(app) → Next App Router exports

@nextrush/core           # Application engine
@nextrush/router         # segment-trie router
@nextrush/di             # container
@nextrush/types          # Context, Middleware, Runtime, PlatformId
@nextrush/errors         # HttpError hierarchy
@nextrush/runtime        # WebContextBase, detection, IP, body helpers
@nextrush/stream         # stream/sse/ndjson runners
@nextrush/testing        # createTestModule
@nextrush/dev            # CLI: dev/build/generate
create-nextrush          # project scaffolder

@nextrush/adapter-node | adapter-bun | adapter-deno
@nextrush/adapter-edge | adapter-serverless | adapter-nextjs

middleware: cors helmet body-parser form-data validation rate-limit
            compression cookies csrf static template logger timer
            request-id health openapi

extensions: @nextrush/websocket  @nextrush/events
```

## Common Gotchas

1. `errorHandler` must be outermost.
2. `ctx.body` empty without body-parser (or multipart for uploads).
3. Route order: `/users/list` before `/users/:id`.
4. `registerControllers(app, [ControllerA, ...], options?)` and `registerModule(app, AppModule, options?)` are synchronous — call before `serve()` / `listen()`.
5. Functional `createApp` is DI-free by design — class path uses `nextrush/class`.
6. Serverless: never `createApp()` inside the exported handler.
7. `ctx.runtime === 'node'` false on Lambda/edge adapters — use `ctx.platform`.
8. Next.js mount mismatch: routes registered without the `/api` prefix the URL has (or vice versa) → 404 + dev warning from `handle()`.
9. WebSocket needs both `app.use(wss.upgrade())` **and** `wss.attach(server)`.
10. `validate()` throws `ValidationError` (400 by default, overridable with `errorStatus: 422`, `createValidate({ errorStatus })`, or `errorHandler({ validationErrorStatus: 422 })`) — needs `errorHandler`.
11. Zero `reflect-metadata` or `emitDecoratorMetadata` needed: declare DI dependencies with `static readonly inject = [...] as const`, `@inject(Token)`, or `@nextrush/dev` AST synthesis.
12. Edge: no filesystem, no long sockets; prefer SSE over WS.

## When to load references

| Topic | File |
|-------|------|
| Functional API surface | `references/functional-api.md` |
| Class/DI/guards/modules | `references/class-api.md` |
| Middleware catalog + order | `references/middleware.md` |
| Context methods | `references/context.md` |
| Errors | `references/errors.md` |
| All adapters + decision tree | `references/adapters.md` |
| Edge + serverless deep dive | `references/serverless-edge.md` |
| Next.js App Router | `references/nextjs.md` |
| SSE/NDJSON/stream | `references/streaming.md` |
| WebSocket + events | `references/websocket-events.md` |
| Testing | `references/testing.md` |
| Scaffold + CLI | `references/scaffolding.md` |
| Architecture lifecycle | `references/architecture.md` |
| Best practices | `references/best-practices.md` |
