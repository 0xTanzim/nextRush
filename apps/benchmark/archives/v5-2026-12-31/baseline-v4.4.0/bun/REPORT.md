# NextRush Benchmark Report

**Run ID:** `2026-12-12T02-01-08` · **Date:** 2026-12-12T02:59:05.374Z · **Profile:** modern · **Tool:** wrk

**Frameworks:** Raw Bun · NextRush (Bun) · NextRush (Bun class) · Hono (Bun) · Elysia (Bun)

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-12T02-01-08`.

## System Information

The device these numbers describe. Different hardware produces different numbers.

| Property | Value |
|---|---|
| Platform | linux |
| Architecture | x64 |
| Node.js | v26.12.1 |
| CPU | Intel(R) Xeon(R) 6975P-C |
| CPU cores (logical) | 4 |
| Total memory | 7.59 GB |
| Free memory at start | 6.92 GB |
| Kernel | 7.0.0-1021-aws |
| Host uptime at start | 0h |
| Measured at | 2026-12-12T02:01:10.481Z |
| Load tool version | wrk 4.2.0 |
| CPU pinning | cores 1,3 |

## Load Configuration

5 framework(s) × 8 scenario(s) × 2 concurrency level(s) × 3 run(s) = **240 timed runs** of 10s each.

**Commit:** `9e83312e52dbf84130e7386b6097b1c14b307eaa` (clean)

**Build:** 16 package(s) built after their last source change · fingerprint `6adc5e7dc6a6`

| Parameter | Value |
|---|---|
| Profile | modern |
| Topology | two-machine |
| Load tool | wrk 4.2.0 |
| Duration | 10s |
| Connections | 64, 256 |
| Runs per configuration | 3 |
| Threads (wrk) | 1 (reduced from 4 to match 1 pinned client CPU(s)) |
| Host load average at start | 0.83 |
| Pipelining | 1 (disabled — one in-flight request per connection) |
| Framework warmup | 3s |
| Per-scenario warmup | 1s |
| Cooldown between frameworks | 0.5s |
| Pause between tests | 0.2s |
| CPU pinning | server cores 1,3 |
| Client pinning | client cores 0 |
| Framework order | rotated |
| GC tracing | off |
| Accept-queue backlog | 512 (overrides each framework's own native default — see LISTEN_BACKLOG) |
| NextRush effective timeout | 30000 ms |
| NextRush effective keepAliveTimeout | 5000 ms |

## Frameworks Under Test

| Server | Version | Role | Configuration | Status |
|---|---|---|---|---|
| raw-bun | not recorded | baseline | Bare Bun.serve() — zero framework overhead baseline on Bun | ✓ measured |
| nextrush-bun | 4.4.0 (workspace) | target | NextRush v4 functional path on Bun native HTTP | ✓ measured |
| nextrush-bun-class | 4.4.0 (workspace) | target | NextRush v4 class/DI path on Bun native HTTP | ✓ measured |
| hono-bun | 5.0.0 | comparison | Hono 5.x on Bun.serve() | ✓ measured |
| elysia-bun | 2.0.0-rc.7 | comparison | Elysia 2.x RC on Bun native HTTP | ✓ measured |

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
| Middleware Stack | `middleware-stack` | GET | `/middleware` | 200 | `middleware` | ⚠️ idiomatic |
| High Params (8) | `high-params` | GET | `/hp/a0/a1/a2/a3/a4/a5/a6/a7` | 200 | `routing` | like-for-like |

All servers implement every endpoint from the same canonical payloads (`catalog/servers/_shared/payloads.js`). `⚠️ idiomatic` marks a scenario where the mechanism differs per framework by design, so it is excluded from the headline score.

`like-for-like` means the **response** is verified identical — status, body bytes, content type, framing and the full header set are byte-compared across servers before any timing. It does not mean the work performed to produce that response is equivalent; where a known asymmetry exists it is named below.

**Known work asymmetries**

- `query-string` — Query parsers are not equivalent: NextRush fully decodes each pair and enforces parameter-count/length limits plus __proto__/constructor/prototype key rejection, raw-node uses URLSearchParams with no limits, and Fastify uses find-my-way’s parser. The least defensive implementation does the least work.
- `post-json` — JSON body parsers are not equivalent: Fastify parses with secure-json-parse (prototype- and constructor-poisoning checks on by default), NextRush uses JSON.parse plus a nesting-depth check, and raw-node uses bare JSON.parse with no protection. Fastify does the most work here and raw-node the least, so this cell rewards the least protected parser.

## Scoreboard

Every framework is measured in **each of the 8 scenarios at each of the 2 concurrency levels** (64c, 256c). The score is the geometric mean of each framework's throughput relative to the baseline of its own runtime (Raw Node.js or Raw Bun = 1.000), with a 95% percentile-bootstrap interval over the per-run results (2000 seeded resamples). Frameworks whose intervals overlap share a rank.

- **Overall (like-for-like): Elysia (Bun)** — ratio 1.042 (95% CI 1.039–1.044), 8 outright cell win(s)
- **NextRush: rank 3** — ratio 0.994 (95% CI 0.992–0.996), average cell rank 2.2
- **Scored on:** 7 like-for-like scenarios × 2 concurrency levels × 5 frameworks (14 ranked cells)

### Overall ranking — like-for-like scenarios only

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank | @64c | @256c |
|---|---|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | **1.042** | 1.039–1.044 | 8 | 4 | 1.1 | 1.041 | 1.042 |
| 2 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 2 | 0 | 3.1 | 1.000 | 1.000 |
| 3 | NextRush (Bun) | **0.994** | 0.992–0.996 | 0 | 4 | 2.2 | 0.994 | 0.993 |
| 4 | NextRush (Bun class) | **0.981** | 0.979–0.982 | 0 | 0 | 3 | 0.981 | 0.980 |
| 5 | Hono (Bun) | **0.895** | 0.893–0.896 | 0 | 0 | 4.7 | 0.897 | 0.892 |

### Sensitivity — equal-work scenarios only

Excluded because their parsers do unequal work: `query-string`, `post-json` (see "Known work asymmetries" in the scenarios section). The headline above still includes them; this table shows whether the ordering depends on them.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | **1.044** | 1.041–1.047 | 6 | 4 | 1 |
| 2 | NextRush (Bun) | **1.017** | 1.015–1.020 | 0 | 4 | 1.8 |
| =3 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 0 | 0 | 3.4 |
| =3 | NextRush (Bun class) | **0.998** | 0.995–1.000 | 0 | 0 | 3 |
| 5 | Hono (Bun) | **0.884** | 0.882–0.886 | 0 | 0 | 5 |

- Ordering **changes** without those scenarios: at least one position in the headline depends on a parser that does less work.

### Frameworks above their own baseline

A framework built on the raw runtime should not outrun the runtime it is built on. Each cell below has a 95% interval entirely above the baseline, so either the baseline does extra work in that scenario or something other than the framework (noise, host load, ordering) moved the result. Check these before trusting any ranking.

| Framework | Scenario | Connections | Ratio | 95% CI |
|---|---|---|---|---|
| NextRush (Bun) | Hello World | 64c | 1.054 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Hello World | 64c | 1.042 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Hello World | 64c | 1.064 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | Hello World | 256c | 1.046 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Hello World | 256c | 1.041 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Hello World | 256c | 1.066 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | JSON Serialization | 64c | 1.044 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | JSON Serialization | 64c | 1.024 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | JSON Serialization | 64c | 1.044 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | JSON Serialization | 256c | 1.037 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | JSON Serialization | 256c | 1.027 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | JSON Serialization | 256c | 1.052 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | Route Parameters | 64c | 1.020 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Route Parameters | 64c | 1.017 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Route Parameters | 64c | 1.043 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | Route Parameters | 256c | 1.026 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Route Parameters | 256c | 1.016 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Route Parameters | 256c | 1.045 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | Query Strings | 64c | 1.062 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Query Strings | 64c | 1.063 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Query Strings | 64c | 1.119 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | Query Strings | 256c | 1.070 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun class) | Query Strings | 256c | 1.068 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Query Strings | 256c | 1.125 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Realistic API | 64c | 1.046 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Realistic API | 256c | 1.039 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Middleware Stack | 64c | 1.026 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | Middleware Stack | 256c | 1.014 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | High Params (8) | 64c | 1.020 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | High Params (8) | 64c | 1.020 | n/a (needs ≥2 runs per cell) |
| NextRush (Bun) | High Params (8) | 256c | 1.021 | n/a (needs ≥2 runs per cell) |
| Elysia (Bun) | High Params (8) | 256c | 1.019 | n/a (needs ≥2 runs per cell) |

### Orderings this run could not resolve

11 adjacent headline comparison(s) have a 95% bootstrap interval for the throughput ratio that includes 1.0, or too few runs to build one. Those orderings reflect measurement noise, not performance — they share a rank and must not be cited as a ranking.

| Frameworks within noise of each other | Cells |
|---|---|
| `nextrush-bun ~ nextrush-bun-class` | 5 |
| `elysia-bun ~ nextrush-bun` | 4 |
| `nextrush-bun-class ~ raw-bun` | 2 |

### Measurement position balance

> ⚠️ **Position is not fully balanced.** 3 runs across 5 frameworks means each framework visits only 3 of 5 positions, and mean position spreads 2 slots: nextrush-bun-class 1 · nextrush-bun 1.7 · hono-bun 2 · raw-bun 2.3 · elysia-bun 3. Rotation balances position exactly only when the run count is a multiple of the framework count.

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Throughput ratio to runtime baseline — 7 like-for-like scenarios x 2 concurrency levels"
    x-axis ["Elysia (Bun)", "Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Ratio (baseline = 1)" 0 --> 1.1
    bar [1.042, 1, 0.994, 0.981, 0.895]
```

