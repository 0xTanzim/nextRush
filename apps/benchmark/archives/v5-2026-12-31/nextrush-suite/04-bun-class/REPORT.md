# NextRush Benchmark Report

**Run ID:** `2026-12-31T08-02-35` · **Date:** 2026-12-31T14:12:34.693Z · **Profile:** release · **Tool:** oha

**Frameworks:** Raw Bun · NextRush (Bun) · NextRush (Bun class) · Hono (Bun)

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-31T08-02-35`.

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
| Free memory at start | 14.56 GB |
| Kernel | 7.0.0-1021-aws |
| Host uptime at start | 0h |
| Measured at | 2026-12-31T08:02:37.243Z |
| Load tool version | oha 1.17.0 |
| CPU pinning | off |
| physicalCoreGroups | 0,4,1,5,2,6,3,7 |
| allowedCpuSet | 0,1,2,3,4,5,6,7 |

## Load Configuration

4 framework(s) × 8 scenario(s) × 2 concurrency level(s) × 8 run(s) = **512 timed runs** of 30s each.

**Commit:** `7f0d01b0452ccd7fedceae7ee4c51616171b41f9` (clean)

**Build:** 34 package(s) built after their last source change · fingerprint `e93d8fb1269c`

| Parameter | Value |
|---|---|
| Profile | release |
| Topology | two-machine |
| Load tool | oha 1.17.0 |
| Duration | 30s |
| Connections | 64, 256 |
| Runs per configuration | 8 |
| Threads (wrk) | 4 |
| Host load average at start | 0.79 |
| Pipelining | 1 (disabled — one in-flight request per connection) |
| Framework warmup | 15s |
| Per-scenario warmup | 2s |
| Cooldown between frameworks | 0.5s |
| Pause between tests | 0.2s |
| CPU pinning | off |
| Client pinning | off |
| Framework order | rotated |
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

## Work performed in idiomatic scenarios

The `middleware-stack`, `error-handling` and `static-file` scenarios use each framework's own mechanism, so they are not like-for-like and are excluded from the headline score. Every server runs the same number of middleware layers; the mechanism and the static-file access strategy are declared in `catalog/work-manifest.js` and checked against the server source.

| Server | Middleware stack | Error handling | Static file | Static file access |
|---|---|---|---|---|
| raw-bun | hand-written chain of 5 functions, each setting one header | local try/catch around the throwing call; no error pipeline exists | exact-match on the single fixture path, serving a buffer loaded once at startup | preloaded at startup |
| nextrush-bun | 5 route-level handlers chained on the route, each setting one header | app.setErrorHandler | route serving a buffer loaded once at startup; @nextrush/static is not exercised | preloaded at startup |
| nextrush-bun-class | 5 header interceptors applied through the @nextrush/class decorator pipeline on Bun | app.setErrorHandler | route serving a buffer loaded once at startup; @nextrush/static is not exercised | preloaded at startup |
| hono-bun | 5 app.use('/middleware') layers, each calling next() | app.onError handler | route serving a buffer loaded once at startup; serveStatic is not exercised | preloaded at startup |

## Scenarios Executed

| Scenario | ID | Method | Path | Expected status | Category | Fairness |
|---|---|---|---|---|---|---|
| Hello World | `hello-world` | GET | `/` | 200 | `baseline` | like-for-like |
| JSON Serialization | `json-serialize` | GET | `/json` | 200 | `serialization` | like-for-like |
| Route Parameters | `route-params` | GET | `/users/12345` | 200 | `routing` | like-for-like |
| Query Strings | `query-string` | GET | `/search?q=benchmark&limit=10` | 200 | `parsing` | like-for-like |
| POST JSON | `post-json` | POST | `/users` | 200 | `parsing` | like-for-like |
| Realistic API | `realistic-api` | GET | `/api/v1/tenants/acme/orders/42?include=items&currency=USD` | 200 | `realistic` | like-for-like |
| Middleware Stack | `middleware-stack` | GET | `/middleware` | 200 | `middleware` | ⚠️ idiomatic |
| High Params (8) | `high-params` | GET | `/hp/a0/a1/a2/a3/a4/a5/a6/a7` | 200 | `routing` | like-for-like |

All servers implement every endpoint from the same canonical payloads (`catalog/servers/_shared/payloads.js`). `⚠️ idiomatic` marks a scenario where the mechanism differs per framework by design, so it is excluded from the headline score.

`like-for-like` means the **response** is verified identical — status, body bytes, content type, framing and the full header set are byte-compared across servers before any timing. It does not mean the work performed to produce that response is equivalent; where a known asymmetry exists it is named below.

**Known work asymmetries**

- `query-string` — Query parsers are not equivalent: NextRush fully decodes each pair and enforces parameter-count/length limits plus __proto__/constructor/prototype key rejection, raw-node uses URLSearchParams with no limits, and Fastify uses find-my-way’s parser. The least defensive implementation does the least work.
- `post-json` — JSON body parsers are not equivalent: Fastify parses with secure-json-parse (prototype- and constructor-poisoning checks on by default), NextRush uses JSON.parse plus a nesting-depth check, and raw-node uses bare JSON.parse with no protection. Fastify does the most work here and raw-node the least, so this cell rewards the least protected parser.

## Scoreboard

Every framework is measured in **each of the 8 scenarios at each of the 2 concurrency levels** (64c, 256c). The score is the geometric mean of each framework's throughput relative to the baseline of its own runtime (Raw Node.js or Raw Bun = 1.000), with a 95% percentile-bootstrap interval over the per-run results (2000 seeded resamples). Frameworks whose intervals overlap share a rank.

- **Overall (like-for-like): Raw Bun** — ratio 1.000 (95% CI 1.000–1.000), 7 outright cell win(s)
- **NextRush: rank 2** — ratio 0.995 (95% CI 0.993–0.996), average cell rank 1.5
- **Scored on:** 7 like-for-like scenarios × 2 concurrency levels × 4 frameworks (14 ranked cells)

### Overall ranking — like-for-like scenarios only

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank | @64c | @256c |
|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 7 | 3 | 1.6 | 1.000 | 1.000 |
| 2 | NextRush (Bun) | **0.995** | 0.993–0.996 | 2 | 5 | 1.5 | 0.995 | 0.994 |
| 3 | NextRush (Bun class) | **0.975** | 0.974–0.977 | 0 | 2 | 2.5 | 0.975 | 0.976 |
| 4 | Hono (Bun) | **0.880** | 0.878–0.881 | 0 | 0 | 4 | 0.883 | 0.877 |

### Sensitivity — equal-work scenarios only

Excluded because their parsers do unequal work: `query-string`, `post-json` (see "Known work asymmetries" in the scenarios section). The headline above still includes them; this table shows whether the ordering depends on them.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| =1 | NextRush (Bun) | **1.002** | 1.000–1.004 | 2 | 4 | 1.4 |
| =1 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 4 | 2 | 1.8 |
| 3 | NextRush (Bun class) | **0.978** | 0.976–0.979 | 0 | 2 | 2.4 |
| 4 | Hono (Bun) | **0.874** | 0.872–0.876 | 0 | 0 | 4 |

- Ordering **changes** without those scenarios: at least one position in the headline depends on a parser that does less work.

### Frameworks above their own baseline

A framework built on the raw runtime should not outrun the runtime it is built on. Each cell below has a 95% interval entirely above the baseline, so either the baseline does extra work in that scenario or something other than the framework (noise, host load, ordering) moved the result. Check these before trusting any ranking.

| Framework | Scenario | Connections | Ratio | 95% CI |
|---|---|---|---|---|
| NextRush (Bun) | Hello World | 64c | 1.048 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Hello World | 64c | 1.045 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | Hello World | 256c | 1.054 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Hello World | 256c | 1.051 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | JSON Serialization | 64c | 1.047 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | JSON Serialization | 64c | 1.037 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | JSON Serialization | 256c | 1.055 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | JSON Serialization | 256c | 1.044 | n/a (needs ≥2 runs per cell) |

### Orderings this run could not resolve

7 adjacent headline comparison(s) have a 95% bootstrap interval for the throughput ratio that includes 1.0, or too few runs to build one. Those orderings reflect measurement noise, not performance — they share a rank and must not be cited as a ranking.

| Frameworks within noise of each other | Cells |
|---|---|
| `nextrush-bun ~ nextrush-bun-class` | 3 |
| `nextrush-bun ~ raw-bun` | 3 |
| `nextrush-bun-class ~ raw-bun` | 1 |

### Measurement position balance

Every framework occupied every measurement position an equal number of times (8 runs across 4 frameworks). Mean position: raw-bun 1.5 · nextrush-bun 1.5 · nextrush-bun-class 1.5 · hono-bun 1.5.

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Throughput ratio to runtime baseline — 7 like-for-like scenarios x 2 concurrency levels"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Ratio (baseline = 1)" 0 --> 1
    bar [1, 0.995, 0.975, 0.88]
```

