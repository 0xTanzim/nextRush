# NextRush Benchmark Report

**Run ID:** `2026-12-31T08-01-38` · **Date:** 2026-12-31T14:11:55.370Z · **Profile:** release · **Tool:** oha

**Frameworks:** Raw Bun · NextRush (Bun) · Hono (Bun) · Elysia (Bun)

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-31T08-01-38`.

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
| Free memory at start | 14.57 GB |
| Kernel | 7.0.0-1021-aws |
| Host uptime at start | 0h |
| Measured at | 2026-12-31T08:01:40.102Z |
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
| Host load average at start | 0.84 |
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
| Middleware Stack | `middleware-stack` | GET | `/middleware` | 200 | `middleware` | ⚠️ idiomatic |
| High Params (8) | `high-params` | GET | `/hp/a0/a1/a2/a3/a4/a5/a6/a7` | 200 | `routing` | like-for-like |

All servers implement every endpoint from the same canonical payloads (`catalog/servers/_shared/payloads.js`). `⚠️ idiomatic` marks a scenario where the mechanism differs per framework by design, so it is excluded from the headline score.

`like-for-like` means the **response** is verified identical — status, body bytes, content type, framing and the full header set are byte-compared across servers before any timing. It does not mean the work performed to produce that response is equivalent; where a known asymmetry exists it is named below.

**Known work asymmetries**

- `query-string` — Query parsers are not equivalent: NextRush fully decodes each pair and enforces parameter-count/length limits plus __proto__/constructor/prototype key rejection, raw-node uses URLSearchParams with no limits, and Fastify uses find-my-way’s parser. The least defensive implementation does the least work.
- `post-json` — JSON body parsers are not equivalent: Fastify parses with secure-json-parse (prototype- and constructor-poisoning checks on by default), NextRush uses JSON.parse plus a nesting-depth check, and raw-node uses bare JSON.parse with no protection. Fastify does the most work here and raw-node the least, so this cell rewards the least protected parser.

## Scoreboard

Every framework is measured in **each of the 8 scenarios at each of the 2 concurrency levels** (64c, 256c). The score is the geometric mean of each framework's throughput relative to the baseline of its own runtime (Raw Node.js or Raw Bun = 1.000), with a 95% percentile-bootstrap interval over the per-run results (2000 seeded resamples). Frameworks whose intervals overlap share a rank.

- **Overall (like-for-like): Elysia (Bun)** — ratio 1.006 (95% CI 1.005–1.008), 4 outright cell win(s)
- **NextRush: rank 3** — ratio 0.994 (95% CI 0.992–0.995), average cell rank 2
- **Scored on:** 7 like-for-like scenarios × 2 concurrency levels × 4 frameworks (14 ranked cells)

### Overall ranking — like-for-like scenarios only

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank | @64c | @256c |
|---|---|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | **1.006** | 1.005–1.008 | 4 | 0 | 1.7 | 1.006 | 1.007 |
| 2 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 6 | 0 | 1.9 | 1.000 | 1.000 |
| 3 | NextRush (Bun) | **0.994** | 0.992–0.995 | 4 | 0 | 2 | 0.993 | 0.994 |
| 4 | Hono (Bun) | **0.879** | 0.878–0.881 | 0 | 0 | 4 | 0.881 | 0.877 |

### Sensitivity — equal-work scenarios only

Excluded because their parsers do unequal work: `query-string`, `post-json` (see "Known work asymmetries" in the scenarios section). The headline above still includes them; this table shows whether the ordering depends on them.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | **1.009** | 1.008–1.011 | 2 | 0 | 1.8 |
| =2 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 4 | 0 | 2 |
| =2 | NextRush (Bun) | **1.000** | 0.998–1.002 | 4 | 0 | 2 |
| 4 | Hono (Bun) | **0.872** | 0.871–0.874 | 0 | 0 | 4 |

- Ordering holds: the same frameworks lead in the same order without those scenarios.

### Frameworks above their own baseline

A framework built on the raw runtime should not outrun the runtime it is built on. Each cell below has a 95% interval entirely above the baseline, so either the baseline does extra work in that scenario or something other than the framework (noise, host load, ordering) moved the result. Check these before trusting any ranking.

| Framework | Scenario | Connections | Ratio | 95% CI |
|---|---|---|---|---|
| NextRush (Bun) | Hello World | 64c | 1.052 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Hello World | 64c | 1.040 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | Hello World | 256c | 1.054 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Hello World | 256c | 1.037 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | JSON Serialization | 64c | 1.041 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | JSON Serialization | 64c | 1.013 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | JSON Serialization | 256c | 1.050 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | JSON Serialization | 256c | 1.017 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Route Parameters | 64c | 1.012 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Route Parameters | 256c | 1.022 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Query Strings | 64c | 1.038 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Query Strings | 256c | 1.039 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Middleware Stack | 64c | 1.019 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Middleware Stack | 256c | 1.016 | n/a (needs ≥2 runs per cell) |

### Orderings this run could not resolve

6 adjacent headline comparison(s) have a 95% bootstrap interval for the throughput ratio that includes 1.0, or too few runs to build one. Those orderings reflect measurement noise, not performance — they share a rank and must not be cited as a ranking.

| Frameworks within noise of each other | Cells |
|---|---|
| `nextrush-bun ~ raw-bun` | 4 |
| `elysia-bun ~ nextrush-bun` | 2 |

### Measurement position balance

Every framework occupied every measurement position an equal number of times (8 runs across 4 frameworks). Mean position: raw-bun 1.5 · nextrush-bun 1.5 · hono-bun 1.5 · elysia-bun 1.5.

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Throughput ratio to runtime baseline — 7 like-for-like scenarios x 2 concurrency levels"
    x-axis ["Elysia (Bun)", "Raw Bun", "NextRush (Bun)", "Hono (Bun)"]
    y-axis "Ratio (baseline = 1)" 0 --> 1.1
    bar [1.006, 1, 0.994, 0.879]
```

### Overall ranking — all 8 scenarios

Includes `middleware-stack`, `error-handling`, and `static-file`, which are **not like-for-like** — each framework uses its own mechanism (middleware chain vs. hook vs. manual call). Shown for completeness, not as the headline number.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | **1.008** | 1.006–1.009 | 6 | 0 | 1.6 |
| 2 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 6 | 0 | 1.9 |
| 3 | NextRush (Bun) | **0.989** | 0.988–0.991 | 4 | 0 | 2.1 |
| 4 | Hono (Bun) | **0.857** | 0.856–0.858 | 0 | 0 | 4 |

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
    curve raw_bun["Raw Bun"]{95, 95, 98, 96, 100, 100, 100}
    curve nextrush_bun["NextRush (Bun)"]{100, 100, 98, 96, 96, 97, 94}
    curve hono_bun["Hono (Bun)"]{90, 86, 87, 89, 87, 80, 82}
    curve elysia_bun["Elysia (Bun)"]{98, 97, 100, 100, 96, 99, 99}
    graticule polygon
    max 100
    min 0