### Overall ranking — all 8 scenarios

Includes `middleware-stack`, `error-handling`, and `static-file`, which are **not like-for-like** — each framework uses its own mechanism (middleware chain vs. hook vs. manual call). Shown for completeness, not as the headline number.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | **1.039** | 1.037–1.041 | 10 | 4 | 1.1 |
| 2 | Raw Bun *(baseline)* | **1.000** | 1.000–1.000 | 2 | 0 | 3 |
| 3 | NextRush (Bun) | **0.990** | 0.988–0.991 | 0 | 4 | 2.3 |
| 4 | NextRush (Bun class) | **0.960** | 0.958–0.961 | 0 | 0 | 3.1 |
| 5 | Hono (Bun) | **0.874** | 0.873–0.876 | 0 | 0 | 4.8 |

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
    curve raw_bun["Raw Bun"]{94, 95, 96, 89, 100, 96, 98}
    curve nextrush_bun["NextRush (Bun)"]{98, 99, 98, 95, 82, 92, 100}
    curve nextrush_bun_class["NextRush (Bun class)"]{98, 98, 97, 95, 82, 88, 98}
    curve hono_bun["Hono (Bun)"]{89, 86, 86, 87, 87, 80, 81}
    curve elysia_bun["Elysia (Bun)"]{100, 100, 100, 100, 96, 100, 100}
    graticule polygon
    max 100
    min 0
