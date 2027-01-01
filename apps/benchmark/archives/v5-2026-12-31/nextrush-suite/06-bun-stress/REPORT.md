# NextRush Benchmark Report

**Run ID:** `2026-12-31T07-57-34` · **Date:** 2026-12-31T11:34:55.599Z · **Profile:** stress · **Tool:** oha

**Frameworks:** Raw Bun · NextRush (Bun) · NextRush (Bun class) · Hono (Bun) · Elysia (Bun)

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-31T07-57-34`.

## System Information

The device these numbers describe. Different hardware produces different numbers.

| Property | Value |
|---|---|
| Platform | linux |
| Architecture | x64 |
| Node.js | v26.15.1 |
| CPU | Intel(R) Xeon(R) 6975P-C |
| CPU cores (logical) | 8 |
| Total memory | 15.33 GB |
| Free memory at start | 14.55 GB |
| Kernel | 7.0.0-1021-aws |
| Host uptime at start | 0h |
| Measured at | 2026-12-31T07:57:36.359Z |
| Load tool version | oha 1.17.0 |
| CPU pinning | off |
| physicalCoreGroups | 0,4,1,5,2,6,3,7 |
| allowedCpuSet | 0,1,2,3,4,5,6,7 |

## Load Configuration

5 framework(s) × 13 scenario(s) × 3 concurrency level(s) × 3 run(s) = **585 timed runs** of 20s each.

**Commit:** `96084d1b1c5b21887e4279a686c0e99e935d76e8` (clean)

**Build:** 34 package(s) built after their last source change · fingerprint `e93d8fb1269c`

| Parameter | Value |
|---|---|
| Profile | stress |
| Topology | two-machine |
| Load tool | oha 1.17.0 |
| Duration | 20s |
| Connections | 256, 512, 1024 |
| Runs per configuration | 3 |
| Threads (wrk) | 8 |
| Host load average at start | 0.68 |
| Pipelining | 1 (disabled — one in-flight request per connection) |
| Framework warmup | 5s |
| Per-scenario warmup | 2s |
| Cooldown between frameworks | 1.5s |
| Pause between tests | 0.5s |
| CPU pinning | off |
| Client pinning | off |
| Framework order | fixed |
| GC tracing | off |
| Accept-queue backlog | 512 (overrides each framework's own native default — see LISTEN_BACKLOG) |
| NextRush effective timeout | 30000 ms |
| NextRush effective keepAliveTimeout | 5000 ms |

## Frameworks Under Test

| Server | Version | Role | Configuration | Status |
|---|---|---|---|---|
| raw-bun | not recorded | baseline | Bare Bun.serve() — zero framework overhead baseline on Bun | ✓ measured |
| nextrush-bun | 5.0.0-beta.3 (workspace) | target | NextRush functional path on Bun native HTTP | ✓ measured |
| nextrush-bun-class | 5.0.0-beta.3 (workspace) | target | NextRush class/DI path on Bun native HTTP | ✓ measured |
| hono-bun | 5.0.3 | comparison | Hono 5.x on Bun.serve() | ✓ measured |
| elysia-bun | 2.0.0-rc.10 | comparison | Elysia 2.x RC on Bun native HTTP | ✓ measured |

Versions recorded at run time.

## Configuration deviations from framework defaults

No server here runs entirely stock. Every deviation below exists to make the comparison measure the same work, and each is listed with who it plausibly helps — including where it costs the framework it applies to. A deviation not declared in `catalog/deviations.js` fails the disclosure test, so this table cannot silently fall behind the servers.

| Server | Setting | Framework default | This suite | Direction | Why |
|---|---|---|---|---|---|
| raw-bun | Static file resolution, idleTimeout & body limits | n/a — no static middleware exists in bare Bun.serve; Bun default idleTimeout is 10 s and maxRequestBodySize is 128 MB | exact-match `/static/bench.txt` serving preloaded buffer; `idleTimeout: 5 s`, `maxRequestBodySize: 1 MB` (`MAX_BODY_BYTES`) | ↑ favours this server | implements no traversal-safe static resolver so `static-file` is not like-for-like, while matching the 5 s idle-socket window and 1 MB body limit used across the suite |
| raw-bun | 1 MB body guard on /users | the body-parsing middleware of the framework counts the bytes it reads | the handler compares the `Content-Length` header with 1 MB; chunked bodies are bounded by `maxRequestBodySize` (1 MB) | ↑ favours this server | the guard keeps the 1 MB limit identical for declared-length requests at the cost of one header read |
| nextrush-bun | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-bun) and `application/json;charset=utf-8` (elysia-bun) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. |
| nextrush-bun | Static file serving, idleTimeout & maxRequestBodySize | Bun default `idleTimeout` is 10 s and `maxRequestBodySize` is 128 MB | `idleTimeout: 5 s`, `maxRequestBodySize: 1 MB` (`MAX_BODY_BYTES`); preloaded static buffer on `/static/bench.txt` matching other Bun servers | · no measured effect | matches Node’s 5 s idle-socket window and 1 MB body limit while keeping Bun static serving apples-to-apples across raw-bun, hono-bun, and elysia-bun |
| nextrush-bun-class | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-bun) and `application/json;charset=utf-8` (elysia-bun) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset |
| nextrush-bun-class | Static file serving, idleTimeout & maxRequestBodySize | Bun default `idleTimeout` is 10 s and `maxRequestBodySize` is 128 MB | `idleTimeout: 5 s`, `maxRequestBodySize: 1 MB` (`MAX_BODY_BYTES`); preloaded static buffer on `/static/bench.txt` matching other Bun servers | · no measured effect | matches Node’s 5 s idle-socket window and 1 MB body limit while keeping Bun static serving apples-to-apples |
| hono-bun | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-bun) and `application/json;charset=utf-8` (elysia-bun) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| hono-bun | idleTimeout & body limit | Bun default `idleTimeout` is 10 s and `maxRequestBodySize` is 128 MB | `idleTimeout: 5 s`, `maxRequestBodySize: 1 MB` (`MAX_BODY_BYTES`), and 1 MB guard on `/users` (stock `c.json()` without extra header allocation) | · no measured effect | matches the suite’s 5 s idle-socket window and 1 MB body limit while keeping Hono’s native `c.json()` serializer |
| hono-bun | 1 MB body guard on /users | the body-parsing middleware of the framework counts the bytes it reads | the handler compares the `Content-Length` header with 1 MB; chunked bodies are bounded by `maxRequestBodySize` (1 MB) | ↑ favours this server | the guard keeps the 1 MB limit identical for declared-length requests at the cost of one header read |
| elysia-bun | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-bun) | `application/json;charset=utf-8` (elysia’s own default, no space) | ↑ favours this server | measured on the wire: 1 fewer response-header byte per JSON response than raw-bun; disclosed so the header-byte parity gate has no unexplained difference left |
| elysia-bun | idleTimeout & maxRequestBodySize | Bun default `idleTimeout` is 10 s and `maxRequestBodySize` is 128 MB | `idleTimeout: 5 s`, `maxRequestBodySize: 1 MB` (`MAX_BODY_BYTES`) via `serve` options, and 1 MB guard on `/users` | · no measured effect | matches the suite’s 5 s idle-socket window and bounds request buffering comparably to `nextrush-bun`, `hono-bun`, and `raw-bun` |
| elysia-bun | 1 MB body guard on /users | the body-parsing middleware of the framework counts the bytes it reads | the handler compares the `Content-Length` header with 1 MB; chunked bodies are bounded by `maxRequestBodySize` (1 MB) | ↑ favours this server | the guard keeps the 1 MB limit identical for declared-length requests at the cost of one header read |

## Work performed in idiomatic scenarios

The `middleware-stack`, `error-handling` and `static-file` scenarios use each framework's own mechanism, so they are not like-for-like and are excluded from the headline score. Every server runs the same number of middleware layers; the mechanism and the static-file access strategy are declared in `catalog/work-manifest.js` and checked against the server source.

| Server | Middleware stack | Error handling | Static file | Static file access |
|---|---|---|---|---|
| raw-bun | hand-written chain of 5 functions, each setting one header | local try/catch around the throwing call; no error pipeline exists | exact-match on the single fixture path, serving a buffer loaded once at startup | preloaded at startup |
| nextrush-bun | 5 route-level handlers chained on the route, each setting one header | app.setErrorHandler | route serving a buffer loaded once at startup; @nextrush/static is not exercised | preloaded at startup |
| nextrush-bun-class | 5 header interceptors applied through the @nextrush/class decorator pipeline on Bun | app.setErrorHandler | route serving a buffer loaded once at startup; @nextrush/static is not exercised | preloaded at startup |
| hono-bun | 5 app.use('/middleware') layers, each calling next() | app.onError handler | route serving a buffer loaded once at startup; serveStatic is not exercised | preloaded at startup |
| elysia-bun | 5 beforeHandle hooks on the /middleware route, each setting one header | onError lifecycle hook | route serving a buffer loaded once at startup; no static plugin is exercised | preloaded at startup |

## Scenarios Executed

| Scenario | ID | Method | Path | Expected status | Category | Fairness |
|---|---|---|---|---|---|---|
| Hello World | `hello-world` | GET | `/` | 200 | `baseline` | like-for-like |
| JSON Serialization | `json-serialize` | GET | `/json` | 200 | `serialization` | like-for-like |
| Route Parameters | `route-params` | GET | `/users/12345` | 200 | `routing` | like-for-like |
| Query Strings | `query-string` | GET | `/search?q=benchmark&limit=10` | 200 | `parsing` | like-for-like |
| POST JSON | `post-json` | POST | `/users` | 200 | `parsing` | like-for-like |
| Realistic API | `realistic-api` | GET | `/api/v1/tenants/acme/orders/42?include=items&currency=USD` | 200 | `realistic` | like-for-like |
| Header Heavy | `header-heavy` | GET | `/headers` | 200 | `headers` | like-for-like |
| Middleware Stack | `middleware-stack` | GET | `/middleware` | 200 | `middleware` | ⚠️ idiomatic |
| Error Handling | `error-handling` | GET | `/error` | 500 | `error` | ⚠️ idiomatic |
| Large JSON | `large-json` | GET | `/large-json` | 200 | `serialization` | like-for-like |
| Static File | `static-file` | GET | `/static/bench.txt` | 200 | `static` | ⚠️ idiomatic |
| High Params (8) | `high-params` | GET | `/hp/a0/a1/a2/a3/a4/a5/a6/a7` | 200 | `routing` | like-for-like |
| Unicode & Emoji Route | `unicode-emoji` | GET | `/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/user_%F0%9F%94%A5_99` | 200 | `routing` | like-for-like |

All servers implement every endpoint from the same canonical payloads (`catalog/servers/_shared/payloads.js`). `⚠️ idiomatic` marks a scenario where the mechanism differs per framework by design, so it is excluded from the headline score.

`like-for-like` means the **response** is verified identical — status, body bytes, content type, framing and the full header set are byte-compared across servers before any timing. It does not mean the work performed to produce that response is equivalent; where a known asymmetry exists it is named below.

**Known work asymmetries**

- `query-string` — Query parsers are not equivalent: NextRush fully decodes each pair and enforces parameter-count/length limits plus __proto__/constructor/prototype key rejection, raw-node uses URLSearchParams with no limits, and Fastify uses find-my-way’s parser. The least defensive implementation does the least work.
- `post-json` — JSON body parsers are not equivalent: Fastify parses with secure-json-parse (prototype- and constructor-poisoning checks on by default), NextRush uses JSON.parse plus a nesting-depth check, and raw-node uses bare JSON.parse with no protection. Fastify does the most work here and raw-node the least, so this cell rewards the least protected parser.
- `static-file` — raw-node matches only the one literal fixture path and implements no traversal-safe resolver, so the baseline does strictly less work than every framework here — this cell is a mechanism comparison, not a like-for-like one.

## Scoreboard

> ⚠️ **Not a ranking.** This run used a fixed measurement order (no rotation, no shuffle). A direct A/B on this harness showed the framework measured first in an invocation scores materially lower than the same framework measured later — reversible by swapping which one goes first. Re-run with `--rotate` (on by default for publishable, multi-run, multi-framework comparisons) before drawing any cross-framework conclusion.

## Scenario winners @ 1024 connections

| Scenario | Category | Fairness | Winner | RPS | Runner-up | Lead |
|---|---|---|---|---|---|---|
| Hello World | `baseline` | like-for-like | **NextRush (Bun)** | 194,038 | Raw Bun | 3.8% |
| JSON Serialization | `serialization` | like-for-like | **NextRush (Bun)** | 193,371 | Raw Bun | 4.5% |
| Route Parameters | `routing` | like-for-like | **Raw Bun** | 178,285 | Elysia (Bun) | ≈ 8.0% |
| Query Strings | `parsing` | like-for-like | **Raw Bun** | 138,615 | NextRush (Bun) | 15.7% |
| POST JSON | `parsing` | like-for-like | **Raw Bun** | 138,869 | Elysia (Bun) | 22.2% |
| Realistic API | `realistic` | like-for-like | **Raw Bun** | 137,480 | NextRush (Bun) | 24.1% |
| Header Heavy | `headers` | like-for-like | **NextRush (Bun)** | 160,407 | Raw Bun | 2.7% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Raw Bun** | 163,288 | NextRush (Bun) | 4.1% |
| Error Handling | `error` | ⚠️ idiomatic | **Raw Bun** | 173,032 | NextRush (Bun) | 2.1% |
| Large JSON | `serialization` | like-for-like | **NextRush (Bun)** | 49,156 | Raw Bun | ≈ 0.3% |
| Static File | `static` | ⚠️ idiomatic | **Raw Bun** | 183,706 | NextRush (Bun) | ≈ 1.8% |
| High Params (8) | `routing` | like-for-like | **Raw Bun** | 164,129 | NextRush (Bun) | 3.0% |
| Unicode & Emoji Route | `routing` | like-for-like | **NextRush (Bun)** | 157,365 | Raw Bun | 4.0% |

`≈` marks a gap whose 95% bootstrap interval for the throughput ratio includes 1.0 — the ordering there is not statistically meaningful.

### Winners by concurrency level

Ranked independently at each level. `256c` is a latency probe; `1024c` is the throughput regime and backs the headline score.

| Scenario | 256c | 512c | 1024c |
|---|---|---|---|
| Hello World | NextRush (Bun class) ≈ | NextRush (Bun) ≈ | NextRush (Bun) |
| JSON Serialization | NextRush (Bun) | NextRush (Bun) | NextRush (Bun) |
| Route Parameters | Raw Bun ≈ | Raw Bun | Raw Bun ≈ |
| Query Strings | Raw Bun | Raw Bun | Raw Bun |
| POST JSON | Raw Bun | Raw Bun | Raw Bun |
| Realistic API | Raw Bun | Raw Bun | Raw Bun |
| Header Heavy | Raw Bun | Raw Bun ≈ | NextRush (Bun) |
| Middleware Stack | Raw Bun | Raw Bun | Raw Bun |
| Error Handling | Raw Bun | Raw Bun | Raw Bun |
| Large JSON | NextRush (Bun) | NextRush (Bun) ≈ | NextRush (Bun) ≈ |
| Static File | Raw Bun | Raw Bun | Raw Bun ≈ |
| High Params (8) | Raw Bun | Raw Bun | Raw Bun |
| Unicode & Emoji Route | NextRush (Bun) ≈ | NextRush (Bun) | NextRush (Bun) |

| Level | Wins by framework |
|---|---|
| 256c | Raw Bun (9) · NextRush (Bun) (3) · NextRush (Bun class) (1) |
| 512c | Raw Bun (9) · NextRush (Bun) (4) |
| 1024c | Raw Bun (8) · NextRush (Bun) (5) |

## Per-scenario rankings

Ranked at **1024 connections** — the throughput regime. Every concurrency level is in the collapsed matrix under each scenario.

### 1. Hello World — `hello-world` · like-for-like

_Baseline framework overhead — minimal JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | NextRush (Bun) | 194,038 ± 686 | 0.35% | 5.17ms | 5.96ms | 6.28ms | 10.02ms | +3.8% | 1.038 | 1.032–1.044 |
| =2 ≈ | Raw Bun *(baseline)* | 186,929 ± 984 | 0.53% | 5.39ms | 5.98ms | 6.29ms | 10.46ms | baseline | 1.000 | 1.000–1.000 |
| =2 | NextRush (Bun class) | 179,490 ± 12,895 | 7.18% | 5.63ms | 6.61ms | 7.13ms | 8.61ms | -4.0% | 0.960 | 0.892–1.026 |
| =4 ≈ | Elysia (Bun) | 147,380 ± 12,958 | 8.79% | 7.19ms | 8.33ms | 9.02ms | 9.74ms | -21.2% | 0.788 | 0.746–0.865 |
| =4 | Hono (Bun) | 136,640 ± 9,132 | 6.68% | 7.67ms | 8.58ms | 8.94ms | 10.33ms | -26.9% | 0.731 | 0.700–0.787 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 1024 connections"
    x-axis ["NextRush (Bun)", "Raw Bun", "NextRush (Bun class)", "Elysia (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 213450
    bar [194038, 186929, 179490, 147380, 136640]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 185,708 ± 1,413 | 182,195 ± 1,678 | 186,929 ± 984 | 0 |
| NextRush (Bun) | 192,534 ± 1,928 | 191,298 ± 1,531 | 194,038 ± 686 | 0 |
| NextRush (Bun class) | 193,576 ± 947 | 190,653 ± 1,410 | 179,490 ± 12,895 | 0 |
| Hono (Bun) | 157,762 ± 6,744 | 149,001 ± 10,681 | 136,640 ± 9,132 | 0 |
| Elysia (Bun) | 166,801 ± 944 | 163,431 ± 11,553 | 147,380 ± 12,958 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Hello World — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 213450
    line [185708, 182195, 186929]
    line [192534, 191298, 194038]
    line [193576, 190653, 179490]
    line [157762, 149001, 136640]
    line [166801, 163431, 147380]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 2. JSON Serialization — `json-serialize` · like-for-like

_JSON serialization performance with moderate payload (~200 bytes)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | NextRush (Bun) | 193,371 ± 995 | 0.51% | 5.17ms | 5.88ms | 6.21ms | 10.12ms | +4.5% | 1.045 | 1.038–1.052 |
| =2 ≈ | Raw Bun *(baseline)* | 185,054 ± 952 | 0.51% | 5.44ms | 6.02ms | 6.26ms | 10.27ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | Elysia (Bun) | 158,331 ± 27,032 | 17.07% | 7.16ms | 8.29ms | 9.09ms | 9.90ms | -14.4% | 0.856 | 0.737–1.019 |
| 4 | NextRush (Bun class) | 156,931 ± 11,529 | 7.35% | 6.37ms | 7.44ms | 7.93ms | 9.47ms | -15.2% | 0.848 | 0.787–0.909 |
| 5 | Hono (Bun) | 131,516 ± 8,252 | 6.27% | 8.08ms | 9.08ms | 9.43ms | 10.71ms | -28.9% | 0.711 | 0.662–0.744 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 1024 connections"
    x-axis ["NextRush (Bun)", "Raw Bun", "Elysia (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 212710
    bar [193371, 185054, 158331, 156931, 131516]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 181,359 ± 510 | 181,300 ± 1,238 | 185,054 ± 952 | 0 |
| NextRush (Bun) | 189,991 ± 603 | 188,390 ± 756 | 193,371 ± 995 | 0 |
| NextRush (Bun class) | 170,135 ± 8,519 | 164,954 ± 8,230 | 156,931 ± 11,529 | 0 |
| Hono (Bun) | 143,030 ± 2,179 | 139,008 ± 12,202 | 131,516 ± 8,252 | 0 |
| Elysia (Bun) | 162,072 ± 578 | 156,222 ± 5,912 | 158,331 ± 27,032 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "JSON Serialization — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 212710
    line [181359, 181300, 185054]
    line [189991, 188390, 193371]
    line [170135, 164954, 156931]
    line [143030, 139008, 131516]
    line [162072, 156222, 158331]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 3. Route Parameters — `route-params` · like-for-like

_Router parameter extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | Raw Bun *(baseline)* | 178,285 ± 469 | 0.26% | 5.64ms | 6.26ms | 6.50ms | 10.98ms | baseline | 1.000 | 1.000–1.000 |
| =1 ≈ | Elysia (Bun) | 165,134 ± 24,841 | 15.04% | 5.57ms | 6.44ms | 6.87ms | 10.12ms | -7.4% | 0.926 | 0.765–1.008 |
| =3 ≈ | NextRush (Bun class) | 156,307 ± 14,793 | 9.46% | 6.18ms | 7.19ms | 7.67ms | 9.89ms | -12.3% | 0.877 | 0.783–0.941 |
| =3 | NextRush (Bun) | 154,197 ± 1,890 | 1.23% | 6.40ms | 8.13ms | 8.85ms | 10.06ms | -13.5% | 0.865 | 0.855–0.875 |
| 5 | Hono (Bun) | 124,939 ± 19,287 | 15.44% | 8.88ms | 9.80ms | 10.21ms | 12.20ms | -29.9% | 0.701 | 0.637–0.825 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 1024 connections"
    x-axis ["Raw Bun", "Elysia (Bun)", "NextRush (Bun class)", "NextRush (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 196120
    bar [178285, 165134, 156307, 154197, 124939]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 173,432 ± 950 | 171,486 ± 340 | 178,285 ± 469 | 0 |
| NextRush (Bun) | 170,824 ± 6,735 | 151,477 ± 5,946 | 154,197 ± 1,890 | 0 |
| NextRush (Bun class) | 160,038 ± 5,797 | 160,072 ± 6,250 | 156,307 ± 14,793 | 0 |
| Hono (Bun) | 137,109 ± 6,689 | 123,336 ± 2,787 | 124,939 ± 19,287 | 0 |
| Elysia (Bun) | 151,553 ± 172 | 143,906 ± 4,703 | 165,134 ± 24,841 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Route Parameters — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 196120
    line [173432, 171486, 178285]
    line [170824, 151477, 154197]
    line [160038, 160072, 156307]
    line [137109, 123336, 124939]
    line [151553, 143906, 165134]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 4. Query Strings — `query-string` · like-for-like

_Query string parsing performance_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 138,615 ± 521 | 0.38% | 7.33ms | 7.88ms | 8.15ms | 11.88ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Bun) | 119,762 ± 15,599 | 13.02% | 9.17ms | 11.09ms | 11.51ms | 12.79ms | -13.6% | 0.864 | 0.781–0.992 |
| =2 ≈ | Elysia (Bun) | 111,451 ± 10,485 | 9.41% | 9.69ms | 10.73ms | 11.25ms | 12.44ms | -19.6% | 0.804 | 0.747–0.890 |
| 4 | NextRush (Bun class) | 104,288 ± 4,096 | 3.93% | 10.16ms | 11.20ms | 11.72ms | 12.81ms | -24.8% | 0.752 | 0.721–0.776 |
| 5 | Hono (Bun) | 91,706 ± 225 | 0.25% | 11.24ms | 11.86ms | 12.28ms | 12.95ms | -33.8% | 0.662 | 0.659–0.665 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 1024 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "Elysia (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 152480
    bar [138615, 119762, 111451, 104288, 91706]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 135,657 ± 379 | 135,427 ± 330 | 138,615 ± 521 | 0 |
| NextRush (Bun) | 117,332 ± 2,132 | 128,379 ± 10,712 | 119,762 ± 15,599 | 0 |
| NextRush (Bun class) | 121,954 ± 6,976 | 108,207 ± 5,698 | 104,288 ± 4,096 | 0 |
| Hono (Bun) | 106,992 ± 9,656 | 98,978 ± 7,081 | 91,706 ± 225 | 0 |
| Elysia (Bun) | 115,782 ± 141 | 107,426 ± 255 | 111,451 ± 10,485 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Query Strings — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 152480
    line [135657, 135427, 138615]
    line [117332, 128379, 119762]
    line [121954, 108207, 104288]
    line [106992, 98978, 91706]
    line [115782, 107426, 111451]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 5. POST JSON — `post-json` · like-for-like

_Request body parsing + JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 138,869 ± 850 | 0.61% | 7.27ms | 7.90ms | 8.16ms | 12.58ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | Elysia (Bun) | 113,676 ± 18,176 | 15.99% | 9.34ms | 10.70ms | 11.32ms | 12.66ms | -18.1% | 0.819 | 0.699–0.956 |
| =2 | Hono (Bun) | 111,311 ± 3,059 | 2.75% | 9.15ms | 9.93ms | 10.25ms | 13.66ms | -19.8% | 0.802 | 0.780–0.824 |
| =2 ≈ | NextRush (Bun) | 104,224 ± 447 | 0.43% | 10.14ms | 11.38ms | 11.91ms | 12.53ms | -24.9% | 0.751 | 0.745–0.756 |
| =2 | NextRush (Bun class) | 101,991 ± 3,400 | 3.33% | 10.27ms | 11.60ms | 12.35ms | 12.97ms | -26.6% | 0.734 | 0.709–0.754 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 1024 connections"
    x-axis ["Raw Bun", "Elysia (Bun)", "Hono (Bun)", "NextRush (Bun)", "NextRush (Bun class)"]
    y-axis "Requests/sec" 0 --> 152760
    bar [138869, 113676, 111311, 104224, 101991]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 134,832 ± 687 | 134,246 ± 246 | 138,869 ± 850 | 0 |
| NextRush (Bun) | 112,433 ± 713 | 106,099 ± 1,098 | 104,224 ± 447 | 0 |
| NextRush (Bun class) | 114,486 ± 8,478 | 117,964 ± 13,232 | 101,991 ± 3,400 | 0 |
| Hono (Bun) | 98,929 ± 2,586 | 96,221 ± 9,550 | 111,311 ± 3,059 | 0 |
| Elysia (Bun) | 106,685 ± 81 | 99,808 ± 484 | 113,676 ± 18,176 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "POST JSON — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 152760
    line [134832, 134246, 138869]
    line [112433, 106099, 104224]
    line [114486, 117964, 101991]
    line [98929, 96221, 111311]
    line [106685, 99808, 113676]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 6. Realistic API — `realistic-api` · like-for-like

_Production-style API endpoint combining 2 middleware layers, 2 route params, 2 query params, auth/request header inspection, and structured JSON serialization_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 137,480 ± 228 | 0.17% | 7.30ms | 7.99ms | 8.23ms | 13.51ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Bun) | 110,811 ± 6,413 | 5.79% | 8.94ms | 10.97ms | 11.58ms | 13.69ms | -19.4% | 0.806 | 0.754–0.844 |
| =2 | NextRush (Bun class) | 106,282 ± 1,392 | 1.31% | 9.61ms | 11.47ms | 12.08ms | 13.86ms | -22.7% | 0.773 | 0.762–0.781 |
| 4 | Elysia (Bun) | 99,027 ± 1,569 | 1.58% | 10.17ms | 11.44ms | 11.99ms | 12.37ms | -28.0% | 0.720 | 0.708–0.731 |
| 5 | Hono (Bun) | 77,985 ± 286 | 0.37% | 13.15ms | 13.75ms | 14.24ms | 14.90ms | -43.3% | 0.567 | 0.565–0.569 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 1024 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Elysia (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 151230
    bar [137480, 110811, 106282, 99027, 77985]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 132,080 ± 639 | 133,938 ± 927 | 137,480 ± 228 | 0 |
| NextRush (Bun) | 113,187 ± 1,042 | 115,085 ± 2,163 | 110,811 ± 6,413 | 0 |
| NextRush (Bun class) | 108,654 ± 1,584 | 108,056 ± 1,964 | 106,282 ± 1,392 | 0 |
| Hono (Bun) | 86,436 ± 3,139 | 85,316 ± 7,938 | 77,985 ± 286 | 0 |
| Elysia (Bun) | 115,883 ± 9,946 | 102,717 ± 740 | 99,027 ± 1,569 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Realistic API — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 151230
    line [132080, 133938, 137480]
    line [113187, 115085, 110811]
    line [108654, 108056, 106282]
    line [86436, 85316, 77985]
    line [115883, 102717, 99027]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 7. Header Heavy — `header-heavy` · like-for-like

_Request header access with a realistic 12-header request; the handler reads two of them_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | NextRush (Bun) | 160,407 ± 682 | 0.42% | 6.24ms | 7.11ms | 7.53ms | 12.30ms | +2.7% | 1.027 | 1.022–1.031 |
| 2 | Raw Bun *(baseline)* | 156,253 ± 386 | 0.25% | 6.44ms | 7.07ms | 7.34ms | 12.72ms | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Bun class) | 116,556 ± 6,450 | 5.53% | 9.19ms | 10.52ms | 11.25ms | 12.38ms | -25.4% | 0.746 | 0.702–0.783 |
| 4 | Elysia (Bun) | 99,570 ± 461 | 0.46% | 10.15ms | 11.39ms | 11.95ms | 12.30ms | -36.3% | 0.637 | 0.634–0.641 |
| 5 | Hono (Bun) | 98,314 ± 179 | 0.18% | 10.35ms | 11.31ms | 11.71ms | 12.30ms | -37.1% | 0.629 | 0.628–0.631 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Header Heavy — RPS @ 1024 connections"
    x-axis ["NextRush (Bun)", "Raw Bun", "NextRush (Bun class)", "Elysia (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 176450
    bar [160407, 156253, 116556, 99570, 98314]
```