```

## Scenario winners @ 256 connections

| Scenario | Category | Fairness | Winner | RPS | Runner-up | Lead |
|---|---|---|---|---|---|---|
| Hello World | `baseline` | like-for-like | **NextRush (Bun)** | 198,253 | Elysia (Bun) | 1.6% |
| JSON Serialization | `serialization` | like-for-like | **NextRush (Bun)** | 193,379 | Elysia (Bun) | 3.3% |
| Route Parameters | `routing` | like-for-like | **Elysia (Bun)** | 179,133 | NextRush (Bun) | 1.9% |
| Query Strings | `parsing` | like-for-like | **Elysia (Bun)** | 141,584 | Raw Bun | 3.9% |
| POST JSON | `parsing` | like-for-like | **Raw Bun** | 136,228 | Elysia (Bun) | 4.3% |
| Realistic API | `realistic` | like-for-like | **Raw Bun** | 133,329 | Elysia (Bun) | 1.4% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Elysia (Bun)** | 164,712 | Raw Bun | 1.6% |
| High Params (8) | `routing` | like-for-like | **Raw Bun** | 171,343 | Elysia (Bun) | 1.1% |

`≈` marks a gap whose 95% bootstrap interval for the throughput ratio includes 1.0 — the ordering there is not statistically meaningful.

### Winners by concurrency level

Ranked independently at each level. `64c` is a latency probe; `256c` is the throughput regime and backs the headline score.

| Scenario | 64c | 256c |
|---|---|---|
| Hello World | NextRush (Bun) | NextRush (Bun) |
| JSON Serialization | NextRush (Bun) | NextRush (Bun) |
| Route Parameters | Elysia (Bun) | Elysia (Bun) |
| Query Strings | Elysia (Bun) | Elysia (Bun) |
| POST JSON | Raw Bun | Raw Bun |
| Realistic API | Raw Bun | Raw Bun |
| Middleware Stack | Elysia (Bun) | Elysia (Bun) |
| High Params (8) | Raw Bun | Raw Bun |

| Level | Wins by framework |
|---|---|
| 64c | Elysia (Bun) (3) · Raw Bun (3) · NextRush (Bun) (2) |
| 256c | Elysia (Bun) (3) · Raw Bun (3) · NextRush (Bun) (2) |

## Per-scenario rankings

Ranked at **256 connections** — the throughput regime. Every concurrency level is in the collapsed matrix under each scenario.

### 1. Hello World — `hello-world` · like-for-like

_Baseline framework overhead — minimal JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | NextRush (Bun) | 198,253 ± 495 | 0.25% | 1.19ms | 2.29ms | 2.49ms | 3.20ms | +5.4% | 1.054 | 1.050–1.058 |
| 2 | Elysia (Bun) | 195,104 ± 738 | 0.38% | 1.22ms | 2.34ms | 2.53ms | 3.35ms | +3.7% | 1.037 | 1.033–1.042 |
| 3 | Raw Bun *(baseline)* | 188,113 ± 988 | 0.53% | 1.27ms | 2.43ms | 2.62ms | 3.19ms | baseline | 1.000 | 1.000–1.000 |
| 4 | Hono (Bun) | 178,027 ± 812 | 0.46% | 1.34ms | 2.54ms | 2.78ms | 3.36ms | -5.4% | 0.946 | 0.942–0.950 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 256 connections"
    x-axis ["NextRush (Bun)", "Elysia (Bun)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 218080
    bar [198253, 195104, 188113, 178027]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 183,863 ± 1,450 | 188,113 ± 988 | 0 |
| NextRush (Bun) | 193,444 ± 622 | 198,253 ± 495 | 0 |
| Hono (Bun) | 175,566 ± 1,197 | 178,027 ± 812 | 0 |
| Elysia (Bun) | 191,142 ± 1,041 | 195,104 ± 738 | 0 |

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
    y-axis "Requests/sec" 0 --> 218080
    line [183863, 188113]
    line [193444, 198253]
    line [175566, 178027]
    line [191142, 195104]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

### 2. JSON Serialization — `json-serialize` · like-for-like

_JSON serialization performance with moderate payload (~200 bytes)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | NextRush (Bun) | 193,379 ± 569 | 0.29% | 1.23ms | 2.35ms | 2.55ms | 3.24ms | +5.0% | 1.050 | 1.046–1.055 |
| 2 | Elysia (Bun) | 187,183 ± 856 | 0.46% | 1.27ms | 2.42ms | 2.64ms | 3.46ms | +1.7% | 1.017 | 1.012–1.022 |
| 3 | Raw Bun *(baseline)* | 184,114 ± 1,123 | 0.61% | 1.30ms | 2.48ms | 2.67ms | 3.24ms | baseline | 1.000 | 1.000–1.000 |
| 4 | Hono (Bun) | 167,043 ± 592 | 0.35% | 1.43ms | 2.70ms | 2.97ms | 3.55ms | -9.3% | 0.907 | 0.903–0.911 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 256 connections"
    x-axis ["NextRush (Bun)", "Elysia (Bun)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 212720
    bar [193379, 187183, 184114, 167043]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 181,898 ± 1,475 | 184,114 ± 1,123 | 0 |
| NextRush (Bun) | 189,412 ± 921 | 193,379 ± 569 | 0 |
| Hono (Bun) | 165,893 ± 799 | 167,043 ± 592 | 0 |
| Elysia (Bun) | 184,261 ± 731 | 187,183 ± 856 | 0 |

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
    y-axis "Requests/sec" 0 --> 212720
    line [181898, 184114]
    line [189412, 193379]
    line [165893, 167043]
    line [184261, 187183]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

### 3. Route Parameters — `route-params` · like-for-like

_Router parameter extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | 179,133 ± 386 | 0.22% | 1.33ms | 2.51ms | 2.76ms | 3.55ms | +2.2% | 1.022 | 1.016–1.027 |
| =2 ≈ | NextRush (Bun) | 175,866 ± 1,566 | 0.89% | 1.35ms | 2.55ms | 2.81ms | 3.51ms | +0.3% | 1.003 | 0.996–1.011 |
| =2 | Raw Bun *(baseline)* | 175,261 ± 1,315 | 0.75% | 1.37ms | 2.59ms | 2.82ms | 3.40ms | baseline | 1.000 | 1.000–1.000 |
| 4 | Hono (Bun) | 156,424 ± 1,259 | 0.8% | 1.53ms | 2.76ms | 3.19ms | 3.74ms | -10.7% | 0.893 | 0.886–0.899 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "NextRush (Bun)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 197050
    bar [179133, 175866, 175261, 156424]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 174,618 ± 1,570 | 175,261 ± 1,315 | 0 |
| NextRush (Bun) | 173,901 ± 980 | 175,866 ± 1,566 | 0 |
| Hono (Bun) | 156,795 ± 708 | 156,424 ± 1,259 | 0 |
| Elysia (Bun) | 176,647 ± 1,154 | 179,133 ± 386 | 0 |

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
    y-axis "Requests/sec" 0 --> 197050
    line [174618, 175261]
    line [173901, 175866]
    line [156795, 156424]
    line [176647, 179133]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

### 4. Query Strings — `query-string` · like-for-like

_Query string parsing performance_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | 141,584 ± 527 | 0.37% | 1.67ms | 2.83ms | 3.62ms | 4.24ms | +3.9% | 1.039 | 1.036–1.043 |
| =2 ≈ | Raw Bun *(baseline)* | 136,229 ± 508 | 0.37% | 1.75ms | 2.55ms | 3.72ms | 4.16ms | baseline | 1.000 | 1.000–1.000 |
| =2 | NextRush (Bun) | 135,857 ± 449 | 0.33% | 1.74ms | 2.76ms | 3.86ms | 4.30ms | -0.3% | 0.997 | 0.994–1.001 |
| 4 | Hono (Bun) | 125,809 ± 777 | 0.62% | 1.88ms | 2.80ms | 4.14ms | 4.50ms | -7.6% | 0.924 | 0.919–0.928 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "Raw Bun", "NextRush (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 155750
    bar [141584, 136229, 135857, 125809]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 136,603 ± 405 | 136,229 ± 508 | 0 |
| NextRush (Bun) | 135,961 ± 818 | 135,857 ± 449 | 0 |
| Hono (Bun) | 125,516 ± 715 | 125,809 ± 777 | 0 |
| Elysia (Bun) | 141,732 ± 817 | 141,584 ± 527 | 0 |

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
    y-axis "Requests/sec" 0 --> 155910
    line [136603, 136229]
    line [135961, 135857]
    line [125516, 125809]
    line [141732, 141584]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

### 5. POST JSON — `post-json` · like-for-like

_Request body parsing + JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 136,228 ± 989 | 0.73% | 1.77ms | 2.62ms | 3.63ms | 4.19ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | Elysia (Bun) | 130,634 ± 985 | 0.75% | 1.82ms | 2.96ms | 3.79ms | 4.56ms | -4.1% | 0.959 | 0.952–0.965 |
| =2 | NextRush (Bun) | 130,588 ± 729 | 0.56% | 1.83ms | 2.87ms | 3.81ms | 4.51ms | -4.1% | 0.959 | 0.953–0.964 |
| 4 | Hono (Bun) | 118,700 ± 922 | 0.78% | 2.01ms | 2.88ms | 4.25ms | 4.78ms | -12.9% | 0.871 | 0.865–0.877 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 256 connections"
    x-axis ["Raw Bun", "Elysia (Bun)", "NextRush (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 149860
    bar [136228, 130634, 130588, 118700]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 135,447 ± 1,205 | 136,228 ± 989 | 0 |
| NextRush (Bun) | 130,430 ± 958 | 130,588 ± 729 | 0 |
| Hono (Bun) | 118,671 ± 881 | 118,700 ± 922 | 0 |
| Elysia (Bun) | 130,193 ± 1,087 | 130,634 ± 985 | 0 |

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
    line [135447, 136228]
    line [130430, 130588]
    line [118671, 118700]
    line [130193, 130634]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

### 6. Realistic API — `realistic-api` · like-for-like

_Production-style API endpoint combining 2 middleware layers, 2 route params, 2 query params, auth/request header inspection, and structured JSON serialization_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 133,329 ± 880 | 0.66% | 1.80ms | 2.61ms | 3.72ms | 4.31ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Elysia (Bun) | 131,475 ± 783 | 0.6% | 1.82ms | 3.02ms | 3.79ms | 4.56ms | -1.4% | 0.986 | 0.981–0.992 |
| 3 | NextRush (Bun) | 128,826 ± 818 | 0.63% | 1.85ms | 3.03ms | 3.90ms | 4.61ms | -3.4% | 0.966 | 0.961–0.972 |
| 4 | Hono (Bun) | 106,048 ± 483 | 0.46% | 2.23ms | 3.21ms | 4.90ms | 5.25ms | -20.5% | 0.795 | 0.791–0.799 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 256 connections"
    x-axis ["Raw Bun", "Elysia (Bun)", "NextRush (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 146670
    bar [133329, 131475, 128826, 106048]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 133,030 ± 772 | 133,329 ± 880 | 0 |
| NextRush (Bun) | 128,555 ± 1,013 | 128,826 ± 818 | 0 |
| Hono (Bun) | 105,651 ± 480 | 106,048 ± 483 | 0 |
| Elysia (Bun) | 131,435 ± 718 | 131,475 ± 783 | 0 |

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
    y-axis "Requests/sec" 0 --> 146670
    line [133030, 133329]
    line [128555, 128826]
    line [105651, 106048]
    line [131435, 131475]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

### 7. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | 164,712 ± 1,012 | 0.61% | 1.45ms | 2.74ms | 3.00ms | 3.92ms | +1.6% | 1.016 | 1.010–1.021 |
| 2 | Raw Bun *(baseline)* | 162,133 ± 866 | 0.53% | 1.48ms | 2.79ms | 3.05ms | 3.62ms | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Bun) | 154,788 ± 473 | 0.31% | 1.53ms | 2.84ms | 3.20ms | 4.06ms | -4.5% | 0.955 | 0.951–0.958 |
| 4 | Hono (Bun) | 115,820 ± 228 | 0.2% | 2.03ms | 3.05ms | 4.53ms | 4.86ms | -28.6% | 0.714 | 0.712–0.717 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "Raw Bun", "NextRush (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 181190
    bar [164712, 162133, 154788, 115820]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 160,296 ± 931 | 162,133 ± 866 | 0 |
| NextRush (Bun) | 154,659 ± 1,237 | 154,788 ± 473 | 0 |
| Hono (Bun) | 115,303 ± 651 | 115,820 ± 228 | 0 |
| Elysia (Bun) | 163,287 ± 1,187 | 164,712 ± 1,012 | 0 |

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
    y-axis "Requests/sec" 0 --> 181190
    line [160296, 162133]
    line [154659, 154788]
    line [115303, 115820]
    line [163287, 164712]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

### 8. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Bun *(baseline)* | 171,343 ± 1,188 | 0.69% | 1.39ms | 2.64ms | 2.87ms | 3.45ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Elysia (Bun) | 169,495 ± 976 | 0.58% | 1.40ms | 2.66ms | 2.92ms | 3.85ms | -1.1% | 0.989 | 0.984–0.995 |
| 3 | NextRush (Bun) | 160,206 ± 739 | 0.46% | 1.48ms | 2.75ms | 3.07ms | 3.96ms | -6.5% | 0.935 | 0.930–0.940 |
| 4 | Hono (Bun) | 139,674 ± 316 | 0.23% | 1.70ms | 2.70ms | 3.70ms | 4.14ms | -18.5% | 0.815 | 0.812–0.819 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 256 connections"
    x-axis ["Raw Bun", "Elysia (Bun)", "NextRush (Bun)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 188480
    bar [171343, 169495, 160206, 139674]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 169,578 ± 865 | 171,343 ± 1,188 | 0 |
| NextRush (Bun) | 159,833 ± 860 | 160,206 ± 739 | 0 |
| Hono (Bun) | 140,055 ± 634 | 139,674 ± 316 | 0 |
| Elysia (Bun) | 168,041 ± 788 | 169,495 ± 976 | 0 |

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
    y-axis "Requests/sec" 0 --> 188480
    line [169578, 171343]
    line [159833, 160206]
    line [140055, 139674]
    line [168041, 169495]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | Hono (Bun) |
| #D55E00 | Elysia (Bun) |

</details>

## Latency @ 256 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Middleware Stack | High Params (8) |
|---|---|---|---|---|---|---|---|---|
| Raw Bun | 2.62ms | 2.67ms | 2.82ms | 3.72ms | 3.63ms | 3.72ms | 3.05ms | 2.87ms |
| NextRush (Bun) | 2.49ms | 2.55ms | 2.81ms | 3.86ms | 3.81ms | 3.90ms | 3.20ms | 3.07ms |
| Hono (Bun) | 2.78ms | 2.97ms | 3.19ms | 4.14ms | 4.25ms | 4.90ms | 4.53ms | 3.70ms |
| Elysia (Bun) | 2.53ms | 2.64ms | 2.76ms | 3.62ms | 3.79ms | 3.79ms | 3.00ms | 2.92ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 256 connections"
    x-axis ["NextRush (Bun)", "Elysia (Bun)", "Raw Bun", "Hono (Bun)"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 10
    bar [2.49, 2.53, 2.62, 2.78]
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
    Elysia (Bun): [0.78, 0.79]
    Raw Bun: [0.5, 0.54]
    Hono (Bun): [0.1, 0.1]
```