```

## Scenario winners @ 256 connections

| Scenario | Category | Fairness | Winner | RPS | Runner-up | Lead |
|---|---|---|---|---|---|---|
| Hello World | `baseline` | like-for-like | **Elysia (Bun)** | 208,209 | NextRush (Bun) | 2.0% |
| JSON Serialization | `serialization` | like-for-like | **Elysia (Bun)** | 199,573 | NextRush (Bun) | 1.5% |
| Route Parameters | `routing` | like-for-like | **Elysia (Bun)** | 189,586 | NextRush (Bun) | 1.9% |
| Query Strings | `parsing` | like-for-like | **Elysia (Bun)** | 142,251 | NextRush (Bun) | 5.1% |
| POST JSON | `parsing` | like-for-like | **Raw Bun** | 134,611 | Elysia (Bun) | 4.4% |
| Realistic API | `realistic` | like-for-like | **Elysia (Bun)** | 129,428 | Raw Bun | 3.9% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Elysia (Bun)** | 156,062 | Raw Bun | 1.4% |
| High Params (8) | `routing` | like-for-like | **NextRush (Bun)** | 174,495 | Elysia (Bun) | ≈ 0.2% |

`≈` marks a gap whose 95% bootstrap interval for the throughput ratio includes 1.0 — the ordering there is not statistically meaningful.

### Winners by concurrency level

Ranked independently at each level. `64c` is a latency probe; `256c` is the throughput regime and backs the headline score.

| Scenario | 64c | 256c |
|---|---|---|
| Hello World | Elysia (Bun) ≈ | Elysia (Bun) |
| JSON Serialization | NextRush (Bun) ≈ | Elysia (Bun) |
| Route Parameters | Elysia (Bun) | Elysia (Bun) |
| Query Strings | Elysia (Bun) | Elysia (Bun) |
| POST JSON | Raw Bun | Raw Bun |
| Realistic API | Elysia (Bun) | Elysia (Bun) |
| Middleware Stack | Elysia (Bun) | Elysia (Bun) |
| High Params (8) | NextRush (Bun) ≈ | NextRush (Bun) ≈ |

| Level | Wins by framework |
|---|---|
| 64c | Elysia (Bun) (5) · NextRush (Bun) (2) · Raw Bun (1) |
| 256c | Elysia (Bun) (6) · Raw Bun (1) · NextRush (Bun) (1) |

## Per-scenario rankings

Ranked at **256 connections** — the throughput regime. Every concurrency level is in the collapsed matrix under each scenario.

### 1. Hello World — `hello-world` · like-for-like

_Baseline framework overhead — minimal JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | 208,209 ± 66 | 0.03% | 1.11ms | N/A | 2.33ms | N/A | +6.6% | 1.066 | 1.063–1.069 |
| =2 ≈ | NextRush (Bun) | 204,152 ± 369 | 0.18% | 1.15ms | N/A | 2.37ms | N/A | +4.6% | 1.046 | 1.042–1.049 |
| =2 | NextRush (Bun class) | 203,281 ± 928 | 0.46% | 1.16ms | N/A | 2.38ms | N/A | +4.1% | 1.041 | 1.036–1.046 |
| 4 | Raw Bun *(baseline)* | 195,240 ± 636 | 0.33% | 1.22ms | N/A | 2.49ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 5 | Hono (Bun) | 184,714 ± 1,018 | 0.55% | 1.29ms | N/A | 2.66ms | N/A | -5.4% | 0.946 | 0.941–0.951 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 229030
    bar [208209, 204152, 203281, 195240, 184714]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 195,053 ± 1,819 | 195,240 ± 636 | 0 |
| NextRush (Bun) | 205,643 ± 652 | 204,152 ± 369 | 0 |
| NextRush (Bun class) | 203,257 ± 792 | 203,281 ± 928 | 0 |
| Hono (Bun) | 186,438 ± 720 | 184,714 ± 1,018 | 0 |
| Elysia (Bun) | 207,550 ± 2,268 | 208,209 ± 66 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 229030
    line [195053, 195240]
    line [205643, 204152]
    line [203257, 203281]
    line [186438, 184714]
    line [207550, 208209]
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
| 1 | Elysia (Bun) | 199,573 ± 1,756 | 0.88% | 1.17ms | N/A | 2.44ms | N/A | +5.2% | 1.052 | 1.042–1.062 |
| 2 | NextRush (Bun) | 196,652 ± 1,224 | 0.62% | 1.19ms | N/A | 2.46ms | N/A | +3.7% | 1.037 | 1.029–1.044 |
| 3 | NextRush (Bun class) | 194,907 ± 390 | 0.2% | 1.21ms | N/A | 2.50ms | N/A | +2.7% | 1.027 | 1.022–1.032 |
| 4 | Raw Bun *(baseline)* | 189,705 ± 1,023 | 0.54% | 1.24ms | N/A | 2.57ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 5 | Hono (Bun) | 172,258 ± 820 | 0.48% | 1.38ms | N/A | 2.84ms | N/A | -9.2% | 0.908 | 0.902–0.914 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 219540
    bar [199573, 196652, 194907, 189705, 172258]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 189,972 ± 1,197 | 189,705 ± 1,023 | 0 |
| NextRush (Bun) | 198,382 ± 930 | 196,652 ± 1,224 | 0 |
| NextRush (Bun class) | 194,553 ± 370 | 194,907 ± 390 | 0 |
| Hono (Bun) | 174,990 ± 582 | 172,258 ± 820 | 0 |
| Elysia (Bun) | 198,379 ± 2,263 | 199,573 ± 1,756 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 219540
    line [189972, 189705]
    line [198382, 196652]
    line [194553, 194907]
    line [174990, 172258]
    line [198379, 199573]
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
| 1 | Elysia (Bun) | 189,586 ± 271 | 0.14% | 1.24ms | N/A | 2.57ms | N/A | +4.5% | 1.045 | 1.038–1.050 |
| 2 | NextRush (Bun) | 186,096 ± 824 | 0.44% | 1.27ms | N/A | 2.63ms | N/A | +2.6% | 1.026 | 1.018–1.032 |
| 3 | NextRush (Bun class) | 184,416 ± 1,219 | 0.66% | 1.29ms | N/A | 2.64ms | N/A | +1.6% | 1.016 | 1.008–1.024 |
| 4 | Raw Bun *(baseline)* | 181,451 ± 1,105 | 0.61% | 1.32ms | N/A | 2.71ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 5 | Hono (Bun) | 162,103 ± 1,374 | 0.85% | 1.49ms | N/A | 3.05ms | N/A | -10.7% | 0.893 | 0.885–0.902 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 208550
    bar [189586, 186096, 184416, 181451, 162103]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 183,361 ± 1,051 | 181,451 ± 1,105 | 0 |
| NextRush (Bun) | 186,970 ± 1,451 | 186,096 ± 824 | 0 |
| NextRush (Bun class) | 186,432 ± 911 | 184,416 ± 1,219 | 0 |
| Hono (Bun) | 165,219 ± 363 | 162,103 ± 1,374 | 0 |
| Elysia (Bun) | 191,189 ± 265 | 189,586 ± 271 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 210310
    line [183361, 181451]
    line [186970, 186096]
    line [186432, 184416]
    line [165219, 162103]
    line [191189, 189586]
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
| 1 | Elysia (Bun) | 142,251 ± 1,306 | 0.92% | 1.70ms | N/A | 3.48ms | N/A | +12.5% | 1.125 | 1.116–1.135 |
| =2 ≈ | NextRush (Bun) | 135,370 ± 259 | 0.19% | 1.79ms | N/A | 3.65ms | N/A | +7.0% | 1.070 | 1.068–1.073 |
| =2 | NextRush (Bun class) | 135,006 ± 552 | 0.41% | 1.80ms | N/A | 3.68ms | N/A | +6.8% | 1.068 | 1.064–1.072 |
| 4 | Raw Bun *(baseline)* | 126,461 ± 191 | 0.15% | 1.94ms | N/A | 3.91ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 5 | Hono (Bun) | 123,479 ± 547 | 0.44% | 1.97ms | N/A | 4.01ms | N/A | -2.4% | 0.976 | 0.972–0.980 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 156480
    bar [142251, 135370, 135006, 126461, 123479]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 129,572 ± 180 | 126,461 ± 191 | 0 |
| NextRush (Bun) | 137,654 ± 641 | 135,370 ± 259 | 0 |
| NextRush (Bun class) | 137,796 ± 607 | 135,006 ± 552 | 0 |
| Hono (Bun) | 124,806 ± 662 | 123,479 ± 547 | 0 |
| Elysia (Bun) | 144,978 ± 1,327 | 142,251 ± 1,306 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 159480
    line [129572, 126461]
    line [137654, 135370]
    line [137796, 135006]
    line [124806, 123479]
    line [144978, 142251]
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
| 1 | Raw Bun *(baseline)* | 134,611 ± 316 | 0.23% | 1.81ms | N/A | 3.67ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Elysia (Bun) | 128,988 ± 854 | 0.66% | 1.87ms | N/A | 3.82ms | N/A | -4.2% | 0.958 | 0.951–0.963 |
| 3 | Hono (Bun) | 117,242 ± 176 | 0.15% | 2.09ms | N/A | 4.22ms | N/A | -12.9% | 0.871 | 0.869–0.873 |
| =4 ≈ | NextRush (Bun class) | 110,972 ± 1,121 | 1.01% | 2.18ms | N/A | 4.42ms | N/A | -17.6% | 0.824 | 0.818–0.834 |
| =4 | NextRush (Bun) | 110,689 ± 189 | 0.17% | 2.19ms | N/A | 4.43ms | N/A | -17.8% | 0.822 | 0.820–0.825 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 256 connections"
    x-axis ["Raw Bun", "Elysia (Bun)", "Hono (Bun)", "NextRush (Bun class)", "NextRush (Bun)"]
    y-axis "Requests/sec" 0 --> 148080
    bar [134611, 128988, 117242, 110972, 110689]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 135,883 ± 428 | 134,611 ± 316 | 0 |
| NextRush (Bun) | 112,249 ± 288 | 110,689 ± 189 | 0 |
| NextRush (Bun class) | 112,826 ± 344 | 110,972 ± 1,121 | 0 |
| Hono (Bun) | 119,461 ± 842 | 117,242 ± 176 | 0 |
| Elysia (Bun) | 130,181 ± 432 | 128,988 ± 854 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 149480
    line [135883, 134611]
    line [112249, 110689]
    line [112826, 110972]
    line [119461, 117242]
    line [130181, 128988]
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
| 1 | Elysia (Bun) | 129,428 ± 1,268 | 0.98% | 1.87ms | N/A | 3.80ms | N/A | +3.9% | 1.039 | 1.028–1.048 |
| 2 | Raw Bun *(baseline)* | 124,595 ± 264 | 0.21% | 1.96ms | N/A | 3.96ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Bun) | 118,939 ± 368 | 0.31% | 2.06ms | N/A | 4.16ms | N/A | -4.5% | 0.955 | 0.952–0.958 |
| 4 | NextRush (Bun class) | 113,469 ± 299 | 0.26% | 2.15ms | N/A | 4.36ms | N/A | -8.9% | 0.911 | 0.908–0.913 |
| 5 | Hono (Bun) | 103,789 ± 301 | 0.29% | 2.36ms | N/A | 4.79ms | N/A | -16.7% | 0.833 | 0.831–0.836 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 142380
    bar [129428, 124595, 118939, 113469, 103789]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 124,541 ± 409 | 124,595 ± 264 | 0 |
| NextRush (Bun) | 119,158 ± 526 | 118,939 ± 368 | 0 |
| NextRush (Bun class) | 113,741 ± 686 | 113,469 ± 299 | 0 |
| Hono (Bun) | 104,439 ± 338 | 103,789 ± 301 | 0 |
| Elysia (Bun) | 130,315 ± 300 | 129,428 ± 1,268 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 143350
    line [124541, 124595]
    line [119158, 118939]
    line [113741, 113469]
    line [104439, 103789]
    line [130315, 129428]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 7. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Elysia (Bun) | 156,062 ± 273 | 0.18% | 1.53ms | N/A | 3.15ms | N/A | +1.4% | 1.014 | 1.011–1.018 |
| 2 | Raw Bun *(baseline)* | 153,892 ± 559 | 0.36% | 1.57ms | N/A | 3.18ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Bun) | 146,801 ± 1,332 | 0.91% | 1.64ms | N/A | 3.35ms | N/A | -4.6% | 0.954 | 0.946–0.962 |
| 4 | NextRush (Bun class) | 126,067 ± 803 | 0.64% | 1.92ms | N/A | 3.91ms | N/A | -18.1% | 0.819 | 0.813–0.824 |
| 5 | Hono (Bun) | 113,630 ± 581 | 0.51% | 2.15ms | N/A | 4.38ms | N/A | -26.2% | 0.738 | 0.734–0.743 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 256 connections"
    x-axis ["Elysia (Bun)", "Raw Bun", "NextRush (Bun)", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 171670
    bar [156062, 153892, 146801, 126067, 113630]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 153,997 ± 958 | 153,892 ± 559 | 0 |
| NextRush (Bun) | 149,026 ± 1,279 | 146,801 ± 1,332 | 0 |
| NextRush (Bun class) | 127,888 ± 46 | 126,067 ± 803 | 0 |
| Hono (Bun) | 115,467 ± 476 | 113,630 ± 581 | 0 |
| Elysia (Bun) | 158,052 ± 956 | 156,062 ± 273 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 173860
    line [153997, 153892]
    line [149026, 146801]
    line [127888, 126067]
    line [115467, 113630]
    line [158052, 156062]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

### 8. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Bun | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | NextRush (Bun) | 174,495 ± 825 | 0.47% | 1.37ms | N/A | 2.81ms | N/A | +2.1% | 1.021 | 1.012–1.030 |
| =1 | Elysia (Bun) | 174,192 ± 357 | 0.2% | 1.37ms | N/A | 2.82ms | N/A | +1.9% | 1.019 | 1.011–1.027 |
| =3 ≈ | Raw Bun *(baseline)* | 170,962 ± 1,513 | 0.88% | 1.39ms | N/A | 2.88ms | N/A | baseline | 1.000 | 1.000–1.000 |
| =3 | NextRush (Bun class) | 170,661 ± 1,932 | 1.13% | 1.40ms | N/A | 2.90ms | N/A | -0.2% | 0.998 | 0.985–1.011 |
| 5 | Hono (Bun) | 141,272 ± 753 | 0.53% | 1.72ms | N/A | 3.51ms | N/A | -17.4% | 0.826 | 0.819–0.834 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 256 connections"
    x-axis ["NextRush (Bun)", "Elysia (Bun)", "Raw Bun", "NextRush (Bun class)", "Hono (Bun)"]
    y-axis "Requests/sec" 0 --> 191950
    bar [174495, 174192, 170962, 170661, 141272]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Bun | 172,566 ± 1,258 | 170,962 ± 1,513 | 0 |
| NextRush (Bun) | 176,086 ± 500 | 174,495 ± 825 | 0 |
| NextRush (Bun class) | 172,212 ± 845 | 170,661 ± 1,932 | 0 |
| Hono (Bun) | 143,584 ± 153 | 141,272 ± 753 | 0 |
| Elysia (Bun) | 175,936 ± 1,870 | 174,192 ± 357 | 0 |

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
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 193700
    line [172566, 170962]
    line [176086, 174495]
    line [172212, 170661]
    line [143584, 141272]
    line [175936, 174192]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Bun |
| #56B4E9 | NextRush (Bun) |
| #009E73 | NextRush (Bun class) |
| #D55E00 | Hono (Bun) |
| #CC79A7 | Elysia (Bun) |

</details>

## Latency @ 256 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Middleware Stack | High Params (8) |
|---|---|---|---|---|---|---|---|---|
| Raw Bun | 2.49ms | 2.57ms | 2.71ms | 3.91ms | 3.67ms | 3.96ms | 3.18ms | 2.88ms |
| NextRush (Bun) | 2.37ms | 2.46ms | 2.63ms | 3.65ms | 4.43ms | 4.16ms | 3.35ms | 2.81ms |
| NextRush (Bun class) | 2.38ms | 2.50ms | 2.64ms | 3.68ms | 4.42ms | 4.36ms | 3.91ms | 2.90ms |
| Hono (Bun) | 2.66ms | 2.84ms | 3.05ms | 4.01ms | 4.22ms | 4.79ms | 4.38ms | 3.51ms |
| Elysia (Bun) | 2.33ms | 2.44ms | 2.57ms | 3.48ms | 3.82ms | 3.80ms | 3.15ms | 2.82ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 256 connections"
    x-axis ["Elysia (Bun)", "NextRush (Bun)", "NextRush (Bun class)", "Raw Bun", "Hono (Bun)"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 10
    bar [2.33, 2.37, 2.38, 2.49, 2.66]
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
    Elysia (Bun): [0.9, 0.9]
    NextRush (Bun): [0.76, 0.8]
    NextRush (Bun class): [0.73, 0.78]
    Raw Bun: [0.46, 0.51]
    Hono (Bun): [0.1, 0.1]
```

