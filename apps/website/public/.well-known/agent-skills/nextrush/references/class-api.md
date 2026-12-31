# NextRush Class-Based API Reference

Full API surface for `import { ... } from 'nextrush/class'`. The class runtime is a **registrar on top of
`nextrush` core** — it mounts `@Controller` routes onto the same router and resolves them from the DI
container. It also re-exports the `@nextrush/di` surface.

## Decorator Import Map

```typescript
import {
  // Class decorators
  Controller,

  // Module decorator
  Module,

  // Route decorators
  Get, Post, Put, Delete, Patch, Head, Options, All,

  // Parameter decorators
  Body, Param, Query, Header, Ctx, createParamDecorator,

  // Response decorators
  HttpCode, Redirect, SetHeader,

  // Guards / interceptors / middleware / validation / filters
  UseGuard, UseInterceptor, UseMiddleware, Catch, UseFilter, Validate, Validated,

  // Metadata readers
  getControllerMetadata, getCatchErrors, getModuleMetadata, normalizePath,

  // Registration & zero-decorator builder
  registerControllers, registerModule, defineController,

  // Lifecycle hooks (duck-typed — no decorator)
  type OnInit, type OnRequestEnd, type OnShutdown,

  // Errors
  ClassError, ModuleCollisionError, DuplicateRouteError, GuardForbiddenError, ValidationError,

  // DI (re-exported from @nextrush/di)
  CONTAINER, Service, Repository, Config, Injectable, Optional, inject, delay, container, createContainer,
} from 'nextrush/class';
```

Each import's meaning and signature is below. `nextrush/class` is zero-reflection — no `reflect-metadata`
or `emitDecoratorMetadata` is required.

## Controller Decorator

```typescript
@Controller(pathOrOptions?: string | ControllerOptions)

interface ControllerOptions {
  path?: string;              // base path (default: derived from class name, e.g. UserController → /user)
  version?: string;           // mounts every route under /<version> (e.g. 'v1')
  middleware?: MiddlewareRef[]; // runs on every route of this controller
  tags?: string[];            // OpenAPI grouping tags
}
```

`@Controller` both marks the class an HTTP controller **and** makes it DI-resolvable.

## Route Decorators

Each accepts a path, an options object, or both:

```typescript
@Get(pathOrOptions?: string | RouteOptions, options?: RouteOptions)
@Post(...) @Put(...) @Patch(...) @Delete(...) @Head(...) @Options(...) @All(...)

interface RouteOptions {
  path?: string;
  statusCode?: number;      // success status (overridden by @HttpCode when both set)
  description?: string;     // OpenAPI/doc metadata
  deprecated?: boolean;     // OpenAPI/doc metadata
  middleware?: MiddlewareRef[]; // route-level middleware (runs after controller middleware)
}

@HttpCode(status: number)         // fixed success status, method-level
@Redirect(url: string, status?: number) // 302 default
@SetHeader(name: string, value: string) // stackable
```

## Parameter Decorators

All built-in parameter decorators accept an optional **key only** — there is no options/transform second argument. Use `@Validate({ body, query, params, headers })` with `@Validated(...)` or coerce inside your handler.

```typescript
@Body()                       // whole parsed body (requires body-parser)
@Body('name')                 // one body field

@Param()                      // all params: { id: string }
@Param('id')                  // one param (string)

@Query()                      // whole query object
@Query('page')                // one query key

@Header('authorization')      // one header

@Ctx()                        // the full request Context
```

> **Decorator mode matrix:** Class and method decorators (`@Controller`, `@Module`, `@Get`, `@Post`, etc.) work in both **legacy** (`experimentalDecorators: true`) and **Stage 3** TypeScript decorators (including `exactOptionalPropertyTypes: true`). Under Stage 3, the runtime must provide `Symbol.metadata` (native on Bun/Deno and Node with metadata support; otherwise use `defineController()`). Parameter decorators (`@Param`, `@Query`, `@Body`, `@Header`, `@Ctx`, `@Validated`) require **`experimentalDecorators: true`** because TypeScript does not yet support TC39 parameter decorators (`TS1206`); on Stage 3 configs, use `defineController()` instead.

### Custom parameter decorators

```typescript
import { createParamDecorator } from 'nextrush/class';

const CurrentUser = createParamDecorator((_data, ctx) => ctx.state.user);

@Controller('/users')
class UsersController {
  @Get('/me')
  profile(@CurrentUser() user: User) { return user; }
}
```

The factory takes `(data, ctx) => unknown` and returns `(data?: TData) => ParameterDecorator` (requires `experimentalDecorators: true` or `defineController()`).

## Service & DI (from @nextrush/di)

