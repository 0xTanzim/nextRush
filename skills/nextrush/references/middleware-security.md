# Middleware and Security Baseline

This guide covers middleware order, the stateless JSON API baseline, the `@nextrush/security` cookie-session preset, bounded body parsing, CORS, and Standard Schema validation. For full auth and CSRF recipes, see `auth-and-security.md`.

## Recommended middleware order

```text
1.  errorHandler()         outermost, catches all downstream errors
2.  requestId()            attaches a validated correlation ID early
3.  logger()               logs request method, path, status, and duration
4.  responseTime()         optional (@nextrush/telemetry), sets X-Response-Time
5.  health()               optional (/livez, /readyz), mount before auth
6.  helmet() / cors()      security headers and explicit origin allowlist
7.  rateLimit() / auth     gate requests before reading request bodies
8.  compression()          response compression when needed
9.  bodyParser({ limit })  bounded body parsing
10. routes + validate()    route-level Standard Schema validation
11. static / openapi       fallback assets and API docs
12. notFoundHandler()      last, returns 404 for unmatched routes
```

Put rate limiting and auth checks before `bodyParser()` so unauthenticated or excessive traffic fails before buffering request bodies. Use `responseTime()` or `serverTiming()` from `@nextrush/telemetry` for timing headers (there is no `timer` middleware).

## Stateless JSON API baseline (recommended default)

For APIs that authenticate with `Authorization: Bearer <token>` or API keys, compose `apiHelmet()` (or `helmet()`), `cors()`, and `rateLimit()` directly:

```typescript
import { createApp, errorHandler } from 'nextrush';
import { apiHelmet } from '@nextrush/helmet';
import { cors } from '@nextrush/cors';
import { rateLimit } from '@nextrush/rate-limit';

const app = createApp();

app.use(errorHandler({ isProduction: true, includeStack: false }));
app.use(apiHelmet());
app.use(
  cors({
    origin: ['https://app.example.com'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false,
    maxAge: 86_400,
  }),
);
app.use(rateLimit({ window: '1m', max: 100, app }));
```

Passing `app` lets `rateLimit()` clear its in-memory cleanup timer during `app.close()`.

## Cookie-session apps (`@nextrush/security`)

`@nextrush/security` combines four middleware in a fixed order: `helmet()`, `cookies()`, `rateLimit()`, and `csrf()`.

`csrf` is required in `security(...)` and fails fast at startup unless you pass:

- `secret`: at least 32 random characters (or a `() => string` loader).
- `getSessionIdentifier`: binds the CSRF token to the session (or pass `sessionBinding: 'none'` to opt out explicitly).
- `allowedOrigins`: exact origin allowlist required when `originCheck` stays enabled (default `true`).

```typescript
import { security } from '@nextrush/security';

app.use(
  security({
    csrf: {
      secret: config.csrfSecret,
      getSessionIdentifier: (ctx) => ctx.state.sessionId as string | undefined,
      allowedOrigins: ['https://app.example.com'],
    },
    helmet: { hsts: { maxAge: 31_536_000, includeSubDomains: true } },
    rateLimit: { window: '1m', max: 100, app },
    cookies: {},
  }),
);
```

See `auth-and-security.md` for `/csrf-token` generation and `sessionBinding: 'none'` forms.

## Bounded body parsing (`@nextrush/body-parser`)

Always set explicit size limits. Do not call raw `request.arrayBuffer()` without a bound.

```typescript
import { bodyParser, json, text, urlencoded } from '@nextrush/body-parser';
import { formData } from '@nextrush/form-data';

app.use(bodyParser({ limit: '1mb' }));

// Or mount individual parsers:
app.use(json({ limit: '256kb' }));
app.use(text({ type: 'text/*', limit: '64kb' }));
app.use(urlencoded({ extended: true, limit: '256kb' }));

// Per-route multipart uploads (see uploads-and-openapi.md):
router.post('/upload', formData({ limits: { maxFileSize: '10mb', maxBodySize: '12mb' } }), handler);
```

## CORS (`@nextrush/cors`)

Never combine `origin: '*'` with `credentials: true`. Use an explicit origin allowlist in production.

```typescript
import { cors } from '@nextrush/cors';

app.use(
  cors({
    origin: ['https://app.example.com'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    credentials: true,
    maxAge: 86_400,
  }),
);
```

## Standard Schema validation (`@nextrush/validation`)

`@nextrush/validation` works with Zod, Valibot, and ArkType (any Standard Schema v1 library).

```typescript
import { validate, validated, createValidate } from '@nextrush/validation';
import { z } from 'zod';

const createUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(120),
});

router.post('/users', validate(createUserSchema), (ctx) => {
  ctx.json(validated.body(ctx), 201);
});

// Multi-target validation with a custom default status:
const validate422 = createValidate({ errorStatus: 422 });

router.patch(
  '/users/:id',
  validate422({
    params: z.object({ id: z.string().uuid() }),
    body: z.object({ name: z.string().min(1) }),
  }),
  (ctx) => {
    const { params, body } = validated(ctx);
    ctx.json({ id: params?.id, body });
  },
);
```

For full per-middleware option lists, see `middleware.md`.