### Latency vs RPS Curve (Open-Loop `--rate-sweep`)

Measured separately via `oha` open-loop pacing (coordinated-omission corrected) across offered rates.

| Framework | Scenario | Offered RPS | Achieved RPS | p50 | p95 | p99 | p99.9 | Non-2xx |
|---|---|---|---|---|---|---|---|---|
| Raw Bun | hello-world | 48,810 | 48,794 | 0.40ms | 0.65ms | 0.76ms | 3.03ms | 0 |
| Raw Bun | hello-world | 97,620 | 97,584 | 0.89ms | 1.54ms | 3.14ms | 13.38ms | 0 |
| Raw Bun | hello-world | 146,430 | 146,383 | 0.98ms | 28.83ms | 46.21ms | 50.04ms | 0 |
| Raw Bun | hello-world | 175,716 | 151,517 | 690.70ms | 1312.91ms | 1363.73ms | 1374.87ms | 0 |
| Raw Bun | json-serialize | 47,426 | 47,409 | 0.42ms | 0.66ms | 0.77ms | 2.53ms | 0 |
| Raw Bun | json-serialize | 94,852 | 94,816 | 0.88ms | 1.52ms | 3.61ms | 14.19ms | 0 |
| Raw Bun | json-serialize | 142,278 | 142,237 | 1.07ms | 24.12ms | 44.45ms | 49.35ms | 0 |
| Raw Bun | json-serialize | 170,734 | 149,481 | 631.59ms | 1186.61ms | 1231.93ms | 1242.47ms | 0 |
| Raw Bun | route-params | 45,363 | 45,347 | 0.47ms | 0.69ms | 0.78ms | 2.11ms | 0 |
| Raw Bun | route-params | 90,726 | 90,693 | 0.82ms | 1.42ms | 2.94ms | 13.05ms | 0 |
| Raw Bun | route-params | 136,088 | 136,035 | 0.99ms | 12.93ms | 37.73ms | 45.63ms | 0 |
| Raw Bun | route-params | 163,306 | 146,868 | 415.48ms | 972.90ms | 998.83ms | 1004.51ms | 0 |
| NextRush (Bun) | hello-world | 51,038 | 51,021 | 0.39ms | 0.67ms | 0.78ms | 2.67ms | 0 |
| NextRush (Bun) | hello-world | 102,076 | 102,043 | 0.92ms | 1.55ms | 3.53ms | 14.42ms | 0 |
| NextRush (Bun) | hello-world | 153,114 | 152,195 | 28.18ms | 69.67ms | 72.79ms | 73.41ms | 0 |
| NextRush (Bun) | hello-world | 183,737 | 152,318 | 853.08ms | 1628.57ms | 1692.75ms | 1706.77ms | 0 |
| NextRush (Bun) | json-serialize | 49,163 | 49,147 | 0.41ms | 0.66ms | 0.80ms | 2.29ms | 0 |
| NextRush (Bun) | json-serialize | 98,326 | 98,288 | 0.91ms | 1.57ms | 3.68ms | 13.82ms | 0 |
| NextRush (Bun) | json-serialize | 147,489 | 147,061 | 44.66ms | 106.51ms | 116.33ms | 117.99ms | 0 |
| NextRush (Bun) | json-serialize | 176,987 | 149,485 | 773.98ms | 1474.46ms | 1536.79ms | 1550.99ms | 0 |
| NextRush (Bun) | route-params | 46,524 | 46,508 | 0.42ms | 0.68ms | 0.80ms | 2.85ms | 0 |
| NextRush (Bun) | route-params | 93,048 | 93,016 | 0.86ms | 1.49ms | 3.65ms | 14.15ms | 0 |
| NextRush (Bun) | route-params | 139,572 | 139,531 | 1.02ms | 16.82ms | 40.89ms | 47.96ms | 0 |
| NextRush (Bun) | route-params | 167,487 | 150,264 | 514.08ms | 978.61ms | 1018.18ms | 1026.40ms | 0 |
| NextRush (Bun class) | hello-world | 50,820 | 50,802 | 0.39ms | 0.66ms | 0.77ms | 2.61ms | 0 |
| NextRush (Bun class) | hello-world | 101,640 | 101,603 | 0.91ms | 1.55ms | 3.55ms | 14.77ms | 0 |
| NextRush (Bun class) | hello-world | 152,461 | 152,142 | 16.19ms | 46.74ms | 51.57ms | 52.86ms | 0 |
| NextRush (Bun class) | hello-world | 182,953 | 150,928 | 875.60ms | 1666.68ms | 1732.84ms | 1747.41ms | 0 |
| NextRush (Bun class) | json-serialize | 48,727 | 48,711 | 0.40ms | 0.66ms | 0.78ms | 2.98ms | 0 |
| NextRush (Bun class) | json-serialize | 97,453 | 97,418 | 0.90ms | 1.54ms | 3.42ms | 15.12ms | 0 |
| NextRush (Bun class) | json-serialize | 146,180 | 146,134 | 1.05ms | 35.19ms | 48.64ms | 51.67ms | 0 |
| NextRush (Bun class) | json-serialize | 175,416 | 149,651 | 736.47ms | 1402.12ms | 1454.71ms | 1466.46ms | 0 |
| NextRush (Bun class) | route-params | 46,104 | 46,088 | 0.46ms | 0.68ms | 0.79ms | 3.05ms | 0 |
| NextRush (Bun class) | route-params | 92,208 | 92,173 | 0.85ms | 1.47ms | 2.92ms | 12.83ms | 0 |
| NextRush (Bun class) | route-params | 138,312 | 138,262 | 1.00ms | 17.37ms | 38.88ms | 46.52ms | 0 |
| NextRush (Bun class) | route-params | 165,974 | 149,645 | 493.36ms | 939.48ms | 974.08ms | 981.59ms | 0 |
| Hono (Bun) | hello-world | 46,179 | 46,162 | 0.47ms | 0.68ms | 0.77ms | 1.87ms | 0 |
| Hono (Bun) | hello-world | 92,357 | 92,327 | 0.82ms | 1.42ms | 2.85ms | 12.56ms | 0 |
| Hono (Bun) | hello-world | 138,536 | 138,494 | 1.00ms | 13.73ms | 37.71ms | 45.74ms | 0 |
| Hono (Bun) | hello-world | 166,243 | 150,999 | 466.79ms | 875.87ms | 907.30ms | 914.55ms | 0 |
| Hono (Bun) | json-serialize | 43,064 | 43,048 | 0.47ms | 0.67ms | 0.77ms | 2.19ms | 0 |
| Hono (Bun) | json-serialize | 86,129 | 86,098 | 0.76ms | 1.35ms | 3.04ms | 13.93ms | 0 |
| Hono (Bun) | json-serialize | 129,193 | 129,155 | 0.91ms | 5.68ms | 31.12ms | 41.87ms | 0 |
| Hono (Bun) | json-serialize | 155,032 | 149,334 | 188.17ms | 354.74ms | 363.74ms | 365.87ms | 0 |
| Hono (Bun) | route-params | 40,526 | 40,512 | 0.41ms | 0.65ms | 0.73ms | 2.10ms | 0 |
| Hono (Bun) | route-params | 81,051 | 81,020 | 0.74ms | 1.34ms | 1.96ms | 11.37ms | 0 |
| Hono (Bun) | route-params | 121,577 | 121,541 | 0.88ms | 2.67ms | 25.85ms | 39.34ms | 0 |
| Hono (Bun) | route-params | 145,892 | 145,854 | 1.24ms | 30.68ms | 46.45ms | 50.51ms | 0 |
| Elysia (Bun) | hello-world | 52,052 | 52,035 | 0.40ms | 0.66ms | 0.79ms | 3.06ms | 0 |
| Elysia (Bun) | hello-world | 104,104 | 104,066 | 0.93ms | 1.53ms | 4.47ms | 15.35ms | 0 |
| Elysia (Bun) | hello-world | 156,157 | 152,010 | 136.45ms | 252.66ms | 259.01ms | 264.02ms | 0 |
| Elysia (Bun) | hello-world | 187,388 | 151,163 | 970.98ms | 1838.20ms | 1913.17ms | 1929.78ms | 0 |
| Elysia (Bun) | json-serialize | 49,893 | 49,875 | 0.38ms | 0.65ms | 0.76ms | 3.02ms | 0 |
| Elysia (Bun) | json-serialize | 99,786 | 99,749 | 0.91ms | 1.54ms | 3.66ms | 14.94ms | 0 |
| Elysia (Bun) | json-serialize | 149,680 | 149,467 | 10.17ms | 48.66ms | 53.57ms | 54.35ms | 0 |
| Elysia (Bun) | json-serialize | 179,616 | 148,844 | 868.80ms | 1632.77ms | 1696.48ms | 1710.73ms | 0 |
| Elysia (Bun) | route-params | 47,396 | 47,380 | 0.43ms | 0.66ms | 0.78ms | 2.66ms | 0 |
| Elysia (Bun) | route-params | 94,793 | 94,763 | 0.88ms | 1.53ms | 3.00ms | 14.66ms | 0 |
| Elysia (Bun) | route-params | 142,189 | 142,137 | 1.00ms | 23.21ms | 46.33ms | 51.51ms | 0 |
| Elysia (Bun) | route-params | 170,627 | 150,198 | 596.01ms | 1140.44ms | 1184.99ms | 1194.79ms | 0 |

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Bun | 60.6 MB | 56.6 MB | 97.16666666666667% | 106% | 100% | — | — |
| NextRush (Bun) | 73.4 MB | 62.0 MB | 97.5% | 113.93333333333334% | 100% | — | — |
| NextRush (Bun class) | 72.7 MB | 63.6 MB | 97.66666666666667% | 116.66666666666667% | 100% | — | — |
| Hono (Bun) | 65.3 MB | 58.5 MB | 97.40000000000002% | 112.60000000000001% | 100% | — | — |
| Elysia (Bun) | 67.0 MB | 61.4 MB | 97.5% | 111.93333333333334% | 100% | — | — |

