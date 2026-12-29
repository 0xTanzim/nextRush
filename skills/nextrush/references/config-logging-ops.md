# Config, Logging, Health Checks, and Graceful Shutdown

Install the observability and operations middleware:

```bash
bun add zod @nextrush/request-id @nextrush/logger @nextrush/health
```

## 1. Validate environment variables at startup (`src/config/env.ts`)

Parse env vars once at boot and fail fast on missing or invalid settings. Pass the typed config object into `buildApp(config)` instead of reading `process.env` inside routes or services.

```typescript
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.string().url(),
  ALLOWED_ORIGINS: z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .refine((list) => list.length > 0, 'ALLOWED_ORIGINS must include at least one origin'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(raw: Record<string, string | undefined>): AppConfig {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
```

On Cloudflare Workers or Edge runtimes, pass the platform bindings object to `loadConfig(env)` inside your adapter entrypoint instead of reading `process.env`.

## 2. Request IDs and structured logging with redaction

Mount `requestId()` before `logger()` so both share the same validated `X-Request-Id` header. By default `requestId()` ignores incoming headers (`trustIncoming: false`) and generates a UUID v4 via global `crypto.randomUUID()`. Set `trustIncoming: true` behind a trusted gateway or load balancer.

```typescript
import { requestId, permissiveValidator } from '@nextrush/request-id';
import { logger, getLogger } from '@nextrush/logger';

app.use(
  requestId({
    trustIncoming: true,
    // Default validator requires UUID v4; switch to permissiveValidator if upstream sends IDs like req_123.
    validator: permissiveValidator,
  }),
);

app.use(
  logger({
    environment: config.NODE_ENV === 'production' ? 'production' : 'development',
    minLevel: config.LOG_LEVEL,
    redact: true,
    sensitiveKeys: ['apiKey', 'billingRef', 'sessionToken'],
    skip: (ctx) => ctx.path === '/livez' || ctx.path === '/readyz',
  }),
);

app.get('/orders/:id', async (ctx) => {
  const log = getLogger(ctx, 'orders');
  log.info('Fetching order', { orderId: ctx.params.id });
  ctx.json({ id: ctx.params.id });
});
```

Key options verified from `@nextrush/logger`:

- `environment: 'production'` disables debug `Request started` logs by default and stays Edge-portable (never reads `process.env`).
- `redact: true` redacts built-in sensitive keys (passwords, tokens, cookies, authorization headers) and merges your custom `sensitiveKeys` list. Query string keys like `token`, `api_key`, and JWT-shaped values are redacted automatically.
- `skip` prevents high-frequency probe traffic from flooding log storage.
- `correlationIdHeader` defaults to `'x-request-id'`, matching `requestId()`'s default `'X-Request-Id'`.

## 3. Liveness and readiness probes (`@nextrush/health`)

`health()` returns `{ middleware, registerCheck }`. Mount `middleware` before auth middleware so orchestrator probes (Kubernetes, Docker, systemd, PM2) do not get blocked with 401.

- `GET /livez` always returns `200 { "status": "ok" }` without running checks.
- `GET /readyz` runs every registered check concurrently under `checkTimeoutMs` (default `5000`), returning `200 { "status": "ok", "checks": { ... } }` or `503 { "status": "error", "checks": { ... } }`.
- Thrown errors and timeouts turn into `false`; internal error details never leak in probe responses.

```typescript
import { health } from '@nextrush/health';

let isDraining = false;

const probes = health({
  livezPath: '/livez',
  readyzPath: '/readyz',
  checkTimeoutMs: 2_000,
});

probes.registerCheck('draining', () => !isDraining);

probes.registerCheck('database', async (signal) => {
  // Pass signal to cancellable DB/HTTP clients so timed-out probes abort cleanly.
  await db.ping({ signal });
  return true;
});

app.use(probes.middleware);
```

Register health routes before authentication, and restrict `/livez` and `/readyz` at your ingress, firewall, or Kubernetes `NetworkPolicy` if they should not be reachable publicly.

## 4. Graceful `SIGTERM` / `SIGINT` shutdown

Both `@nextrush/adapter-bun` and `@nextrush/adapter-node` (re-exported by `nextrush/serve` and `nextrush/node`) accept `gracefulShutdown: true` (handles `SIGTERM` and `SIGINT`) or `{ signals, timeout }`. On signal, the adapter drains active HTTP requests and calls `app.close({ timeout })`, which runs every hook registered via `app.onClose(...)` in reverse registration order under one deadline.

Register resource cleanup with `app.onClose()` inside `src/app.ts` or your entrypoint:

```typescript
import { serve } from '@nextrush/adapter-bun';
// Or on Node >= 24: import { serve } from 'nextrush/serve';
import { loadConfig } from './config/env.js';
import { createDbPool } from './db/pool.js';
import { buildApp } from './app.js';

const config = loadConfig(process.env);
const db = createDbPool(config.DATABASE_URL);
let isDraining = false;

const app = buildApp({
  config,
  db,
  isReady: () => !isDraining,
});

app.onClose(async () => {
  await db.end();
});

const server = await serve(app, {
  port: config.PORT,
  gracefulShutdown: {
    signals: ['SIGTERM', 'SIGINT'],
    timeout: 10_000,
  },
});

const markDraining = () => {
  isDraining = true;
};
process.once('SIGTERM', markDraining);
process.once('SIGINT', markDraining);

export { server };
```

Notes:

- `gracefulShutdown` is opt-in and defaults to disabled so tests and embedded servers never accumulate global signal handlers.
- Register your `db.end()` hook with `app.onClose()` rather than inside a separate `SIGTERM` handler so DB connections stay open until in-flight requests finish draining.
- `rateLimit({ app })` also uses `app.onClose()` automatically when you pass `app`.
