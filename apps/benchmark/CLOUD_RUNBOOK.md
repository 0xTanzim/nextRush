# Cloud Benchmark Runbook (AWS EC2 + S3)

AX-first operational guide for running NextRush benchmarks on short-lived AWS EC2 instances via [`scripts/cloud-bench.js`](./scripts/cloud-bench.js).

## 1. Golden Path (Canary First -> Parallel Split Campaign)

Node and Bun always run on **separate** `--runtime` environments (`NB_RUNTIME_LOCK=node|bun`). Each `--two-machine` run creates a dedicated `role=server` + `role=client` pair in a cluster placement group so load-generator CPU never competes with the server.

Always pass **`--tool oha`** explicitly when you want `p95` and `p99.9`. Without `--tool oha`, `wrk` only reports `p50`, `p75`, `p90`, `p99` (no `p95` or `p99.9`).

1. **Authenticate and verify local build first:**
   ```bash
   aws login --profile nextrush-dev
   pnpm build
   pnpm --filter nextrush-benchmark bench:cloud -- --describe
   ```
2. **Run a 15.7-minute `oha` Canary FIRST (with `--no-auto-shutdown` to reuse the warm EC2):**
   ```bash
   # Node Canary: raw-node vs NextRush (Node) @ [64, 256, 512]
   pnpm --filter nextrush-benchmark bench:cloud up --runtime node --two-machine --instance-type c8i.xlarge --region ap-southeast-1 --max-hours 7 --max-usd 10 --confirm --json
   pnpm --filter nextrush-benchmark bench:cloud start --run <nodeRunId> --no-auto-shutdown --bench-args="--tool oha --suite quick --rt node --frameworks raw-node,nextrush-node --connections 64,256,512 --duration 10s --warmup 5s --runs 3 --rotate" --json

   # Bun Canary: raw-bun vs NextRush (Bun) @ [64, 256, 512]
   pnpm --filter nextrush-benchmark bench:cloud up --runtime bun --two-machine --instance-type c8i.xlarge --region ap-southeast-1 --max-hours 7 --max-usd 10 --confirm --json
   pnpm --filter nextrush-benchmark bench:cloud start --run <bunRunId> --no-auto-shutdown --bench-args="--tool oha --suite quick --rt bun --frameworks raw-bun,nextrush-bun --connections 64,256,512 --duration 10s --warmup 5s --runs 3 --rotate" --json
   ```
   Check `p99`, `p99.9`, and `post-json` before launching the full 5+ hour runs. If a regression shows up, run `down` immediately.
3. **Launch the parallel campaign (`release` publishable + `stress` `--suite all`):**
   ```bash
   # #1 Node Functional (raw-node, NextRush, Hono, Fastify) — 320.2m measure + ~28m setup = ~5.8h
   pnpm --filter nextrush-benchmark bench:cloud start --run <nodeFnRunId> --bench-args="--publish --profile release --tool oha --suite core --rt node --frameworks raw-node,nextrush-node,hono,fastify --rate-sweep --gc-pass" --json

   # #2 Node Class/DI vs NestJS 12 (raw-node, NextRush fn, NextRush class, NestJS 12) — ~5.8h
   pnpm --filter nextrush-benchmark bench:cloud start --run <nodeClsRunId> --bench-args="--publish --profile release --tool oha --suite core --rt node --frameworks raw-node,nextrush-node,nextrush-node-class,nestjs-node --rate-sweep --gc-pass" --json

   # #3 Bun Functional (raw-bun, NextRush, Hono, Elysia) — ~5.8h
   pnpm --filter nextrush-benchmark bench:cloud start --run <bunFnRunId> --bench-args="--publish --profile release --tool oha --suite core --rt bun --frameworks raw-bun,nextrush-bun,hono-bun,elysia-bun --rate-sweep --gc-pass" --json

   # #4 Bun Class/DI (raw-bun, NextRush fn, NextRush class, Hono) — ~5.8h
   pnpm --filter nextrush-benchmark bench:cloud start --run <bunClsRunId> --bench-args="--publish --profile release --tool oha --suite core --rt bun --frameworks raw-bun,nextrush-bun,nextrush-bun-class,hono-bun --rate-sweep --gc-pass" --json

   # #5 Node Stress + all existing scenarios (large-json 4.3KB, header-heavy, unicode-emoji, error-handling, static-file) — 204.6m + setup = ~3.9h
   pnpm --filter nextrush-benchmark bench:cloud start --run <nodeStressRunId> --bench-args="--profile stress --tool oha --suite all --rt node --frameworks raw-node,nextrush-node,nextrush-node-class,hono,fastify" --json

   # #6 Bun Stress + all existing scenarios — 204.6m + setup = ~3.9h
   pnpm --filter nextrush-benchmark bench:cloud start --run <bunStressRunId> --bench-args="--profile stress --tool oha --suite all --rt bun --frameworks raw-bun,nextrush-bun,nextrush-bun-class,hono-bun,elysia-bun" --json
   ```
