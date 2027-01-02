---
name: nextrush-class
description: >
  Pure Class-Based track skill for NextRush. Build modular TypeScript APIs with nextrush/class decorators and
  zero-reflect-metadata DI: @Module, @Controller, @Get/@Post/@Put/@Patch/@Delete, @Param, @Query, @Body, @Header, @Ctx,
  @HttpCode, @SetHeader, @Service, @Repository, @Config, static readonly inject, singular @UseGuard/@UseInterceptor/
  @UseFilter/@UseMiddleware, @Validate/@Validated, registerModule, and createTestModule (@nextrush/testing).
license: MIT
compatibility: Bun 1.1+ (recommended), Node.js 24+, Deno, Cloudflare Workers, Vercel/Netlify Edge, AWS Lambda, Next.js App Router. TypeScript 5+.
metadata:
  framework: nextrush
  author: "0xTanzim"
  track: class
---

# NextRush Class-Based

Pure Class-Based modules, controllers, and explicit dependency injection with zero `reflect-metadata`.
Hub: [nextrush.dev/skills/nextrush](https://nextrush.dev/skills/nextrush) ([SKILL.md](https://nextrush.dev/.well-known/agent-skills/nextrush/SKILL.md)) | LLM feed: [nextrush.dev/llms-class.txt](https://nextrush.dev/llms-class.txt)

## Install and `tsconfig.json`

```bash
bun add nextrush @nextrush/class @nextrush/di @nextrush/config @nextrush/adapter-bun @nextrush/body-parser @nextrush/helmet @nextrush/cors @nextrush/rate-limit zod
bun add -D @nextrush/testing vitest
```

```json
{ "compilerOptions": { "target": "ES2025", "module": "NodeNext", "moduleResolution": "NodeNext", "strict": true, "experimentalDecorators": true } }
```

## Modular Folder Structure

```text
src/
├── index.ts | app.ts | app.module.ts
└── modules/<feature>/  # controller.ts, service.ts, repository.ts, module.ts, schemas.ts
```

## Complete Example (`src/app.ts`)

```typescript
import { Controller, Get, HttpCode, Module, Param, Post, Repository, Service, SetHeader, Validate, Validated, registerModule } from 'nextrush/class';
import { createApp, errorHandler, NotFoundError } from 'nextrush';
import { bodyParser } from '@nextrush/body-parser';
import { cors } from '@nextrush/cors';
import { helmet } from '@nextrush/helmet';
import { rateLimit } from '@nextrush/rate-limit';
import { z } from 'zod';

const createUserSchema = z.object({ name: z.string().min(1) });
type CreateUser = z.infer<typeof createUserSchema>;
type User = CreateUser & { id: number };

@Repository()
export class UserRepository {
  private readonly users = new Map<number, User>([[1, { id: 1, name: 'Ada' }]]);
  private nextId = 2;
  findById(id: number): User | undefined { return this.users.get(id); }
  create(input: CreateUser): User {
    const user: User = { id: this.nextId++, name: input.name };
    this.users.set(user.id, user);
    return user;
  }
}
@Service()
export class UserService {
  static readonly inject = [UserRepository] as const;
  constructor(private readonly repo: UserRepository) {}
  getUser(id: number): User | undefined { return this.repo.findById(id); }
  createUser(input: CreateUser): User { return this.repo.create(input); }
}
@Controller('/users')
export class UserController {
  static readonly inject = [UserService] as const;
  constructor(private readonly users: UserService) {}
  @Get('/:id<int>')
  findOne(@Param('id') id: string): User {
    const user = this.users.getUser(Number(id));
    if (!user) throw new NotFoundError('User not found');
    return user;
  }
  @Post() @HttpCode(201) @SetHeader('X-Resource', 'user') @Validate({ body: createUserSchema })
  create(@Validated('body') body: CreateUser): User { return this.users.createUser(body); }
}
@Module({ controllers: [UserController], providers: [UserService, UserRepository] })
export class UsersModule {}
@Module({ imports: [UsersModule] })
export class AppModule {}

export const app = createApp();
app.use(errorHandler());
app.use(helmet());
app.use(cors({ origin: ['https://app.example.com'] }));
app.use(rateLimit());
app.use(bodyParser());
registerModule(app, AppModule, { prefix: '/api' });
```

For **cookie-authenticated web apps**, replace `helmet()` + `rateLimit()` with `security({ csrf: { secret: csrfSecret, getSessionIdentifier: (ctx) => (typeof ctx.state.sessionId === 'string' ? ctx.state.sessionId : undefined), allowedOrigins: ['https://app.example.com'] } })` (`secret` min 32 chars, or `sessionBinding: 'none'`). Never call bare `security()`. For **decoupled auth (`@nextrush/auth/class`, `createClassAuthGuard`, `@CurrentAuth`, `@CurrentScope`, `@Public`, `@AuthPolicy`)**, load [nextrush-auth](../nextrush-auth/SKILL.md). Optional class tools: `delay(() => Target)` for real cycles, `@Optional()`, `@Config`, singular `@UseGuard`/`@UseInterceptor`/`@UseFilter`/`@UseMiddleware`, lifecycle hooks `onInit`/`onShutdown`/`onRequestEnd`, and `@nextrush/cls`.

## DI-Injected Async Guards (`CanActivate`)

For guards that need injected repositories or services (not just static `createClassAuthGuard()` / `GuardFn` closures), implement `CanActivate` with `static readonly inject` and pass the **class** to `@UseGuard(PlatformAdminGuard)`. `@nextrush/class` resolves it from the compiled DI container (singleton or request-scoped) and enforces module visibility:

```typescript
import { Controller, Get, GuardEffects, Service, UseGuard, type CanActivate, type GuardContext } from 'nextrush/class';
import { ForbiddenError } from 'nextrush';

@Service()
@GuardEffects('authz')
export class PlatformAdminGuard implements CanActivate {
  static readonly inject = [PlatformRepository] as const;
  constructor(private readonly repo: PlatformRepository) {}

  async canActivate(ctx: GuardContext): Promise<boolean> {
    const auth = ctx.state.auth as { readonly userId?: string } | undefined;
    if (!auth?.userId || !(await this.repo.isActiveAdmin(auth.userId))) {
      throw new ForbiddenError('Platform Super Admin access required.');
    }
    return true;
  }
}

@Controller('/platform')
@UseGuard(PlatformAdminGuard)
export class PlatformController {
  @Get('/overview')
  overview() { return { ok: true }; }
}
```

## Runtime Config & DI (`@nextrush/config/class` / `nextrush/config`)

`@Config({ prefix })` is a metadata-only singleton marker. For actual `.env`/file/remote-secret loading, validation, and secret redaction, use `@nextrush/config` (zero validator lock-in: `env.*`, Standard Schema v1, or custom TS function):

```typescript
import { Module, Service } from 'nextrush/class';
import { ConfigModule, defineConfig, env } from 'nextrush/config';

export const dbConfig = defineConfig(
  { URL: env.url({ secret: true }), POOL_SIZE: env.int({ default: 10, min: 1 }) },
  { prefix: 'DATABASE_' },
);

@Service()
export class UserRepo {
  static readonly inject = [dbConfig] as const;
  constructor(private readonly db: typeof dbConfig) {}
}

@Module({
  imports: [ConfigModule.forRoot([dbConfig], { global: false })], // strictly module-scoped
  providers: [UserRepo],
})
export class UsersModule {}
```

- For async bootstrap without top-level `await`, declare `export const DB_CONFIG = createConfigToken<DbConfig>('DB_CONFIG')`, pass `{ token: DB_CONFIG }` to `loadConfig(...)`, and use `await ConfigModule.forRootAsync(...)`.
- In tests, use `createTestConfig(schema, overrides)` from `@nextrush/config/testing` with `createTestModule(...).override(dbConfig).useValue(fakeDb)`.
- For **high-scale SaaS apps (100–2,000+ routes)**:
  - Mount global auth once via `registerModule(app, AppModule, { prefix: '/api', guards: [SessionGuard], validation: { errorStatus: 422 }, lazySingletons: true })` — `@Public()` routes automatically elide `skipOnPublic` global auth guards at compile time (0 ns overhead).
  - Use single-decorator validated params: `@Body(createUserSchema) body: CreateUser`, `@Query(querySchema) query: QueryDto`, `@Param(paramsSchema) params: ParamsDto` (compiles to the same validator + OpenAPI metadata as `@Validate` + `@Validated`).
  - Group domain modules cleanly with hierarchical `@Module({ prefix: '/v1/operations', imports: [...] })` and `@Module({ global: true, providers: [...] })`.
  - Eliminate feature-module provider boilerplate with self-providing default factory tokens: `export const FINANCE_DEPS = createToken<FinanceDeps>('finance:deps', { useFactory: defaultFinanceDeps, lazy: true })` (still overridable via `createTestModule(...).override(FINANCE_DEPS)`).
- For lazy DB clients or build-time-safe composition without a live `DATABASE_URL`, set `lazy: true` on the singleton provider (`{ provide: DB_CLIENT, useFactory: () => getDb(), lazy: true }`, `@Service({ lazy: true })`, or global `registerModule(app, AppModule, { lazySingletons: true })`). Lazy instantiation propagates automatically to dependent singletons until first resolution while keeping eager singletons zero-overhead.
- Full recipe & error codes: [config-logging-ops.md](../nextrush/references/config-logging-ops.md).

## Runtime Entrypoints

| Target | Entrypoint (`src/index.ts` or `route.ts`) |
|---|---|
| **Bun** (default) | `import { serve } from '@nextrush/adapter-bun'; await serve(app, { port: 8080 });` |
| **Node >= 24** | `import { serve } from 'nextrush/serve'; await serve(app, { port: 8080 });` |
| **Universal Fetch** | `export default app;` (or `import { toFetchHandler } from 'nextrush/fetch'; export default toFetchHandler(app);`) |
| **Edge** (Cloudflare, Vercel, Netlify) | `import { createCloudflareHandler } from '@nextrush/adapter-edge'; export default createCloudflareHandler(app);` |
| **AWS Lambda** | `import { createLambdaHandler } from '@nextrush/adapter-serverless'; export const handler = createLambdaHandler(app);` |
| **Deno** | `import { serve } from '@nextrush/adapter-deno'; await serve(app, { port: 8080 });` (or `import { toFetchHandler } from 'nextrush/fetch'; Deno.serve(toFetchHandler(app));`) |
| **Next.js App Router** | `import { handle } from 'nextrush/nextjs'; export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(() => createApp());` *(factory form defers boot past `next build` route collection)* |

## Errors

NextRush returns structured `nextrush.error.v1` JSON errors by default via `errorHandler()`. If an external client requires RFC 9457 `application/problem+json`, see [error-contracts-rfc9457.md](https://nextrush.dev/.well-known/agent-skills/nextrush/references/error-contracts-rfc9457.md) or [nextrush.dev/docs/errors](https://nextrush.dev/docs/errors).

## Tests (`src/users.test.ts`)

```typescript
import { createTestModule } from '@nextrush/testing';
import { describe, expect, it } from 'vitest';
import { app, UserController, UserRepository, UserService } from './app.js';

describe('users module', () => {
  it('creates a user via createTestModule', async () => {
    const ref = await createTestModule({ controllers: [UserController], providers: [UserService, UserRepository], bodyParser: true }).compile();
    const res = await ref.request('POST', '/users', { name: 'Grace' });
    expect(res.status).toBe(201); expect(res.body).toMatchObject({ name: 'Grace' });
    await ref.close();
  });
  it('returns 201 and 404 through toFetchHandler(app)', async () => {
    const fetchHandler = toFetchHandler(app);
    const created = await fetchHandler(new Request('http://localhost/api/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Linus' }) }));
    expect(created.status).toBe(201);
    const missing = await fetchHandler(new Request('http://localhost/api/users/999'));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ schema: 'nextrush.error.v1', status: 404 });
  });
});
```

## Multi-Tenancy (`@nextrush/tenancy/class`)

```typescript
import { Controller, Get, Module, UseGuard } from 'nextrush/class';
import { okTenant, subdomain, tenantNotFound, type InferTenant } from '@nextrush/tenancy';
import { defineClassTenancy } from '@nextrush/tenancy/class';

export const erp = defineClassTenancy('erp')
  .from(subdomain({ rootDomain: 'example.com' }))
  .scopes('company', 'branch')
  .inject(DbService)
  .resolve((db) => ({ value, signal }) => db.findTenant(value, { signal }))
  .resolveScope((db) => ({ tenant, kind, value }) => db.resolveScope(tenant, kind, value))
  .build();

type ErpTenant = InferTenant<typeof erp>;

@Module({ imports: [DatabaseModule, erp.module({ imports: [DatabaseModule] })] })
export class AppModule {}

@Controller('/companies/:companyId')
@UseGuard(erp.Guard)
@erp.Narrow('company', 'companyId')
export class TenantController {
  @Get('/branches/:branchId')
  @erp.Narrow('branch', 'branchId')
  show(@erp.CurrentTenant() tenant: ErpTenant) {
    return { tenantId: tenant.tenantId, path: tenant.path };
  }
}
```

- `erp.TENANT` uses request-scoped `ROUTE_CONTEXT` DI (zero `AsyncLocalStorage`). Use `erp.CURRENT` + `app.use(erp.clsMiddleware())` for singleton services needing CLS read-through.
- `@erp.Skip()` and `@erp.Optional()` are independent of `@Public()`. Registering an auth guard ahead of `erp.Guard` fails at compile time with `TENANT_CONFIG_INVALID`.
- Functional `tenancy.middleware()` works directly with `@UseMiddleware(tenancy.middleware())` and `createTenantGuard(tenancy)`.
- Build test fixtures with `createTestTenant()`, `seedTestTenant()`, and `createMemoryTenantStore()` from `@nextrush/tenancy/testing`.

## Optional (when you have a terminal)

`bunx nextrush routes` | `bunx nextrush inspect --json` | `bunx nextrush doctor --json` | `bunx nextrush request /api/users/1 --trace`
