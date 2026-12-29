# Adapters Reference

## Choose an adapter (Bun-first order)

```text
1. Bun (primary)        -> bun add @nextrush/adapter-bun   (or export default app)
2. Node >= 24           -> bun add nextrush                  (import from 'nextrush/serve' or 'nextrush/node')
2b. Universal Fetch     -> bun add nextrush                  (toFetchHandler from 'nextrush/fetch', or export default app)
3. Edge (CF/Vercel/Net) -> bun add @nextrush/adapter-edge    (createCloudflareHandler / createVercelHandler / createNetlifyHandler)
4. AWS Lambda / FaaS    -> bun add @nextrush/adapter-serverless (createLambdaHandler / createLambdaStreamingHandler / createGoogleHandler / createAzureHandler)
5. Deno                 -> bun add @nextrush/adapter-deno    (or export default app)
6. Next.js App Router   -> bun add nextrush                  (handle(app) from 'nextrush/nextjs')
```

Use the runtime adapter instead of hand-rolling `node:http` servers. Adapters manage graceful shutdown, request timeouts, connection draining, and load shedding.

Deep dives: `serverless-edge.md`, `nextjs.md`.

## Universal Fetch (zero adapter)

Every NextRush app converts into a Web Fetch handler via `toFetchHandler(app)` from `'nextrush/fetch'` (note: `app.fetch` was removed in v5):

```typescript
import { createApp } from 'nextrush';

const app = createApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));

// Works directly on Bun, Deno, Cloudflare Workers, and Vercel Edge
export default app;
// Or: export default { fetch: toFetchHandler(app) };
// Or with explicit options/timeout via nextrush/fetch:
// import { toFetchHandler } from 'nextrush/fetch';
// export default toFetchHandler(app);
```

## Bun (primary)

```bash
bun add nextrush @nextrush/adapter-bun
```

```typescript
import { serve } from '@nextrush/adapter-bun';
import { app } from './app.js';

const server = await serve(app, {
  port: 8080,
  gracefulShutdown: true,
  shutdownTimeout: 10_000,
});
```

## Node (`>= 24`)

```typescript
import { serve, listen } from 'nextrush/serve'; // or 'nextrush/node'
import { app } from './app.js';

const server = await serve(app, {
  port: 8080,
  host: '0.0.0.0', // option is `host`, not `hostname`
  gracefulShutdown: true,
  shutdownTimeout: 10_000,
  onListen: () => console.log('ready'),
  onError: (err) => console.error(err),
});

// Later, if stopping programmatically:
await server.close();

// Minimal local server:
listen(app, 8080);
```

Use `createHandler(app)` from `'nextrush/serve'` (or `'nextrush/node'`) only when embedding NextRush inside an existing Node HTTP server that already owns lifecycle and shutdown.

## Deno

```typescript
import { serve } from '@nextrush/adapter-deno';
import { app } from './app.js';

serve(app, {
  port: 8080,
  onListen: ({ hostname, port }) => console.log(`${hostname}:${port}`),
});
```

## Edge (`@nextrush/adapter-edge`)

```bash
bun add @nextrush/adapter-edge @nextrush/core
```

```typescript
import {
  createCloudflareHandler,
  createVercelHandler,
  createNetlifyHandler,
  createFetchHandler,
} from '@nextrush/adapter-edge';

export default createCloudflareHandler<Env>(app);
// Or createVercelHandler(app) / createNetlifyHandler(app)
// Or createFetchHandler(app, { timeout: 24_000 })
```

## Serverless (`@nextrush/adapter-serverless`)

```bash
bun add @nextrush/adapter-serverless nextrush
```

```typescript
import {
  createLambdaHandler,
  createLambdaStreamingHandler,
  createGoogleHandler,
  createAzureHandler,
} from '@nextrush/adapter-serverless';

const app = createApp(); // Create at module scope to reuse across warm invocations
export const handler = createLambdaHandler(app);
```

## Next.js App Router

```typescript
import { handle } from 'nextrush/nextjs';
import { app } from '@/server/app';

export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(app);
```

## `ctx.runtime` vs `ctx.platform`

- `ctx.runtime`: execution engine (`node`, `bun`, `deno`, `edge`, `cloudflare-workers`, `vercel-edge`).
- `ctx.platform`: deploy target (`lambda`, `gcf`, `azure`, `cloudflare-workers`, `vercel-edge`, `netlify-edge`).

Check `ctx.platform` when branching on platform-specific bindings rather than assuming AWS Lambda implies `runtime === 'node'`.

## Graceful shutdown

Both `@nextrush/adapter-bun` and `@nextrush/adapter-node` call `app.close({ timeout })` when `gracefulShutdown: true` receives `SIGTERM` or `SIGINT`. Register DB pool and cache cleanup via `app.onClose(async () => { ... })` so connections stay open until in-flight requests drain (see `config-logging-ops.md`).
