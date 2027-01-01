# Auth and Security Recipes

For **application authentication, multi-tenant authority resolution, RBAC/ABAC authorization, Better Auth, JWKS/OIDC verification, and HMAC webhooks**, use **`@nextrush/auth`** and load the dedicated [nextrush-auth](../../nextrush-auth/SKILL.md) skill (`https://nextrush.dev/docs/auth`). For **pre-auth multi-tenant resolution** (subdomains, custom domains, headers, path params, hierarchical `narrow()`, fenced L1/L2 caching, signed propagation, resource pools, and `tenantKey()`), use **`@nextrush/tenancy`** (or `nextrush/tenancy`) and load the dedicated [nextrush-tenancy](../../nextrush-tenancy/SKILL.md) skill (`https://nextrush.dev/docs/tenancy`). `@nextrush/auth` does not replace your identity provider (Better Auth, Auth0, Clerk, Keycloak); it enforces verification, live tenant membership replacement, policies, timeouts, and auditing at your NextRush API boundary.

Install only the security packages your app needs:

```bash
bun add @nextrush/auth @nextrush/tenancy
bun add @nextrush/helmet @nextrush/cors @nextrush/rate-limit
# Add these when your app uses cookie-based sessions:
bun add @nextrush/cookies @nextrush/csrf
# Or install the all-in-one cookie-session preset:
bun add @nextrush/security
```

## Stateless JSON API baseline (Bearer / JWT)

For APIs authenticated with `Authorization: Bearer <token>`, compose `helmet()` (or `apiHelmet()`), `cors()`, and `rateLimit()` directly. Do not use `security()` for stateless bearer APIs because `security()` requires CSRF configuration that only applies to cookie sessions.

```typescript
import { createApp, errorHandler, notFoundHandler } from 'nextrush';
import { apiHelmet } from '@nextrush/helmet';
import { cors } from '@nextrush/cors';
import { rateLimit } from '@nextrush/rate-limit';

export function buildApp(config: { allowedOrigins: string[]; isProduction: boolean }) {
  const app = createApp();

  app.use(errorHandler({ isProduction: config.isProduction, includeStack: false }));
  app.use(apiHelmet());
  app.use(
    cors({
      origin: config.allowedOrigins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: false,
      maxAge: 86_400,
    }),
  );
  app.use(rateLimit({ window: '1m', max: 100, app }));

  app.use(notFoundHandler());
  return app;
}
```

Passing `app` to `rateLimit()` registers its in-memory store cleanup timer with `app.onClose()`, so graceful shutdown stops the timer cleanly.

Never combine `origin: '*'` with `credentials: true`. Always list exact origins in production.

## Stateless Bearer auth middleware (Functional)

Verify the token using a Web Crypto-compatible verifier (such as `jose`) so `src/app.ts` stays portable across Bun, Node, Deno, and Edge runtimes. Mount auth before `bodyParser()` on protected routes so unauthenticated requests fail before buffering request bodies.

```typescript
import { ForbiddenError, UnauthorizedError, type Middleware } from 'nextrush';

export interface AuthUser {
  readonly id: string;
  readonly roles: readonly string[];
}

export type VerifyAccessToken = (token: string) => Promise<AuthUser | null>;

export function requireAuth(verifyToken: VerifyAccessToken): Middleware {
  return async (ctx, next) => {
    const header = ctx.get('authorization');
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing bearer token', { code: 'AUTH_MISSING_TOKEN' });
    }

    const token = header.slice('Bearer '.length).trim();
    if (token.length === 0) {
      throw new UnauthorizedError('Missing bearer token', { code: 'AUTH_MISSING_TOKEN' });
    }

    const user = await verifyToken(token);
    if (user === null) {
      throw new UnauthorizedError('Invalid or expired token', { code: 'AUTH_INVALID_TOKEN' });
    }

    ctx.state.user = user;
    await next();
  };
}

export function requireRole(role: string): Middleware {
  return async (ctx, next) => {
    const user = ctx.state.user as AuthUser | undefined;
    if (!user) {
      throw new UnauthorizedError('Authentication required', { code: 'AUTH_REQUIRED' });
    }
    if (!user.roles.includes(role)) {
      throw new ForbiddenError('Insufficient permissions', { code: 'AUTH_FORBIDDEN' });
    }
    await next();
  };
}
```

Attach the middleware to a protected router or route:

```typescript
import { bodyParser } from '@nextrush/body-parser';
import { createRouter } from 'nextrush';

const projectsRouter = createRouter();
projectsRouter.use(requireAuth(verifyAccessToken));
projectsRouter.use(bodyParser({ limit: '256kb' }));

projectsRouter.delete('/:id', requireRole('admin'), async (ctx) => {
  ctx.status = 204;
  ctx.send(null);
});
```

## Guard-based auth (Class track)

Use `@UseGuard` with a `CanActivate` class to protect controllers or individual methods. Throw `UnauthorizedError` for missing or invalid credentials (401) and return `false` or throw `ForbiddenError` for missing permissions (403).

