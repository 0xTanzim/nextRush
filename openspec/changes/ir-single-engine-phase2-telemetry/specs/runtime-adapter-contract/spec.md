## ADDED Requirements

### Requirement: Web runners and universal fetch finalize telemetry with exact response status and ingress timing

Web adapter runners SHALL accept a structural optional `finalizeTelemetry` hook without importing `@nextrush/core`, SHALL finalize telemetry synchronously before the `Response` resolves using the actual `Response.status` across timeouts (`504`), `options.onError` (`418`), and errors, SHALL stamp ingress time on `app.fetch`, and SHALL keep telemetry-enabled Bun apps on the compiled Web runner fallback.

#### Scenario: Web runner timeout `504` and `options.onError` custom `418` record exact `Response.status` even when `ctx.status` remains `200`
- **GIVEN** a telemetry-observed application served via `createWebRunner` / `app.fetch` with `timeout: 30` and `options.fetch.onError` returning `new Response('custom', { status: 418 })`
- **WHEN** one route hangs past `30ms` (leaving `ctx.status === 200` while `onTimeoutUnanswered` builds a `504` `Response`), a second route throws without `_errorHandler` (hitting `options.onError` returning `418`), and a third route throws synchronously before promise creation
- **THEN** telemetry invokes `onRequestEnd` exactly once per request with statuses `504`, `418`, and `418`/`500` respectively, synchronously before each returned `Response` resolves (`waitUntil`-safe on Cloudflare Workers), and late completion of the timed-out route is a clean no-op

#### Scenario: Universal `app.fetch` stamps ingress time and Bun telemetry stays on the compiled Web runner fallback
- **GIVEN** a telemetry-observed application dispatched via `app.fetch` and via `@nextrush/adapter-bun`
- **WHEN** requests execute through both entrypoints
- **THEN** `app.fetch` stamps ingress timing prior to dispatch matching Node/Bun/Deno/Edge adapters, and `@nextrush/adapter-bun` keeps native route lowering disabled (`buildBunNativeRoutes` returns `undefined`) while serving telemetry requests through `CompiledDispatchPlan` on the Web runner fallback