4. **Monitor, fetch S3 results, tear down, and sweep:**
   ```bash
   pnpm --filter nextrush-benchmark bench:cloud status --run <runId> --json
   pnpm --filter nextrush-benchmark bench:cloud fetch --run <runId> --json
   pnpm --filter nextrush-benchmark bench:cloud down --run <runId> --json
   pnpm --filter nextrush-benchmark bench:cloud sweep --json
   ```

## 2. Exact `run.js --plan` Durations (Includes `--rate-sweep` & `--gc-pass`)

`plan.estimatedMinutes` now includes `--rate-sweep` (`33.5m` for 4 fw x 8 scenarios x 4 rates) and `--gc-pass` (`2.4m` for 4 fw). Always add **~25-30m** for remote `setup.sh`, `pnpm install`, full workspace `pnpm turbo run build`, and CPU cooldown:

| Run | Frameworks x Runs | Measure + Sweep + GC | Recommended `--max-hours` |
|---|---:|---:|---:|
| Canary (`oha`, `quick`, `[64,256,512]`, `10s`) | 2 x 3 | **15.7 min** | `1` (or `7` if reusing warm EC2) |
| `#1`–`#4` `release` (`--publish`, `core`, `30s/15s`, `--rate-sweep --gc-pass`) | 4 x 8 | **320.2 min (5.34h)** | **`7`** |
| `#5`–`#6` `stress` (`--tool oha`, `all`, `[256,512,1024]`, `20s`) | 5 x 3 | **204.6 min (3.41h)** | **`5`** |
| `modern` (`--publish`, all 9 Node fw x 9 runs) | 9 x 9 | **719.6 min (12.0h)** | `14` |

`BUDGET_CEILING_USD` is `50` USD per run (`--max-usd`, default `10`). Display names in `catalog/frameworks.js` are version-neutral (`NextRush (Node)`, `NextRush (Node class)`, `NextRush (Bun)`, `NextRush (Bun class)`); reports print the live workspace version via `resolveFrameworkVersions()`.

## 3. Built-In Guardrails & Resolved Pitfalls

| Failure Mode | Root Cause | Enforced Fix |
|---|---|---|
| `wrk` silently dropping `p95` and `p99.9` | `wrk` only prints `p50/p75/p90/p99` | Pass **`--tool oha`** explicitly (fails fast if `oha` is absent instead of falling back to `wrk`) |
| `plan.estimatedMinutes` under-reporting `--rate-sweep` / `--gc-pass` | `estimateRuntime()` omitted optional pass durations | `benchmark-config.js` & `run-plan.js` now include `rateSweepMinutes` and `gcPassMinutes` in `estimatedMinutes` |
| `doctor.json` failing `build.freshness` (25 missing `dist/index.js`) | Remote scripts built only `--filter="nextrush-benchmark^..."` | `cloud-remote.js` runs full `pnpm turbo run build` |
| `E_PUBLISH_UNBALANCED_POSITIONS` on `--publish --rt bun` | `modern` uses `runs: 9` across 5 Bun frameworks | Added publishable `release` profile (`runs: 8`, balanced for 4 fw sets, `30s/15s` floor preserved) |
| Bun `smoke_gate` testing `nextrush-node` (Node) | Hardcoded `--frameworks nextrush-node` | `buildAndRunScript()` switches to `nextrush-bun` when `--rt bun` is present |
| Stale remote runtimes | Old pinned `REMOTE_TOOLCHAIN` | Updated to `node 26.15.1`, `bun 1.5.0`, `pnpm 12.30.1`, `wrk 4.2.0`, `oha 1.17.0` |
| Random SSH timeouts / Ubuntu mirror `503` / `wrk -v` exit `1` | CGNAT IP rotation, EC2 mirror 503, `wrk` exit code | 12 non-keepalive IP probes + SG reconcile; `archive.ubuntu.com` fallback; `wrk -v \|\| true` |
