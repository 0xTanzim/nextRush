# Tasks: NextRush v5 Wave 2–4 — `@nextrush/runtime` 3-Subpath Split, Standalone `@nextrush/stream`, Native Multi-Runtime Unlock & Single-Trie Router (`Option 1`)

## 1. Pre-Wave-2 Governance & Disposable Proof Spike (`spike/v5-slimcore-proof`)

- [x] 1.1 Draft and record `ADR-0044` Call 1 amendment (immutable-after-boot default + opt-in `createRestartableApp()`) and `ADR-0048` (`@nextrush/runtime/{core,server,web}` 3-subpath split, `toFetchHandler(app)` / `testRequest(app)`, standalone pure `@nextrush/stream`).
- [x] 1.2 **Spike A (Single-Trie Router Proof):** On disposable branch `spike/v5-slimcore-proof`, prototype one compiled trie (`<= 13.0 kB` minified) and verify against 100% of `@nextrush/router` fuzz/DoS/precedence/constraint/auto-HEAD tests, `<= 1.05×` of `dod-table` on 2-param/wildcard routes, and `>= 3×` faster `N=1000` cold build; record go/no-go verdict.
- [x] 1.3 **Spike B (`mountSeq` Guarded Dispatch Proof):** On `spike/v5-slimcore-proof`, prototype `mountSeq` (`<= 2.0 kB`) replacing `dispatch-guarded-compiler` + `mount-ownership` + `dispatch-guard-cache` and verify against 100% of core mount/404/unbaked-mount parity tests; record go/no-go verdict.

## 2. Wave 2A — `@nextrush/runtime/{core,server,web}` Split & Unified Engines (`runtime`, `types`)

- [x] 2.1 Add failing RED tests verifying strict 3-subpath exports (`@nextrush/runtime/core`, `@nextrush/runtime/server`, `@nextrush/runtime/web`), unified `ResponseState`, unified `settleDispatch`, unified `BodyTransport`, and `0 B` `/web` in Node / `0 B` `/server` in Edge; observe RED via Vitest.
- [x] 2.2 Split `packages/runtime` into `./core`, `./server`, and `./web` subpaths (retiring catch-all root barrel), collapse 8 header/response files + `WebContextBase` dual state into ONE `ResponseState`, collapse 3 request settlers into ONE `settleDispatch`, and unify `BodyTransport`; verify GREEN + `typecheck` + `build` + `validate:package-exports`.

## 3. Wave 2B — Pure `@nextrush/stream`, `toFetchHandler(app)`, `nextrush` Decoupling & Core Eviction (`core`, `stream`, `nextrush`, `testing`)

- [x] 3.1 Add failing RED tests verifying: (a) plain `createApp()` bundles `0 B` of `@nextrush/runtime/web`, `@nextrush/stream`, `PlanBuilder`, and `@nextrush/schema`; (b) `toFetchHandler(app)` (`nextrush/fetch`) and `testRequest(app)` (`@nextrush/testing`) execute full Web `Request -> Response`; (c) standalone `stream(ctx, fn)` / `sse(ctx, fn)` / `ndjson(ctx, fn)` work on Node/Bun/Deno; (d) default `close()` marks app closed while `createRestartableApp()` replays 3+ reboot cycles.
- [x] 3.2 Remove `app.fetch` and `loadCoreStreams()` from `@nextrush/core`; decouple `nextrush` root from `@nextrush/adapter-node` (expose `nextrush/node`, `nextrush/serve`, `nextrush/fetch`); ship standalone pure `stream`/`sse`/`ndjson` in `@nextrush/stream`; migrate callers across workspace tests and adapters.
- [x] 3.3 Extract standalone `ir-verify-fast.ts` (~80 LOC, zero `PlanBuilder`/`@nextrush/schema` import) in `@nextrush/core`, move `PlanBuilder`/`telemetry-envelope`/`inline-contract` registration cleanly behind `@nextrush/core/compiler`, and split `application-boot.ts` router replay VM into opt-in `@nextrush/core/restartable` (`createRestartableApp()`); verify GREEN + mutation-check `IR-INV-08`.

## 4. Wave 2 Independent Judge Gate (HARD STOP BEFORE WAVE 3!)

- [x] 4.1 Spawn a fresh read-only Antigravity Judge to audit the full Wave 2 diff, verify `0 B` `/web` in Node, `0 B` `/server` in Edge, `0 B` `stream` and `PlanBuilder` in Hello World, run full package suites + `pnpm typecheck` + `pnpm lint` + all repo validators, and resolve any P0/P1 findings until verdict is `PASS`.

## 5. Wave 3 — Native Multi-Runtime Adapter Unlock & Conformance (`adapters/{bun,node,deno,edge,nextjs,serverless}`)

- [x] 5.1 Add failing RED tests across Node `v26.15.1`, Bun `1.5.0`, and Deno `2.9.9` covering: Bun `SAFE_ROUTE_FIRST` with `helmet`/`cors`/`bodyParser`/`telemetry`/`loadShedding`, Node `directStaticPost` + `NodeBodyTransport` + H2 `NGHTTP2_CANCEL`, Deno `FrozenPlain` `ResponseInit` + `1 MiB` `stream-bounded`, and Edge positional `(req, env, ctx)` with `0 B` `/server`.
- [x] 5.2 Implement `LoweringFlags.SAFE_ROUTE_FIRST` + `INLINE_JSON_BODY` on `CompiledApp` and upgrade `@nextrush/adapter-bun` (`Response.json()`, hoisted `Headers+CT`, 1 `DeadlineScheduler` wheel, lazy `node:os`).
- [x] 5.3 Upgrade `@nextrush/adapter-node` (`/core` + `/server` ONLY, `directStaticPost`, `NodeBodyTransport`), `@nextrush/adapter-deno` (`FrozenPlain` `ResponseInit`, delete 252-LOC header override wrapper), and `@nextrush/adapter-edge` / `@nextrush/adapter-nextjs` / `@nextrush/adapter-serverless` (positional `(req, env, ctx)`, boot-only proxy check, `0 B` `/server`).
- [x] 5.4 **Wave 3 Independent Judge Gate:** Run full conformance on Node `v26.15.1` (`819+`), Bun `1.5.0` (`105+`), and Deno `2.9.9` (`97+`) (`workerd` explicitly marked `UNMEASURED` unless installed) and resolve any P0/P1 findings until Judge verdict is `PASS`.

## 6. Wave 4 — Single-Trie Router Promotion (If Spike A Passed), Final CI Locks & Verification

- [x] 6.1 If Spike A passed, promote the single compiled trie into `@nextrush/router` (`<= 13.0 kB`), deleting redundant `dod-table`/`walk-pool`/`find-node`/`dispatch` overlap while preserving `Router.matchingOptions`, `childRouters`, `MountDelta`, `@nextrush/router/ax`, and decoupled `accept-query.ts` (if Spike A failed, keep current router and record decision).
- [x] 6.2 Tighten `scripts/validate-bundle-size.ts` to v5 production ceilings (`edge-core-router <= 72 kB`, `edge-adapter <= 72 kB`, `node-root <= 85 kB`, `bun <= 82 kB`, `0 B` `/web` in Node, `0 B` `/server` in Edge, `0 B` `stream` & `PlanBuilder` in Hello World) and add `cold.n1000 <= 12 ms` check.
- [x] 6.3 **Wave 4 Final Independent Judge Gate & Closure:** Run full `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test:scripts`, `pnpm security:codeql` (`0` alerts), all repo `validate:*` gates, multi-runtime conformance, and before/after bundle & benchmark tables; append `engineering-journey.md` entry and pause for commit/archive sign-off.