### Overall ranking — all 8 scenarios

Includes `middleware-stack`, `error-handling`, and `static-file`, which are **not like-for-like** — each framework uses its own mechanism (middleware chain vs. hook vs. manual call). Shown for completeness, not as the headline number.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 9 | 3 | 1.5 |
| 2 | NextRush (Bun) | **0.990** | 0.989–0.991 | 2 | 5 | 1.6 |
| 3 | NextRush (Bun class) | **0.958** | 0.957–0.959 | 0 | 2 | 2.6 |
| 4 | Hono (Bun) | **0.858** | 0.857–0.859 | 0 | 0 | 4 |

### Shape of the results @ 256 connections

Each axis is one like-for-like scenario, normalized to that scenario's fastest result.

```mermaid
---
config:
  radar:
    width: 700
    height: 700
---
radar-beta
    title "Scenario profile @ 256 connections (% of scenario best)"
    axis hello_world["Hello World"]
    axis json_serialize["JSON Serialization"]
    axis route_params["Route Parameters"]
    axis query_string["Query Strings"]
    axis post_json["POST JSON"]
    axis realistic_api["Realistic API"]
    axis high_params["High Params (8)"]
    curve raw_bun["Raw Bun"]{95, 95, 100, 100, 100, 100, 100}
    curve nextrush_bun["NextRush (Bun)"]{100, 100, 100, 100, 96, 97, 93}
    curve nextrush_bun_class["NextRush (Bun class)"]{100, 99, 98, 99, 95, 89, 92}
    curve hono_bun["Hono (Bun)"]{90, 86, 89, 92, 88, 80, 81}
    graticule polygon
    max 100
    min 0
```

## Scenario winners @ 256 connections

| Scenario | Category | Fairness | Winner | RPS | Runner-up | Lead |
|---|---|---|---|---|---|---|
| Hello World | `baseline` | like-for-like | **NextRush (Bun)** | 198,796 | NextRush (Bun class) | ≈ 0.2% |
| JSON Serialization | `serialization` | like-for-like | **NextRush (Bun)** | 194,265 | NextRush (Bun class) | 1.1% |
| Route Parameters | `routing` | like-for-like | **NextRush (Bun)** | 176,369 | Raw Bun | ≈ 0.1% |
| Query Strings | `parsing` | like-for-like | **Raw Bun** | 136,165 | NextRush (Bun) | ≈ 0.3% |
| POST JSON | `parsing` | like-for-like | **Raw Bun** | 136,231 | NextRush (Bun) | 4.3% |
| Realistic API | `realistic` | like-for-like | **Raw Bun** | 133,483 | NextRush (Bun) | 3.4% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Raw Bun** | 162,238 | NextRush (Bun) | 4.9% |
| High Params (8) | `routing` | like-for-like | **Raw Bun** | 172,299 | NextRush (Bun) | 7.0% |

`≈` marks a gap whose 95% bootstrap interval for the throughput ratio includes 1.0 — the ordering there is not statistically meaningful.

### Winners by concurrency level

Ranked independently at each level. `64c` is a latency probe; `256c` is the throughput regime and backs the headline score.

| Scenario | 64c | 256c |
|---|---|---|
| Hello World | NextRush (Bun) ≈ | NextRush (Bun) ≈ |
| JSON Serialization | NextRush (Bun) | NextRush (Bun) |
| Route Parameters | NextRush (Bun) ≈ | NextRush (Bun) ≈ |
| Query Strings | Raw Bun | Raw Bun ≈ |
| POST JSON | Raw Bun | Raw Bun |
| Realistic API | Raw Bun | Raw Bun |
| Middleware Stack | Raw Bun | Raw Bun |
| High Params (8) | Raw Bun | Raw Bun |

| Level | Wins by framework |
|---|---|
| 64c | Raw Bun (5) · NextRush (Bun) (3) |
| 256c | Raw Bun (5) · NextRush (Bun) (3) |

## Per-scenario rankings

Ranked at **256 connections** — the throughput regime. Every concurrency level is in the collapsed matrix under each scenario.

### 1. Hello World — `hello-world` · like-for-like