### Latency vs RPS Curve (Open-Loop `--rate-sweep`)

Measured separately via `oha` open-loop pacing (coordinated-omission corrected) across offered rates. Invalid points are retained for diagnosis and excluded from capacity conclusions.

| Framework | Scenario | Offered RPS | Achieved RPS | Goodput | Latency basis | p50 | p95 | p99 | p99.9 | Non-2xx | Valid |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Raw Bun | hello-world | 47,028 | 47,023 | unavailable | scheduled_start_corrected | 0.41ms | 0.66ms | 0.83ms | 1.14ms | 0 | valid |
| Raw Bun | hello-world | 94,056 | 94,046 | unavailable | scheduled_start_corrected | 0.61ms | 1.14ms | 1.36ms | 1.75ms | 0 | valid |
| Raw Bun | hello-world | 141,085 | 141,078 | unavailable | scheduled_start_corrected | 0.75ms | 1.43ms | 1.85ms | 2.54ms | 0 | valid |
| Raw Bun | hello-world | 169,302 | 169,286 | unavailable | scheduled_start_corrected | 0.73ms | 1.36ms | 2.19ms | 23.02ms | 0 | valid |
| Raw Bun | json-serialize | 46,029 | 46,025 | unavailable | scheduled_start_corrected | 0.43ms | 0.67ms | 0.82ms | 1.15ms | 0 | valid |
| Raw Bun | json-serialize | 92,057 | 92,051 | unavailable | scheduled_start_corrected | 0.60ms | 1.14ms | 1.35ms | 1.77ms | 0 | valid |
| Raw Bun | json-serialize | 138,086 | 138,071 | unavailable | scheduled_start_corrected | 0.70ms | 1.36ms | 1.74ms | 2.40ms | 0 | valid |
| Raw Bun | json-serialize | 165,703 | 165,690 | unavailable | scheduled_start_corrected | 0.74ms | 1.34ms | 1.75ms | 2.70ms | 0 | valid |
| Raw Bun | route-params | 43,815 | 43,811 | unavailable | scheduled_start_corrected | 0.41ms | 0.67ms | 0.83ms | 1.14ms | 0 | valid |
| Raw Bun | route-params | 87,630 | 87,618 | unavailable | scheduled_start_corrected | 0.62ms | 1.13ms | 1.35ms | 1.79ms | 0 | valid |
| Raw Bun | route-params | 131,446 | 131,432 | unavailable | scheduled_start_corrected | 0.75ms | 1.39ms | 1.80ms | 2.64ms | 0 | valid |
| Raw Bun | route-params | 157,735 | 157,727 | unavailable | scheduled_start_corrected | 0.74ms | 1.33ms | 1.70ms | 2.33ms | 0 | valid |
| Raw Bun | query-string | 34,057 | 34,053 | unavailable | scheduled_start_corrected | 0.41ms | 0.71ms | 0.89ms | 1.19ms | 0 | valid |
| Raw Bun | query-string | 68,115 | 68,108 | unavailable | scheduled_start_corrected | 0.59ms | 1.06ms | 1.39ms | 1.91ms | 0 | valid |
| Raw Bun | query-string | 102,172 | 102,163 | unavailable | scheduled_start_corrected | 0.71ms | 1.31ms | 1.69ms | 3.04ms | 0 | valid |
| Raw Bun | query-string | 122,607 | 122,597 | unavailable | scheduled_start_corrected | 0.81ms | 1.32ms | 1.64ms | 2.52ms | 0 | valid |
| Raw Bun | post-json | 34,057 | 34,053 | unavailable | scheduled_start_corrected | 0.42ms | 0.69ms | 0.87ms | 1.49ms | 0 | valid |
| Raw Bun | post-json | 68,114 | 68,108 | unavailable | scheduled_start_corrected | 0.58ms | 1.04ms | 1.26ms | 1.84ms | 0 | valid |
| Raw Bun | post-json | 102,171 | 102,163 | unavailable | scheduled_start_corrected | 0.69ms | 1.28ms | 1.61ms | 2.27ms | 0 | valid |
| Raw Bun | post-json | 122,605 | 122,595 | unavailable | scheduled_start_corrected | 0.81ms | 1.30ms | 1.63ms | 2.64ms | 0 | valid |
| Raw Bun | realistic-api | 33,332 | 33,329 | unavailable | scheduled_start_corrected | 0.42ms | 0.72ms | 0.89ms | 1.30ms | 0 | valid |
| Raw Bun | realistic-api | 66,665 | 66,658 | unavailable | scheduled_start_corrected | 0.57ms | 1.03ms | 1.30ms | 1.79ms | 0 | valid |
| Raw Bun | realistic-api | 99,997 | 99,990 | unavailable | scheduled_start_corrected | 0.69ms | 1.22ms | 1.56ms | 2.08ms | 0 | valid |
| Raw Bun | realistic-api | 119,996 | 119,984 | unavailable | scheduled_start_corrected | 0.81ms | 1.34ms | 1.69ms | 2.34ms | 0 | valid |
| Raw Bun | middleware-stack | 40,533 | 40,529 | unavailable | scheduled_start_corrected | 0.43ms | 0.69ms | 0.84ms | 1.26ms | 0 | valid |
| Raw Bun | middleware-stack | 81,066 | 81,057 | unavailable | scheduled_start_corrected | 0.61ms | 1.12ms | 1.31ms | 1.78ms | 0 | valid |
| Raw Bun | middleware-stack | 121,600 | 121,590 | unavailable | scheduled_start_corrected | 0.71ms | 1.32ms | 1.66ms | 2.31ms | 0 | valid |
| Raw Bun | middleware-stack | 145,920 | 145,911 | unavailable | scheduled_start_corrected | 0.76ms | 1.30ms | 1.78ms | 10.99ms | 0 | valid |
| Raw Bun | high-params | 42,836 | 42,832 | unavailable | scheduled_start_corrected | 0.43ms | 0.69ms | 0.85ms | 1.30ms | 0 | valid |
| Raw Bun | high-params | 85,671 | 85,663 | unavailable | scheduled_start_corrected | 0.60ms | 1.12ms | 1.32ms | 1.81ms | 0 | valid |
| Raw Bun | high-params | 128,507 | 128,495 | unavailable | scheduled_start_corrected | 0.69ms | 1.30ms | 1.65ms | 2.36ms | 0 | valid |
| Raw Bun | high-params | 154,209 | 154,195 | unavailable | scheduled_start_corrected | 0.74ms | 1.31ms | 1.71ms | 2.76ms | 0 | valid |
| NextRush (Bun) | hello-world | 49,563 | 49,557 | unavailable | scheduled_start_corrected | 0.39ms | 0.67ms | 0.85ms | 1.47ms | 0 | valid |
| NextRush (Bun) | hello-world | 99,126 | 99,117 | unavailable | scheduled_start_corrected | 0.60ms | 1.13ms | 1.42ms | 2.06ms | 0 | valid |
| NextRush (Bun) | hello-world | 148,690 | 148,680 | unavailable | scheduled_start_corrected | 0.75ms | 1.47ms | 1.97ms | 2.66ms | 0 | valid |
| NextRush (Bun) | hello-world | 178,428 | 178,418 | unavailable | scheduled_start_corrected | 0.73ms | 1.41ms | 1.85ms | 2.61ms | 0 | valid |
| NextRush (Bun) | json-serialize | 48,345 | 48,340 | unavailable | scheduled_start_corrected | 0.42ms | 0.66ms | 0.83ms | 1.38ms | 0 | valid |
| NextRush (Bun) | json-serialize | 96,689 | 96,679 | unavailable | scheduled_start_corrected | 0.61ms | 1.15ms | 1.43ms | 1.97ms | 0 | valid |
| NextRush (Bun) | json-serialize | 145,034 | 145,021 | unavailable | scheduled_start_corrected | 0.75ms | 1.48ms | 2.01ms | 4.18ms | 0 | valid |
| NextRush (Bun) | json-serialize | 174,041 | 174,027 | unavailable | scheduled_start_corrected | 0.74ms | 1.43ms | 1.94ms | 3.64ms | 0 | valid |
| NextRush (Bun) | route-params | 43,967 | 43,962 | unavailable | scheduled_start_corrected | 0.42ms | 0.71ms | 0.88ms | 1.50ms | 0 | valid |
| NextRush (Bun) | route-params | 87,933 | 87,924 | unavailable | scheduled_start_corrected | 0.62ms | 1.13ms | 1.42ms | 2.10ms | 0 | valid |
| NextRush (Bun) | route-params | 131,900 | 131,891 | unavailable | scheduled_start_corrected | 0.75ms | 1.40ms | 1.86ms | 2.61ms | 0 | valid |
| NextRush (Bun) | route-params | 158,279 | 158,263 | unavailable | scheduled_start_corrected | 0.73ms | 1.37ms | 1.83ms | 2.73ms | 0 | valid |
| NextRush (Bun) | query-string | 33,964 | 33,961 | unavailable | scheduled_start_corrected | 0.41ms | 0.73ms | 0.99ms | 1.61ms | 0 | valid |
| NextRush (Bun) | query-string | 67,928 | 67,921 | unavailable | scheduled_start_corrected | 0.60ms | 1.08ms | 1.45ms | 1.93ms | 0 | valid |
| NextRush (Bun) | query-string | 101,893 | 101,885 | unavailable | scheduled_start_corrected | 0.70ms | 1.24ms | 1.61ms | 2.19ms | 0 | valid |
| NextRush (Bun) | query-string | 122,271 | 122,261 | unavailable | scheduled_start_corrected | 0.82ms | 1.40ms | 1.78ms | 2.71ms | 0 | valid |
| NextRush (Bun) | post-json | 32,647 | 32,644 | unavailable | scheduled_start_corrected | 0.43ms | 0.72ms | 0.95ms | 1.68ms | 0 | valid |
| NextRush (Bun) | post-json | 65,294 | 65,287 | unavailable | scheduled_start_corrected | 0.59ms | 1.08ms | 1.40ms | 2.00ms | 0 | valid |
| NextRush (Bun) | post-json | 97,941 | 97,931 | unavailable | scheduled_start_corrected | 0.70ms | 1.28ms | 1.66ms | 2.33ms | 0 | valid |
| NextRush (Bun) | post-json | 117,529 | 117,518 | unavailable | scheduled_start_corrected | 0.82ms | 1.38ms | 1.78ms | 2.34ms | 0 | valid |
| NextRush (Bun) | realistic-api | 32,207 | 32,204 | unavailable | scheduled_start_corrected | 0.43ms | 0.73ms | 0.98ms | 1.85ms | 0 | valid |
| NextRush (Bun) | realistic-api | 64,413 | 64,406 | unavailable | scheduled_start_corrected | 0.61ms | 1.09ms | 1.48ms | 2.17ms | 0 | valid |
| NextRush (Bun) | realistic-api | 96,620 | 96,612 | unavailable | scheduled_start_corrected | 0.73ms | 1.34ms | 1.76ms | 2.40ms | 0 | valid |
| NextRush (Bun) | realistic-api | 115,943 | 115,934 | unavailable | scheduled_start_corrected | 0.81ms | 1.40ms | 1.85ms | 3.13ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 38,697 | 38,693 | unavailable | scheduled_start_corrected | 0.42ms | 0.71ms | 0.95ms | 1.89ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 77,394 | 77,386 | unavailable | scheduled_start_corrected | 0.59ms | 1.10ms | 1.46ms | 2.30ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 116,091 | 116,082 | unavailable | scheduled_start_corrected | 0.75ms | 1.44ms | 1.99ms | 2.89ms | 0 | valid |
| NextRush (Bun) | middleware-stack | 139,309 | 139,295 | unavailable | scheduled_start_corrected | 0.76ms | 1.40ms | 2.05ms | 6.39ms | 0 | valid |
| NextRush (Bun) | high-params | 40,052 | 40,049 | unavailable | scheduled_start_corrected | 0.40ms | 0.70ms | 0.88ms | 1.68ms | 0 | valid |
| NextRush (Bun) | high-params | 80,103 | 80,095 | unavailable | scheduled_start_corrected | 0.60ms | 1.10ms | 1.43ms | 2.26ms | 0 | valid |
| NextRush (Bun) | high-params | 120,155 | 120,146 | unavailable | scheduled_start_corrected | 0.75ms | 1.41ms | 1.90ms | 2.77ms | 0 | valid |
| NextRush (Bun) | high-params | 144,186 | 144,174 | unavailable | scheduled_start_corrected | 0.74ms | 1.36ms | 1.92ms | 2.71ms | 0 | valid |
| Hono (Bun) | hello-world | 44,507 | 44,502 | unavailable | scheduled_start_corrected | 0.42ms | 0.70ms | 0.85ms | 1.28ms | 0 | valid |
| Hono (Bun) | hello-world | 89,014 | 89,005 | unavailable | scheduled_start_corrected | 0.61ms | 1.12ms | 1.35ms | 1.81ms | 0 | valid |
| Hono (Bun) | hello-world | 133,521 | 133,510 | unavailable | scheduled_start_corrected | 0.74ms | 1.37ms | 1.75ms | 2.39ms | 0 | valid |
| Hono (Bun) | hello-world | 160,225 | 160,214 | unavailable | scheduled_start_corrected | 0.73ms | 1.32ms | 1.72ms | 2.56ms | 0 | valid |
| Hono (Bun) | json-serialize | 41,761 | 41,757 | unavailable | scheduled_start_corrected | 0.42ms | 0.71ms | 0.89ms | 1.43ms | 0 | valid |
| Hono (Bun) | json-serialize | 83,522 | 83,513 | unavailable | scheduled_start_corrected | 0.60ms | 1.11ms | 1.34ms | 1.87ms | 0 | valid |
| Hono (Bun) | json-serialize | 125,282 | 125,273 | unavailable | scheduled_start_corrected | 0.75ms | 1.40ms | 1.81ms | 3.11ms | 0 | valid |
| Hono (Bun) | json-serialize | 150,339 | 150,328 | unavailable | scheduled_start_corrected | 0.76ms | 1.32ms | 1.70ms | 2.47ms | 0 | valid |
| Hono (Bun) | route-params | 39,106 | 39,102 | unavailable | scheduled_start_corrected | 0.42ms | 0.71ms | 0.88ms | 1.37ms | 0 | valid |
| Hono (Bun) | route-params | 78,212 | 78,203 | unavailable | scheduled_start_corrected | 0.60ms | 1.09ms | 1.35ms | 1.86ms | 0 | valid |
| Hono (Bun) | route-params | 117,318 | 117,305 | unavailable | scheduled_start_corrected | 0.74ms | 1.36ms | 1.73ms | 2.37ms | 0 | valid |
| Hono (Bun) | route-params | 140,782 | 140,768 | unavailable | scheduled_start_corrected | 0.77ms | 1.30ms | 1.68ms | 4.81ms | 0 | valid |
| Hono (Bun) | query-string | 31,452 | 31,449 | unavailable | scheduled_start_corrected | 0.43ms | 0.75ms | 0.98ms | 1.48ms | 0 | valid |
| Hono (Bun) | query-string | 62,905 | 62,899 | unavailable | scheduled_start_corrected | 0.58ms | 1.08ms | 1.43ms | 2.00ms | 0 | valid |
| Hono (Bun) | query-string | 94,357 | 94,350 | unavailable | scheduled_start_corrected | 0.71ms | 1.21ms | 1.56ms | 2.18ms | 0 | valid |
| Hono (Bun) | query-string | 113,228 | 113,219 | unavailable | scheduled_start_corrected | 0.82ms | 1.40ms | 1.78ms | 4.24ms | 0 | valid |
| Hono (Bun) | post-json | 29,675 | 29,671 | unavailable | scheduled_start_corrected | 0.39ms | 0.70ms | 0.91ms | 1.38ms | 0 | valid |
| Hono (Bun) | post-json | 59,350 | 59,345 | unavailable | scheduled_start_corrected | 0.60ms | 1.07ms | 1.44ms | 2.09ms | 0 | valid |
| Hono (Bun) | post-json | 89,025 | 89,016 | unavailable | scheduled_start_corrected | 0.72ms | 1.21ms | 1.59ms | 2.19ms | 0 | valid |
| Hono (Bun) | post-json | 106,830 | 106,821 | unavailable | scheduled_start_corrected | 0.80ms | 1.31ms | 1.67ms | 2.26ms | 0 | valid |
| Hono (Bun) | realistic-api | 26,512 | 26,509 | unavailable | scheduled_start_corrected | 0.41ms | 0.72ms | 0.99ms | 1.56ms | 0 | valid |
| Hono (Bun) | realistic-api | 53,024 | 53,018 | unavailable | scheduled_start_corrected | 0.58ms | 1.10ms | 1.46ms | 2.02ms | 0 | valid |
| Hono (Bun) | realistic-api | 79,536 | 79,530 | unavailable | scheduled_start_corrected | 0.71ms | 1.22ms | 1.62ms | 2.24ms | 0 | valid |
| Hono (Bun) | realistic-api | 95,443 | 95,436 | unavailable | scheduled_start_corrected | 0.79ms | 1.35ms | 1.73ms | 2.65ms | 0 | valid |
| Hono (Bun) | middleware-stack | 28,955 | 28,952 | unavailable | scheduled_start_corrected | 0.42ms | 0.73ms | 1.03ms | 1.64ms | 0 | valid |
| Hono (Bun) | middleware-stack | 57,910 | 57,904 | unavailable | scheduled_start_corrected | 0.56ms | 1.09ms | 1.45ms | 1.84ms | 0 | valid |
| Hono (Bun) | middleware-stack | 86,865 | 86,858 | unavailable | scheduled_start_corrected | 0.74ms | 1.42ms | 1.82ms | 2.43ms | 0 | valid |
| Hono (Bun) | middleware-stack | 104,238 | 104,230 | unavailable | scheduled_start_corrected | 0.79ms | 1.38ms | 1.71ms | 2.57ms | 0 | valid |
| Hono (Bun) | high-params | 34,918 | 34,915 | unavailable | scheduled_start_corrected | 0.40ms | 0.71ms | 0.94ms | 1.42ms | 0 | valid |
| Hono (Bun) | high-params | 69,837 | 69,830 | unavailable | scheduled_start_corrected | 0.58ms | 1.05ms | 1.43ms | 1.86ms | 0 | valid |
| Hono (Bun) | high-params | 104,755 | 104,747 | unavailable | scheduled_start_corrected | 0.71ms | 1.30ms | 1.68ms | 2.34ms | 0 | valid |
| Hono (Bun) | high-params | 125,706 | 125,696 | unavailable | scheduled_start_corrected | 0.82ms | 1.37ms | 1.73ms | 2.50ms | 0 | valid |
| Elysia (Bun) | hello-world | 48,776 | 48,771 | unavailable | scheduled_start_corrected | 0.42ms | 0.67ms | 0.83ms | 1.53ms | 0 | valid |
| Elysia (Bun) | hello-world | 97,552 | 97,545 | unavailable | scheduled_start_corrected | 0.60ms | 1.13ms | 1.43ms | 2.16ms | 0 | valid |
| Elysia (Bun) | hello-world | 146,328 | 146,318 | unavailable | scheduled_start_corrected | 0.75ms | 1.48ms | 2.14ms | 10.21ms | 0 | valid |
| Elysia (Bun) | hello-world | 175,593 | 175,583 | unavailable | scheduled_start_corrected | 0.73ms | 1.42ms | 1.95ms | 2.88ms | 0 | valid |
| Elysia (Bun) | json-serialize | 46,796 | 46,792 | unavailable | scheduled_start_corrected | 0.41ms | 0.67ms | 0.85ms | 1.62ms | 0 | valid |
| Elysia (Bun) | json-serialize | 93,592 | 93,586 | unavailable | scheduled_start_corrected | 0.60ms | 1.14ms | 1.44ms | 2.18ms | 0 | valid |
| Elysia (Bun) | json-serialize | 140,388 | 140,375 | unavailable | scheduled_start_corrected | 0.75ms | 1.47ms | 2.50ms | 36.37ms | 0 | valid |
| Elysia (Bun) | json-serialize | 168,465 | 168,450 | unavailable | scheduled_start_corrected | 0.73ms | 1.43ms | 1.98ms | 2.77ms | 0 | valid |
| Elysia (Bun) | route-params | 44,783 | 44,779 | unavailable | scheduled_start_corrected | 0.43ms | 0.67ms | 0.87ms | 1.62ms | 0 | valid |
| Elysia (Bun) | route-params | 89,567 | 89,558 | unavailable | scheduled_start_corrected | 0.61ms | 1.14ms | 1.44ms | 2.16ms | 0 | valid |
| Elysia (Bun) | route-params | 134,350 | 134,339 | unavailable | scheduled_start_corrected | 0.71ms | 1.36ms | 1.83ms | 2.65ms | 0 | valid |
| Elysia (Bun) | route-params | 161,220 | 161,206 | unavailable | scheduled_start_corrected | 0.73ms | 1.39ms | 1.86ms | 2.62ms | 0 | valid |
| Elysia (Bun) | query-string | 35,396 | 35,393 | unavailable | scheduled_start_corrected | 0.43ms | 0.75ms | 1.02ms | 1.75ms | 0 | valid |
| Elysia (Bun) | query-string | 70,792 | 70,785 | unavailable | scheduled_start_corrected | 0.60ms | 1.09ms | 1.46ms | 2.13ms | 0 | valid |
| Elysia (Bun) | query-string | 106,188 | 106,180 | unavailable | scheduled_start_corrected | 0.73ms | 1.40ms | 1.81ms | 2.56ms | 0 | valid |
| Elysia (Bun) | query-string | 127,425 | 127,415 | unavailable | scheduled_start_corrected | 0.81ms | 1.42ms | 1.83ms | 2.82ms | 0 | valid |
| Elysia (Bun) | post-json | 32,658 | 32,655 | unavailable | scheduled_start_corrected | 0.41ms | 0.74ms | 0.99ms | 1.84ms | 0 | valid |
| Elysia (Bun) | post-json | 65,317 | 65,311 | unavailable | scheduled_start_corrected | 0.58ms | 1.05ms | 1.40ms | 2.14ms | 0 | valid |
| Elysia (Bun) | post-json | 97,975 | 97,966 | unavailable | scheduled_start_corrected | 0.70ms | 1.30ms | 1.74ms | 3.24ms | 0 | valid |
| Elysia (Bun) | post-json | 117,570 | 117,560 | unavailable | scheduled_start_corrected | 0.81ms | 1.38ms | 1.85ms | 2.66ms | 0 | valid |
| Elysia (Bun) | realistic-api | 32,869 | 32,865 | unavailable | scheduled_start_corrected | 0.43ms | 0.73ms | 0.99ms | 1.84ms | 0 | valid |
| Elysia (Bun) | realistic-api | 65,737 | 65,731 | unavailable | scheduled_start_corrected | 0.60ms | 1.08ms | 1.43ms | 2.24ms | 0 | valid |
| Elysia (Bun) | realistic-api | 98,606 | 98,598 | unavailable | scheduled_start_corrected | 0.72ms | 1.34ms | 1.80ms | 2.60ms | 0 | valid |
| Elysia (Bun) | realistic-api | 118,327 | 118,318 | unavailable | scheduled_start_corrected | 0.81ms | 1.43ms | 1.98ms | 3.05ms | 0 | valid |
| Elysia (Bun) | middleware-stack | 41,178 | 41,173 | unavailable | scheduled_start_corrected | 0.43ms | 0.68ms | 0.86ms | 1.93ms | 0 | valid |
| Elysia (Bun) | middleware-stack | 82,356 | 82,348 | unavailable | scheduled_start_corrected | 0.60ms | 1.10ms | 1.39ms | 2.40ms | 0 | valid |
| Elysia (Bun) | middleware-stack | 123,534 | 123,524 | unavailable | scheduled_start_corrected | 0.74ms | 1.38ms | 1.93ms | 2.92ms | 0 | valid |
| Elysia (Bun) | middleware-stack | 148,240 | 148,227 | unavailable | scheduled_start_corrected | 0.74ms | 1.42ms | 2.59ms | 12.71ms | 0 | valid |
| Elysia (Bun) | high-params | 42,374 | 42,370 | unavailable | scheduled_start_corrected | 0.41ms | 0.69ms | 0.91ms | 1.90ms | 0 | valid |
| Elysia (Bun) | high-params | 84,748 | 84,740 | unavailable | scheduled_start_corrected | 0.60ms | 1.12ms | 1.47ms | 2.30ms | 0 | valid |
| Elysia (Bun) | high-params | 127,121 | 127,111 | unavailable | scheduled_start_corrected | 0.75ms | 1.40ms | 1.92ms | 2.76ms | 0 | valid |
| Elysia (Bun) | high-params | 152,546 | 152,535 | unavailable | scheduled_start_corrected | 0.73ms | 1.41ms | 2.09ms | 5.89ms | 0 | valid |

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Bun | 51.9 MB | 43.5 MB | 96.1% | 110% | 99.89999999999999% | — | — |
| NextRush (Bun) | 70.3 MB | 53.8 MB | 97.9% | 118.1% | 99.89999999999999% | — | — |
| Hono (Bun) | 62.0 MB | 50.4 MB | 99% | 117.8% | 99.89999999999999% | — | — |
| Elysia (Bun) | 64.6 MB | 52.5 MB | 97.7% | 119.7% | 99.89999999999999% | — | — |