```typescript
@Service()                    // default injectable; singleton unless scoped
@Repository()                 // data-access service (same behavior as @Service)
@Config({ prefix: 'DB' })     // config holder; always singleton

class UserService {
  findAll() { ... }
}

@Controller('/users')
class UsersController {
  static readonly inject = [UserService] as const;
  private readonly users: UserService;

  constructor(users: UserService) {
    this.users = users;
  }
}
```

Use `static readonly inject = [...] as const`, `@inject(token)` / `@Optional()`, or let `@nextrush/dev`
synthesize `static readonly inject` from TypeScript types at build/dev time; `delay(() => B)` breaks circular references.
`CONTAINER` injects the active request/compiled `Container` into factories or constructors cleanly without breaking module-visibility graphs.

### Scopes

| Scope | Instance lifetime |
| ----- | ----------------- |
| `singleton` | One per container, shared. **Default.** |
| `transient` | New instance per resolve. |
| `request` | One per HTTP request (per-request child container). |

```typescript
@Service({ scope: 'transient' })
class RequestLogger {}

@Service({ scope: 'request' })
class RequestContext { user?: User; }
```

**Request scope bubbles.** A class whose declared scope is `'request'` — **or that transitively
depends on one** — resolves fresh per request. A singleton controller depending on a request-scoped
service is auto-promoted to request scope so it never caches one request's instance forever. A
pure-singleton graph keeps the memoized fast path.

## Modules (module-first)

A class app is module-first: a feature is a `@Module`, features are composed into a root `AppModule`,
and one `registerModule` call wires the graph.

### Runtime Config (`@nextrush/config/class` / `nextrush/config`)

`@Config({ prefix })` stores DI metadata only and does not load `.env` files or validate values.
Use `@nextrush/config` (re-exported with class helpers via `nextrush/config`) for validated, frozen,
secret-redacted configuration:

- `createConfigToken<T>(name)`: creates a typed token upfront for async/deferred bootstrap (`ConfigModule.forRootAsync()`).
- Direct injection (`DI_TOKEN` protocol): pass `dbConfig` directly in `static readonly inject = [dbConfig] as const`, `container.resolve(dbConfig)`, and `createTestModule(...).override(dbConfig).useValue(fakeDb)`. Raw symbol escape hatch: `dbConfig[DI_TOKEN]`.
- `provideConfig(...configs)`: returns deduplicated `{ provide, useValue }` provider entries (throws on colliding distinct objects sharing a token).
- `ConfigModule.forRoot(configs, { global? })`: defaults to `global: true`. Each call mints a unique scoped subclass so `{ global: false }` strictly enforces `ModuleVisibilityError` encapsulation.
- `await ConfigModule.forRootAsync(factory, { global? })`: resolves async `loadConfig()` configs cleanly for deferred bootstrap.

See `references/config-logging-ops.md` for all validation modes, remote secrets, and error codes.

```typescript
import { Module, registerModule } from 'nextrush/class';

@Module({
  imports: [BillingModule],                  // other @Module classes to compose
  controllers: [UsersController],            // @Controller classes owned here
  providers: [UsersService, { provide: 'CONFIG', useValue: cfg }],
  exports: [UsersService],                   // intended visibility (recorded, NOT yet enforced)
})
class UsersModule {}

@Module({ imports: [UsersModule, BillingModule] })
class AppModule {}

const app = createApp();
registerModule(app, AppModule, { prefix: '/api' });
```

**Option types:** `imports`/`controllers`/`exports` are arrays of module/controller/provider tokens; `providers` is
`ModuleProvider[]` — a bare class, or `{ provide, useValue | useFactory | useClass, inject?, scope? }`.
Factory dependencies are spread into `useFactory(...deps)`. Class/factory providers default to `singleton`.

**`registerModule(app, RootModule, options?)`** compiles the `@Module` graph synchronously, enforces
module encapsulation visibility (`ModuleVisibilityError` on missing imports/exports, `ModuleCollisionError` on duplicate sibling module names), and mounts compiled routes into `app.router`.

## Controller Registration

`registerControllers(app, controllers, options?)` compiles explicit controller classes and mounts them synchronously.

```typescript
registerControllers(app, [UsersController], {
  prefix: '/api',
  middleware: [myMiddleware],
  container: customContainer,
});
```

| Option | Type | Default | Meaning |
| ------ | ---- | ------- | ------- |
| `prefix` | `string` | `''` | Route prefix |
| `middleware` | `Middleware[]` | `[]` | Global middleware for all routes |
| `container` | `Container` | isolated new container | DI container |
| `shortCircuitErrors` | `boolean` | `false` | Fast error short-circuit when true |

