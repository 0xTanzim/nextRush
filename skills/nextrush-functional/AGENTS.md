# NextRush Functional: Standing Orders

Standing orders for the pure **nextrush-functional** skill. Full guide: [SKILL.md](SKILL.md).
Hub: [nextrush.dev/skills/nextrush](https://nextrush.dev/skills/nextrush) ([SKILL.md](https://nextrush.dev/.well-known/agent-skills/nextrush/SKILL.md)) | Feed: [nextrush.dev/llms-functional.txt](https://nextrush.dev/llms-functional.txt)

## Scope

Use the Functional API exclusively (`createApp`, `createRouter`, `app.route`, middleware functions, and Web-standard handlers). Do not introduce class-container routing patterns in this track.

## Folder Layout

- `src/index.ts`: runtime adapter bootstrap (`serve`, `export default app`, or serverless handler)
- `src/app.ts`: `createApp()`, global middleware, `errorHandler()`, `app.route()`
- `src/routes/`: `createRouter()` modules with thin HTTP handlers
- `src/services/`: pure business logic
- `src/repositories/`: persistence and external I/O adapters
- `src/schemas/`: `@nextrush/validation` Zod or Standard Schema definitions

## Standing Rules

1. **Outermost error handler:** register `app.use(errorHandler())` before security, `bodyParser()`, and all routes.
2. **Auth-matched security (never bare `security()`):**
   - Stateless Bearer/JWT JSON APIs: use `helmet()` (`@nextrush/helmet`) + `cors()` (`@nextrush/cors`) + `rateLimit()` (`@nextrush/rate-limit`).
   - Cookie-authenticated web apps: pass `csrf: { secret, getSessionIdentifier | sessionBinding: 'none', allowedOrigins }` to `security()` (`@nextrush/security`).
3. **Bounded body parsing:** register `bodyParser()` before reading `ctx.body`, or call bounded `await ctx.readBody()`. Never call unbounded `request.arrayBuffer()`.
4. **Headers and responses:** read headers via `ctx.get('name')`, never `ctx.headers.get()`. Send status via `ctx.status = 201; ctx.json(data)` or `ctx.json(data, 201)`. Never invent `ctx.ok()` or `ctx.created()`.
5. **Routing:** mount prefixes via `app.route(['/api', '/v1'], router)` and use typed parameter constraints like `:id<int>`.
6. **Validation:** validate untrusted `body`, `query`, and `params` with `validate()` and read typed output with `validated(ctx)`.
7. **Errors:** NextRush returns `nextrush.error.v1` JSON errors by default. For opt-in RFC 9457 `application/problem+json`, see [error-contracts-rfc9457.md](https://nextrush.dev/.well-known/agent-skills/nextrush/references/error-contracts-rfc9457.md) or [nextrush.dev/docs/errors](https://nextrush.dev/docs/errors). Never return `{ error }` with status `200`.
8. **Streaming:** use `ctx.sse()`, `ctx.ndjson()`, `ctx.stream()`, or `ctx.sendStream()`. Never call `stream.send()`.
9. **Portable shared code:** avoid `node:*`, `process`, `Buffer`, `Deno`, and `Bun` imports in `app.ts`, `routes/`, `services/`, and `schemas/`. Check `ctx.platform` instead of `ctx.runtime`.
10. **Serverless and Next.js:** create `app` and adapter handlers at module scope. Use App Router `route.ts` with `handle(app)` from `nextrush/nextjs` only.
11. **Tests:** test both happy paths and failure statuses (`400`/`404`) through `toFetchHandler(app)` from `'nextrush/fetch'` (`await fetchHandler(new Request(...))`). Note: `app.fetch` was removed in v5.

## Defaults and Optional Terminal Checks

- Scaffold: `bun create nextrush my-api` | Default server: `@nextrush/adapter-bun` (`serve(app, { port })`) or `export default app`
- Optional (when you have a terminal): `bunx nextrush routes`, `bunx nextrush inspect --json`, `bunx nextrush doctor --json`, `bunx nextrush request /health --trace`