<details>
<summary>All concurrency levels — Header Heavy</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 150,931 ± 592 | 152,436 ± 361 | 156,253 ± 386 | 0 |
| NextRush (Bun) | 128,236 ± 3,124 | 136,439 ± 15,008 | 160,407 ± 682 | 0 |
| NextRush (Bun class) | 138,702 ± 2,583 | 124,341 ± 3,934 | 116,556 ± 6,450 | 0 |
| Hono (Bun) | 115,592 ± 8,725 | 106,142 ± 5,875 | 98,314 ± 179 | 0 |
| Elysia (Bun) | 123,786 ± 11,420 | 103,500 ± 674 | 99,570 ± 461 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Header Heavy — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 176450
    line [150931, 152436, 156253]
    line [128236, 136439, 160407]
    line [138702, 124341, 116556]
    line [115592, 106142, 98314]
    line [123786, 103500, 99570]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 8. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 163,288 ± 741 | 0.45% | 6.17ms | 6.78ms | 7.05ms | 11.88ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Bun) | 156,841 ± 89 | 0.06% | 6.37ms | 7.27ms | 7.65ms | 11.44ms | -3.9% | 0.961 | 0.956–0.965 |
| =3 ≈ | NextRush (Bun class) | 123,811 ± 15,815 | 12.77% | 7.92ms | 9.33ms | 9.89ms | 12.68ms | -24.2% | 0.758 | 0.653–0.841 |
| =3 | Elysia (Bun) | 123,027 ± 436 | 0.35% | 8.17ms | 9.48ms | 10.19ms | 11.05ms | -24.7% | 0.753 | 0.750–0.757 |
| 5 | Hono (Bun) | 92,336 ± 6,944 | 7.52% | 11.54ms | 12.32ms | 12.75ms | 13.24ms | -43.5% | 0.565 | 0.530–0.611 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 1024 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Elysia (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 179620
    bar [163288, 156841, 123811, 123027, 92336]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 160,070 ± 1,171 | 158,101 ± 944 | 163,288 ± 741 | 0 |
| NextRush (Bun) | 153,153 ± 247 | 153,357 ± 606 | 156,841 ± 89 | 0 |
| NextRush (Bun class) | 116,013 ± 4,496 | 108,661 ± 5,420 | 123,811 ± 15,815 | 0 |
| Hono (Bun) | 94,631 ± 3,205 | 87,172 ± 611 | 92,336 ± 6,944 | 0 |
| Elysia (Bun) | 145,362 ± 2,637 | 132,464 ± 409 | 123,027 ± 436 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Middleware Stack — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 179620
    line [160070, 158101, 163288]
    line [153153, 153357, 156841]
    line [116013, 108661, 123811]
    line [94631, 87172, 92336]
    line [145362, 132464, 123027]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 9. Error Handling — `error-handling` · ⚠️ idiomatic

_Uncaught throw routed through each framework's idiomatic error handler (raw-node uses a local catch — it has no pipeline). Returns 500. Mechanisms differ._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 173,032 ± 339 | 0.2% | 5.82ms | 6.45ms | 6.72ms | 11.25ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Bun) | 169,511 ± 123 | 0.07% | 5.89ms | 6.82ms | 7.35ms | 11.45ms | -2.0% | 0.980 | 0.978–0.981 |
| 3 | NextRush (Bun class) | 131,274 ± 3,171 | 2.42% | 7.92ms | 9.24ms | 10.39ms | 11.26ms | -24.1% | 0.759 | 0.741–0.777 |
| =4 ≈ | Hono (Bun) | 114,085 ± 2,928 | 2.57% | 8.91ms | 10.00ms | 10.39ms | 11.77ms | -34.1% | 0.659 | 0.647–0.678 |
| =4 | Elysia (Bun) | 113,245 ± 419 | 0.37% | 8.88ms | 10.29ms | 10.98ms | 11.96ms | -34.6% | 0.654 | 0.652–0.657 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Error Handling — RPS @ 1024 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)", "Elysia (Bun)"]
    y-axis "Requests/sec" 0 --> 190340
    bar [173032, 169511, 131274, 114085, 113245]