```typescript
import { ForbiddenError, UnauthorizedError } from 'nextrush';
import {
  Controller,
  Delete,
  Param,
  Service,
  UseGuard,
  type CanActivate,
  type GuardContext,
} from 'nextrush/class';

@Service()
export class JwtAuthGuard implements CanActivate {
  async canActivate(ctx: GuardContext): Promise<boolean> {
    const header = ctx.get('authorization');
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing bearer token', { code: 'AUTH_MISSING_TOKEN' });
    }

    const token = header.slice('Bearer '.length).trim();
    const user = await verifyAccessToken(token);
    if (user === null) {
      throw new UnauthorizedError('Invalid or expired token', { code: 'AUTH_INVALID_TOKEN' });
    }

    ctx.state.user = user;
    return true;
  }
}

@Service()
export class AdminGuard implements CanActivate {
  canActivate(ctx: GuardContext): boolean {
    const user = ctx.state.user as AuthUser | undefined;
    if (!user?.roles.includes('admin')) {
      throw new ForbiddenError('Admin role required', { code: 'AUTH_FORBIDDEN' });
    }
    return true;
  }
}

@Controller('/projects')
@UseGuard(JwtAuthGuard)
export class ProjectsController {
  @Delete('/:id')
  @UseGuard(AdminGuard)
  remove(@Param('id') id: string) {
    return { deleted: id };
  }
}
```

## Pre-auth multi-tenancy (`@nextrush/tenancy`)

Use the dedicated [nextrush-tenancy](../../nextrush-tenancy/SKILL.md) skill (`https://nextrush.dev/docs/tenancy`) for the current `defineTenancy()`, `narrow()`, fenced L1/L2 cache invalidation, `defineClassTenancy()`, `@nextrush/tenancy/propagation`, and `createTenantResourcePool()` recipes. This file no longer duplicates the tenancy recipe to prevent stale drift.

## Cookie-session apps (`@nextrush/security`)

`security()` composes `helmet()`, `cookies()`, `rateLimit()`, and `csrf()` in that fixed order. Because CSRF has no safe zero-config default, `csrf` is mandatory and fails at startup if misconfigured:

- `csrf.secret`: cryptographically random string (at least 32 characters) or a `() => string` loader for key rotation.
- `csrf.getSessionIdentifier`: binds tokens to the authenticated session (recommended). To opt out explicitly, pass `sessionBinding: 'none'`.
- `csrf.allowedOrigins`: required when `originCheck` stays enabled (the default `true`).

```typescript
import { createApp, errorHandler } from 'nextrush';
import { cors } from '@nextrush/cors';
import { security } from '@nextrush/security';
import type { CsrfContext } from '@nextrush/csrf';

export function buildBrowserApp(config: {
  csrfSecret: string;
  allowedOrigins: string[];
  isProduction: boolean;
}) {
  const app = createApp();

  app.use(errorHandler({ isProduction: config.isProduction, includeStack: false }));
  app.use(
    cors({
      origin: config.allowedOrigins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
      credentials: true,
      maxAge: 86_400,
    }),
  );

  // Load or authenticate ctx.state.sessionId before security() if you bind tokens to sessions.
  app.use(
    security({
      csrf: {
        secret: config.csrfSecret,
        getSessionIdentifier: (ctx) => ctx.state.sessionId as string | undefined,
        allowedOrigins: config.allowedOrigins,
        excludePaths: ['/api/webhooks/*'],
      },
      helmet: {
        hsts: { maxAge: 31_536_000, includeSubDomains: true },
      },
      rateLimit: { window: '1m', max: 100, app },
      cookies: {},
    }),
  );

  app.get('/csrf-token', async (ctx) => {
    const csrfCtx = ctx.state.csrf as CsrfContext;
    const token = await csrfCtx.generateToken();
    ctx.json({ token });
  });

  return app;
}
```

Use `sessionBinding: 'none'` only when you intentionally run unbound double-submit CSRF tokens without a session identifier (for example, pre-login forms):

```typescript
app.use(
  security({
    csrf: {
      secret: config.csrfSecret,
      sessionBinding: 'none',
      allowedOrigins: config.allowedOrigins,
    },
    rateLimit: { window: '1m', max: 60, app },
  }),
);
```

## Security checklist

- Set `errorHandler({ isProduction: true, includeStack: false })` in production so 5xx responses fail closed.
- Use `rateLimit({ window: '1m', max: 100, app })` (option name is `window`, not `windowMs`).
- Mount auth and rate limiting before `bodyParser({ limit })` on state-changing routes.
- Never put CSRF tokens in query strings. The default extractor reads `x-csrf-token`, `x-xsrf-token`, and the `_csrf` body field.
- For webhook routes excluded via `excludePaths`, verify the provider HMAC signature against the raw request body.
- Check `cors()` origin allowlists against exact `https://` origins whenever `credentials: true`.
