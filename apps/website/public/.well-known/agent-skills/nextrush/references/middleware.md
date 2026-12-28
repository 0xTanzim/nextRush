# NextRush Middleware Reference

All available middleware packages with import paths, signatures, and examples. Every middleware follows the `(options?) => Middleware` factory pattern.

## cors — `@nextrush/cors`

```typescript
import { cors } from '@nextrush/cors';

app.use(cors({
  origin: 'https://example.com',   // or '*' | string[] | RegExp | (origin, ctx) => string
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['X-Total-Count'],
  credentials: true,
  maxAge: 86400,                    // preflight cache seconds
}));

// Presets
import { corsPresets } from '@nextrush/cors';
app.use(cors(corsPresets.permissive));  // allow all origins
app.use(cors(corsPresets.strict));      // same-origin only
```

## helmet — `@nextrush/helmet`

```typescript
import { helmet } from '@nextrush/helmet';

app.use(helmet());  // sensible defaults

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
    },
  },
  hsts: { maxAge: 31536000, includeSubDomains: true },
  xssFilter: true,
  noSniff: true,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
```

## body-parser — `@nextrush/body-parser`

```typescript
import { json, text, urlencoded, bodyParser } from '@nextrush/body-parser';
import { formData } from '@nextrush/form-data';

// Individual parsers
app.use(json({ limit: '1mb' }));
app.use(text({ type: 'text/*' }));
app.use(urlencoded({ extended: true }));
app.use(formData({ maxFileSize: '10mb' }));

// All-in-one (registers json + text + urlencoded)
app.use(bodyParser());

// Per-route
router.post('/upload', formData({ maxFileSize: '50mb' }), (ctx) => {
  const files = ctx.body.files;
  const fields = ctx.body.fields;
});
```

## validation — `@nextrush/validation`

```typescript
import { validate, validated, createValidate } from '@nextrush/validation';
import { z } from 'zod';

// Single schema → validates and coerces ctx.body
router.post('/users', validate(z.object({ name: z.string().min(1) })), (ctx) => {
  ctx.json(ctx.body, 201);
});

// Named targets with optional custom error status (default 400)
router.get('/users/:id',
  validate(
    {
      params: z.object({ id: z.coerce.number().int() }),
      query: z.object({ dryRun: z.coerce.boolean().optional() }),
    },
    { errorStatus: 422 }
  ),
  (ctx) => {
    // Read coerced values with generic validated(ctx) or target helpers:
    const { params, query } = validated(ctx);
    const id = validated.params<{ id: number }>(ctx)?.id;
    const dryRun = validated.query<{ dryRun?: boolean }>(ctx)?.dryRun;
    ctx.json({ id, dryRun });
  }
);

// Factory for project-wide defaults across routers:
export const validate422 = createValidate({ errorStatus: 422 });

// Exported types
import type { ValidateOptions, ValidatedInput, ValidatedAccessor } from '@nextrush/validation';
```

## rate-limit — `@nextrush/rate-limit`

```typescript
import { rateLimit } from '@nextrush/rate-limit';

app.use(rateLimit({
  window: '1m',          // 1 minute window
  max: 100,              // 100 requests per window
  app,
  keyGenerator: (ctx) => ctx.get('x-forwarded-for') || ctx.get('host'),
}));

// Custom store (Redis, etc.)
app.use(rateLimit({
  max: 1000,
  store: new RedisStore({ client: redis }),
}));
```

## compression — `@nextrush/compression`

```typescript
import { compression } from '@nextrush/compression';

app.use(compression());  // gzip + deflate, skips small/compressed responses

app.use(compression({
  threshold: 1024,        // min bytes to compress
  level: 6,               // zlib compression level
  brotli: true,           // enable brotli
  filter: (ctx) => !ctx.path.startsWith('/stream'),
}));
```

## cookies — `@nextrush/cookies`

```typescript
import { cookies, signedCookies } from '@nextrush/cookies';

app.use(cookies());
app.use(signedCookies({ secret: 'signing-secret' }));  // opt-in, for signed cookies

// In handler
router.get('/', (ctx) => {
  const sessionId = ctx.cookies.get('session');           // read
  ctx.cookies.set('theme', 'dark', { httpOnly: true });    // write
  ctx.cookies.delete('session');                           // delete
  const signed = await ctx.cookies.signed.get('auth-token'); // verify signed
});
```