### Raw Bun

| Metric | Value |
|---|---|
| RSS peak | 60.6 MB |
| RSS avg | 56.6 MB |
| RSS min / max | 53.6 MB / 60.1 MB |
| CPU avg / peak | 97.16666666666667% / 106% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Bun)

| Metric | Value |
|---|---|
| RSS peak | 73.4 MB |
| RSS avg | 62.0 MB |
| RSS min / max | 52.8 MB / 71.2 MB |
| CPU avg / peak | 97.5% / 113.93333333333334% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Bun class)

| Metric | Value |
|---|---|
| RSS peak | 72.7 MB |
| RSS avg | 63.6 MB |
| RSS min / max | 58.0 MB / 72.6 MB |
| CPU avg / peak | 97.66666666666667% / 116.66666666666667% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Hono (Bun)

| Metric | Value |
|---|---|
| RSS peak | 65.3 MB |
| RSS avg | 58.5 MB |
| RSS min / max | 53.0 MB / 65.3 MB |
| CPU avg / peak | 97.40000000000002% / 112.60000000000001% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Elysia (Bun)

| Metric | Value |
|---|---|
| RSS peak | 67.0 MB |
| RSS avg | 61.4 MB |
| RSS min / max | 55.7 MB / 67.0 MB |
| CPU avg / peak | 97.5% / 111.93333333333334% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### GC & Memory Behaviour at Saturation (`--gc-pass`)