### Raw Bun

| Metric | Value |
|---|---|
| RSS peak | 51.9 MB |
| RSS avg | 43.5 MB |
| RSS min / max | 31.4 MB / 51.9 MB |
| CPU avg / peak | 96.1% / 110% |
| Samples | 1126.125 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Bun)

| Metric | Value |
|---|---|
| RSS peak | 70.3 MB |
| RSS avg | 53.8 MB |
| RSS min / max | 41.5 MB / 70.3 MB |
| CPU avg / peak | 97.9% / 118.1% |
| Samples | 1125.125 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Hono (Bun)

| Metric | Value |
|---|---|
| RSS peak | 62.0 MB |
| RSS avg | 50.4 MB |
| RSS min / max | 37.4 MB / 62.0 MB |
| CPU avg / peak | 99% / 117.8% |
| Samples | 1117.875 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Elysia (Bun)

| Metric | Value |
|---|---|
| RSS peak | 64.6 MB |
| RSS avg | 52.5 MB |
| RSS min / max | 40.3 MB / 64.6 MB |
| CPU avg / peak | 97.7% / 119.7% |
| Samples | 1126.25 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### GC & Memory Behaviour at Saturation (`--gc-pass`)

Collected in an isolated post-benchmark pass (Node `--trace-gc` pause breakdown; Bun JSC RSS peak) so tracing never distorts headline throughput.