Zero-decorator alternative: `defineController(UsersController, { path: '/users', routes: [...] })`.

## Guards

```typescript
import { UseGuard } from 'nextrush/class';
import type { GuardFn, CanActivate, GuardContext } from 'nextrush/class';

// Function guard
const AuthGuard: GuardFn = (ctx) => ctx.get('authorization') !== undefined;

// Class guard (DI-resolved, per request)
@Service()
class AdminGuard implements CanActivate {
  constructor(private auth: AuthService) {}
  async canActivate(ctx: GuardContext): Promise<boolean> {
    const user = await this.auth.verify(ctx.get('authorization'));
    ctx.state.user = user;
    return Boolean(user);
  }
}

@Controller('/admin')
@UseGuard(AuthGuard, AdminGuard)   // class-level
class AdminController {
  @Get()
  @UseGuard(RoleGuard('admin'))    // method-level
  dashboard() { ... }
}
```

- `GuardFn` returns `true` (allow) / `false` (deny → `GuardRejectionError` / 403); **throw** a typed
error for a non-403 status (e.g. `UnauthorizedError` → 401).
- **Order:** class guards run before method guards; within one `@UseGuard(A, B)`, left-to-right;
stacked decorators apply bottom-to-top; the chain short-circuits at the first failure.
- `GuardContext` is read-only request snapshot + live mutable `ctx.state` for passing a verified user.

## Interceptors

```typescript
import { UseInterceptor } from 'nextrush/class';
import type { Interceptor, Context } from 'nextrush/class';

@Service()
class WrapInterceptor implements Interceptor {
  async intercept(ctx: Context, next: () => Promise<unknown>): Promise<unknown> {
    const result = await next();          // resolves to the handler's return value
    return { data: result, at: Date.now() };// transform what proceeds to response handling
  }
}

@Controller('/orders')
class OrdersController {
  @UseInterceptor(WrapInterceptor)
  @Get()
  list() { return loadOrders(); }
}
```

Class-level interceptors are outer; method-level are inner (closest to the handler). `next()` resolves
to the handler's return; whatever `intercept` returns flows into response handling. Opt-in — routes
without `@UseInterceptor` behave as before.

## Exception Filters

```typescript
import { Catch, UseFilter } from 'nextrush/class';
import type { ExceptionFilter, Context } from 'nextrush/class';
import { NotFoundError } from 'nextrush';

@Service()
@Catch(NotFoundError)
class NotFoundFilter implements ExceptionFilter {
  catch(error: unknown, ctx: Context): void {
    ctx.status = 404;
    ctx.json({ error: 'Resource not found' });
  }
}

@Controller('/users')
@UseFilter(NotFoundFilter)
class UsersController {
  @Get('/:id')
  findOne(@Param('id') id: string) {
    throw new NotFoundError('User not found');
  }
}
```

- `@Catch(...)` matches with `instanceof` (base type catches subclasses); `@Catch()` / no `@Catch` = catch-all.
- For object-literal `ExceptionFilter`s (v5 / `#151`), declare `catches: [MyError]` on the literal to scope it instead of relying on `@Catch(...)`: `{ catches: [NotFoundError], catch(err, ctx) { ... } }`.
catch-all.
- Method-level filters take precedence over class-level; first matching filter wins; no match → the
error rethrows to the global error middleware.
- A filter wraps the whole route handler (guards, params, handler, interceptors), not the middleware
pipeline.

## Lifecycle & Error Semantics

```typescript
import type { OnInit, OnShutdown, OnRequestEnd } from 'nextrush/class';

@Service()
class DatabaseService implements OnInit, OnShutdown {
  async onInit() { await this.pool.connect(); }      // topological order via compiled.init()
  async onShutdown() { await this.pool.end(); }      // reverse-topological order via compiled.dispose()
}
```

- **No decorator** — implement plain `onInit()`, `onShutdown()`, or per-request `onRequestEnd()` (`OnRequestEnd`).
- Return `undefined` from an `@Catch()` filter without setting `ctx.responded` to let the error fall through to the global error handler.

## Request-Scope Pipeline Order (per matched route)

```text
Controller-level middleware → guard(s) → resolve controller → inject params → interceptor(s) → handler → interceptor post-processing → exception filter(s) → response
```

The whole route pipeline runs inside the same middleware onion and the same error boundary as the
functional API. Guards gate before the method, interceptors wrap it, filters map a thrown error.

## Errors

Throw typed `HttpError` subclasses from `nextrush` (`NotFoundError`, `UnauthorizedError`, …) or the
class-specific errors above (`NotAModuleError`, `NotAControllerError`, `GuardRejectionError`, …).
They serialize consistently and land in the same error boundary — see `references/errors.md`.