_Baseline framework overhead — minimal JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | NextRush (Bun) | 198,796 ± 1,021 | 0.51% | 1.19ms | 2.26ms | 2.50ms | 3.26ms | +5.4% | 1.054 | 1.049–1.058 |
| =1 | NextRush (Bun class) | 198,345 ± 1,160 | 0.58% | 1.19ms | 2.28ms | 2.51ms | 3.36ms | +5.1% | 1.051 | 1.046–1.056 |
| 3 | Raw Bun *(baseline)* | 188,646 ± 788 | 0.42% | 1.26ms | 2.40ms | 2.63ms | 3.22ms | baseline | 1.000 | 1.000–1.000 |
| 4 | Hono (Bun) | 178,573 ± 626 | 0.35% | 1.33ms | 2.49ms | 2.79ms | 3.39ms | -5.3% | 0.947 | 0.943–0.950 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 256 connections"
    x-axis ["NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 218680
    bar [198796, 198345, 188646, 178573]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 184,974 ± 1,629 | 188,646 ± 788 | 0 |
| NextRush (Bun) | 193,864 ± 633 | 198,796 ± 1,021 | 0 |
| NextRush (Bun class) | 193,264 ± 1,502 | 198,345 ± 1,160 | 0 |
| Hono (Bun) | 176,405 ± 431 | 178,573 ± 626 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "Hello World — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 218680
    line [184974, 188646]
    line [193864, 198796]
    line [193264, 198345]
    line [176405, 178573]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

### 2. JSON Serialization — `json-serialize` · like-for-like

_JSON serialization performance with moderate payload (~200 bytes)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | NextRush (Bun) | 194,265 ± 856 | 0.44% | 1.22ms | 2.32ms | 2.56ms | 3.31ms | +5.5% | 1.055 | 1.046–1.066 |
| 2 | NextRush (Bun class) | 192,095 ± 751 | 0.39% | 1.23ms | 2.36ms | 2.59ms | 3.47ms | +4.4% | 1.044 | 1.035–1.053 |
| 3 | Raw Bun *(baseline)* | 184,063 ± 2,517 | 1.37% | 1.29ms | 2.44ms | 2.68ms | 3.26ms | baseline | 1.000 | 1.000–1.000 |
| 4 | Hono (Bun) | 167,291 ± 631 | 0.38% | 1.42ms | 2.66ms | 2.98ms | 3.58ms | -9.1% | 0.909 | 0.901–0.918 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 256 connections"
    x-axis ["NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 213700
    bar [194265, 192095, 184063, 167291]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 181,463 ± 1,461 | 184,063 ± 2,517 | 0 |
| NextRush (Bun) | 189,915 ± 710 | 194,265 ± 856 | 0 |
| NextRush (Bun class) | 188,111 ± 1,232 | 192,095 ± 751 | 0 |
| Hono (Bun) | 167,381 ± 1,255 | 167,291 ± 631 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "JSON Serialization — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 213700
    line [181463, 184063]
    line [189915, 194265]
    line [188111, 192095]
    line [167381, 167291]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

### 3. Route Parameters — `route-params` · like-for-like

_Router parameter extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | NextRush (Bun) | 176,369 ± 1,268 | 0.72% | 1.34ms | 2.52ms | 2.81ms | 3.56ms | +0.1% | 1.001 | 0.994–1.006 |
| =1 | Raw Bun *(baseline)* | 176,255 ± 845 | 0.48% | 1.35ms | 2.56ms | 2.81ms | 3.41ms | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Bun class) | 173,560 ± 953 | 0.55% | 1.37ms | 2.57ms | 2.86ms | 3.70ms | -1.5% | 0.985 | 0.980–0.990 |
| 4 | Hono (Bun) | 156,575 ± 426 | 0.27% | 1.52ms | 2.73ms | 3.20ms | 3.78ms | -11.2% | 0.888 | 0.885–0.892 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 256 connections"
    x-axis ["NextRush (Bun)", "Raw Bun", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 194010
    bar [176369, 176255, 173560, 156575]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 173,669 ± 1,382 | 176,255 ± 845 | 0 |
| NextRush (Bun) | 174,636 ± 1,139 | 176,369 ± 1,268 | 0 |
| NextRush (Bun class) | 172,722 ± 1,056 | 173,560 ± 953 | 0 |
| Hono (Bun) | 156,985 ± 932 | 156,575 ± 426 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "Route Parameters — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 194010
    line [173669, 176255]
    line [174636, 176369]
    line [172722, 173560]
    line [156985, 156575]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

### 4. Query Strings — `query-string` · like-for-like

_Query string parsing performance_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | Raw Bun *(baseline)* | 136,165 ± 1,089 | 0.8% | 1.76ms | 2.57ms | 3.73ms | 4.21ms | baseline | 1.000 | 1.000–1.000 |
| =1 | NextRush (Bun) | 135,737 ± 588 | 0.43% | 1.74ms | 2.78ms | 3.86ms | 4.36ms | -0.3% | 0.997 | 0.991–1.003 |
| 3 | NextRush (Bun class) | 134,725 ± 883 | 0.66% | 1.74ms | 2.93ms | 3.93ms | 4.41ms | -1.1% | 0.989 | 0.983–0.996 |
| 4 | Hono (Bun) | 125,094 ± 844 | 0.67% | 1.89ms | 2.83ms | 4.19ms | 4.58ms | -8.1% | 0.919 | 0.912–0.925 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 256 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 149790
    bar [136165, 135737, 134725, 125094]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 137,407 ± 752 | 136,165 ± 1,089 | 0 |
| NextRush (Bun) | 136,141 ± 798 | 135,737 ± 588 | 0 |
| NextRush (Bun class) | 135,067 ± 637 | 134,725 ± 883 | 0 |
| Hono (Bun) | 125,037 ± 728 | 125,094 ± 844 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "Query Strings — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 151150
    line [137407, 136165]
    line [136141, 135737]
    line [135067, 134725]
    line [125037, 125094]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

### 5. POST JSON — `post-json` · like-for-like

_Request body parsing + JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 136,231 ± 633 | 0.46% | 1.77ms | 2.66ms | 3.64ms | 4.22ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Bun) | 130,576 ± 692 | 0.53% | 1.82ms | 2.90ms | 3.81ms | 4.55ms | -4.2% | 0.958 | 0.954–0.963 |
| =2 | NextRush (Bun class) | 129,993 ± 528 | 0.41% | 1.83ms | 3.03ms | 3.82ms | 4.63ms | -4.6% | 0.954 | 0.950–0.958 |
| 4 | Hono (Bun) | 119,462 ± 977 | 0.82% | 2.00ms | 2.91ms | 4.23ms | 4.79ms | -12.3% | 0.877 | 0.872–0.883 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 256 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 149860
    bar [136231, 130576, 129993, 119462]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 135,138 ± 1,124 | 136,231 ± 633 | 0 |
| NextRush (Bun) | 129,970 ± 847 | 130,576 ± 692 | 0 |
| NextRush (Bun class) | 128,886 ± 723 | 129,993 ± 528 | 0 |
| Hono (Bun) | 118,525 ± 760 | 119,462 ± 977 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "POST JSON — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 149860
    line [135138, 136231]
    line [129970, 130576]
    line [128886, 129993]
    line [118525, 119462]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

### 6. Realistic API — `realistic-api` · like-for-like

_Production-style API endpoint combining 2 middleware layers, 2 route params, 2 query params, auth/request header inspection, and structured JSON serialization_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 133,483 ± 435 | 0.33% | 1.79ms | 2.64ms | 3.73ms | 4.32ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Bun) | 129,132 ± 647 | 0.5% | 1.84ms | 3.16ms | 3.90ms | 4.67ms | -3.3% | 0.967 | 0.964–0.971 |
| 3 | NextRush (Bun class) | 119,368 ± 784 | 0.66% | 1.97ms | 3.36ms | 4.38ms | 5.12ms | -10.6% | 0.894 | 0.890–0.899 |
| 4 | Hono (Bun) | 106,708 ± 654 | 0.61% | 2.21ms | 3.23ms | 4.88ms | 5.24ms | -20.1% | 0.799 | 0.796–0.803 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 256 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 146840
    bar [133483, 129132, 119368, 106708]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 132,358 ± 807 | 133,483 ± 435 | 0 |
| NextRush (Bun) | 128,347 ± 703 | 129,132 ± 647 | 0 |
| NextRush (Bun class) | 118,476 ± 648 | 119,368 ± 784 | 0 |
| Hono (Bun) | 105,569 ± 741 | 106,708 ± 654 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "Realistic API — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 146840
    line [132358, 133483]
    line [128347, 129132]
    line [118476, 119368]
    line [105569, 106708]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

### 7. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 162,238 ± 476 | 0.29% | 1.48ms | 2.75ms | 3.06ms | 3.65ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Bun) | 154,714 ± 554 | 0.36% | 1.53ms | 2.87ms | 3.22ms | 4.20ms | -4.6% | 0.954 | 0.951–0.956 |
| 3 | NextRush (Bun class) | 136,522 ± 580 | 0.42% | 1.72ms | 3.15ms | 3.83ms | 4.65ms | -15.9% | 0.841 | 0.839–0.844 |
| 4 | Hono (Bun) | 116,286 ± 396 | 0.34% | 2.01ms | 3.07ms | 4.53ms | 4.86ms | -28.3% | 0.717 | 0.715–0.719 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 256 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 178470
    bar [162238, 154714, 136522, 116286]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 161,205 ± 1,086 | 162,238 ± 476 | 0 |
| NextRush (Bun) | 154,913 ± 563 | 154,714 ± 554 | 0 |
| NextRush (Bun class) | 136,900 ± 896 | 136,522 ± 580 | 0 |
| Hono (Bun) | 116,107 ± 803 | 116,286 ± 396 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "Middleware Stack — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 178470
    line [161205, 162238]
    line [154913, 154714]
    line [136900, 136522]
    line [116107, 116286]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