| Framework | Runtime | Events | Scavenges | Mark-Compacts | Total Pause | Avg Pause | Max Pause | RSS Peak |
|---|---|---|---|---|---|---|---|---|
| Raw Bun | bun | — (JSC) | — | — | — | — | — | 41.7 MB |
| NextRush (Bun) | bun | — (JSC) | — | — | — | — | — | 53.9 MB |
| Hono (Bun) | bun | — (JSC) | — | — | — | — | — | 50.6 MB |
| Elysia (Bun) | bun | — (JSC) | — | — | — | — | — | 52.1 MB |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Bun | 188,113 | 96.1% | 1957 | 51.9 MB | 3625 |
| NextRush (Bun) | 198,253 | 97.9% | 2025 | 70.3 MB | 2820 |
| Hono (Bun) | 178,027 | 99% | 1798 | 62.0 MB | 2871 |
| Elysia (Bun) | 195,104 | 97.7% | 1997 | 64.6 MB | 3020 |

RPS is Hello World's figure at 256 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Bun — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 183,863 ± 1,450 | 0.79% | 0.29ms | 0.56ms | 0.70ms | 1.26ms | 8 | 0 |
| Hello World | 256 | 188,113 ± 988 | 0.53% | 1.27ms | 2.43ms | 2.62ms | 3.19ms | 8 | 0 |
| JSON Serialization | 64 | 181,898 ± 1,475 | 0.81% | 0.29ms | 0.56ms | 0.74ms | 1.27ms | 8 | 0 |
| JSON Serialization | 256 | 184,114 ± 1,123 | 0.61% | 1.30ms | 2.48ms | 2.67ms | 3.24ms | 8 | 0 |
| Route Parameters | 64 | 174,618 ± 1,570 | 0.9% | 0.30ms | 0.59ms | 0.81ms | 1.31ms | 8 | 0 |
| Route Parameters | 256 | 175,261 ± 1,315 | 0.75% | 1.37ms | 2.59ms | 2.82ms | 3.40ms | 8 | 0 |
| Query Strings | 64 | 136,603 ± 405 | 0.3% | 0.38ms | 0.78ms | 1.14ms | 1.48ms | 8 | 0 |
| Query Strings | 256 | 136,229 ± 508 | 0.37% | 1.75ms | 2.55ms | 3.72ms | 4.16ms | 8 | 0 |
| POST JSON | 64 | 135,447 ± 1,205 | 0.89% | 0.39ms | 0.78ms | 1.02ms | 1.52ms | 8 | 0 |
| POST JSON | 256 | 136,228 ± 989 | 0.73% | 1.77ms | 2.62ms | 3.63ms | 4.19ms | 8 | 0 |
| Realistic API | 64 | 133,030 ± 772 | 0.58% | 0.39ms | 0.80ms | 1.17ms | 1.57ms | 8 | 0 |
| Realistic API | 256 | 133,329 ± 880 | 0.66% | 1.80ms | 2.61ms | 3.72ms | 4.31ms | 8 | 0 |
| Middleware Stack | 64 | 160,296 ± 931 | 0.58% | 0.33ms | 0.65ms | 0.86ms | 1.41ms | 8 | 0 |
| Middleware Stack | 256 | 162,133 ± 866 | 0.53% | 1.48ms | 2.79ms | 3.05ms | 3.62ms | 8 | 0 |
| High Params (8) | 64 | 169,578 ± 865 | 0.51% | 0.31ms | 0.61ms | 0.80ms | 1.37ms | 8 | 0 |
| High Params (8) | 256 | 171,343 ± 1,188 | 0.69% | 1.39ms | 2.64ms | 2.87ms | 3.45ms | 8 | 0 |