Collected in an isolated post-benchmark pass (Node `--trace-gc` pause breakdown; Bun JSC RSS peak) so tracing never distorts headline throughput.

| Framework | Runtime | Events | Scavenges | Mark-Compacts | Total Pause | Avg Pause | Max Pause | RSS Peak |
|---|---|---|---|---|---|---|---|---|
| Raw Bun | bun | — (JSC) | — | — | — | — | — | 55.0 MB |
| NextRush (Bun) | bun | — (JSC) | — | — | — | — | — | 60.1 MB |
| NextRush (Bun class) | bun | — (JSC) | — | — | — | — | — | 61.7 MB |
| Hono (Bun) | bun | — (JSC) | — | — | — | — | — | 58.7 MB |
| Elysia (Bun) | bun | — (JSC) | — | — | — | — | — | 61.2 MB |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Bun | 195,240 | 97.16666666666667% | 2009 | 60.6 MB | 3222 |
| NextRush (Bun) | 204,152 | 97.5% | 2094 | 73.4 MB | 2781 |
| NextRush (Bun class) | 203,281 | 97.66666666666667% | 2081 | 72.7 MB | 2796 |
| Hono (Bun) | 184,714 | 97.40000000000002% | 1896 | 65.3 MB | 2829 |
| Elysia (Bun) | 208,209 | 97.5% | 2135 | 67.0 MB | 3108 |