```

<details>
<summary>All concurrency levels — Error Handling</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 170,046 ± 458 | 168,223 ± 508 | 173,032 ± 339 | 30,689,913 |
| NextRush (Bun) | 165,955 ± 1,113 | 165,259 ± 744 | 169,511 ± 123 | 30,055,074 |
| NextRush (Bun class) | 143,889 ± 3,834 | 139,045 ± 5,607 | 131,274 ± 3,171 | 24,865,598 |
| Hono (Bun) | 129,861 ± 797 | 126,548 ± 11,830 | 114,085 ± 2,928 | 22,242,405 |
| Elysia (Bun) | 136,941 ± 5,313 | 121,288 ± 233 | 113,245 ± 419 | 22,301,577 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Error Handling — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 190340
    line [170046, 168223, 173032]
    line [165955, 165259, 169511]
    line [143889, 139045, 131274]
    line [129861, 126548, 114085]
    line [136941, 121288, 113245]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 10. Large JSON — `large-json` · like-for-like

_Large payload serialization (~5KB JSON array)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | NextRush (Bun) | 49,156 ± 939 | 1.91% | 20.88ms | 21.70ms | 22.19ms | 22.98ms | +0.3% | 1.003 | 0.979–1.026 |
| =1 | Raw Bun *(baseline)* | 48,998 ± 928 | 1.89% | 21.03ms | 21.73ms | 22.11ms | 23.58ms | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Bun class) | 46,832 ± 1,535 | 3.28% | 21.35ms | 25.73ms | 26.31ms | 27.14ms | -4.4% | 0.956 | 0.924–0.988 |
| =4 ≈ | Elysia (Bun) | 42,457 ± 42 | 0.1% | 24.09ms | 24.88ms | 25.57ms | 26.11ms | -13.3% | 0.867 | 0.848–0.877 |
| =4 | Hono (Bun) | 41,494 ± 3,256 | 7.85% | 26.20ms | 27.05ms | 27.45ms | 28.19ms | -15.3% | 0.847 | 0.796–0.921 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Large JSON — RPS @ 1024 connections"
    x-axis ["NextRush (Bun)", "Raw Bun", "NextRush (Bun class)", "Elysia (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 54080
    bar [49156, 48998, 46832, 42457, 41494]
```