### 8. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 172,299 ± 892 | 0.52% | 1.38ms | 2.61ms | 2.88ms | 3.47ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Bun) | 161,074 ± 921 | 0.57% | 1.48ms | 2.77ms | 3.08ms | 4.10ms | -6.5% | 0.935 | 0.930–0.939 |
| 3 | NextRush (Bun class) | 158,816 ± 997 | 0.63% | 1.50ms | 2.84ms | 3.19ms | 4.32ms | -7.8% | 0.922 | 0.917–0.927 |
| 4 | Hono (Bun) | 140,076 ± 541 | 0.39% | 1.69ms | 2.69ms | 3.67ms | 4.18ms | -18.7% | 0.813 | 0.810–0.816 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 256 connections"
    x-axis ["Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 189530
    bar [172299, 161074, 158816, 140076]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 170,437 ± 889 | 172,299 ± 892 | 0 |
| NextRush (Bun) | 161,304 ± 1,198 | 161,074 ± 921 | 0 |
| NextRush (Bun class) | 158,105 ± 939 | 158,816 ± 997 | 0 |
| Hono (Bun) | 140,521 ± 1,237 | 140,076 ± 541 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00'
---
xychart-beta
    title "High Params (8) — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 189530
    line [170437, 172299]
    line [161304, 161074]
    line [158105, 158816]
    line [140521, 140076]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |

</details>

## Latency @ 256 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Middleware Stack | High Params (8) |
|---|---|---|---|---|---|---|---|---|
| Raw Bun | 2.63ms | 2.68ms | 2.81ms | 3.73ms | 3.64ms | 3.73ms | 3.06ms | 2.88ms |
| NextRush (Bun) | 2.50ms | 2.56ms | 2.81ms | 3.86ms | 3.81ms | 3.90ms | 3.22ms | 3.08ms |
| NextRush (Bun class) | 2.51ms | 2.59ms | 2.86ms | 3.93ms | 3.82ms | 4.38ms | 3.83ms | 3.19ms |
| Hono (Bun) | 2.79ms | 2.98ms | 3.20ms | 4.19ms | 4.23ms | 4.88ms | 4.53ms | 3.67ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 256 connections"
    x-axis ["NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 10
    bar [2.5, 2.51, 2.63, 2.79]
```

### Throughput against latency

Positions are relative to the frameworks in this run — the axes are normalized to the run's own minimum and maximum, so a point moving between runs means the field changed, not that absolute performance did.

```mermaid
quadrantChart
    title Hello World — throughput vs p99 latency @ 256 connections
    x-axis Lower throughput --> Higher throughput
    y-axis Higher p99 latency --> Lower p99 latency
    quadrant-1 Fast and responsive
    quadrant-2 Responsive but slower
    quadrant-3 Slower and less responsive
    quadrant-4 High throughput, higher latency
    NextRush (Bun): [0.9, 0.9]
    NextRush (Bun class): [0.88, 0.87]
    Raw Bun: [0.5, 0.54]
    Hono (Bun): [0.1, 0.1]
```

### Latency vs RPS Curve (Open-Loop `--rate-sweep`)

Measured separately via `oha` open-loop pacing (coordinated-omission corrected) across offered rates. Invalid points are retained for diagnosis and excluded from capacity conclusions.

| Framework | Scenario | Offered RPS | Achieved RPS | Goodput | Latency basis | p50 | p95 | p99 | p99.9 | Non-2xx | Valid |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Raw Bun | hello-world | 47,161 | 47,156 | unavailable | scheduled_start_corrected | 0.39ms | 0.66ms | 0.82ms | 1.19ms | 0 | valid |
| Raw Bun | hello-world | 94,323 | 94,314 | unavailable | scheduled_start_corrected | 0.62ms | 1.14ms | 1.38ms | 1.78ms | 0 | valid |
| Raw Bun | hello-world | 141,484 | 141,472 | unavailable | scheduled_start_corrected | 0.72ms | 1.39ms | 1.86ms | 7.78ms | 0 | valid |
| Raw Bun | hello-world | 169,781 | 169,766 | unavailable | scheduled_start_corrected | 0.73ms | 1.36ms | 1.78ms | 2.46ms | 0 | valid |
| Raw Bun | json-serialize | 46,016 | 46,010 | unavailable | scheduled_start_corrected | 0.42ms | 0.67ms | 0.84ms | 1.19ms | 0 | valid |
| Raw Bun | json-serialize | 92,031 | 92,021 | unavailable | scheduled_start_corrected | 0.59ms | 1.12ms | 1.35ms | 1.75ms | 0 | valid |
| Raw Bun | json-serialize | 138,047 | 138,032 | unavailable | scheduled_start_corrected | 0.72ms | 1.37ms | 1.76ms | 2.40ms | 0 | valid |
| Raw Bun | json-serialize | 165,657 | 165,647 | unavailable | scheduled_start_corrected | 0.73ms | 1.34ms | 1.76ms | 2.69ms | 0 | valid |
| Raw Bun | route-params | 44,064 | 44,059 | unavailable | scheduled_start_corrected | 0.42ms | 0.70ms | 0.83ms | 1.17ms | 0 | valid |
| Raw Bun | route-params | 88,128 | 88,117 | unavailable | scheduled_start_corrected | 0.61ms | 1.13ms | 1.37ms | 1.79ms | 0 | valid |
| Raw Bun | route-params | 132,192 | 132,184 | unavailable | scheduled_start_corrected | 0.72ms | 1.33ms | 1.72ms | 2.41ms | 0 | valid |
| Raw Bun | route-params | 158,630 | 158,619 | unavailable | scheduled_start_corrected | 0.72ms | 1.34ms | 1.87ms | 15.53ms | 0 | valid |
| Raw Bun | query-string | 34,041 | 34,037 | unavailable | scheduled_start_corrected | 0.41ms | 0.73ms | 0.94ms | 1.35ms | 0 | valid |
| Raw Bun | query-string | 68,082 | 68,078 | unavailable | scheduled_start_corrected | 0.60ms | 1.10ms | 1.42ms | 1.97ms | 0 | valid |
| Raw Bun | query-string | 102,124 | 102,116 | unavailable | scheduled_start_corrected | 0.70ms | 1.21ms | 1.55ms | 2.19ms | 0 | valid |
| Raw Bun | query-string | 122,548 | 122,538 | unavailable | scheduled_start_corrected | 0.82ms | 1.34ms | 1.67ms | 2.62ms | 0 | valid |
| Raw Bun | post-json | 34,058 | 34,054 | unavailable | scheduled_start_corrected | 0.41ms | 0.71ms | 0.87ms | 1.30ms | 0 | valid |
| Raw Bun | post-json | 68,115 | 68,108 | unavailable | scheduled_start_corrected | 0.62ms | 1.08ms | 1.36ms | 1.95ms | 0 | valid |
| Raw Bun | post-json | 102,173 | 102,166 | unavailable | scheduled_start_corrected | 0.70ms | 1.24ms | 1.60ms | 2.23ms | 0 | valid |
| Raw Bun | post-json | 122,608 | 122,598 | unavailable | scheduled_start_corrected | 0.80ms | 1.30ms | 1.64ms | 2.15ms | 0 | valid |
| Raw Bun | realistic-api | 33,371 | 33,368 | unavailable | scheduled_start_corrected | 0.42ms | 0.72ms | 0.93ms | 1.41ms | 0 | valid |
| Raw Bun | realistic-api | 66,741 | 66,735 | unavailable | scheduled_start_corrected | 0.58ms | 1.06ms | 1.38ms | 1.82ms | 0 | valid |
| Raw Bun | realistic-api | 100,112 | 100,101 | unavailable | scheduled_start_corrected | 0.70ms | 1.22ms | 1.58ms | 2.86ms | 0 | valid |
| Raw Bun | realistic-api | 120,135 | 120,125 | unavailable | scheduled_start_corrected | 0.81ms | 1.38ms | 1.75ms | 2.68ms | 0 | valid |
| Raw Bun | middleware-stack | 40,559 | 40,555 | unavailable | scheduled_start_corrected | 0.42ms | 0.69ms | 0.84ms | 1.24ms | 0 | valid |
| Raw Bun | middleware-stack | 81,119 | 81,110 | unavailable | scheduled_start_corrected | 0.61ms | 1.11ms | 1.35ms | 1.76ms | 0 | valid |
| Raw Bun | middleware-stack | 121,678 | 121,670 | unavailable | scheduled_start_corrected | 0.69ms | 1.29ms | 1.62ms | 2.28ms | 0 | valid |
| Raw Bun | middleware-stack | 146,014 | 146,003 | unavailable | scheduled_start_corrected | 0.79ms | 1.66ms | 73.95ms | 97.51ms | 0 | valid |
| Raw Bun | high-params | 43,075 | 43,071 | unavailable | scheduled_start_corrected | 0.43ms | 0.69ms | 0.86ms | 1.31ms | 0 | valid |
| Raw Bun | high-params | 86,149 | 86,140 | unavailable | scheduled_start_corrected | 0.63ms | 1.14ms | 1.36ms | 1.81ms | 0 | valid |
| Raw Bun | high-params | 129,224 | 129,210 | unavailable | scheduled_start_corrected | 0.70ms | 1.31ms | 1.67ms | 2.30ms | 0 | valid |
| Raw Bun | high-params | 155,069 | 155,060 | unavailable | scheduled_start_corrected | 0.74ms | 1.32ms | 1.72ms | 2.39ms | 0 | valid |
| NextRush (Bun) | hello-world | 49,699 | 49,694 | unavailable | scheduled_start_corrected | 0.42ms | 0.66ms | 0.84ms | 1.50ms | 0 | valid |
| NextRush (Bun) | hello-world | 99,398 | 99,388 | unavailable | scheduled_start_corrected | 0.62ms | 1.16ms | 1.50ms | 2.14ms | 0 | valid |
| NextRush (Bun) | hello-world | 149,097 | 149,081 | unavailable | scheduled_start_corrected | 0.75ms | 1.52ms | 2.06ms | 2.79ms | 0 | valid |
| NextRush (Bun) | hello-world | 178,916 | 178,903 | unavailable | scheduled_start_corrected | 0.75ms | 1.54ms | 2.15ms | 6.88ms | 0 | valid |
| NextRush (Bun) | json-serialize | 48,566 | 48,561 | unavailable | scheduled_start_corrected | 0.40ms | 0.67ms | 0.85ms | 1.45ms | 0 | valid |
| NextRush (Bun) | json-serialize | 97,132 | 97,122 | unavailable | scheduled_start_corrected | 0.63ms | 1.17ms | 1.49ms | 2.14ms | 0 | valid |
| NextRush (Bun) | json-serialize | 145,699 | 145,681 | unavailable | scheduled_start_corrected | 0.73ms | 1.46ms | 2.02ms | 3.29ms | 0 | valid |
| NextRush (Bun) | json-serialize | 174,838 | 174,822 | unavailable | scheduled_start_corrected | 0.73ms | 1.48ms | 1.99ms | 2.79ms | 0 | valid |
| NextRush (Bun) | route-params | 44,092 | 44,088 | unavailable | scheduled_start_corrected | 0.42ms | 0.70ms | 0.88ms | 1.46ms | 0 | valid |
| NextRush (Bun) | route-params | 88,185 | 88,176 | unavailable | scheduled_start_corrected | 0.63ms | 1.15ms | 1.49ms | 2.09ms | 0 | valid |
| NextRush (Bun) | route-params | 132,277 | 132,267 | unavailable | scheduled_start_corrected | 0.71ms | 1.33ms | 1.80ms | 2.62ms | 0 | valid |
| NextRush (Bun) | route-params | 158,732 | 158,720 | unavailable | scheduled_start_corrected | 0.74ms | 1.44ms | 1.89ms | 2.69ms | 0 | valid |
| NextRush (Bun) | query-string | 33,934 | 33,930 | unavailable | scheduled_start_corrected | 0.41ms | 0.74ms | 1.08ms | 1.63ms | 0 | valid |
| NextRush (Bun) | query-string | 67,869 | 67,862 | unavailable | scheduled_start_corrected | 0.63ms | 1.11ms | 1.51ms | 2.02ms | 0 | valid |
| NextRush (Bun) | query-string | 101,803 | 101,795 | unavailable | scheduled_start_corrected | 0.72ms | 1.30ms | 1.68ms | 2.30ms | 0 | valid |
| NextRush (Bun) | query-string | 122,163 | 122,150 | unavailable | scheduled_start_corrected | 0.82ms | 1.42ms | 1.79ms | 2.61ms | 0 | valid |
| NextRush (Bun) | post-json | 32,644 | 32,641 | unavailable | scheduled_start_corrected | 0.42ms | 0.73ms | 1.02ms | 1.63ms | 0 | valid |
| NextRush (Bun) | post-json | 65,288 | 65,281 | unavailable | scheduled_start_corrected | 0.61ms | 1.09ms | 1.48ms | 2.10ms | 0 | valid |
| NextRush (Bun) | post-json | 97,932 | 97,924 | unavailable | scheduled_start_corrected | 0.71ms | 1.26ms | 1.65ms | 2.28ms | 0 | valid |
| NextRush (Bun) | post-json | 117,518 | 117,509 | unavailable | scheduled_start_corrected | 0.81ms | 1.45ms | 1.85ms | 2.67ms | 0 | valid |
| NextRush (Bun) | realistic-api | 32,283 | 32,280 | unavailable | scheduled_start_corrected | 0.42ms | 0.72ms | 1.04ms | 1.94ms | 0 | valid |
| NextRush (Bun) | realistic-api | 64,566 | 64,561 | unavailable | scheduled_start_corrected | 0.58ms | 1.10ms | 1.50ms | 2.37ms | 0 | valid |
| NextRush (Bun) | realistic-api | 96,849 | 96,842 | unavailable | scheduled_start_corrected | 0.68ms | 1.27ms | 1.70ms | 2.46ms | 0 | valid |
| NextRush (Bun) | realistic-api | 116,219 | 116,210 | unavailable | scheduled_start_corrected | 0.81ms | 1.46ms | 1.95ms | 3.03ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 38,679 | 38,675 | unavailable | scheduled_start_corrected | 0.42ms | 0.73ms | 1.01ms | 1.94ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 77,357 | 77,346 | unavailable | scheduled_start_corrected | 0.61ms | 1.10ms | 1.52ms | 2.37ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 116,036 | 116,026 | unavailable | scheduled_start_corrected | 0.74ms | 1.41ms | 1.98ms | 2.85ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 139,243 | 139,234 | unavailable | scheduled_start_corrected | 0.78ms | 1.46ms | 2.08ms | 2.99ms | 0 | valid |
| NextRush (Bun) | high-params | 40,269 | 40,265 | unavailable | scheduled_start_corrected | 0.42ms | 0.72ms | 0.93ms | 1.90ms | 0 | valid |
| NextRush (Bun) | high-params | 80,537 | 80,529 | unavailable | scheduled_start_corrected | 0.60ms | 1.12ms | 1.51ms | 2.37ms | 0 | valid |
| NextRush (Bun) | high-params | 120,806 | 120,790 | unavailable | scheduled_start_corrected | 0.72ms | 1.40ms | 1.94ms | 2.82ms | 0 | valid |
| NextRush (Bun) | high-params | 144,967 | 144,957 | unavailable | scheduled_start_corrected | 0.78ms | 2.19ms | 77.02ms | 98.50ms | 0 | valid |
| NextRush (Bun class) | hello-world | 49,586 | 49,581 | unavailable | scheduled_start_corrected | 0.40ms | 0.65ms | 0.85ms | 1.53ms | 0 | valid |
| NextRush (Bun class) | hello-world | 99,172 | 99,159 | unavailable | scheduled_start_corrected | 0.60ms | 1.15ms | 1.50ms | 2.17ms | 0 | valid |
| NextRush (Bun class) | hello-world | 148,759 | 148,742 | unavailable | scheduled_start_corrected | 0.77ms | 1.55ms | 2.18ms | 4.52ms | 0 | valid |
| NextRush (Bun class) | hello-world | 178,510 | 178,497 | unavailable | scheduled_start_corrected | 0.74ms | 1.50ms | 1.99ms | 2.70ms | 0 | valid |
| NextRush (Bun class) | json-serialize | 48,024 | 48,019 | unavailable | scheduled_start_corrected | 0.40ms | 0.67ms | 0.87ms | 1.54ms | 0 | valid |
| NextRush (Bun class) | json-serialize | 96,047 | 96,038 | unavailable | scheduled_start_corrected | 0.62ms | 1.16ms | 1.51ms | 2.18ms | 0 | valid |
| NextRush (Bun class) | json-serialize | 144,071 | 144,058 | unavailable | scheduled_start_corrected | 0.74ms | 1.48ms | 2.01ms | 2.76ms | 0 | valid |
| NextRush (Bun class) | json-serialize | 172,885 | 172,869 | unavailable | scheduled_start_corrected | 0.75ms | 1.58ms | 2.12ms | 2.92ms | 0 | valid |
| NextRush (Bun class) | route-params | 43,390 | 43,386 | unavailable | scheduled_start_corrected | 0.41ms | 0.68ms | 0.85ms | 1.58ms | 0 | valid |
| NextRush (Bun class) | route-params | 86,780 | 86,770 | unavailable | scheduled_start_corrected | 0.61ms | 1.13ms | 1.48ms | 2.20ms | 0 | valid |
| NextRush (Bun class) | route-params | 130,170 | 130,164 | unavailable | scheduled_start_corrected | 0.74ms | 1.42ms | 1.96ms | 2.81ms | 0 | valid |
| NextRush (Bun class) | route-params | 156,204 | 156,186 | unavailable | scheduled_start_corrected | 0.72ms | 1.40ms | 1.94ms | 2.71ms | 0 | valid |
| NextRush (Bun class) | query-string | 33,681 | 33,678 | unavailable | scheduled_start_corrected | 0.42ms | 0.73ms | 1.07ms | 1.75ms | 0 | valid |
| NextRush (Bun class) | query-string | 67,362 | 67,356 | unavailable | scheduled_start_corrected | 0.63ms | 1.12ms | 1.52ms | 2.09ms | 0 | valid |
| NextRush (Bun class) | query-string | 101,043 | 101,034 | unavailable | scheduled_start_corrected | 0.70ms | 1.30ms | 1.73ms | 2.40ms | 0 | valid |
| NextRush (Bun class) | query-string | 121,252 | 121,243 | unavailable | scheduled_start_corrected | 0.82ms | 1.47ms | 1.84ms | 2.69ms | 0 | valid |
| NextRush (Bun class) | post-json | 32,498 | 32,495 | unavailable | scheduled_start_corrected | 0.41ms | 0.72ms | 1.01ms | 1.82ms | 0 | valid |
| NextRush (Bun class) | post-json | 64,997 | 64,991 | unavailable | scheduled_start_corrected | 0.61ms | 1.10ms | 1.52ms | 2.28ms | 0 | valid |
| NextRush (Bun class) | post-json | 97,495 | 97,487 | unavailable | scheduled_start_corrected | 0.72ms | 1.32ms | 1.75ms | 2.54ms | 0 | valid |
| NextRush (Bun class) | post-json | 116,994 | 116,986 | unavailable | scheduled_start_corrected | 0.81ms | 1.50ms | 1.97ms | 2.85ms | 0 | valid |
| NextRush (Bun class) | realistic-api | 29,842 | 29,839 | unavailable | scheduled_start_corrected | 0.42ms | 0.73ms | 1.10ms | 1.99ms | 0 | valid |
| NextRush (Bun class) | realistic-api | 59,684 | 59,680 | unavailable | scheduled_start_corrected | 0.57ms | 1.10ms | 1.57ms | 2.46ms | 0 | valid |
| NextRush (Bun class) | realistic-api | 89,526 | 89,516 | unavailable | scheduled_start_corrected | 0.72ms | 1.34ms | 1.83ms | 2.62ms | 0 | valid |
| NextRush (Bun class) | realistic-api | 107,432 | 107,425 | unavailable | scheduled_start_corrected | 0.81ms | 1.53ms | 2.13ms | 2.93ms | 0 | valid |
| NextRush (Bun class) | middleware-stack | 34,131 | 34,128 | unavailable | scheduled_start_corrected | 0.41ms | 0.73ms | 1.12ms | 2.07ms | 0 | valid |
| NextRush (Bun class) | middleware-stack | 68,261 | 68,252 | unavailable | scheduled_start_corrected | 0.59ms | 1.12ms | 1.60ms | 2.56ms | 0 | valid |
| NextRush (Bun class) | middleware-stack | 102,392 | 102,384 | unavailable | scheduled_start_corrected | 0.72ms | 1.35ms | 1.90ms | 2.86ms | 0 | valid |
| NextRush (Bun class) | middleware-stack | 122,870 | 122,861 | unavailable | scheduled_start_corrected | 0.82ms | 1.55ms | 2.24ms | 3.58ms | 0 | valid |
| NextRush (Bun class) | high-params | 39,704 | 39,699 | unavailable | scheduled_start_corrected | 0.41ms | 0.71ms | 0.98ms | 2.09ms | 0 | valid |
| NextRush (Bun class) | high-params | 79,408 | 79,402 | unavailable | scheduled_start_corrected | 0.61ms | 1.10ms | 1.55ms | 2.63ms | 0 | valid |
| NextRush (Bun class) | high-params | 119,112 | 119,103 | unavailable | scheduled_start_corrected | 0.75ms | 1.48ms | 2.15ms | 3.03ms | 0 | valid |
| NextRush (Bun class) | high-params | 142,934 | 142,921 | unavailable | scheduled_start_corrected | 0.75ms | 1.50ms | 2.19ms | 3.00ms | 0 | valid |
| Hono (Bun) | hello-world | 44,643 | 44,638 | unavailable | scheduled_start_corrected | 0.42ms | 0.69ms | 0.89ms | 1.43ms | 0 | valid |
| Hono (Bun) | hello-world | 89,287 | 89,280 | unavailable | scheduled_start_corrected | 0.62ms | 1.14ms | 1.43ms | 1.87ms | 0 | valid |
| Hono (Bun) | hello-world | 133,930 | 133,919 | unavailable | scheduled_start_corrected | 0.71ms | 1.32ms | 1.73ms | 2.56ms | 0 | valid |
| Hono (Bun) | hello-world | 160,716 | 160,705 | unavailable | scheduled_start_corrected | 0.73ms | 1.36ms | 1.77ms | 2.74ms | 0 | valid |
| Hono (Bun) | json-serialize | 41,823 | 41,819 | unavailable | scheduled_start_corrected | 0.43ms | 0.72ms | 0.91ms | 1.41ms | 0 | valid |
| Hono (Bun) | json-serialize | 83,646 | 83,637 | unavailable | scheduled_start_corrected | 0.61ms | 1.12ms | 1.40ms | 1.85ms | 0 | valid |
| Hono (Bun) | json-serialize | 125,468 | 125,458 | unavailable | scheduled_start_corrected | 0.72ms | 1.32ms | 1.74ms | 2.53ms | 0 | valid |
| Hono (Bun) | json-serialize | 150,562 | 150,549 | unavailable | scheduled_start_corrected | 0.74ms | 1.32ms | 1.73ms | 3.17ms | 0 | valid |
| Hono (Bun) | route-params | 39,144 | 39,140 | unavailable | scheduled_start_corrected | 0.40ms | 0.70ms | 0.92ms | 1.43ms | 0 | valid |
| Hono (Bun) | route-params | 78,288 | 78,280 | unavailable | scheduled_start_corrected | 0.62ms | 1.10ms | 1.40ms | 1.84ms | 0 | valid |
| Hono (Bun) | route-params | 117,431 | 117,422 | unavailable | scheduled_start_corrected | 0.68ms | 1.28ms | 1.63ms | 2.30ms | 0 | valid |
| Hono (Bun) | route-params | 140,918 | 140,881 | unavailable | scheduled_start_corrected | 0.79ms | 1.33ms | 1.72ms | 3.02ms | 0 | valid |
| Hono (Bun) | query-string | 31,273 | 31,270 | unavailable | scheduled_start_corrected | 0.43ms | 0.75ms | 1.05ms | 1.59ms | 0 | valid |
| Hono (Bun) | query-string | 62,547 | 62,541 | unavailable | scheduled_start_corrected | 0.63ms | 1.10ms | 1.48ms | 2.12ms | 0 | valid |
| Hono (Bun) | query-string | 93,820 | 93,813 | unavailable | scheduled_start_corrected | 0.72ms | 1.30ms | 1.70ms | 2.24ms | 0 | valid |
| Hono (Bun) | query-string | 112,584 | 112,575 | unavailable | scheduled_start_corrected | 0.81ms | 1.38ms | 1.72ms | 2.48ms | 0 | valid |
| Hono (Bun) | post-json | 29,865 | 29,862 | unavailable | scheduled_start_corrected | 0.41ms | 0.74ms | 1.02ms | 1.46ms | 0 | valid |
| Hono (Bun) | post-json | 59,731 | 59,725 | unavailable | scheduled_start_corrected | 0.60ms | 1.07ms | 1.47ms | 1.92ms | 0 | valid |
| Hono (Bun) | post-json | 89,596 | 89,589 | unavailable | scheduled_start_corrected | 0.72ms | 1.20ms | 1.57ms | 2.25ms | 0 | valid |
| Hono (Bun) | post-json | 107,516 | 107,507 | unavailable | scheduled_start_corrected | 0.80ms | 1.36ms | 1.74ms | 2.39ms | 0 | valid |
| Hono (Bun) | realistic-api | 26,677 | 26,674 | unavailable | scheduled_start_corrected | 0.41ms | 0.73ms | 1.03ms | 1.60ms | 0 | valid |
| Hono (Bun) | realistic-api | 53,354 | 53,349 | unavailable | scheduled_start_corrected | 0.60ms | 1.11ms | 1.48ms | 1.95ms | 0 | valid |
| Hono (Bun) | realistic-api | 80,031 | 80,025 | unavailable | scheduled_start_corrected | 0.72ms | 1.35ms | 1.78ms | 2.98ms | 0 | valid |
| Hono (Bun) | realistic-api | 96,038 | 96,030 | unavailable | scheduled_start_corrected | 0.79ms | 1.40ms | 1.73ms | 2.40ms | 0 | valid |
| Hono (Bun) | middleware-stack | 29,072 | 29,069 | unavailable | scheduled_start_corrected | 0.42ms | 0.75ms | 1.10ms | 1.68ms | 0 | valid |
| Hono (Bun) | middleware-stack | 58,143 | 58,138 | unavailable | scheduled_start_corrected | 0.62ms | 1.12ms | 1.51ms | 1.94ms | 0 | valid |
| Hono (Bun) | middleware-stack | 87,215 | 87,207 | unavailable | scheduled_start_corrected | 0.73ms | 1.35ms | 1.78ms | 2.35ms | 0 | valid |
| Hono (Bun) | middleware-stack | 104,657 | 104,649 | unavailable | scheduled_start_corrected | 0.80ms | 1.41ms | 1.75ms | 2.70ms | 0 | valid |
| Hono (Bun) | high-params | 35,019 | 35,016 | unavailable | scheduled_start_corrected | 0.42ms | 0.74ms | 1.04ms | 1.52ms | 0 | valid |
| Hono (Bun) | high-params | 70,038 | 70,030 | unavailable | scheduled_start_corrected | 0.61ms | 1.11ms | 1.48ms | 1.93ms | 0 | valid |
| Hono (Bun) | high-params | 105,057 | 105,049 | unavailable | scheduled_start_corrected | 0.70ms | 1.25ms | 1.63ms | 2.24ms | 0 | valid |
| Hono (Bun) | high-params | 126,068 | 126,057 | unavailable | scheduled_start_corrected | 0.81ms | 1.37ms | 1.70ms | 2.29ms | 0 | valid |

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Bun | 51.9 MB | 43.6 MB | 96.3% | 109.8% | 99.89999999999999% | — | — |
| NextRush (Bun) | 69.9 MB | 53.7 MB | 98.1% | 125.9% | 99.89999999999999% | — | — |
| NextRush (Bun class) | 71.6 MB | 56.9 MB | 99.2% | 119.9% | 99.89999999999999% | — | — |
| Hono (Bun) | 61.7 MB | 50.6 MB | 99.1% | 118% | 99.89999999999999% | — | — |

### Raw Bun

| Metric | Value |
|---|---|
| RSS peak | 51.9 MB |
| RSS avg | 43.6 MB |
| RSS min / max | 31.5 MB / 51.9 MB |
| CPU avg / peak | 96.3% / 109.8% |
| Samples | 1126.125 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Bun)

| Metric | Value |
|---|---|
| RSS peak | 69.9 MB |
| RSS avg | 53.7 MB |
| RSS min / max | 41.4 MB / 69.9 MB |
| CPU avg / peak | 98.1% / 125.9% |
| Samples | 1125.375 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Bun class)

| Metric | Value |
|---|---|
| RSS peak | 71.6 MB |
| RSS avg | 56.9 MB |
| RSS min / max | 43.6 MB / 71.6 MB |
| CPU avg / peak | 99.2% / 119.9% |
| Samples | 1123.5 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Hono (Bun)

| Metric | Value |
|---|---|
| RSS peak | 61.7 MB |
| RSS avg | 50.6 MB |
| RSS min / max | 37.2 MB / 61.7 MB |
| CPU avg / peak | 99.1% / 118% |
| Samples | 1117 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### GC & Memory Behaviour at Saturation (`--gc-pass`)

Collected in an isolated post-benchmark pass (Node `--trace-gc` pause breakdown; Bun JSC RSS peak) so tracing never distorts headline throughput.

| Framework | Runtime | Events | Scavenges | Mark-Compacts | Total Pause | Avg Pause | Max Pause | RSS Peak |
|---|---|---|---|---|---|---|---|---|
| Raw Bun | bun | — (JSC) | — | — | — | — | — | 41.7 MB |
| NextRush (Bun) | bun | — (JSC) | — | — | — | — | — | 53.7 MB |
| NextRush (Bun class) | bun | — (JSC) | — | — | — | — | — | 56.0 MB |
| Hono (Bun) | bun | — (JSC) | — | — | — | — | — | 50.7 MB |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Bun | 188,646 | 96.3% | 1959 | 51.9 MB | 3635 |
| NextRush (Bun) | 198,796 | 98.1% | 2026 | 69.9 MB | 2844 |
| NextRush (Bun class) | 198,345 | 99.2% | 1999 | 71.6 MB | 2770 |
| Hono (Bun) | 178,573 | 99.1% | 1802 | 61.7 MB | 2894 |

RPS is Hello World's figure at 256 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Bun — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 184,974 ± 1,629 | 0.88% | 0.29ms | 0.56ms | 0.72ms | 1.29ms | 8 | 0 |
| Hello World | 256 | 188,646 ± 788 | 0.42% | 1.26ms | 2.40ms | 2.63ms | 3.22ms | 8 | 0 |
| JSON Serialization | 64 | 181,463 ± 1,461 | 0.81% | 0.29ms | 0.56ms | 0.75ms | 1.30ms | 8 | 0 |
| JSON Serialization | 256 | 184,063 ± 2,517 | 1.37% | 1.29ms | 2.44ms | 2.68ms | 3.26ms | 8 | 0 |
| Route Parameters | 64 | 173,669 ± 1,382 | 0.8% | 0.30ms | 0.60ms | 0.83ms | 1.35ms | 8 | 0 |
| Route Parameters | 256 | 176,255 ± 845 | 0.48% | 1.35ms | 2.56ms | 2.81ms | 3.41ms | 8 | 0 |
| Query Strings | 64 | 137,407 ± 752 | 0.55% | 0.37ms | 0.77ms | 1.14ms | 1.49ms | 8 | 0 |
| Query Strings | 256 | 136,165 ± 1,089 | 0.8% | 1.76ms | 2.57ms | 3.73ms | 4.21ms | 8 | 0 |
| POST JSON | 64 | 135,138 ± 1,124 | 0.83% | 0.39ms | 0.79ms | 1.04ms | 1.55ms | 8 | 0 |
| POST JSON | 256 | 136,231 ± 633 | 0.46% | 1.77ms | 2.66ms | 3.64ms | 4.22ms | 8 | 0 |
| Realistic API | 64 | 132,358 ± 807 | 0.61% | 0.39ms | 0.80ms | 1.18ms | 1.58ms | 8 | 0 |
| Realistic API | 256 | 133,483 ± 435 | 0.33% | 1.79ms | 2.64ms | 3.73ms | 4.32ms | 8 | 0 |
| Middleware Stack | 64 | 161,205 ± 1,086 | 0.67% | 0.33ms | 0.64ms | 0.87ms | 1.43ms | 8 | 0 |
| Middleware Stack | 256 | 162,238 ± 476 | 0.29% | 1.48ms | 2.75ms | 3.06ms | 3.65ms | 8 | 0 |
| High Params (8) | 64 | 170,437 ± 889 | 0.52% | 0.31ms | 0.61ms | 0.82ms | 1.40ms | 8 | 0 |
| High Params (8) | 256 | 172,299 ± 892 | 0.52% | 1.38ms | 2.61ms | 2.88ms | 3.47ms | 8 | 0 |

</details>

<details>
<summary>NextRush (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 193,864 ± 633 | 0.33% | 0.28ms | 0.53ms | 0.80ms | 1.51ms | 8 | 0 |
| Hello World | 256 | 198,796 ± 1,021 | 0.51% | 1.19ms | 2.26ms | 2.50ms | 3.26ms | 8 | 0 |
| JSON Serialization | 64 | 189,915 ± 710 | 0.37% | 0.28ms | 0.54ms | 0.82ms | 1.50ms | 8 | 0 |
| JSON Serialization | 256 | 194,265 ± 856 | 0.44% | 1.22ms | 2.32ms | 2.56ms | 3.31ms | 8 | 0 |
| Route Parameters | 64 | 174,636 ± 1,139 | 0.65% | 0.30ms | 0.59ms | 0.92ms | 1.57ms | 8 | 0 |
| Route Parameters | 256 | 176,369 ± 1,268 | 0.72% | 1.34ms | 2.52ms | 2.81ms | 3.56ms | 8 | 0 |
| Query Strings | 64 | 136,141 ± 798 | 0.59% | 0.38ms | 0.79ms | 1.26ms | 1.74ms | 8 | 0 |
| Query Strings | 256 | 135,737 ± 588 | 0.43% | 1.74ms | 2.78ms | 3.86ms | 4.36ms | 8 | 0 |
| POST JSON | 64 | 129,970 ± 847 | 0.65% | 0.40ms | 0.82ms | 1.28ms | 1.89ms | 8 | 0 |
| POST JSON | 256 | 130,576 ± 692 | 0.53% | 1.82ms | 2.90ms | 3.81ms | 4.55ms | 8 | 0 |
| Realistic API | 64 | 128,347 ± 703 | 0.55% | 0.40ms | 0.83ms | 1.31ms | 2.09ms | 8 | 0 |
| Realistic API | 256 | 129,132 ± 647 | 0.5% | 1.84ms | 3.16ms | 3.90ms | 4.67ms | 8 | 0 |
| Middleware Stack | 64 | 154,913 ± 563 | 0.36% | 0.34ms | 0.68ms | 1.09ms | 2.08ms | 8 | 0 |
| Middleware Stack | 256 | 154,714 ± 554 | 0.36% | 1.53ms | 2.87ms | 3.22ms | 4.20ms | 8 | 0 |
| High Params (8) | 64 | 161,304 ± 1,198 | 0.74% | 0.32ms | 0.64ms | 1.02ms | 1.96ms | 8 | 0 |
| High Params (8) | 256 | 161,074 ± 921 | 0.57% | 1.48ms | 2.77ms | 3.08ms | 4.10ms | 8 | 0 |

</details>

<details>
<summary>NextRush (Bun class) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 193,264 ± 1,502 | 0.78% | 0.28ms | 0.53ms | 0.83ms | 1.65ms | 8 | 0 |
| Hello World | 256 | 198,345 ± 1,160 | 0.58% | 1.19ms | 2.28ms | 2.51ms | 3.36ms | 8 | 0 |
| JSON Serialization | 64 | 188,111 ± 1,232 | 0.65% | 0.28ms | 0.55ms | 0.87ms | 1.65ms | 8 | 0 |
| JSON Serialization | 256 | 192,095 ± 751 | 0.39% | 1.23ms | 2.36ms | 2.59ms | 3.47ms | 8 | 0 |
| Route Parameters | 64 | 172,722 ± 1,056 | 0.61% | 0.30ms | 0.60ms | 0.95ms | 1.73ms | 8 | 0 |
| Route Parameters | 256 | 173,560 ± 953 | 0.55% | 1.37ms | 2.57ms | 2.86ms | 3.70ms | 8 | 0 |
| Query Strings | 64 | 135,067 ± 637 | 0.47% | 0.38ms | 0.79ms | 1.29ms | 1.87ms | 8 | 0 |
| Query Strings | 256 | 134,725 ± 883 | 0.66% | 1.74ms | 2.93ms | 3.93ms | 4.41ms | 8 | 0 |
| POST JSON | 64 | 128,886 ± 723 | 0.56% | 0.40ms | 0.83ms | 1.32ms | 2.03ms | 8 | 0 |
| POST JSON | 256 | 129,993 ± 528 | 0.41% | 1.83ms | 3.03ms | 3.82ms | 4.63ms | 8 | 0 |
| Realistic API | 64 | 118,476 ± 648 | 0.55% | 0.43ms | 0.92ms | 1.46ms | 2.26ms | 8 | 0 |
| Realistic API | 256 | 119,368 ± 784 | 0.66% | 1.97ms | 3.36ms | 4.38ms | 5.12ms | 8 | 0 |
| Middleware Stack | 64 | 136,900 ± 896 | 0.65% | 0.37ms | 0.78ms | 1.33ms | 2.21ms | 8 | 0 |
| Middleware Stack | 256 | 136,522 ± 580 | 0.42% | 1.72ms | 3.15ms | 3.83ms | 4.65ms | 8 | 0 |
| High Params (8) | 64 | 158,105 ± 939 | 0.59% | 0.33ms | 0.65ms | 1.07ms | 2.23ms | 8 | 0 |
| High Params (8) | 256 | 158,816 ± 997 | 0.63% | 1.50ms | 2.84ms | 3.19ms | 4.32ms | 8 | 0 |

</details>

<details>
<summary>Hono (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 176,405 ± 431 | 0.24% | 0.30ms | 0.59ms | 0.86ms | 1.40ms | 8 | 0 |
| Hello World | 256 | 178,573 ± 626 | 0.35% | 1.33ms | 2.49ms | 2.79ms | 3.39ms | 8 | 0 |
| JSON Serialization | 64 | 167,381 ± 1,255 | 0.75% | 0.31ms | 0.62ms | 0.92ms | 1.44ms | 8 | 0 |
| JSON Serialization | 256 | 167,291 ± 631 | 0.38% | 1.42ms | 2.66ms | 2.98ms | 3.58ms | 8 | 0 |
| Route Parameters | 64 | 156,985 ± 932 | 0.59% | 0.33ms | 0.67ms | 1.00ms | 1.51ms | 8 | 0 |
| Route Parameters | 256 | 156,575 ± 426 | 0.27% | 1.52ms | 2.73ms | 3.20ms | 3.78ms | 8 | 0 |
| Query Strings | 64 | 125,037 ± 728 | 0.58% | 0.41ms | 0.86ms | 1.30ms | 1.65ms | 8 | 0 |
| Query Strings | 256 | 125,094 ± 844 | 0.67% | 1.89ms | 2.83ms | 4.19ms | 4.58ms | 8 | 0 |
| POST JSON | 64 | 118,525 ± 760 | 0.64% | 0.44ms | 0.91ms | 1.34ms | 1.75ms | 8 | 0 |
| POST JSON | 256 | 119,462 ± 977 | 0.82% | 2.00ms | 2.91ms | 4.23ms | 4.79ms | 8 | 0 |
| Realistic API | 64 | 105,569 ± 741 | 0.7% | 0.49ms | 1.03ms | 1.50ms | 1.91ms | 8 | 0 |
| Realistic API | 256 | 106,708 ± 654 | 0.61% | 2.21ms | 3.23ms | 4.88ms | 5.24ms | 8 | 0 |
| Middleware Stack | 64 | 116,107 ± 803 | 0.69% | 0.44ms | 0.95ms | 1.42ms | 1.80ms | 8 | 0 |
| Middleware Stack | 256 | 116,286 ± 396 | 0.34% | 2.01ms | 3.07ms | 4.53ms | 4.86ms | 8 | 0 |
| High Params (8) | 64 | 140,521 ± 1,237 | 0.88% | 0.36ms | 0.76ms | 1.20ms | 1.67ms | 8 | 0 |
| High Params (8) | 256 | 140,076 ± 541 | 0.39% | 1.69ms | 2.69ms | 3.67ms | 4.18ms | 8 | 0 |

</details>

---

## Fairness and methodology

- **Tool:** oha (Rust, separate process)
- **Load model:** closed-loop. Each connection waits for a response before sending the next request, so when a server saturates the client slows with it and p99 hides queueing delay (coordinated omission). Percentiles are the median of each run's percentile, not a merged histogram.
- **Pipelining:** disabled (pipelining=1)
- **Statistical rigor:** 8 run(s); mean ± stddev and CV reported per data point
- **Warmup:** framework-level (root) plus per-scenario path warmup before measurement
- **Invalid-run handling:** any non-2xx in a success scenario excludes that run from the mean/stddev (not merely flagged)
- **Latency:** the median of each run's percentile, not a merged histogram
- **Parity:** validated — response bodies AND `Content-Type` confirmed byte-identical across servers before timing (`scripts/validate-parity.js`)
- **Ranking point:** 256 connections — the highest level in this run. The lowest level (often 1 connection) measures per-request latency, not throughput, so it is reported but not used as the headline.
- **Scenario fairness:** 7 scenarios do byte-identical work. `Middleware Stack` uses each framework's own idiomatic mechanism and is **excluded from the headline score** — reported separately and tagged ⚠️ idiomatic.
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
pnpm bench:compare --profile release   # re-measure (hours)
pnpm report:generate --id 2026-12-31T08-02-35   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