Notes:
- `cookies()` takes no secret — it is the plain read/write middleware. Signing is the
  separate `signedCookies()` middleware, and `signedCookies()` requires `cookies()` first.
- `ctx.cookies` always exists and is fully typed (RFC-034). Before the middleware runs,
  operations throw `CapabilityNotInitializedError` with a WHAT/WHY/HOW/WHERE diagnostic.
- `ctx.state.cookies` / `ctx.state.signedCookies` are deprecated aliases, removed next major.

## csrf — `@nextrush/csrf`

```typescript
import { csrf } from '@nextrush/csrf';

app.use(csrf({ secret: 'csrf-secret' }));

// Token available as ctx.csrfToken — include in forms
// Validates X-CSRF-Token header or _csrf body field on state-changing methods
```

## static — `@nextrush/static`

```typescript
import { staticMiddleware } from '@nextrush/static';

app.use(staticMiddleware({
  root: './public',
  index: 'index.html',
  cacheControl: 'public, max-age=3600',
}));

router.get('/assets/*', staticMiddleware({ root: './dist/assets' }));
```

## template — `@nextrush/template`

```typescript
import { template } from '@nextrush/template';

app.use(template({ root: './views', extension: '.html' }));

// In handler
router.get('/welcome', (ctx) => {
  ctx.render('welcome', { name: 'Alice', items: [1, 2, 3] });
});

// Template syntax supports {{ variable }}, {{#each}}, {{#if}}, {{> partial}}
```

## logger — `@nextrush/logger`

```typescript
import { logger } from '@nextrush/logger';

app.use(logger());  // colored console output

app.use(logger({
  format: 'combined',         // combined | common | dev | short | custom
  customFormat: (ctx, elapsed) => `${ctx.method} ${ctx.path} ${ctx.status} ${elapsed}ms`,
  stream: fs.createWriteStream('./access.log'),
}));
```

## responseTime & serverTiming — `@nextrush/telemetry`

```typescript
import { responseTime, serverTiming } from '@nextrush/telemetry';

app.use(responseTime());  // adds X-Response-Time header
app.use(serverTiming());  // adds Server-Timing header
```

## request-id — `@nextrush/request-id`

```typescript
import { requestId } from '@nextrush/request-id';

app.use(requestId());  // X-Request-Id: uuid

app.use(requestId({ headerName: 'X-Correlation-Id', generator: () => nanoid() }));
```

## health — `@nextrush/health`

```typescript
import { health } from '@nextrush/health';

app.use(health({
  path: '/health',
  checks: {
    database: async () => { await db.ping(); return true; },
    cache: async () => { await redis.ping(); return true; },
  },
}));
// GET /health → { status: 'ok', checks: { database: true, cache: true } }
```

## openapi — `@nextrush/openapi`

```typescript
import { openapi } from '@nextrush/openapi';

app.use(openapi({
  router,
  info: { title: 'My API', version: '1.0.0', description: 'API docs' },
  servers: [{ url: 'https://api.example.com' }],
  security: [{ bearerAuth: [] }],
}));

// GET /openapi.json — OpenAPI 3.1 spec
// GET /docs — Swagger UI
// Auto-discovers routes with endpoint() metadata and validate() schemas
```

## Middleware Ordering Convention

See `middleware-security.md` for the `@nextrush/security` composed preset and security ordering rationale.

```
1. errorHandler        (outermost, catches everything)
2. requestId           (early, tag every request)
3. logger              (early, log everything)
4. responseTime        (optional, @nextrush/telemetry)
5. security({ csrf: { secret, getSessionIdentifier, allowedOrigins } })  (@nextrush/security: helmet, cookies, rateLimit, csrf)
   or individually: helmet, cookies, rateLimit, csrf
6. cors                (preflight handling)
7. compression         (before body parsing)
8. bodyParser          (enables ctx.body with explicit size limit)
9. validation          (route-level Standard Schema v1, after body parsing)
10. static             (fallback, near the end)
11. openapi            (near the end, reads route metadata)
12. Routes             (the actual handlers)
13. notFoundHandler    (last, 404 for unmatched routes)
```