<details>
<summary>All concurrency levels — Large JSON</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 51,435 ± 88 | 51,744 ± 195 | 48,998 ± 928 | 0 |
| NextRush (Bun) | 51,669 ± 134 | 51,770 ± 89 | 49,156 ± 939 | 0 |
| NextRush (Bun class) | 44,947 ± 1,971 | 45,779 ± 2,283 | 46,832 ± 1,535 | 0 |
| Hono (Bun) | 43,873 ± 2,146 | 42,513 ± 361 | 41,494 ± 3,256 | 0 |
| Elysia (Bun) | 47,655 ± 1,219 | 47,657 ± 2,274 | 42,457 ± 42 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Large JSON — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 56950
    line [51435, 51744, 48998]
    line [51669, 51770, 49156]
    line [44947, 45779, 46832]
    line [43873, 42513, 41494]
    line [47655, 47657, 42457]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 11. Static File — `static-file` · ⚠️ idiomatic

_Serves a small static file through each framework's own static-file middleware. Header-set divergence across frameworks (accept-ranges, cache-control, etag, last-modified are present in some servers and not others) means this is each framework's own idiomatic mechanism, not verified byte-identical work — like `middleware-stack` and `error-handling`, it is scored separately rather than folded into the headline score._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | Raw Bun *(baseline)* | 183,706 ± 3,270 | 1.78% | 5.44ms | 6.10ms | 6.45ms | 10.52ms | baseline | 1.000 | 1.000–1.000 |
| =1 | NextRush (Bun) | 180,518 ± 586 | 0.32% | 5.51ms | 6.64ms | 7.20ms | 10.58ms | -1.7% | 0.983 | 0.970–1.002 |
| =3 ≈ | NextRush (Bun class) | 148,268 ± 14,860 | 10.02% | 7.29ms | 8.50ms | 9.62ms | 10.51ms | -19.3% | 0.807 | 0.740–0.884 |
| =3 | Elysia (Bun) | 135,911 ± 4,076 | 3% | 7.48ms | 9.04ms | 9.71ms | 10.49ms | -26.0% | 0.740 | 0.719–0.765 |
| 5 | Hono (Bun) | 124,353 ± 343 | 0.28% | 8.12ms | 9.10ms | 9.54ms | 10.95ms | -32.3% | 0.677 | 0.668–0.690 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Static File — RPS @ 1024 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Elysia (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 202080
    bar [183706, 180518, 148268, 135911, 124353]
```

<details>
<summary>All concurrency levels — Static File</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 187,203 ± 1,337 | 183,789 ± 673 | 183,706 ± 3,270 | 0 |
| NextRush (Bun) | 179,922 ± 1,232 | 178,809 ± 409 | 180,518 ± 586 | 0 |
| NextRush (Bun class) | 174,451 ± 2,216 | 158,878 ± 12,782 | 148,268 ± 14,860 | 0 |
| Hono (Bun) | 143,747 ± 881 | 147,050 ± 12,201 | 124,353 ± 343 | 0 |
| Elysia (Bun) | 156,767 ± 1,395 | 155,334 ± 14,791 | 135,911 ± 4,076 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Static File — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 205930
    line [187203, 183789, 183706]
    line [179922, 178809, 180518]
    line [174451, 158878, 148268]
    line [143747, 147050, 124353]
    line [156767, 155334, 135911]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 12. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 164,129 ± 1,437 | 0.88% | 6.13ms | 6.83ms | 7.13ms | 10.85ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Bun) | 159,324 ± 1,125 | 0.71% | 6.28ms | 7.40ms | 7.97ms | 10.30ms | -2.9% | 0.971 | 0.961–0.981 |
| =3 ≈ | Elysia (Bun) | 134,499 ± 8,833 | 6.57% | 7.54ms | 8.98ms | 10.02ms | 10.97ms | -18.1% | 0.819 | 0.773–0.876 |
| =3 | NextRush (Bun class) | 128,480 ± 9,611 | 7.48% | 8.09ms | 9.52ms | 10.65ms | 11.62ms | -21.7% | 0.783 | 0.719–0.832 |
| 5 | Hono (Bun) | 102,572 ± 546 | 0.53% | 9.94ms | 10.80ms | 11.16ms | 11.74ms | -37.5% | 0.625 | 0.619–0.631 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 1024 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "Elysia (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 180550
    bar [164129, 159324, 134499, 128480, 102572]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 165,087 ± 1,651 | 163,830 ± 1,064 | 164,129 ± 1,437 | 0 |
| NextRush (Bun) | 157,753 ± 360 | 157,155 ± 278 | 159,324 ± 1,125 | 0 |
| NextRush (Bun class) | 138,157 ± 4,026 | 132,693 ± 6,125 | 128,480 ± 9,611 | 0 |
| Hono (Bun) | 122,740 ± 10,454 | 113,317 ± 8,446 | 102,572 ± 546 | 0 |
| Elysia (Bun) | 144,410 ± 769 | 134,244 ± 601 | 134,499 ± 8,833 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "High Params (8) — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 181600
    line [165087, 163830, 164129]
    line [157753, 157155, 159324]
    line [138157, 132693, 128480]
    line [122740, 113317, 102572]
    line [144410, 134244, 134499]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 13. Unicode & Emoji Route — `unicode-emoji` · like-for-like

_Percent-encoded UTF-8 emoji and Bengali route matching + param decoding_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | NextRush (Bun) | 157,365 ± 909 | 0.58% | 6.35ms | 7.46ms | 7.91ms | 12.47ms | +4.0% | 1.040 | 1.033–1.047 |
| 2 | Raw Bun *(baseline)* | 151,363 ± 739 | 0.49% | 6.68ms | 7.42ms | 7.81ms | 11.01ms | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Bun class) | 117,407 ± 9,879 | 8.41% | 8.93ms | 10.59ms | 11.21ms | 12.03ms | -22.4% | 0.776 | 0.735–0.850 |
| 4 | Elysia (Bun) | 108,869 ± 955 | 0.88% | 9.21ms | 10.81ms | 11.35ms | 12.14ms | -28.1% | 0.719 | 0.713–0.726 |
| 5 | Hono (Bun) | 104,475 ± 6,162 | 5.9% | 10.08ms | 11.36ms | 11.86ms | 12.52ms | -31.0% | 0.690 | 0.644–0.718 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Unicode & Emoji Route — RPS @ 1024 connections"
    x-axis ["NextRush (Bun)", "Raw Bun", "NextRush (Bun class)", "Elysia (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 173110
    bar [157365, 151363, 117407, 108869, 104475]
```

<details>
<summary>All concurrency levels — Unicode & Emoji Route</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Bun | 150,935 ± 561 | 150,880 ± 791 | 151,363 ± 739 | 0 |
| NextRush (Bun) | 151,430 ± 682 | 152,537 ± 580 | 157,365 ± 909 | 0 |
| NextRush (Bun class) | 134,559 ± 10,601 | 123,642 ± 8,380 | 117,407 ± 9,879 | 0 |
| Hono (Bun) | 112,665 ± 5,339 | 100,880 ± 532 | 104,475 ± 6,162 | 0 |
| Elysia (Bun) | 122,965 ± 1,190 | 114,813 ± 529 | 108,869 ± 955 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7'
---
xychart-beta
    title "Unicode & Emoji Route — concurrency scaling"
    x-axis "Concurrent connections" ["256", "512", "1024"]
    y-axis "Requests/sec" 0 --> 173110
    line [150935, 150880, 151363]
    line [151430, 152537, 157365]
    line [134559, 123642, 117407]
    line [112665, 100880, 104475]
    line [122965, 114813, 108869]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

## Latency @ 1024 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Header Heavy | Middleware Stack | Error Handling | Large JSON | Static File | High Params (8) | Unicode & Emoji Route |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Raw Bun | 6.29ms | 6.26ms | 6.50ms | 8.15ms | 8.16ms | 8.23ms | 7.34ms | 7.05ms | 6.72ms | 22.11ms | 6.45ms | 7.13ms | 7.81ms |
| NextRush (Bun) | 6.28ms | 6.21ms | 8.85ms | 11.51ms | 11.91ms | 11.58ms | 7.53ms | 7.65ms | 7.35ms | 22.19ms | 7.20ms | 7.97ms | 7.91ms |
| NextRush (Bun class) | 7.13ms | 7.93ms | 7.67ms | 11.72ms | 12.35ms | 12.08ms | 11.25ms | 9.89ms | 10.39ms | 26.31ms | 9.62ms | 10.65ms | 11.21ms |
| Hono (Bun) | 8.94ms | 9.43ms | 10.21ms | 12.28ms | 10.25ms | 14.24ms | 11.71ms | 12.75ms | 10.39ms | 27.45ms | 9.54ms | 11.16ms | 11.86ms |
| Elysia (Bun) | 9.02ms | 9.09ms | 6.87ms | 11.25ms | 11.32ms | 11.99ms | 11.95ms | 10.19ms | 10.98ms | 25.57ms | 9.71ms | 10.02ms | 11.35ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 1024 connections"
    x-axis ["NextRush (Bun)", "Raw Bun", "NextRush (Bun class)", "Hono (Bun)", "Elysia (Bun)"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 10
    bar [6.28, 6.29, 7.13, 8.94, 9.02]
```

### Throughput against latency

Positions are relative to the frameworks in this run — the axes are normalized to the run's own minimum and maximum, so a point moving between runs means the field changed, not that absolute performance did.

```mermaid
quadrantChart
    title Hello World — throughput vs p99 latency @ 1024 connections
    x-axis Lower throughput --> Higher throughput
    y-axis Higher p99 latency --> Lower p99 latency
    quadrant-1 Fast and responsive
    quadrant-2 Responsive but slower
    quadrant-3 Slower and less responsive
    quadrant-4 High throughput, higher latency
    NextRush (Bun): [0.9, 0.9]
    Raw Bun: [0.8, 0.9]
    NextRush (Bun class): [0.7, 0.65]
    Elysia (Bun): [0.25, 0.1]
    Hono (Bun): [0.1, 0.12]
```

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Bun | 54.7 MB | 45.1 MB | 95.8% | 110% | 99.9% | — | — |
| NextRush (Bun) | 65.9 MB | 55.4 MB | 98% | 127.5% | 99.9% | — | — |
| NextRush (Bun class) | 68.6 MB | 58.1 MB | 99.1% | 125.7% | 99.9% | — | — |
| Hono (Bun) | 62.3 MB | 51.6 MB | 98.8% | 117.9% | 99.9% | — | — |
| Elysia (Bun) | 63.6 MB | 53.9 MB | 98.2% | 110% | 99.9% | — | — |

### Raw Bun

| Metric | Value |
|---|---|
| RSS peak | 54.7 MB |
| RSS avg | 45.1 MB |
| RSS min / max | 31.4 MB / 54.7 MB |
| CPU avg / peak | 95.8% / 110% |
| Samples | 5240 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Bun)

| Metric | Value |
|---|---|
| RSS peak | 65.9 MB |
| RSS avg | 55.4 MB |
| RSS min / max | 41.5 MB / 65.9 MB |
| CPU avg / peak | 98% / 127.5% |
| Samples | 5230 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Bun class)

| Metric | Value |
|---|---|
| RSS peak | 68.6 MB |
| RSS avg | 58.1 MB |
| RSS min / max | 43.6 MB / 68.6 MB |
| CPU avg / peak | 99.1% / 125.7% |
| Samples | 5205 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Hono (Bun)

| Metric | Value |
|---|---|
| RSS peak | 62.3 MB |
| RSS avg | 51.6 MB |
| RSS min / max | 37.2 MB / 62.3 MB |
| CPU avg / peak | 98.8% / 117.9% |
| Samples | 5168 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Elysia (Bun)

| Metric | Value |
|---|---|
| RSS peak | 63.6 MB |
| RSS avg | 53.9 MB |
| RSS min / max | 40.3 MB / 63.6 MB |
| CPU avg / peak | 98.2% / 110% |
| Samples | 5195 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Bun | 186,929 | 95.8% | 1951 | 54.7 MB | 3417 |
| NextRush (Bun) | 194,038 | 98% | 1980 | 65.9 MB | 2944 |
| NextRush (Bun class) | 179,490 | 99.1% | 1811 | 68.6 MB | 2616 |
| Hono (Bun) | 136,640 | 98.8% | 1383 | 62.3 MB | 2193 |
| Elysia (Bun) | 147,380 | 98.2% | 1501 | 63.6 MB | 2317 |

RPS is Hello World's figure at 1024 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Bun — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 185,708 ± 1,413 | 0.76% | 1.29ms | 2.45ms | 2.64ms | 3.20ms | 3 | 0 |
| Hello World | 512 | 182,195 ± 1,678 | 0.92% | 2.75ms | 3.25ms | 5.29ms | 5.89ms | 3 | 0 |
| Hello World | 1024 | 186,929 ± 984 | 0.53% | 5.39ms | 5.98ms | 6.29ms | 10.46ms | 3 | 0 |
| JSON Serialization | 256 | 181,359 ± 510 | 0.28% | 1.32ms | 2.48ms | 2.71ms | 3.26ms | 3 | 0 |
| JSON Serialization | 512 | 181,300 ± 1,238 | 0.68% | 2.75ms | 3.28ms | 5.38ms | 5.96ms | 3 | 0 |
| JSON Serialization | 1024 | 185,054 ± 952 | 0.51% | 5.44ms | 6.02ms | 6.26ms | 10.27ms | 3 | 0 |
| Route Parameters | 256 | 173,432 ± 950 | 0.55% | 1.39ms | 2.55ms | 2.84ms | 3.43ms | 3 | 0 |
| Route Parameters | 512 | 171,486 ± 340 | 0.2% | 2.91ms | 3.47ms | 5.68ms | 6.30ms | 3 | 0 |
| Route Parameters | 1024 | 178,285 ± 469 | 0.26% | 5.64ms | 6.26ms | 6.50ms | 10.98ms | 3 | 0 |
| Query Strings | 256 | 135,657 ± 379 | 0.28% | 1.76ms | 2.50ms | 3.70ms | 4.17ms | 3 | 0 |
| Query Strings | 512 | 135,427 ± 330 | 0.24% | 3.65ms | 4.25ms | 7.03ms | 7.84ms | 3 | 0 |
| Query Strings | 1024 | 138,615 ± 521 | 0.38% | 7.33ms | 7.88ms | 8.15ms | 11.88ms | 3 | 0 |
| POST JSON | 256 | 134,832 ± 687 | 0.51% | 1.78ms | 2.59ms | 3.65ms | 4.22ms | 3 | 0 |
| POST JSON | 512 | 134,246 ± 246 | 0.18% | 3.71ms | 4.31ms | 7.25ms | 7.94ms | 3 | 0 |
| POST JSON | 1024 | 138,869 ± 850 | 0.61% | 7.27ms | 7.90ms | 8.16ms | 12.58ms | 3 | 0 |
| Realistic API | 256 | 132,080 ± 639 | 0.48% | 1.82ms | 2.59ms | 3.76ms | 4.34ms | 3 | 0 |
| Realistic API | 512 | 133,938 ± 927 | 0.69% | 3.70ms | 4.35ms | 7.21ms | 7.99ms | 3 | 0 |
| Realistic API | 1024 | 137,480 ± 228 | 0.17% | 7.30ms | 7.99ms | 8.23ms | 13.51ms | 3 | 0 |
| Header Heavy | 256 | 150,931 ± 592 | 0.39% | 1.59ms | 2.50ms | 3.27ms | 3.81ms | 3 | 0 |
| Header Heavy | 512 | 152,436 ± 361 | 0.24% | 3.26ms | 3.82ms | 6.37ms | 7.03ms | 3 | 0 |
| Header Heavy | 1024 | 156,253 ± 386 | 0.25% | 6.44ms | 7.07ms | 7.34ms | 12.72ms | 3 | 0 |
| Middleware Stack | 256 | 160,070 ± 1,171 | 0.73% | 1.50ms | 2.46ms | 3.06ms | 3.64ms | 3 | 0 |
| Middleware Stack | 512 | 158,101 ± 944 | 0.6% | 3.15ms | 3.72ms | 6.13ms | 6.80ms | 3 | 0 |
| Middleware Stack | 1024 | 163,288 ± 741 | 0.45% | 6.17ms | 6.78ms | 7.05ms | 11.88ms | 3 | 0 |
| Error Handling | 256 | 170,046 ± 458 | 0.27% | 1.41ms | 2.62ms | 2.89ms | 3.47ms | 3 | 10,205,594 |
| Error Handling | 512 | 168,223 ± 508 | 0.3% | 2.97ms | 3.52ms | 5.74ms | 6.41ms | 3 | 10,097,140 |
| Error Handling | 1024 | 173,032 ± 339 | 0.2% | 5.82ms | 6.45ms | 6.72ms | 11.25ms | 3 | 10,387,179 |
| Large JSON | 256 | 51,435 ± 88 | 0.17% | 4.74ms | 5.41ms | 9.80ms | 10.14ms | 3 | 0 |
| Large JSON | 512 | 51,744 ± 195 | 0.38% | 9.88ms | 10.25ms | 10.95ms | 19.92ms | 3 | 0 |
| Large JSON | 1024 | 48,998 ± 928 | 1.89% | 21.03ms | 21.73ms | 22.11ms | 23.58ms | 3 | 0 |
| Static File | 256 | 187,203 ± 1,337 | 0.71% | 1.28ms | 2.43ms | 2.62ms | 3.17ms | 3 | 0 |
| Static File | 512 | 183,789 ± 673 | 0.37% | 2.71ms | 3.22ms | 5.31ms | 5.87ms | 3 | 0 |
| Static File | 1024 | 183,706 ± 3,270 | 1.78% | 5.44ms | 6.10ms | 6.45ms | 10.52ms | 3 | 0 |
| High Params (8) | 256 | 165,087 ± 1,651 | 1% | 1.46ms | 2.55ms | 3.01ms | 3.65ms | 3 | 0 |
| High Params (8) | 512 | 163,830 ± 1,064 | 0.65% | 3.02ms | 3.68ms | 5.94ms | 6.66ms | 3 | 0 |
| High Params (8) | 1024 | 164,129 ± 1,437 | 0.88% | 6.13ms | 6.83ms | 7.13ms | 10.85ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 150,935 ± 561 | 0.37% | 1.59ms | 2.59ms | 3.28ms | 3.91ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 150,880 ± 791 | 0.52% | 3.29ms | 3.92ms | 6.42ms | 7.16ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 151,363 ± 739 | 0.49% | 6.68ms | 7.42ms | 7.81ms | 11.01ms | 3 | 0 |

</details>

<details>
<summary>NextRush (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 192,534 ± 1,928 | 1% | 1.24ms | 2.34ms | 2.57ms | 3.35ms | 3 | 0 |
| Hello World | 512 | 191,298 ± 1,531 | 0.8% | 2.59ms | 3.20ms | 5.02ms | 5.73ms | 3 | 0 |
| Hello World | 1024 | 194,038 ± 686 | 0.35% | 5.17ms | 5.96ms | 6.28ms | 10.02ms | 3 | 0 |
| JSON Serialization | 256 | 189,991 ± 603 | 0.32% | 1.25ms | 2.38ms | 2.60ms | 3.34ms | 3 | 0 |
| JSON Serialization | 512 | 188,390 ± 756 | 0.4% | 2.63ms | 3.25ms | 5.15ms | 5.85ms | 3 | 0 |
| JSON Serialization | 1024 | 193,371 ± 995 | 0.51% | 5.17ms | 5.88ms | 6.21ms | 10.12ms | 3 | 0 |
| Route Parameters | 256 | 170,824 ± 6,735 | 3.94% | 1.37ms | 2.55ms | 2.83ms | 3.57ms | 3 | 0 |
| Route Parameters | 512 | 151,477 ± 5,946 | 3.93% | 3.31ms | 4.19ms | 5.08ms | 7.27ms | 3 | 0 |
| Route Parameters | 1024 | 154,197 ± 1,890 | 1.23% | 6.40ms | 8.13ms | 8.85ms | 10.06ms | 3 | 0 |
| Query Strings | 256 | 117,332 ± 2,132 | 1.82% | 2.08ms | 3.07ms | 4.31ms | 5.20ms | 3 | 0 |
| Query Strings | 512 | 128,379 ± 10,712 | 8.34% | 3.65ms | 4.42ms | 6.92ms | 8.02ms | 3 | 0 |
| Query Strings | 1024 | 119,762 ± 15,599 | 13.02% | 9.17ms | 11.09ms | 11.51ms | 12.79ms | 3 | 0 |
| POST JSON | 256 | 112,433 ± 713 | 0.63% | 2.18ms | 3.20ms | 4.49ms | 5.44ms | 3 | 0 |
| POST JSON | 512 | 106,099 ± 1,098 | 1.04% | 4.86ms | 5.86ms | 6.62ms | 10.24ms | 3 | 0 |
| POST JSON | 1024 | 104,224 ± 447 | 0.43% | 10.14ms | 11.38ms | 11.91ms | 12.53ms | 3 | 0 |
| Realistic API | 256 | 113,187 ± 1,042 | 0.92% | 2.16ms | 3.23ms | 4.46ms | 5.46ms | 3 | 0 |
| Realistic API | 512 | 115,085 ± 2,163 | 1.88% | 4.34ms | 5.53ms | 6.57ms | 9.60ms | 3 | 0 |
| Realistic API | 1024 | 110,811 ± 6,413 | 5.79% | 8.94ms | 10.97ms | 11.58ms | 13.69ms | 3 | 0 |
| Header Heavy | 256 | 128,236 ± 3,124 | 2.44% | 1.90ms | 2.90ms | 3.92ms | 4.85ms | 3 | 0 |
| Header Heavy | 512 | 136,439 ± 15,008 | 11% | 4.03ms | 5.08ms | 6.20ms | 8.74ms | 3 | 0 |
| Header Heavy | 1024 | 160,407 ± 682 | 0.42% | 6.24ms | 7.11ms | 7.53ms | 12.30ms | 3 | 0 |
| Middleware Stack | 256 | 153,153 ± 247 | 0.16% | 1.55ms | 2.81ms | 3.22ms | 4.08ms | 3 | 0 |
| Middleware Stack | 512 | 153,357 ± 606 | 0.4% | 3.20ms | 3.93ms | 6.08ms | 7.07ms | 3 | 0 |
| Middleware Stack | 1024 | 156,841 ± 89 | 0.06% | 6.37ms | 7.27ms | 7.65ms | 11.44ms | 3 | 0 |
| Error Handling | 256 | 165,955 ± 1,113 | 0.67% | 1.44ms | 2.70ms | 2.99ms | 3.88ms | 3 | 9,960,280 |
| Error Handling | 512 | 165,259 ± 744 | 0.45% | 3.00ms | 3.68ms | 5.65ms | 6.59ms | 3 | 9,919,111 |
| Error Handling | 1024 | 169,511 ± 123 | 0.07% | 5.89ms | 6.82ms | 7.35ms | 11.45ms | 3 | 10,175,683 |
| Large JSON | 256 | 51,669 ± 134 | 0.26% | 4.69ms | 5.40ms | 9.71ms | 10.09ms | 3 | 0 |
| Large JSON | 512 | 51,770 ± 89 | 0.17% | 9.88ms | 10.26ms | 10.90ms | 19.99ms | 3 | 0 |
| Large JSON | 1024 | 49,156 ± 939 | 1.91% | 20.88ms | 21.70ms | 22.19ms | 22.98ms | 3 | 0 |
| Static File | 256 | 179,922 ± 1,232 | 0.68% | 1.31ms | 2.53ms | 2.78ms | 3.79ms | 3 | 0 |
| Static File | 512 | 178,809 ± 409 | 0.23% | 2.74ms | 3.42ms | 5.27ms | 6.11ms | 3 | 0 |
| Static File | 1024 | 180,518 ± 586 | 0.32% | 5.51ms | 6.64ms | 7.20ms | 10.58ms | 3 | 0 |
| High Params (8) | 256 | 157,753 ± 360 | 0.23% | 1.50ms | 2.86ms | 3.16ms | 4.27ms | 3 | 0 |
| High Params (8) | 512 | 157,155 ± 278 | 0.18% | 3.13ms | 3.88ms | 5.99ms | 6.96ms | 3 | 0 |
| High Params (8) | 1024 | 159,324 ± 1,125 | 0.71% | 6.28ms | 7.40ms | 7.97ms | 10.30ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 151,430 ± 682 | 0.45% | 1.57ms | 2.96ms | 3.29ms | 4.33ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 152,537 ± 580 | 0.38% | 3.23ms | 3.99ms | 6.10ms | 7.16ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 157,365 ± 909 | 0.58% | 6.35ms | 7.46ms | 7.91ms | 12.47ms | 3 | 0 |

</details>

<details>
<summary>NextRush (Bun class) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 193,576 ± 947 | 0.49% | 1.22ms | 2.33ms | 2.59ms | 3.39ms | 3 | 0 |
| Hello World | 512 | 190,653 ± 1,410 | 0.74% | 2.59ms | 3.25ms | 5.03ms | 5.82ms | 3 | 0 |
| Hello World | 1024 | 179,490 ± 12,895 | 7.18% | 5.63ms | 6.61ms | 7.13ms | 8.61ms | 3 | 0 |
| JSON Serialization | 256 | 170,135 ± 8,519 | 5.01% | 1.45ms | 2.67ms | 3.02ms | 4.06ms | 3 | 0 |
| JSON Serialization | 512 | 164,954 ± 8,230 | 4.99% | 3.15ms | 4.00ms | 5.05ms | 6.74ms | 3 | 0 |
| JSON Serialization | 1024 | 156,931 ± 11,529 | 7.35% | 6.37ms | 7.44ms | 7.93ms | 9.47ms | 3 | 0 |
| Route Parameters | 256 | 160,038 ± 5,797 | 3.62% | 1.52ms | 2.68ms | 3.23ms | 4.07ms | 3 | 0 |
| Route Parameters | 512 | 160,072 ± 6,250 | 3.9% | 3.02ms | 3.82ms | 5.57ms | 6.79ms | 3 | 0 |
| Route Parameters | 1024 | 156,307 ± 14,793 | 9.46% | 6.18ms | 7.19ms | 7.67ms | 9.89ms | 3 | 0 |
| Query Strings | 256 | 121,954 ± 6,976 | 5.72% | 1.87ms | 3.07ms | 4.25ms | 4.78ms | 3 | 0 |
| Query Strings | 512 | 108,207 ± 5,698 | 5.27% | 4.48ms | 5.43ms | 6.25ms | 9.81ms | 3 | 0 |
| Query Strings | 1024 | 104,288 ± 4,096 | 3.93% | 10.16ms | 11.20ms | 11.72ms | 12.81ms | 3 | 0 |
| POST JSON | 256 | 114,486 ± 8,478 | 7.41% | 2.03ms | 3.11ms | 4.34ms | 5.25ms | 3 | 0 |
| POST JSON | 512 | 117,964 ± 13,232 | 11.22% | 3.99ms | 4.90ms | 6.90ms | 8.83ms | 3 | 0 |
| POST JSON | 1024 | 101,991 ± 3,400 | 3.33% | 10.27ms | 11.60ms | 12.35ms | 12.97ms | 3 | 0 |
| Realistic API | 256 | 108,654 ± 1,584 | 1.46% | 2.19ms | 3.41ms | 4.73ms | 5.75ms | 3 | 0 |
| Realistic API | 512 | 108,056 ± 1,964 | 1.82% | 4.53ms | 5.91ms | 7.20ms | 10.25ms | 3 | 0 |
| Realistic API | 1024 | 106,282 ± 1,392 | 1.31% | 9.61ms | 11.47ms | 12.08ms | 13.86ms | 3 | 0 |
| Header Heavy | 256 | 138,702 ± 2,583 | 1.86% | 1.75ms | 2.98ms | 3.79ms | 4.67ms | 3 | 0 |
| Header Heavy | 512 | 124,341 ± 3,934 | 3.16% | 4.09ms | 5.06ms | 6.30ms | 8.82ms | 3 | 0 |
| Header Heavy | 1024 | 116,556 ± 6,450 | 5.53% | 9.19ms | 10.52ms | 11.25ms | 12.38ms | 3 | 0 |
| Middleware Stack | 256 | 116,013 ± 4,496 | 3.88% | 2.09ms | 3.17ms | 4.33ms | 5.35ms | 3 | 0 |
| Middleware Stack | 512 | 108,661 ± 5,420 | 4.99% | 4.60ms | 5.68ms | 6.78ms | 9.95ms | 3 | 0 |
| Middleware Stack | 1024 | 123,811 ± 15,815 | 12.77% | 7.92ms | 9.33ms | 9.89ms | 12.68ms | 3 | 0 |
| Error Handling | 256 | 143,889 ± 3,834 | 2.66% | 1.68ms | 2.72ms | 3.71ms | 4.49ms | 3 | 8,636,528 |
| Error Handling | 512 | 139,045 ± 5,607 | 4.03% | 3.65ms | 4.67ms | 6.02ms | 7.91ms | 3 | 8,346,675 |
| Error Handling | 1024 | 131,274 ± 3,171 | 2.42% | 7.92ms | 9.24ms | 10.39ms | 11.26ms | 3 | 7,882,395 |
| Large JSON | 256 | 44,947 ± 1,971 | 4.39% | 5.50ms | 6.42ms | 11.40ms | 11.88ms | 3 | 0 |
| Large JSON | 512 | 45,779 ± 2,283 | 4.99% | 10.81ms | 12.04ms | 12.88ms | 20.38ms | 3 | 0 |
| Large JSON | 1024 | 46,832 ± 1,535 | 3.28% | 21.35ms | 25.73ms | 26.31ms | 27.14ms | 3 | 0 |
| Static File | 256 | 174,451 ± 2,216 | 1.27% | 1.34ms | 2.57ms | 3.04ms | 4.14ms | 3 | 0 |
| Static File | 512 | 158,878 ± 12,782 | 8.04% | 3.17ms | 4.13ms | 5.47ms | 7.14ms | 3 | 0 |
| Static File | 1024 | 148,268 ± 14,860 | 10.02% | 7.29ms | 8.50ms | 9.62ms | 10.51ms | 3 | 0 |
| High Params (8) | 256 | 138,157 ± 4,026 | 2.91% | 1.75ms | 2.78ms | 3.78ms | 4.66ms | 3 | 0 |
| High Params (8) | 512 | 132,693 ± 6,125 | 4.62% | 3.84ms | 4.82ms | 6.13ms | 8.21ms | 3 | 0 |
| High Params (8) | 1024 | 128,480 ± 9,611 | 7.48% | 8.09ms | 9.52ms | 10.65ms | 11.62ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 134,559 ± 10,601 | 7.88% | 1.85ms | 2.92ms | 3.93ms | 4.90ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 123,642 ± 8,380 | 6.78% | 4.13ms | 5.16ms | 6.39ms | 8.87ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 117,407 ± 9,879 | 8.41% | 8.93ms | 10.59ms | 11.21ms | 12.03ms | 3 | 0 |

</details>

<details>
<summary>Hono (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 157,762 ± 6,744 | 4.27% | 1.55ms | 2.50ms | 3.20ms | 3.96ms | 3 | 0 |
| Hello World | 512 | 149,001 ± 10,681 | 7.17% | 3.47ms | 4.27ms | 4.77ms | 7.56ms | 3 | 0 |
| Hello World | 1024 | 136,640 ± 9,132 | 6.68% | 7.67ms | 8.58ms | 8.94ms | 10.33ms | 3 | 0 |
| JSON Serialization | 256 | 143,030 ± 2,179 | 1.52% | 1.69ms | 2.61ms | 3.47ms | 4.24ms | 3 | 0 |
| JSON Serialization | 512 | 139,008 ± 12,202 | 8.78% | 3.74ms | 4.51ms | 5.09ms | 8.06ms | 3 | 0 |
| JSON Serialization | 1024 | 131,516 ± 8,252 | 6.27% | 8.08ms | 9.08ms | 9.43ms | 10.71ms | 3 | 0 |
| Route Parameters | 256 | 137,109 ± 6,689 | 4.88% | 1.78ms | 2.66ms | 3.71ms | 4.47ms | 3 | 0 |
| Route Parameters | 512 | 123,336 ± 2,787 | 2.26% | 4.08ms | 4.85ms | 5.44ms | 8.75ms | 3 | 0 |
| Route Parameters | 1024 | 124,939 ± 19,287 | 15.44% | 8.88ms | 9.80ms | 10.21ms | 12.20ms | 3 | 0 |
| Query Strings | 256 | 106,992 ± 9,656 | 9.03% | 2.33ms | 3.27ms | 5.10ms | 5.63ms | 3 | 0 |
| Query Strings | 512 | 98,978 ± 7,081 | 7.15% | 5.19ms | 6.04ms | 6.51ms | 10.95ms | 3 | 0 |
| Query Strings | 1024 | 91,706 ± 225 | 0.25% | 11.24ms | 11.86ms | 12.28ms | 12.95ms | 3 | 0 |
| POST JSON | 256 | 98,929 ± 2,586 | 2.61% | 2.46ms | 3.46ms | 5.04ms | 6.03ms | 3 | 0 |
| POST JSON | 512 | 96,221 ± 9,550 | 9.93% | 5.47ms | 6.49ms | 6.89ms | 11.41ms | 3 | 0 |
| POST JSON | 1024 | 111,311 ± 3,059 | 2.75% | 9.15ms | 9.93ms | 10.25ms | 13.66ms | 3 | 0 |
| Realistic API | 256 | 86,436 ± 3,139 | 3.63% | 2.83ms | 3.73ms | 6.07ms | 6.53ms | 3 | 0 |
| Realistic API | 512 | 85,316 ± 7,938 | 9.3% | 6.25ms | 7.00ms | 7.62ms | 12.61ms | 3 | 0 |
| Realistic API | 1024 | 77,985 ± 286 | 0.37% | 13.15ms | 13.75ms | 14.24ms | 14.90ms | 3 | 0 |
| Header Heavy | 256 | 115,592 ± 8,725 | 7.55% | 2.17ms | 3.07ms | 4.47ms | 5.27ms | 3 | 0 |
| Header Heavy | 512 | 106,142 ± 5,875 | 5.54% | 4.84ms | 5.72ms | 6.31ms | 10.21ms | 3 | 0 |
| Header Heavy | 1024 | 98,314 ± 179 | 0.18% | 10.35ms | 11.31ms | 11.71ms | 12.30ms | 3 | 0 |
| Middleware Stack | 256 | 94,631 ± 3,205 | 3.39% | 2.56ms | 3.54ms | 5.59ms | 6.12ms | 3 | 0 |
| Middleware Stack | 512 | 87,172 ± 611 | 0.7% | 5.70ms | 6.52ms | 6.97ms | 11.87ms | 3 | 0 |
| Middleware Stack | 1024 | 92,336 ± 6,944 | 7.52% | 11.54ms | 12.32ms | 12.75ms | 13.24ms | 3 | 0 |
| Error Handling | 256 | 129,861 ± 797 | 0.61% | 1.85ms | 2.75ms | 3.80ms | 4.65ms | 3 | 7,794,827 |
| Error Handling | 512 | 126,548 ± 11,830 | 9.35% | 4.14ms | 5.03ms | 5.59ms | 8.90ms | 3 | 7,597,005 |
| Error Handling | 1024 | 114,085 ± 2,928 | 2.57% | 8.91ms | 10.00ms | 10.39ms | 11.77ms | 3 | 6,850,573 |
| Large JSON | 256 | 43,873 ± 2,146 | 4.89% | 5.71ms | 6.55ms | 11.70ms | 12.21ms | 3 | 0 |
| Large JSON | 512 | 42,513 ± 361 | 0.85% | 12.15ms | 12.59ms | 13.34ms | 14.14ms | 3 | 0 |
| Large JSON | 1024 | 41,494 ± 3,256 | 7.85% | 26.20ms | 27.05ms | 27.45ms | 28.19ms | 3 | 0 |
| Static File | 256 | 143,747 ± 881 | 0.61% | 1.66ms | 2.58ms | 3.41ms | 4.25ms | 3 | 0 |
| Static File | 512 | 147,050 ± 12,201 | 8.3% | 3.62ms | 4.43ms | 5.11ms | 7.79ms | 3 | 0 |
| Static File | 1024 | 124,353 ± 343 | 0.28% | 8.12ms | 9.10ms | 9.54ms | 10.95ms | 3 | 0 |
| High Params (8) | 256 | 122,740 ± 10,454 | 8.52% | 2.03ms | 2.94ms | 4.20ms | 5.02ms | 3 | 0 |
| High Params (8) | 512 | 113,317 ± 8,446 | 7.45% | 4.53ms | 5.46ms | 6.04ms | 9.72ms | 3 | 0 |
| High Params (8) | 1024 | 102,572 ± 546 | 0.53% | 9.94ms | 10.80ms | 11.16ms | 11.74ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 112,665 ± 5,339 | 4.74% | 2.18ms | 3.15ms | 4.47ms | 5.37ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 100,880 ± 532 | 0.53% | 4.93ms | 5.83ms | 6.40ms | 10.47ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 104,475 ± 6,162 | 5.9% | 10.08ms | 11.36ms | 11.86ms | 12.52ms | 3 | 0 |

</details>

<details>
<summary>Elysia (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 166,801 ± 944 | 0.57% | 1.45ms | 2.61ms | 3.03ms | 3.97ms | 3 | 0 |
| Hello World | 512 | 163,431 ± 11,553 | 7.07% | 3.12ms | 3.95ms | 5.07ms | 6.87ms | 3 | 0 |
| Hello World | 1024 | 147,380 ± 12,958 | 8.79% | 7.19ms | 8.33ms | 9.02ms | 9.74ms | 3 | 0 |
| JSON Serialization | 256 | 162,072 ± 578 | 0.36% | 1.48ms | 2.58ms | 3.10ms | 4.10ms | 3 | 0 |
| JSON Serialization | 512 | 156,222 ± 5,912 | 3.78% | 3.19ms | 4.06ms | 5.08ms | 7.10ms | 3 | 0 |
| JSON Serialization | 1024 | 158,331 ± 27,032 | 17.07% | 7.16ms | 8.29ms | 9.09ms | 9.90ms | 3 | 0 |
| Route Parameters | 256 | 151,553 ± 172 | 0.11% | 1.58ms | 2.59ms | 3.28ms | 4.21ms | 3 | 0 |
| Route Parameters | 512 | 143,906 ± 4,703 | 3.27% | 3.50ms | 4.41ms | 5.30ms | 7.64ms | 3 | 0 |
| Route Parameters | 1024 | 165,134 ± 24,841 | 15.04% | 5.57ms | 6.44ms | 6.87ms | 10.12ms | 3 | 0 |
| Query Strings | 256 | 115,782 ± 141 | 0.12% | 2.05ms | 3.02ms | 4.20ms | 5.17ms | 3 | 0 |
| Query Strings | 512 | 107,426 ± 255 | 0.24% | 4.57ms | 5.52ms | 6.32ms | 9.88ms | 3 | 0 |
| Query Strings | 1024 | 111,451 ± 10,485 | 9.41% | 9.69ms | 10.73ms | 11.25ms | 12.44ms | 3 | 0 |
| POST JSON | 256 | 106,685 ± 81 | 0.08% | 2.25ms | 3.28ms | 4.59ms | 5.63ms | 3 | 0 |
| POST JSON | 512 | 99,808 ± 484 | 0.49% | 4.96ms | 5.97ms | 6.82ms | 10.50ms | 3 | 0 |
| POST JSON | 1024 | 113,676 ± 18,176 | 15.99% | 9.34ms | 10.70ms | 11.32ms | 12.66ms | 3 | 0 |
| Realistic API | 256 | 115,883 ± 9,946 | 8.58% | 2.16ms | 3.14ms | 4.42ms | 5.38ms | 3 | 0 |
| Realistic API | 512 | 102,717 ± 740 | 0.72% | 4.83ms | 5.80ms | 6.80ms | 10.26ms | 3 | 0 |
| Realistic API | 1024 | 99,027 ± 1,569 | 1.58% | 10.17ms | 11.44ms | 11.99ms | 12.37ms | 3 | 0 |
| Header Heavy | 256 | 123,786 ± 11,420 | 9.23% | 2.03ms | 3.10ms | 4.23ms | 5.17ms | 3 | 0 |
| Header Heavy | 512 | 103,500 ± 674 | 0.65% | 4.79ms | 5.75ms | 6.74ms | 10.18ms | 3 | 0 |
| Header Heavy | 1024 | 99,570 ± 461 | 0.46% | 10.15ms | 11.39ms | 11.95ms | 12.30ms | 3 | 0 |
| Middleware Stack | 256 | 145,362 ± 2,637 | 1.81% | 1.66ms | 2.80ms | 3.49ms | 4.68ms | 3 | 0 |
| Middleware Stack | 512 | 132,464 ± 409 | 0.31% | 3.75ms | 4.61ms | 5.75ms | 8.13ms | 3 | 0 |
| Middleware Stack | 1024 | 123,027 ± 436 | 0.35% | 8.17ms | 9.48ms | 10.19ms | 11.05ms | 3 | 0 |
| Error Handling | 256 | 136,941 ± 5,313 | 3.88% | 1.80ms | 2.83ms | 3.81ms | 4.71ms | 3 | 8,219,851 |
| Error Handling | 512 | 121,288 ± 233 | 0.19% | 4.08ms | 5.05ms | 6.28ms | 8.84ms | 3 | 7,281,137 |
| Error Handling | 1024 | 113,245 ± 419 | 0.37% | 8.88ms | 10.29ms | 10.98ms | 11.96ms | 3 | 6,800,589 |
| Large JSON | 256 | 47,655 ± 1,219 | 2.56% | 5.18ms | 6.12ms | 10.34ms | 11.32ms | 3 | 0 |
| Large JSON | 512 | 47,657 ± 2,274 | 4.77% | 10.85ms | 11.71ms | 12.55ms | 19.17ms | 3 | 0 |
| Large JSON | 1024 | 42,457 ± 42 | 0.1% | 24.09ms | 24.88ms | 25.57ms | 26.11ms | 3 | 0 |
| Static File | 256 | 156,767 ± 1,395 | 0.89% | 1.52ms | 2.78ms | 3.49ms | 4.66ms | 3 | 0 |
| Static File | 512 | 155,334 ± 14,791 | 9.52% | 3.33ms | 4.19ms | 5.55ms | 7.29ms | 3 | 0 |
| Static File | 1024 | 135,911 ± 4,076 | 3% | 7.48ms | 9.04ms | 9.71ms | 10.49ms | 3 | 0 |
| High Params (8) | 256 | 144,410 ± 769 | 0.53% | 1.66ms | 2.67ms | 3.67ms | 4.99ms | 3 | 0 |
| High Params (8) | 512 | 134,244 ± 601 | 0.45% | 3.68ms | 4.64ms | 5.91ms | 8.01ms | 3 | 0 |
| High Params (8) | 1024 | 134,499 ± 8,833 | 6.57% | 7.54ms | 8.98ms | 10.02ms | 10.97ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 122,965 ± 1,190 | 0.97% | 1.95ms | 2.97ms | 4.06ms | 5.24ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 114,813 ± 529 | 0.46% | 4.30ms | 5.26ms | 6.47ms | 9.24ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 108,869 ± 955 | 0.88% | 9.21ms | 10.81ms | 11.35ms | 12.14ms | 3 | 0 |

</details>

---

## Fairness and methodology

- **Tool:** oha (Rust, separate process)
- **Load model:** closed-loop. Each connection waits for a response before sending the next request, so when a server saturates the client slows with it and p99 hides queueing delay (coordinated omission). Percentiles are the median of each run's percentile, not a merged histogram.
- **Pipelining:** disabled (pipelining=1)
- **Statistical rigor:** 3 run(s); mean ± stddev and CV reported per data point
- **Warmup:** framework-level (root) plus per-scenario path warmup before measurement
- **Invalid-run handling:** any non-2xx in a success scenario excludes that run from the mean/stddev (not merely flagged)
- **Latency:** the median of each run's percentile, not a merged histogram
- **Parity:** validated — response bodies AND `Content-Type` confirmed byte-identical across servers before timing (`scripts/validate-parity.js`)
- **Ranking point:** 1024 connections — the highest level in this run. The lowest level (often 1 connection) measures per-request latency, not throughput, so it is reported but not used as the headline.
- **Scenario fairness:** 10 scenarios do byte-identical work. `Middleware Stack`, `Error Handling`, `Static File` use each framework's own idiomatic mechanism and are **excluded from the headline score** — reported separately and tagged ⚠️ idiomatic.
- **What "identical" means:** the parity gate proves the RESPONSE is identical (status, body bytes, content type, framing, full header set). It does not prove equivalent work — see *Known work asymmetries* under Scenarios Executed.
- **Known limitations:**
  - Express and Koa match routes linearly in registration order. Every server registers the same routes in a fixed order that is not randomized or equalised, and `/middleware`, `/error`, and `/static` come last, so scenarios on those paths include a longer scan for linear routers than for tree or radix routers.
  - Frameworks that default to `application/json` (NextRush, Hono, NestJS 12 NodeAdapter) send a Content-Type 15 bytes shorter than `application/json; charset=utf-8` (raw, Fastify, Koa, Express), and Elysia differs by one byte. Express and Koa cannot drop the charset, and adding it to the others would penalize them, so each difference is disclosed (`affectsWire`) and the wire-size parity gate fails on any undisclosed header-size difference. A throughput effect was not measurable above run-to-run noise.
  - The body-parsing scenarios (`query-string`, `post-json`) use each framework's own parser, and the parsers do unequal work. They stay in the headline; the equal-work sensitivity table shows whether the ordering depends on them.
- **Handler shape:** micro-scenarios (`hello-world`, `json-serialize`, `route-params`) isolate pure routing/serialization without accumulating middleware state, while `realistic-api` exercises 2 middleware layers, auth/request headers, route + query params, and structured JSON output together.

## Reproduce this

```bash
cd apps/benchmark
pnpm bench:validate                         # prove the servers do identical work
pnpm bench:compare --profile stress   # re-measure (hours)
pnpm report:generate --id 2026-12-31T07-57-34   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