RPS is Hello World's figure at 256 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Bun — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 195,053 ± 1,819 | 0.93% | 0.31ms | N/A | 0.58ms | N/A | 3 | 0 |
| Hello World | 256 | 195,240 ± 636 | 0.33% | 1.22ms | N/A | 2.49ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 189,972 ± 1,197 | 0.63% | 0.32ms | N/A | 0.61ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 189,705 ± 1,023 | 0.54% | 1.24ms | N/A | 2.57ms | N/A | 3 | 0 |
| Route Parameters | 64 | 183,361 ± 1,051 | 0.57% | 0.32ms | N/A | 0.62ms | N/A | 3 | 0 |
| Route Parameters | 256 | 181,451 ± 1,105 | 0.61% | 1.32ms | N/A | 2.71ms | N/A | 3 | 0 |
| Query Strings | 64 | 129,572 ± 180 | 0.14% | 0.41ms | N/A | 0.92ms | N/A | 3 | 0 |
| Query Strings | 256 | 126,461 ± 191 | 0.15% | 1.94ms | N/A | 3.91ms | N/A | 3 | 0 |
| POST JSON | 64 | 135,883 ± 428 | 0.32% | 0.39ms | N/A | 0.86ms | N/A | 3 | 0 |
| POST JSON | 256 | 134,611 ± 316 | 0.23% | 1.81ms | N/A | 3.67ms | N/A | 3 | 0 |
| Realistic API | 64 | 124,541 ± 409 | 0.33% | 0.42ms | N/A | 0.95ms | N/A | 3 | 0 |
| Realistic API | 256 | 124,595 ± 264 | 0.21% | 1.96ms | N/A | 3.96ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 153,997 ± 958 | 0.62% | 0.34ms | N/A | 0.76ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 153,892 ± 559 | 0.36% | 1.57ms | N/A | 3.18ms | N/A | 3 | 0 |
| High Params (8) | 64 | 172,566 ± 1,258 | 0.73% | 0.32ms | N/A | 0.68ms | N/A | 3 | 0 |
| High Params (8) | 256 | 170,962 ± 1,513 | 0.88% | 1.39ms | N/A | 2.88ms | N/A | 3 | 0 |

</details>

