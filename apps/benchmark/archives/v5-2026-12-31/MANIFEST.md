# NextRush v5 Benchmark Archive (2026-12-31)

Single source of truth for NextRush v5 README tables, docs website benchmark pages, and release notes.

## Raw Archive Bundle

- **File:** `nextrush-v5-all-benchmarks-2026-12-31.tar.gz` (**30.23 MB** gzip-compressed, zero data loss)
- **SHA-256:** `2e6082e5c8f62fb0bcbd25f9610def24de6cb03ad63ddfc10b2045fa9a21b0d9`
- **Recommended storage:** Attach to NextRush v5 GitHub Release (primary) + Google Drive backup.
- **Contents:** Deduplicated canonical `results.json`, summary files, `doctor.json`, `status.json`, and `run.log` for every run below.

## 1. NextRush Two-Machine Suite (`nextrush-suite/`)

Measured on AWS EC2 `c8i.2xlarge` (`Intel(R) Xeon(R) 6975P-C`, 8 vCPU, dedicated server + dedicated client), `oha 1.17.0`, `Node v26.15.1`, `nextrush 5.0.0-beta.3`.

| Folder | Source Run | Profile | Runs | Duration | Connections | Result |
|---|---|---|---:|---:|---|---|
| `nextrush-suite/01-node-fn/` | `cloud-nb-1-node-fn-v2` | `release` (rotated) | 8 | 30s | 64, 256 | Raw `1.000`, Fastify `0.955`, **NextRush `0.918`**, Hono `0.707` |
| `nextrush-suite/02-node-class/` | `cloud-nb-2-node-class-v2` | `release` (rotated) | 8 | 30s | 64, 256 | Raw `1.000`, **NextRush `0.917`**, **NextRush Class `0.901`**, NestJS 12 `0.679` |
| `nextrush-suite/03-bun-fn/` | `cloud-nb-3-bun-fn-v2` | `release` (rotated) | 8 | 30s | 64, 256 | Elysia `1.006`, Raw `1.000`, **NextRush `0.994`**, Hono `0.879` |
| `nextrush-suite/04-bun-class/` | `cloud-nb-4-bun-class-v2` | `release` (rotated) | 8 | 30s | 64, 256 | Raw `1.000`, **NextRush `0.995`**, **NextRush Class `0.975`**, Hono `0.880` |
| `nextrush-suite/05-node-stress/` | `cloud-nb-5-node-stress-20261231` | `stress` (`developer`) | 3 | 20s | 256, 512, 1024 | Raw `1.000`, Fastify `0.933`, **NextRush `0.896`**, **NextRush Class `0.880`**, Hono `0.735` |
| `nextrush-suite/06-bun-stress/` | `cloud-nb-6-bun-stress-20261231` | `stress` (`developer`) | 3 | 20s | 256, 512, 1024 | Raw `1.000`, **NextRush `0.938`** (8 wins), **NextRush Class `0.860`**, Elysia `0.819`, Hono `0.728` |

## 2. Historical v4.4.0 Baseline (`baseline-v4.4.0/`)

Commit `9e83312e52dbf84130e7386b6097b1c14b307eaa`, `modern` profile, `wrk 4.2.0`, `Node v26.12.1`, CPU pinning `1,3`. Methodology differs from v5 (`wrk` single-machine vs `oha` two-machine), so compare relative ratios rather than raw RPS.

| Folder | Source Run | Runtime | Result |
|---|---|---|---|
| `baseline-v4.4.0/node/` | `cloud-nb-node-202612120302` | Node | Raw `1.000`, Fastify `0.939`, NextRush v4 `0.881`, NextRush v4 Class `0.867`, Hono `0.802`, NestJS 12 `0.754`, Express `0.606` |
| `baseline-v4.4.0/bun/` | `cloud-nb-bun-202612120156` | Bun | Elysia `1.042`, Raw `1.000`, NextRush `0.994`, NextRush Class `0.981`, Hono `0.895` |

## 3. Third-Party Community Suites (`community-suites/`)

Single-machine suites run verbatim on AWS EC2 `c8i.2xlarge` (`us-east-1`, `nextrush 5.0.0-beta.3`). Keep separate from `nextrush-suite/`.

| Folder | Upstream Suite | Key Highlights |
|---|---|---|
| `community-suites/fastify-benchmarks/` | `fastify/benchmarks` (`autocannon -c 100 -p 10 -d 40`) | GET (25 targets): **#8 `nextrush-class` (`184,496.0 req/s`)**, **#9 `nextrush` (`183,945.6 req/s`)**, #10 `fastify` (`181,036.8 req/s`). POST (10 targets): **#2 `nextrush-class` (`102,771.2 req/s`)**, #3 `fastify` (`102,564.8 req/s`), **#4 `nextrush` (`101,523.2 req/s`)**. |
| `community-suites/saltyaom-bun-http/` | `SaltyAom/bun-http-framework-benchmark` (Mode 1, 32/32 targets) | Node: **`nextrush` `17,376.1`** (lowest after-load RSS `127.1 MB`), **`nextrush-class` `17,338.7`** (`2.35x` faster than Nest `7,394.5`). Bun: **`nextrush` `42,763.2`** (beats Hono `41,972.2`), **`nextrush-class` `41,784.3`**. |

## Known Caveats & Disclosures

- **Two-machine client CPU telemetry (`01`–`04`):** Dedicated two-machine `oha` clients ran on their own 8-vCPU `c8i.2xlarge` instance with `clientPinCores: null`, so `bench-exec.js` did not attach per-run `clientCpu` samples. The pre-`cafd4154` single-core `hostLoadAvg` ceiling (`1.0` instead of scaling by 8 logical CPUs) was a harness bug fixed in commit `cafd4154`; the false-positive `NOT publishable` header banner has been removed from the archived `REPORT.md` files.
- **`large-json @ 1024c` timeouts on Node Stress (`05`):** `raw-node [0,0,0]`, `fastify [12,16,19]`, `nextrush-node [21,32,26]`, `nextrush-node-class [35,30,30]`, `hono [52,39,35]` (~0.002–0.004% of ~960k reqs/run).
- **`nonOk` count on Stress runs (`05`–`06`):** Includes intentional `404`/`500` responses from the `error-handling` scenario across all frameworks.
- **Footer metadata quirk:** `README-TABLES.md` displays `Bun ?` because `system.bunVersion` was not populated on Bun runs.
- **Single-machine vs two-machine:** Never mix RPS across `nextrush-suite/`, `baseline-v4.4.0/`, `fastify-benchmarks/`, and `saltyaom-bun-http/`.
