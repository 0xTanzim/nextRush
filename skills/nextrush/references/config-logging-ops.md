# Config, Logging, Health Checks, and Graceful Shutdown

Install `@nextrush/config` and the observability/operations middleware:

```bash
bun add @nextrush/config @nextrush/request-id @nextrush/logger @nextrush/health
```

*(Optionally add `zod`, `valibot`, `arktype`, or any Standard Schema v1 validator — `@nextrush/config` works with zero external validator deps, any Standard Schema library, or custom TypeScript functions.)*

## 1. Validate environment variables and secrets at startup (`src/config/env.ts`)

Use `@nextrush/config` (also re-exported by `nextrush/config`) to load, validate, freeze, and redact configuration once at boot. Never scatter raw `process.env` reads inside routes or services, and never mutate `process.env`.

### Mode A — Zero-dependency `env.*` specs (recommended default)

```typescript
import { defineConfig, env } from '@nextrush/config';
import { envFiles } from '@nextrush/config/files'; // Node/Bun/Deno only; omit on Edge

export const config = defineConfig(
  {
    NODE_ENV: env.enum(['development', 'test', 'production'], { default: 'development' }),
    PORT: env.port({ default: 3000 }),
    DEBUG: env.bool({ default: false }), // handles true/1/yes/on vs false/0/no/off safely
    DATABASE_URL: env.url({ secret: true }),
    JWT_SECRET: env.secret({ minLength: 32 }),
    ALLOWED_ORIGINS: env.csv({ minItems: 1 }),
    LOG_LEVEL: env.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal'], { default: 'info' }),
  },
  {
    // Loads .env -> .env.<NODE_ENV> -> .env.local (skipped when NODE_ENV=test) -> runtime env
    from: envFiles(),
  },
);
```

### Mode B — Any Standard Schema v1 library (Zod, Valibot, ArkType, Effect, TypeBox)

```typescript
import { defineConfig, parseEnvBool, parseEnvCsv, parseEnvPort } from '@nextrush/config';
import { z } from 'zod';

export const config = defineConfig(
  z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.preprocess(parseEnvPort, z.number().int()).default(3000),
    DEBUG: z.preprocess(parseEnvBool, z.boolean()).default(false),
    DATABASE_URL: z.string().url(),
    ALLOWED_ORIGINS: z.preprocess(parseEnvCsv, z.array(z.string().url()).min(1)),
  }),
  { secrets: ['DATABASE_URL'] },
);
```

### Mode C — Custom validator function (Joi, Yup, Ajv, Typia, or plain TS)

```typescript
import { defineConfig, parseEnvPort } from '@nextrush/config';

export const config = defineConfig(
  (raw) => ({
    port: parseEnvPort(raw.PORT ?? 3000),
    apiKey: String(raw.API_KEY ?? ''),
  }),
  { secrets: ['apiKey'] },
);
```

### Feature slices, remote secrets, Workers bindings, and tests

- **Feature slices:** `{ prefix: 'DATABASE_' }` maps `DATABASE_URL` → `dbConfig.URL` and reports missing keys as `DATABASE_URL`.
- **Remote secrets (async):** `defineConfig()` is strictly synchronous (throws `CONFIG_ASYNC_REQUIRED` if given an async source or schema). Use `await loadConfig()` for AWS Secrets Manager, Vault, GCP, or Doppler — earlier sources appear on the frozen `ctx.current` snapshot under `timeoutMs` (default `10_000`) and `AbortSignal`:

```typescript
import { env, loadConfig } from '@nextrush/config';
import { envFiles } from '@nextrush/config/files';

export const config = await loadConfig(
  { SECRET_ARN: env.string(), DB_PASSWORD: env.secret() },
  {
    from: [
      ...envFiles(),
      {
        name: 'vault-prod',
        kind: 'remote',
        secret: true, // redacts every key returned by this source automatically
        timeoutMs: 5_000,
        async load({ current, signal }) {
          return fetchRemoteSecrets(String(current.SECRET_ARN), { signal });
        },
      },
    ],
  },
);
```

- **Cloudflare Workers / Edge bindings:** omit `@nextrush/config/files` (no `node:fs`) and use `const readEnv = defineConfig.fromBinding(schema);` (WeakMap-memoized per binding object).
- **Redaction & manifest:** `JSON.stringify(config)` and `console.log(config)` mask secrets and URL credentials as `"[REDACTED]"` recursively (nested objects, `Map`, `Set`, `URL`), while direct reads (`config.JWT_SECRET`) return the real value. When logging a config object via `@nextrush/logger`, pass `JSON.parse(JSON.stringify(config))` so `toJSON()` runs first (`@nextrush/log` copies enumerable keys directly instead of calling `toJSON()`). Call `describeConfig(config)` for the `nextrush.config.v1` manifest (key provenance, redaction flags, typo `nearMisses`).
- **Tests (zero FS):** `import { createTestConfig } from '@nextrush/config/testing';`

```typescript
import { createTestConfig } from '@nextrush/config/testing';
import { env } from '@nextrush/config';

const testConfig = createTestConfig(
  { PORT: env.port({ default: 3000 }), DATABASE_URL: env.url({ secret: true }) },
  { DATABASE_URL: 'postgres://test:test@localhost:5432/app' },
);
```

- **Class/DI apps (`@nextrush/config/class` or `nextrush/config`):** wire configs with `ConfigModule.forRoot([dbConfig], { global: false })` or `await ConfigModule.forRootAsync(...)` and inject `dbConfig` directly via `static readonly inject = [dbConfig] as const` (or `createConfigToken<DbConfig>('DB_CONFIG')` for deferred async bootstrap). Raw escape hatch: `dbConfig[DI_TOKEN]`. Note: `@Config({ prefix })` from `@nextrush/di` / `nextrush/class` is metadata-only and does not load `.env` files or validate values.
- **Error codes:** `CONFIG_VALIDATION_FAILED`, `CONFIG_SOURCE_FAILED`, `CONFIG_SOURCE_TIMEOUT`, `CONFIG_FILE_NOT_FOUND`, `CONFIG_FILE_PARSE_FAILED` (never swallowed by `optional: true`), `CONFIG_ASYNC_REQUIRED`, `CONFIG_INVALID_SOURCE`, `CONFIG_INVALID_SCHEMA`, `CONFIG_INVALID_TOKEN`, `CONFIG_INVALID_INSTANCE`, `CONFIG_COERCE_FAILED`, and `CONFIG_PEER_MISSING` (from `nextrush/config`).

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
import { config } from './config/env.js';
import { createDbPool } from './db/pool.js';
import { buildApp } from './app.js';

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
