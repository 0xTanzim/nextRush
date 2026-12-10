# Chapter 09 — AX-First Platform Completion: Waves 7–10, Live OTLP Proof, and the Empirical Agent DX Lab

**Branch:** `feat/ax-first-platform`  
**Scope:** Waves 7 through 10 of `RFC-057` / `ADR-0042` (`openspec/changes/ax-first-platform`), plus final v3 Master Plan parity hardening across `nextrush/ax` and `@nextrush/dev`.

---

## 1. What Waves 7–10 Delivered

Following Milestone 1 (Chapter 08), the second half of the AX-First Platform rollout locked mechanical guardrails across the entire monorepo, proved real-world standalone npm consumption outside the workspace, validated sustained OTLP telemetry under load, and quantified empirical agent lift across all 6 profiles:

- **Wave 7 — Repo-Wide Error Hardening & Mechanical CI Guardrail (`pnpm validate:ax-errors`):**
  - Replaced non-spec bare throws, empty `catch {}` blocks (`logger`, `websocket`, `template`), and raw `String(err)` coercions across all workspace packages while preserving Web-spec `TypeError`/`RangeError` throws via `// ax-allow: web-spec`.
  - Wired `scripts/validate-ax-errors.ts` directly into `pnpm verify` (`498` source files scanned, `0` violations).
- **Wave 8 — Complex Dogfooding Sandbox & 5 Isolated Tarball Proofs:**
  - Built `examples/ax-sandbox/` exercising nested mounts, SSE/NDJSON streams, `ROUTE_METADATA` schemas, hybrid functional + `@Module`/`@Controller`/DI, pure `src/app.ts` + legacy `AX_CAPTURE` entrypoints, stdout-poisoning defense, `withOverrides`, and prod `5xx` fail-closed + `agent-report.v2` `reproStub` round-trips.
  - Packed and verified all 5 isolated `pnpm pack` `.tgz` fixtures (`router-only`, `di-only`, `core+router`, `nextrush` zero-CLI, and `nextrush` + `@nextrush/dev` CLI) outside the monorepo.
- **Wave 9 — Live OTLP Collector Load Proof & 4-Runtime Conformance:**
  - Created `apps/benchmark/suites/telemetry-overhead/otlp-live-load.mjs` with a local loopback HTTP OTLP collector (`/v1/traces`, `/v1/metrics`, `/v1/logs`, `gzip`, `application/x-protobuf` & `application/json`, fault injection `429`/`503`/`200 partialSuccess`/`200 OK`) driven by `wrk`.
  - **30s sustained load (`256` connections, `http/protobuf`):** baseline `29,374 RPS` (p50 `8.62ms`, p99 `17.03ms`, heapDelta `+4.9 MB`) vs live OTLP `22,488 RPS` (p50 `11.16ms`, p99 `27.79ms`, heapDelta `+13.64 MB`, `23.44%` overhead), `14,256` exported spans, `713` gzipped protobuf requests (`8.40 MB -> 1.03 MB`), circuit-breaker open → partialSuccess → recovered (`closed`), `observe.doctor()` healthy, `nextrush.agent-report.v2` valid.
  - **Multi-runtime conformance:** Node (`1,165/1,165`), Bun `1.4.5` (`86/86`), Deno `2.9.8` (`86/86`), and Miniflare `workerd` (`19/19`) all passed with 0 failures.
- **Wave 10 — Public Empirical Agent DX Lab (`apps/benchmark/suites/ax-eval/lab-v1.mjs`):**
  - Expanded `ax-eval` to all 6 controlled scenarios × 5 runs × 6 profiles (`180` total runs) recorded in `apps/benchmark/suites/ax-eval/baselines/wave10-lab-v1.json`.
  - Measured progression: `0%` (`bare`) → `0%` (`package-manifests`, tokens `-83%`) → `16.67%` (`+AGENTS.md`) → `100%` (`+nextrush/ax`) → `100%` (`+CLI`) → `100%` (`+CLI+context`, `1,192` median tokens, `0%` regressions, `0` unsupported claims, `anyNetDrag: false`).
- **Final v3 Master Plan Parity Hardening:**
  - Extended `nextrush/ax`: `withOverrides(app, { headers, state, di })`, `context(app, { route, module, errorCode, pkg, maxTokens })`, `trace()` (`showSecrets`, `maxEvents`, `timeoutMs`, 400 `ROUTE_METADATA` schema attribution, 401/403 culprit hop + `origin`), and `snapshot()` mutating starter stubs.
  - Extended `@nextrush/dev` CLI: `-X`/`-H`/`-d @file`/`@-`, `--explain`, `--compact`, `--max-body-bytes`, `--max-events`, `--timeout`, `--show-secrets`, `--route`/`--module`/`--error-code`/`--max-tokens`, split-hash (`apiHash`/`topologyHash`/`securityHash`/`modelHash`) diffing, and offline `nextrush docs <CODE|topic>` lookup against `errors.json` & `llms.txt`.

---

## 2. Final Release Gate Verification

- `pnpm verify` (build, typecheck, tests, `oxlint`, all `validate:*` scripts, `artifacts:ax:check`, `bun scripts/check-coverage.ts` across 42 packages): **PASS** (`@nextrush/core`: `95.44%` lines / `85.14%` branches).
- `pnpm validate:package-exports`: **PASS** (`41` public packages verified with `publint` + `attw`).
- `pnpm validate:bundle-size`: **PASS** (`edge-core-router: 108.4 kB min / 36.8 kB gzip`, `node-root: 122.1 kB min / 41.3 kB gzip`, zero `./ax` bleed).
- `pnpm bench:dev:node` (`PASS 24 / FAIL 0`) & `pnpm bench:dev:bun` (`PASS 27 / FAIL 0`): **PASS**.
- `pnpm validate:changeset-baselines && pnpm verify:release-state`: **PASS** (`.changeset/ax-first-platform.md` covering all 41 modified public packages).
