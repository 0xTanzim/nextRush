# NextRush: Standing Orders

Standing orders for building applications with NextRush. Full guide: [SKILL.md](SKILL.md).

## Pick One Track First

Never mix Functional and Class-Based APIs in the same feature. If the repo imports `nextrush/class`, pick **nextrush-class**; otherwise pick **nextrush-functional**.

- **Functional:** [nextrush.dev/skills/nextrush-functional](https://nextrush.dev/skills/nextrush-functional) | [llms-functional.txt](https://nextrush.dev/llms-functional.txt) | `npx skills add 0xTanzim/nextrush --skill nextrush-functional`
- **Class-Based:** [nextrush.dev/skills/nextrush-class](https://nextrush.dev/skills/nextrush-class) | [llms-class.txt](https://nextrush.dev/llms-class.txt) | `npx skills add 0xTanzim/nextrush --skill nextrush-class`

Direct skill definitions: [nextrush-functional](https://nextrush.dev/.well-known/agent-skills/nextrush-functional/SKILL.md) and [nextrush-class](https://nextrush.dev/.well-known/agent-skills/nextrush-class/SKILL.md).

## Standing Rules

1. **Outermost error handling:** register `app.use(errorHandler())` before every other middleware and route.
2. **Auth-matched security (never bare `security()`):**
   - Stateless Bearer/JWT JSON APIs: use `helmet()` (`@nextrush/helmet`) + `cors()` (`@nextrush/cors`) + `rateLimit()` (`@nextrush/rate-limit`).
   - Cookie-authenticated web apps: pass explicit CSRF options to `security()` (`@nextrush/security`): `secret` (min 32 chars), `getSessionIdentifier` (or `sessionBinding: 'none'`), and `allowedOrigins`.
3. **Bounded body parsing:** register `bodyParser()` before reading `ctx.body`, or call bounded `await ctx.readBody()`. Never call unbounded `request.arrayBuffer()`.
4. **Headers and responses:** read headers with `ctx.get('header-name')`, never `ctx.headers.get()`. Send status via `ctx.status = 201; ctx.json(data)` or `ctx.json(data, 201)`. Never invent `ctx.ok()` or `ctx.created()`.
5. **Runtime validation:** validate untrusted `body`, `query`, and `params` with `@nextrush/validation` and a Standard Schema library such as Zod.
6. **Structured errors:** NextRush returns `nextrush.error.v1` JSON errors by default. Link [references/error-contracts-rfc9457.md](references/error-contracts-rfc9457.md) or [nextrush.dev/docs/errors](https://nextrush.dev/docs/errors) when an external client needs RFC 9457 `application/problem+json`. Never return `{ error }` with HTTP `200`.
7. **Zero `reflect-metadata`:** class DI requires `static readonly inject = [...] as const` and `experimentalDecorators: true`. Use singular `@UseGuard`, `@UseInterceptor`, `@UseFilter`, `@UseMiddleware` and lifecycle hooks `onInit`, `onShutdown`, `onRequestEnd`.
8. **Streaming:** use `ctx.sse()`, `ctx.ndjson()`, `ctx.stream()`, or `ctx.sendStream()`. Never call `stream.send()`.
9. **Portable shared logic:** avoid `node:*`, `process`, `Buffer`, `Deno`, and `Bun` imports outside runtime entrypoints. Use `ctx.platform` on edge/serverless hosts instead of `ctx.runtime`.
10. **Serverless and Next.js:** initialize `app` and adapter handlers at module scope. For Next.js, use App Router `route.ts` with `handle(app)` from `nextrush/nextjs` only.
11. **Real-pipeline tests:** verify happy paths and error statuses with `const fetchHandler = toFetchHandler(app)` from `'nextrush/fetch'` (`await fetchHandler(new Request(...))`). Note: `app.fetch` was removed in v5.

## Defaults

- Scaffold new apps with `bun create nextrush my-api`.
- Deploy order: Bun (`@nextrush/adapter-bun`) -> Node >= 24 (`nextrush/serve` / `nextrush/node`) -> Universal Fetch (`nextrush/fetch` `toFetchHandler(app)`) -> Edge (`@nextrush/adapter-edge`) -> Serverless (`@nextrush/adapter-serverless`) -> Deno (`@nextrush/adapter-deno` or `Deno.serve(toFetchHandler(app))`) -> Next.js App Router (`nextrush/nextjs`).

## Optional (when you have a terminal)

```bash
bunx nextrush routes
bunx nextrush inspect --json
bunx nextrush doctor --json
bunx nextrush request /health --trace
```

## Source of Truth

1. Installed package source and `package.json` manifests
2. [nextrush.dev/llms.txt](https://nextrush.dev/llms.txt) and [nextrush.dev/errors.json](https://nextrush.dev/errors.json)
3. [SKILL.md](SKILL.md) and `references/*.md`