</details>

<details>
<summary>NextRush (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 193,444 ± 622 | 0.32% | 0.28ms | 0.53ms | 0.77ms | 1.45ms | 8 | 0 |
| Hello World | 256 | 198,253 ± 495 | 0.25% | 1.19ms | 2.29ms | 2.49ms | 3.20ms | 8 | 0 |
| JSON Serialization | 64 | 189,412 ± 921 | 0.49% | 0.28ms | 0.54ms | 0.79ms | 1.44ms | 8 | 0 |
| JSON Serialization | 256 | 193,379 ± 569 | 0.29% | 1.23ms | 2.35ms | 2.55ms | 3.24ms | 8 | 0 |
| Route Parameters | 64 | 173,901 ± 980 | 0.56% | 0.30ms | 0.59ms | 0.89ms | 1.52ms | 8 | 0 |
| Route Parameters | 256 | 175,866 ± 1,566 | 0.89% | 1.35ms | 2.55ms | 2.81ms | 3.51ms | 8 | 0 |
| Query Strings | 64 | 135,961 ± 818 | 0.6% | 0.37ms | 0.78ms | 1.25ms | 1.70ms | 8 | 0 |
| Query Strings | 256 | 135,857 ± 449 | 0.33% | 1.74ms | 2.76ms | 3.86ms | 4.30ms | 8 | 0 |
| POST JSON | 64 | 130,430 ± 958 | 0.73% | 0.40ms | 0.82ms | 1.26ms | 1.84ms | 8 | 0 |
| POST JSON | 256 | 130,588 ± 729 | 0.56% | 1.83ms | 2.87ms | 3.81ms | 4.51ms | 8 | 0 |
| Realistic API | 64 | 128,555 ± 1,013 | 0.79% | 0.40ms | 0.83ms | 1.30ms | 2.01ms | 8 | 0 |
| Realistic API | 256 | 128,826 ± 818 | 0.63% | 1.85ms | 3.03ms | 3.90ms | 4.61ms | 8 | 0 |
| Middleware Stack | 64 | 154,659 ± 1,237 | 0.8% | 0.34ms | 0.68ms | 1.08ms | 1.95ms | 8 | 0 |
| Middleware Stack | 256 | 154,788 ± 473 | 0.31% | 1.53ms | 2.84ms | 3.20ms | 4.06ms | 8 | 0 |
| High Params (8) | 64 | 159,833 ± 860 | 0.54% | 0.33ms | 0.65ms | 1.00ms | 1.82ms | 8 | 0 |
| High Params (8) | 256 | 160,206 ± 739 | 0.46% | 1.48ms | 2.75ms | 3.07ms | 3.96ms | 8 | 0 |

</details>

<details>
<summary>Hono (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 175,566 ± 1,197 | 0.68% | 0.30ms | 0.59ms | 0.85ms | 1.37ms | 8 | 0 |
| Hello World | 256 | 178,027 ± 812 | 0.46% | 1.34ms | 2.54ms | 2.78ms | 3.36ms | 8 | 0 |
| JSON Serialization | 64 | 165,893 ± 799 | 0.48% | 0.31ms | 0.63ms | 0.91ms | 1.41ms | 8 | 0 |
| JSON Serialization | 256 | 167,043 ± 592 | 0.35% | 1.43ms | 2.70ms | 2.97ms | 3.55ms | 8 | 0 |
| Route Parameters | 64 | 156,795 ± 708 | 0.45% | 0.33ms | 0.67ms | 1.00ms | 1.49ms | 8 | 0 |
| Route Parameters | 256 | 156,424 ± 1,259 | 0.8% | 1.53ms | 2.76ms | 3.19ms | 3.74ms | 8 | 0 |
| Query Strings | 64 | 125,516 ± 715 | 0.57% | 0.41ms | 0.85ms | 1.28ms | 1.64ms | 8 | 0 |
| Query Strings | 256 | 125,809 ± 777 | 0.62% | 1.88ms | 2.80ms | 4.14ms | 4.50ms | 8 | 0 |
| POST JSON | 64 | 118,671 ± 881 | 0.74% | 0.44ms | 0.91ms | 1.33ms | 1.74ms | 8 | 0 |
| POST JSON | 256 | 118,700 ± 922 | 0.78% | 2.01ms | 2.88ms | 4.25ms | 4.78ms | 8 | 0 |
| Realistic API | 64 | 105,651 ± 480 | 0.45% | 0.49ms | 1.03ms | 1.49ms | 1.88ms | 8 | 0 |
| Realistic API | 256 | 106,048 ± 483 | 0.46% | 2.23ms | 3.21ms | 4.90ms | 5.25ms | 8 | 0 |
| Middleware Stack | 64 | 115,303 ± 651 | 0.57% | 0.44ms | 0.95ms | 1.40ms | 1.79ms | 8 | 0 |
| Middleware Stack | 256 | 115,820 ± 228 | 0.2% | 2.03ms | 3.05ms | 4.53ms | 4.86ms | 8 | 0 |
| High Params (8) | 64 | 140,055 ± 634 | 0.45% | 0.36ms | 0.76ms | 1.19ms | 1.62ms | 8 | 0 |
| High Params (8) | 256 | 139,674 ± 316 | 0.23% | 1.70ms | 2.70ms | 3.70ms | 4.14ms | 8 | 0 |

</details>

<details>
<summary>Elysia (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 191,142 ± 1,041 | 0.54% | 0.28ms | 0.54ms | 0.74ms | 1.57ms | 8 | 0 |
| Hello World | 256 | 195,104 ± 738 | 0.38% | 1.22ms | 2.34ms | 2.53ms | 3.35ms | 8 | 0 |
| JSON Serialization | 64 | 184,261 ± 731 | 0.4% | 0.29ms | 0.56ms | 0.81ms | 1.65ms | 8 | 0 |
| JSON Serialization | 256 | 187,183 ± 856 | 0.46% | 1.27ms | 2.42ms | 2.64ms | 3.46ms | 8 | 0 |
| Route Parameters | 64 | 176,647 ± 1,154 | 0.65% | 0.29ms | 0.58ms | 0.89ms | 1.68ms | 8 | 0 |
| Route Parameters | 256 | 179,133 ± 386 | 0.22% | 1.33ms | 2.51ms | 2.76ms | 3.55ms | 8 | 0 |
| Query Strings | 64 | 141,732 ± 817 | 0.58% | 0.36ms | 0.75ms | 1.22ms | 1.87ms | 8 | 0 |
| Query Strings | 256 | 141,584 ± 527 | 0.37% | 1.67ms | 2.83ms | 3.62ms | 4.24ms | 8 | 0 |
| POST JSON | 64 | 130,193 ± 1,087 | 0.84% | 0.40ms | 0.82ms | 1.29ms | 2.00ms | 8 | 0 |
| POST JSON | 256 | 130,634 ± 985 | 0.75% | 1.82ms | 2.96ms | 3.79ms | 4.56ms | 8 | 0 |
| Realistic API | 64 | 131,435 ± 718 | 0.55% | 0.39ms | 0.81ms | 1.26ms | 2.06ms | 8 | 0 |
| Realistic API | 256 | 131,475 ± 783 | 0.6% | 1.82ms | 3.02ms | 3.79ms | 4.56ms | 8 | 0 |
| Middleware Stack | 64 | 163,287 ± 1,187 | 0.73% | 0.32ms | 0.63ms | 0.91ms | 1.94ms | 8 | 0 |
| Middleware Stack | 256 | 164,712 ± 1,012 | 0.61% | 1.45ms | 2.74ms | 3.00ms | 3.92ms | 8 | 0 |
| High Params (8) | 64 | 168,041 ± 788 | 0.47% | 0.31ms | 0.62ms | 0.93ms | 1.88ms | 8 | 0 |
| High Params (8) | 256 | 169,495 ± 976 | 0.58% | 1.40ms | 2.66ms | 2.92ms | 3.85ms | 8 | 0 |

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
pnpm report:generate --id 2026-12-31T08-01-38   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