<details>
<summary>NextRush (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 205,643 ± 652 | 0.32% | 0.30ms | N/A | 0.56ms | N/A | 3 | 0 |
| Hello World | 256 | 204,152 ± 369 | 0.18% | 1.15ms | N/A | 2.37ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 198,382 ± 930 | 0.47% | 0.31ms | N/A | 0.57ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 196,652 ± 1,224 | 0.62% | 1.19ms | N/A | 2.46ms | N/A | 3 | 0 |
| Route Parameters | 64 | 186,970 ± 1,451 | 0.78% | 0.32ms | N/A | 0.62ms | N/A | 3 | 0 |
| Route Parameters | 256 | 186,096 ± 824 | 0.44% | 1.27ms | N/A | 2.63ms | N/A | 3 | 0 |
| Query Strings | 64 | 137,654 ± 641 | 0.47% | 0.38ms | N/A | 0.88ms | N/A | 3 | 0 |
| Query Strings | 256 | 135,370 ± 259 | 0.19% | 1.79ms | N/A | 3.65ms | N/A | 3 | 0 |
| POST JSON | 64 | 112,249 ± 288 | 0.26% | 0.47ms | N/A | 1.27ms | N/A | 3 | 0 |
| POST JSON | 256 | 110,689 ± 189 | 0.17% | 2.19ms | N/A | 4.43ms | N/A | 3 | 0 |
| Realistic API | 64 | 119,158 ± 526 | 0.44% | 0.44ms | N/A | 1.05ms | N/A | 3 | 0 |
| Realistic API | 256 | 118,939 ± 368 | 0.31% | 2.06ms | N/A | 4.16ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 149,026 ± 1,279 | 0.86% | 0.35ms | N/A | 0.81ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 146,801 ± 1,332 | 0.91% | 1.64ms | N/A | 3.35ms | N/A | 3 | 0 |
| High Params (8) | 64 | 176,086 ± 500 | 0.28% | 0.32ms | N/A | 0.69ms | N/A | 3 | 0 |
| High Params (8) | 256 | 174,495 ± 825 | 0.47% | 1.37ms | N/A | 2.81ms | N/A | 3 | 0 |

</details>

<details>
<summary>NextRush (Bun class) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 203,257 ± 792 | 0.39% | 0.30ms | N/A | 0.60ms | N/A | 3 | 0 |
| Hello World | 256 | 203,281 ± 928 | 0.46% | 1.16ms | N/A | 2.38ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 194,553 ± 370 | 0.19% | 0.31ms | N/A | 0.61ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 194,907 ± 390 | 0.2% | 1.21ms | N/A | 2.50ms | N/A | 3 | 0 |
| Route Parameters | 64 | 186,432 ± 911 | 0.49% | 0.32ms | N/A | 0.63ms | N/A | 3 | 0 |
| Route Parameters | 256 | 184,416 ± 1,219 | 0.66% | 1.29ms | N/A | 2.64ms | N/A | 3 | 0 |
| Query Strings | 64 | 137,796 ± 607 | 0.44% | 0.37ms | N/A | 0.90ms | N/A | 3 | 0 |
| Query Strings | 256 | 135,006 ± 552 | 0.41% | 1.80ms | N/A | 3.68ms | N/A | 3 | 0 |
| POST JSON | 64 | 112,826 ± 344 | 0.3% | 0.47ms | N/A | 1.33ms | N/A | 3 | 0 |
| POST JSON | 256 | 110,972 ± 1,121 | 1.01% | 2.18ms | N/A | 4.42ms | N/A | 3 | 0 |
| Realistic API | 64 | 113,741 ± 686 | 0.6% | 0.47ms | N/A | 1.11ms | N/A | 3 | 0 |
| Realistic API | 256 | 113,469 ± 299 | 0.26% | 2.15ms | N/A | 4.36ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 127,888 ± 46 | 0.04% | 0.41ms | N/A | 1.00ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 126,067 ± 803 | 0.64% | 1.92ms | N/A | 3.91ms | N/A | 3 | 0 |
| High Params (8) | 64 | 172,212 ± 845 | 0.49% | 0.32ms | N/A | 0.74ms | N/A | 3 | 0 |
| High Params (8) | 256 | 170,661 ± 1,932 | 1.13% | 1.40ms | N/A | 2.90ms | N/A | 3 | 0 |

</details>

<details>
<summary>Hono (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 186,438 ± 720 | 0.39% | 0.32ms | N/A | 0.63ms | N/A | 3 | 0 |
| Hello World | 256 | 184,714 ± 1,018 | 0.55% | 1.29ms | N/A | 2.66ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 174,990 ± 582 | 0.33% | 0.32ms | N/A | 0.68ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 172,258 ± 820 | 0.48% | 1.38ms | N/A | 2.84ms | N/A | 3 | 0 |
| Route Parameters | 64 | 165,219 ± 363 | 0.22% | 0.33ms | N/A | 0.72ms | N/A | 3 | 0 |
| Route Parameters | 256 | 162,103 ± 1,374 | 0.85% | 1.49ms | N/A | 3.05ms | N/A | 3 | 0 |
| Query Strings | 64 | 124,806 ± 662 | 0.53% | 0.42ms | N/A | 0.98ms | N/A | 3 | 0 |
| Query Strings | 256 | 123,479 ± 547 | 0.44% | 1.97ms | N/A | 4.01ms | N/A | 3 | 0 |
| POST JSON | 64 | 119,461 ± 842 | 0.7% | 0.43ms | N/A | 1.01ms | N/A | 3 | 0 |
| POST JSON | 256 | 117,242 ± 176 | 0.15% | 2.09ms | N/A | 4.22ms | N/A | 3 | 0 |
| Realistic API | 64 | 104,439 ± 338 | 0.32% | 0.51ms | N/A | 1.19ms | N/A | 3 | 0 |
| Realistic API | 256 | 103,789 ± 301 | 0.29% | 2.36ms | N/A | 4.79ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 115,467 ± 476 | 0.41% | 0.46ms | N/A | 1.08ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 113,630 ± 581 | 0.51% | 2.15ms | N/A | 4.38ms | N/A | 3 | 0 |
| High Params (8) | 64 | 143,584 ± 153 | 0.11% | 0.35ms | N/A | 0.86ms | N/A | 3 | 0 |
| High Params (8) | 256 | 141,272 ± 753 | 0.53% | 1.72ms | N/A | 3.51ms | N/A | 3 | 0 |

</details>

<details>
<summary>Elysia (Bun) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 207,550 ± 2,268 | 1.09% | 0.28ms | N/A | 0.60ms | N/A | 3 | 0 |
| Hello World | 256 | 208,209 ± 66 | 0.03% | 1.11ms | N/A | 2.33ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 198,379 ± 2,263 | 1.14% | 0.30ms | N/A | 0.60ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 199,573 ± 1,756 | 0.88% | 1.17ms | N/A | 2.44ms | N/A | 3 | 0 |
| Route Parameters | 64 | 191,189 ± 265 | 0.14% | 0.32ms | N/A | 0.63ms | N/A | 3 | 0 |
| Route Parameters | 256 | 189,586 ± 271 | 0.14% | 1.24ms | N/A | 2.57ms | N/A | 3 | 0 |
| Query Strings | 64 | 144,978 ± 1,327 | 0.92% | 0.35ms | N/A | 0.85ms | N/A | 3 | 0 |
| Query Strings | 256 | 142,251 ± 1,306 | 0.92% | 1.70ms | N/A | 3.48ms | N/A | 3 | 0 |
| POST JSON | 64 | 130,181 ± 432 | 0.33% | 0.40ms | N/A | 1.01ms | N/A | 3 | 0 |
| POST JSON | 256 | 128,988 ± 854 | 0.66% | 1.87ms | N/A | 3.82ms | N/A | 3 | 0 |
| Realistic API | 64 | 130,315 ± 300 | 0.23% | 0.40ms | N/A | 0.96ms | N/A | 3 | 0 |
| Realistic API | 256 | 129,428 ± 1,268 | 0.98% | 1.87ms | N/A | 3.80ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 158,052 ± 956 | 0.6% | 0.34ms | N/A | 0.76ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 156,062 ± 273 | 0.18% | 1.53ms | N/A | 3.15ms | N/A | 3 | 0 |
| High Params (8) | 64 | 175,936 ± 1,870 | 1.06% | 0.32ms | N/A | 0.73ms | N/A | 3 | 0 |
| High Params (8) | 256 | 174,192 ± 357 | 0.2% | 1.37ms | N/A | 2.82ms | N/A | 3 | 0 |

</details>

---

## Fairness and methodology

- **Tool:** wrk (C, separate process)
- **Load model:** closed-loop. Each connection waits for a response before sending the next request, so when a server saturates the client slows with it and p99 hides queueing delay (coordinated omission). Percentiles are the median of each run's percentile, not a merged histogram.
- **Pipelining:** disabled (pipelining=1)
- **Statistical rigor:** 3 run(s); mean ± stddev and CV reported per data point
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
pnpm bench:compare --profile modern   # re-measure (hours)
pnpm report:generate --id 2026-12-12T02-01-08   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
