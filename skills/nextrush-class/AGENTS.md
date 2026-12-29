# NextRush Class-Based: Standing Orders

Standing orders for the pure **nextrush-class** skill. Full guide: [SKILL.md](SKILL.md).
Hub: [nextrush.dev/skills/nextrush](https://nextrush.dev/skills/nextrush) ([SKILL.md](https://nextrush.dev/.well-known/agent-skills/nextrush/SKILL.md)) | Feed: [nextrush.dev/llms-class.txt](https://nextrush.dev/llms-class.txt)

## Scope

Use the Class-Based API (`nextrush/class`) exclusively: `@Module`, `@Controller`, `@Service`, `@Repository`, `@Config`, decorators, and explicit DI. Enable `"experimentalDecorators": true` in `tsconfig.json` and do not install `reflect-metadata`.

## Folder Layout

- `src/index.ts`: runtime adapter bootstrap (`serve`, `export default app`, or serverless handler)
- `src/app.ts`: `createApp()`, global middleware, `errorHandler()`, `registerModule()`
- `src/app.module.ts`: root `@Module`
- `src/modules/<feature>/`: `controller.ts`, `service.ts`, `repository.ts`, `module.ts`, `schemas.ts`

## Standing Rules

1. **Explicit DI only:** declare `static readonly inject = [...] as const` on every class with constructor dependencies. Never rely on `emitDecoratorMetadata` or type-based injection.
2. **Real cycles and optional deps:** use `delay(() => Target)` only for actual circular dependencies, and `@Optional()` for optional tokens. Do not add empty stubs or unused lifecycle hooks.
3. **Singular decorators:** use `@UseGuard`, `@UseInterceptor`, `@UseFilter`, `@UseMiddleware`. Never invent plural variants.
4. **Lifecycle hooks:** use `onInit`, `onShutdown`, `onRequestEnd`. Never invent `onDispose` or `onModuleDestroy`.
5. **Bootstrap:** register modules via `registerModule` or `registerModuleAsync`, or standalone controllers via `registerControllers`.
6. **Outermost error handler:** register `app.use(errorHandler())` before security, `bodyParser()`, and `registerModule()`.
7. **Auth-matched security (never bare `security()`):**
   - Stateless Bearer/JWT JSON APIs: use `helmet()` (`@nextrush/helmet`) + `cors()` (`@nextrush/cors`) + `rateLimit()` (`@nextrush/rate-limit`).
   - Cookie-authenticated web apps: pass `csrf: { secret, getSessionIdentifier | sessionBinding: 'none', allowedOrigins }` to `security()` (`@nextrush/security`).
8. **Headers, bodies, and validation:** read headers with `@Header(...)` or `ctx.get('name')` (never `ctx.headers.get()`). Register `bodyParser()` before reading `@Body()` or validating bodies. Validate with `@Validate(...)` and read typed payloads via `@Validated('body')`.
9. **Errors:** NextRush returns `nextrush.error.v1` JSON errors by default. For opt-in RFC 9457 `application/problem+json`, see [error-contracts-rfc9457.md](https://nextrush.dev/.well-known/agent-skills/nextrush/references/error-contracts-rfc9457.md) or [nextrush.dev/docs/errors](https://nextrush.dev/docs/errors). Never return `{ error }` with status `200`.
10. **Portable shared code:** avoid `node:*`, `process`, `Buffer`, `Deno`, and `Bun` imports in shared modules and services. Check `ctx.platform` instead of `ctx.runtime`.
11. **Ambient state and tests:** use `@nextrush/cls` for per-request ambient state across services. Test modules with `createTestModule` (`@nextrush/testing`) and verify HTTP status codes (`201`, `404`) through `toFetchHandler(app)` from `'nextrush/fetch'` (`await fetchHandler(new Request(...))`). Note: `app.fetch` was removed in v5.

## Defaults and Optional Terminal Checks

- Scaffold: `bun create nextrush my-api` | Install class peers: `bun add nextrush @nextrush/class @nextrush/di`
- Optional (when you have a terminal): `bunx nextrush routes`, `bunx nextrush inspect --json`, `bunx nextrush doctor --json`, `bunx nextrush request /api/users/1 --trace`
