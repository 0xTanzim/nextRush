# NextRush Benchmark Report

**Run ID:** `2026-12-31T08-01-48` · **Date:** 2026-12-31T14:04:31.895Z · **Profile:** release · **Tool:** oha

**Frameworks:** Raw Node.js · NextRush (Node) · Hono · Fastify

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-31T08-01-48`.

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
| Free memory at start | 14.30 GB |
| Kernel | 7.0.0-1021-aws |
| Host uptime at start | 0h |
| Measured at | 2026-12-31T08:01:50.169Z |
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
| Host load average at start | 0.85 |
| Pipelining | 1 (disabled — one in-flight request per connection) |
| Framework warmup | 15s |
| Per-scenario warmup | 2s |
| Cooldown between frameworks | 0.5s |
| Pause between tests | 0.2s |
| CPU pinning | off |
| Client pinning | off |
| Framework order | rotated |
| GC tracing | off |
| Accept-queue backlog | 1024 (overrides each framework's own native default — see LISTEN_BACKLOG) |
| NextRush effective timeout | 30000 ms |
| NextRush effective keepAliveTimeout | 5000 ms |

## Frameworks Under Test

| Server | Version | Role | Configuration | Status |
|---|---|---|---|---|
| raw-node | Node v26.15.1 | baseline | Bare http.createServer — zero framework overhead baseline | ✓ measured |
| nextrush-node | 5.0.0-beta.3 (workspace) | target | NextRush functional path — @nextrush/core + @nextrush/router + @nextrush/adapter-node | ✓ measured |
| hono | hono@5.0.3 + @hono/node-server@2.1.13 | comparison | Hono 5.x via @hono/node-server | ✓ measured |
| fastify | 5.12.10 | comparison | Fastify 5.x — logger disabled, default config | ✓ measured |

Versions recorded at run time.

## Configuration deviations from framework defaults

No server here runs entirely stock. Every deviation below exists to make the comparison measure the same work, and each is listed with who it plausibly helps — including where it costs the framework it applies to. A deviation not declared in `catalog/deviations.js` fails the disclosure test, so this table cannot silently fall behind the servers.

| Server | Setting | Framework default | This suite | Direction | Why |
|---|---|---|---|---|---|
| raw-node | Static file resolution | n/a — no static serving exists | exact-match on the single fixture path only | ↑ favours this server | the baseline implements no traversal-safe resolver, so it does strictly less work than every framework in the static-file scenario, which is why that scenario is not like-for-like |
| nextrush-node | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| nextrush-node | Static serving registration | `app.use()` middleware is the general form | registered as a router route | ↑ favours this server | keeps the application middleware stack at one entry so `compose()` stays on its single-middleware fast path; fastify, hono and koa scope static per-route in this suite too, but Express uses `app.use(path, ...)` because that is its own idiomatic form |
| nextrush-node | Per-request deadline and socket timeouts | raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults | the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself | ↓ costs this server | a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline |
| hono | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| fastify | Response schemas (`fast-json-stringify`) | recommended for production; schemas compile a specialised serializer | none declared — falls back to `JSON.stringify` | ↓ costs this server | schema-compiled serialization is a capability no other server in this suite has, so enabling it would stop the serialization scenarios being like-for-like; the cost to Fastify is disclosed rather than hidden |
| fastify | keepAliveTimeout | 72000 ms | 5000 ms (Node’s own default, used by all Node servers) | · no measured effect | a 14x deeper idle-socket window is an uncontrolled variable; measured inert under sustained load (native 72 s: 16,953 RPS vs 5 s: 17,347 — inside noise) because sockets are never idle for 5 s while wrk is running |
| fastify | logger | pino, enabled | false (noop logger) | ↑ favours this server | no server in this suite logs per request; with `logger: false` Fastify also skips per-request child-logger creation entirely |

## Work performed in idiomatic scenarios

The `middleware-stack`, `error-handling` and `static-file` scenarios use each framework's own mechanism, so they are not like-for-like and are excluded from the headline score. Every server runs the same number of middleware layers; the mechanism and the static-file access strategy are declared in `catalog/work-manifest.js` and checked against the server source.

| Server | Middleware stack | Error handling | Static file | Static file access |
|---|---|---|---|---|
| raw-node | hand-written next() chain of 5 functions, each setting one header | local try/catch around the throwing call; no error pipeline exists | exact-match on the single fixture path, read with fs.readFile; no traversal-safe resolver | read per request |
| nextrush-node | 5 route-level handlers chained on the route, each setting one header | app.setErrorHandler | `@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks | read per request |
| hono | 5 app.use('/middleware') layers, each calling next() | app.onError handler | `serveStatic` from @hono/node-server | read per request |
| fastify | 5 onRequest hooks scoped to the /middleware route | setErrorHandler | `@fastify/static` | read per request |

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

- **Overall (like-for-like): Raw Node.js** — ratio 1.000 (95% CI 1.000–1.000), 10 outright cell win(s)
- **NextRush: rank 3** — ratio 0.918 (95% CI 0.915–0.922), average cell rank 2.8
- **Scored on:** 7 like-for-like scenarios × 2 concurrency levels × 4 frameworks (14 ranked cells)

### Overall ranking — like-for-like scenarios only

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank | @64c | @256c |
|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 10 | 4 | 1 | 1.000 | 1.000 |
| 2 | Fastify | **0.955** | 0.951–0.959 | 0 | 4 | 1.7 | 0.952 | 0.957 |
| 3 | NextRush (Node) | **0.918** | 0.915–0.922 | 0 | 0 | 2.8 | 0.914 | 0.923 |
| 4 | Hono | **0.707** | 0.703–0.712 | 0 | 0 | 4 | 0.700 | 0.715 |

### Sensitivity — equal-work scenarios only

Excluded because their parsers do unequal work: `query-string`, `post-json` (see "Known work asymmetries" in the scenarios section). The headline above still includes them; this table shows whether the ordering depends on them.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 7 | 3 | 1 |
| 2 | Fastify | **0.964** | 0.960–0.969 | 0 | 3 | 1.7 |
| 3 | NextRush (Node) | **0.925** | 0.921–0.929 | 0 | 0 | 2.9 |
| 4 | Hono | **0.792** | 0.789–0.796 | 0 | 0 | 4 |

- Ordering holds: the same frameworks lead in the same order without those scenarios.

### Orderings this run could not resolve

7 adjacent headline comparison(s) have a 95% bootstrap interval for the throughput ratio that includes 1.0, or too few runs to build one. Those orderings reflect measurement noise, not performance — they share a rank and must not be cited as a ranking.

| Frameworks within noise of each other | Cells |
|---|---|
| `fastify ~ raw-node` | 4 |
| `fastify ~ nextrush-node` | 3 |

### Measurement position balance

Every framework occupied every measurement position an equal number of times (8 runs across 4 frameworks). Mean position: raw-node 1.5 · nextrush-node 1.5 · hono 1.5 · fastify 1.5.

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Throughput ratio to runtime baseline — 7 like-for-like scenarios x 2 concurrency levels"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "Ratio (baseline = 1)" 0 --> 1
    bar [1, 0.955, 0.918, 0.707]
```

### Overall ranking — all 8 scenarios

Includes `middleware-stack`, `error-handling`, and `static-file`, which are **not like-for-like** — each framework uses its own mechanism (middleware chain vs. hook vs. manual call). Shown for completeness, not as the headline number.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 12 | 4 | 1 |
| 2 | Fastify | **0.956** | 0.952–0.960 | 0 | 4 | 1.8 |
| 3 | NextRush (Node) | **0.924** | 0.921–0.928 | 0 | 0 | 2.7 |
| 4 | Hono | **0.695** | 0.691–0.699 | 0 | 0 | 4 |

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
    curve raw_node["Raw Node.js"]{100, 100, 100, 100, 100, 99, 100}
    curve nextrush_node["NextRush (Node)"]{94, 92, 92, 94, 88, 94, 92}
    curve hono["Hono"]{89, 85, 86, 90, 32, 68, 75}
    curve fastify["Fastify"]{99, 95, 96, 99, 89, 100, 92}
    graticule polygon
    max 100
    min 0
```

## Scenario winners @ 256 connections

| Scenario | Category | Fairness | Winner | RPS | Runner-up | Lead |
|---|---|---|---|---|---|---|
| Hello World | `baseline` | like-for-like | **Raw Node.js** | 115,973 | Fastify | ≈ 0.9% |
| JSON Serialization | `serialization` | like-for-like | **Raw Node.js** | 115,453 | Fastify | 5.2% |
| Route Parameters | `routing` | like-for-like | **Raw Node.js** | 108,339 | Fastify | 3.8% |
| Query Strings | `parsing` | like-for-like | **Raw Node.js** | 80,565 | Fastify | ≈ 1.4% |
| POST JSON | `parsing` | like-for-like | **Raw Node.js** | 78,963 | Fastify | 12.7% |
| Realistic API | `realistic` | like-for-like | **Fastify** | 86,613 | Raw Node.js | ≈ 0.7% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Raw Node.js** | 97,293 | NextRush (Node) | 3.0% |
| High Params (8) | `routing` | like-for-like | **Raw Node.js** | 110,198 | Fastify | 8.7% |

`≈` marks a gap whose 95% bootstrap interval for the throughput ratio includes 1.0 — the ordering there is not statistically meaningful.

### Winners by concurrency level

Ranked independently at each level. `64c` is a latency probe; `256c` is the throughput regime and backs the headline score.

| Scenario | 64c | 256c |
|---|---|---|
| Hello World | Raw Node.js | Raw Node.js ≈ |
| JSON Serialization | Raw Node.js | Raw Node.js |
| Route Parameters | Raw Node.js | Raw Node.js |
| Query Strings | Raw Node.js | Raw Node.js ≈ |
| POST JSON | Raw Node.js | Raw Node.js |
| Realistic API | Fastify ≈ | Fastify ≈ |
| Middleware Stack | Raw Node.js | Raw Node.js |
| High Params (8) | Raw Node.js | Raw Node.js |

| Level | Wins by framework |
|---|---|
| 64c | Raw Node.js (7) · Fastify (1) |
| 256c | Raw Node.js (7) · Fastify (1) |

## Per-scenario rankings

Ranked at **256 connections** — the throughput regime. Every concurrency level is in the collapsed matrix under each scenario.

### 1. Hello World — `hello-world` · like-for-like

_Baseline framework overhead — minimal JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | Raw Node.js *(baseline)* | 115,973 ± 1,838 | 1.59% | 2.11ms | 2.46ms | 4.26ms | 4.60ms | baseline | 1.000 | 1.000–1.000 |
| =1 | Fastify | 114,926 ± 1,703 | 1.48% | 2.12ms | 2.46ms | 4.30ms | 4.61ms | -0.9% | 0.991 | 0.976–1.005 |
| 3 | NextRush (Node) | 108,876 ± 1,332 | 1.22% | 2.24ms | 2.64ms | 4.53ms | 4.92ms | -6.1% | 0.939 | 0.927–0.951 |
| 4 | Hono | 102,949 ± 1,240 | 1.2% | 2.37ms | 2.71ms | 4.79ms | 5.13ms | -11.2% | 0.888 | 0.876–0.899 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 127580
    bar [115973, 114926, 108876, 102949]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 123,924 ± 1,602 | 115,973 ± 1,838 | 0 |
| NextRush (Node) | 115,263 ± 1,807 | 108,876 ± 1,332 | 0 |
| Hono | 106,417 ± 1,517 | 102,949 ± 1,240 | 0 |
| Fastify | 119,993 ± 1,747 | 114,926 ± 1,703 | 0 |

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
    y-axis "Requests/sec" 0 --> 136320
    line [123924, 115973]
    line [115263, 108876]
    line [106417, 102949]
    line [119993, 114926]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

### 2. JSON Serialization — `json-serialize` · like-for-like

_JSON serialization performance with moderate payload (~200 bytes)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 115,453 ± 916 | 0.79% | 2.12ms | 2.48ms | 4.28ms | 4.62ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 109,762 ± 1,982 | 1.81% | 2.24ms | 2.59ms | 4.51ms | 4.89ms | -4.9% | 0.951 | 0.940–0.963 |
| 3 | NextRush (Node) | 105,982 ± 852 | 0.8% | 2.31ms | 2.74ms | 4.68ms | 5.04ms | -8.2% | 0.918 | 0.912–0.925 |
| 4 | Hono | 98,406 ± 1,433 | 1.46% | 2.47ms | 2.84ms | 4.98ms | 5.38ms | -14.8% | 0.852 | 0.843–0.861 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 127000
    bar [115453, 109762, 105982, 98406]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 122,962 ± 1,050 | 115,453 ± 916 | 0 |
| NextRush (Node) | 112,747 ± 903 | 105,982 ± 852 | 0 |
| Hono | 102,860 ± 1,526 | 98,406 ± 1,433 | 0 |
| Fastify | 117,206 ± 1,828 | 109,762 ± 1,982 | 0 |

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
    y-axis "Requests/sec" 0 --> 135260
    line [122962, 115453]
    line [112747, 105982]
    line [102860, 98406]
    line [117206, 109762]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

### 3. Route Parameters — `route-params` · like-for-like

_Router parameter extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 108,339 ± 1,287 | 1.19% | 2.25ms | 2.67ms | 4.56ms | 4.96ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 104,343 ± 1,900 | 1.82% | 2.36ms | 2.71ms | 4.76ms | 5.12ms | -3.7% | 0.963 | 0.950–0.977 |
| 3 | NextRush (Node) | 99,928 ± 1,326 | 1.33% | 2.45ms | 2.85ms | 4.93ms | 5.32ms | -7.8% | 0.922 | 0.911–0.933 |
| 4 | Hono | 93,011 ± 1,228 | 1.32% | 2.63ms | 2.99ms | 5.32ms | 5.68ms | -14.1% | 0.859 | 0.849–0.869 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 119180
    bar [108339, 104343, 99928, 93011]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 115,828 ± 642 | 108,339 ± 1,287 | 0 |
| NextRush (Node) | 104,445 ± 1,176 | 99,928 ± 1,326 | 0 |
| Hono | 96,753 ± 563 | 93,011 ± 1,228 | 0 |
| Fastify | 110,759 ± 1,157 | 104,343 ± 1,900 | 0 |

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
    y-axis "Requests/sec" 0 --> 127420
    line [115828, 108339]
    line [104445, 99928]
    line [96753, 93011]
    line [110759, 104343]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

### 4. Query Strings — `query-string` · like-for-like

_Query string parsing performance_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | Raw Node.js *(baseline)* | 80,565 ± 2,726 | 3.38% | 3.05ms | 3.50ms | 6.14ms | 6.63ms | baseline | 1.000 | 1.000–1.000 |
| =1 | Fastify | 79,426 ± 1,476 | 1.86% | 3.10ms | 3.51ms | 6.33ms | 6.70ms | -1.4% | 0.986 | 0.962–1.014 |
| 3 | NextRush (Node) | 76,069 ± 1,410 | 1.85% | 3.26ms | 3.60ms | 6.56ms | 6.93ms | -5.6% | 0.944 | 0.922–0.970 |
| 4 | Hono | 72,752 ± 1,512 | 2.08% | 3.37ms | 3.73ms | 6.78ms | 7.20ms | -9.7% | 0.903 | 0.881–0.929 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 88630
    bar [80565, 79426, 76069, 72752]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 83,954 ± 1,342 | 80,565 ± 2,726 | 0 |
| NextRush (Node) | 78,567 ± 1,650 | 76,069 ± 1,410 | 0 |
| Hono | 74,764 ± 725 | 72,752 ± 1,512 | 0 |
| Fastify | 82,567 ± 1,261 | 79,426 ± 1,476 | 0 |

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
    y-axis "Requests/sec" 0 --> 92350
    line [83954, 80565]
    line [78567, 76069]
    line [74764, 72752]
    line [82567, 79426]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

### 5. POST JSON — `post-json` · like-for-like

_Request body parsing + JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 78,963 ± 1,396 | 1.77% | 3.11ms | 3.98ms | 6.27ms | 7.15ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | Fastify | 70,073 ± 933 | 1.33% | 3.51ms | 4.31ms | 7.05ms | 7.87ms | -11.3% | 0.887 | 0.874–0.900 |
| =2 | NextRush (Node) | 69,108 ± 1,563 | 2.26% | 3.52ms | 4.38ms | 7.07ms | 7.93ms | -12.5% | 0.875 | 0.859–0.891 |
| 4 | Hono | 25,010 ± 2,303 | 9.21% | 8.70ms | 13.79ms | 23.14ms | 27.31ms | -68.3% | 0.317 | 0.296–0.334 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 86860
    bar [78963, 70073, 69108, 25010]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 81,879 ± 1,296 | 78,963 ± 1,396 | 0 |
| NextRush (Node) | 70,430 ± 1,545 | 69,108 ± 1,563 | 0 |
| Hono | 25,792 ± 1,343 | 25,010 ± 2,303 | 0 |
| Fastify | 71,466 ± 1,032 | 70,073 ± 933 | 0 |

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
    y-axis "Requests/sec" 0 --> 90070
    line [81879, 78963]
    line [70430, 69108]
    line [25792, 25010]
    line [71466, 70073]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

### 6. Realistic API — `realistic-api` · like-for-like

_Production-style API endpoint combining 2 middleware layers, 2 route params, 2 query params, auth/request header inspection, and structured JSON serialization_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| =1 ≈ | Fastify | 86,613 ± 1,477 | 1.71% | 2.83ms | 3.18ms | 5.71ms | 6.05ms | +0.7% | 1.007 | 0.987–1.029 |
| =1 | Raw Node.js *(baseline)* | 86,029 ± 2,314 | 2.69% | 2.81ms | 3.19ms | 5.68ms | 6.08ms | baseline | 1.000 | 1.000–1.000 |
| 3 | NextRush (Node) | 81,497 ± 2,135 | 2.62% | 2.98ms | 3.35ms | 6.01ms | 6.38ms | -5.3% | 0.947 | 0.925–0.969 |
| 4 | Hono | 59,128 ± 1,626 | 2.75% | 4.17ms | 4.61ms | 8.33ms | 8.86ms | -31.3% | 0.687 | 0.671–0.705 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 256 connections"
    x-axis ["Fastify", "Raw Node.js", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 95280
    bar [86613, 86029, 81497, 59128]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 88,971 ± 888 | 86,029 ± 2,314 | 0 |
| NextRush (Node) | 84,149 ± 1,689 | 81,497 ± 2,135 | 0 |
| Hono | 60,144 ± 1,309 | 59,128 ± 1,626 | 0 |
| Fastify | 89,928 ± 2,317 | 86,613 ± 1,477 | 0 |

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
    y-axis "Requests/sec" 0 --> 98930
    line [88971, 86029]
    line [84149, 81497]
    line [60144, 59128]
    line [89928, 86613]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

### 7. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 97,293 ± 2,835 | 2.91% | 2.51ms | 2.85ms | 5.06ms | 5.42ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Node) | 94,491 ± 1,040 | 1.1% | 2.58ms | 2.99ms | 5.22ms | 5.63ms | -2.9% | 0.971 | 0.952–0.990 |
| =2 | Fastify | 93,393 ± 2,100 | 2.25% | 2.61ms | 3.10ms | 5.29ms | 5.74ms | -4.0% | 0.960 | 0.938–0.983 |
| 4 | Hono | 60,964 ± 2,241 | 3.68% | 4.00ms | 4.47ms | 8.04ms | 8.89ms | -37.3% | 0.627 | 0.608–0.646 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "Fastify", "Hono"]
    y-axis "Requests/sec" 0 --> 107030
    bar [97293, 94491, 93393, 60964]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 101,979 ± 2,978 | 97,293 ± 2,835 | 0 |
| NextRush (Node) | 98,101 ± 1,384 | 94,491 ± 1,040 | 0 |
| Hono | 61,781 ± 2,227 | 60,964 ± 2,241 | 0 |
| Fastify | 98,531 ± 1,830 | 93,393 ± 2,100 | 0 |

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
    y-axis "Requests/sec" 0 --> 112180
    line [101979, 97293]
    line [98101, 94491]
    line [61781, 60964]
    line [98531, 93393]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

### 8. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 110,198 ± 1,746 | 1.58% | 2.22ms | 2.57ms | 4.48ms | 4.81ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | Fastify | 101,411 ± 1,307 | 1.29% | 2.42ms | 2.85ms | 4.88ms | 5.28ms | -8.0% | 0.920 | 0.908–0.933 |
| =2 | NextRush (Node) | 101,206 ± 733 | 0.72% | 2.42ms | 2.81ms | 4.88ms | 5.25ms | -8.2% | 0.918 | 0.909–0.929 |
| 4 | Hono | 82,185 ± 1,419 | 1.73% | 3.00ms | 3.32ms | 6.03ms | 6.39ms | -25.4% | 0.746 | 0.735–0.757 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 121220
    bar [110198, 101411, 101206, 82185]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 116,357 ± 2,081 | 110,198 ± 1,746 | 0 |
| NextRush (Node) | 105,711 ± 863 | 101,206 ± 733 | 0 |
| Hono | 84,015 ± 1,457 | 82,185 ± 1,419 | 0 |
| Fastify | 107,836 ± 2,478 | 101,411 ± 1,307 | 0 |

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
    y-axis "Requests/sec" 0 --> 128000
    line [116357, 110198]
    line [105711, 101206]
    line [84015, 82185]
    line [107836, 101411]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | Hono |
| #D55E00 | Fastify |

</details>

## Latency @ 256 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Middleware Stack | High Params (8) |
|---|---|---|---|---|---|---|---|---|
| Raw Node.js | 4.26ms | 4.28ms | 4.56ms | 6.14ms | 6.27ms | 5.68ms | 5.06ms | 4.48ms |
| NextRush (Node) | 4.53ms | 4.68ms | 4.93ms | 6.56ms | 7.07ms | 6.01ms | 5.22ms | 4.88ms |
| Hono | 4.79ms | 4.98ms | 5.32ms | 6.78ms | 23.14ms | 8.33ms | 8.04ms | 6.03ms |
| Fastify | 4.30ms | 4.51ms | 4.76ms | 6.33ms | 7.05ms | 5.71ms | 5.29ms | 4.88ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "Hono"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 10
    bar [4.26, 4.3, 4.53, 4.79]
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
    Raw Node.js: [0.9, 0.9]
    Fastify: [0.84, 0.84]
    NextRush (Node): [0.46, 0.49]
    Hono: [0.1, 0.1]
```

### Latency vs RPS Curve (Open-Loop `--rate-sweep`)

Measured separately via `oha` open-loop pacing (coordinated-omission corrected) across offered rates. Invalid points are retained for diagnosis and excluded from capacity conclusions.

| Framework | Scenario | Offered RPS | Achieved RPS | Goodput | Latency basis | p50 | p95 | p99 | p99.9 | Non-2xx | Valid |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Raw Node.js | hello-world | 28,993 | 28,990 | unavailable | scheduled_start_corrected | 0.40ms | 0.70ms | 0.84ms | 1.09ms | 0 | valid |
| Raw Node.js | hello-world | 57,987 | 57,981 | unavailable | scheduled_start_corrected | 0.62ms | 1.06ms | 1.18ms | 1.48ms | 0 | valid |
| Raw Node.js | hello-world | 86,980 | 86,973 | unavailable | scheduled_start_corrected | 0.71ms | 1.19ms | 1.52ms | 1.79ms | 0 | valid |
| Raw Node.js | hello-world | 104,376 | 104,368 | unavailable | scheduled_start_corrected | 0.76ms | 1.20ms | 1.28ms | 2.36ms | 0 | valid |
| Raw Node.js | json-serialize | 28,863 | 28,861 | unavailable | scheduled_start_corrected | 0.41ms | 0.72ms | 0.85ms | 1.04ms | 0 | valid |
| Raw Node.js | json-serialize | 57,726 | 57,720 | unavailable | scheduled_start_corrected | 0.58ms | 1.00ms | 1.13ms | 1.37ms | 0 | valid |
| Raw Node.js | json-serialize | 86,589 | 86,583 | unavailable | scheduled_start_corrected | 0.71ms | 1.07ms | 1.27ms | 1.93ms | 0 | valid |
| Raw Node.js | json-serialize | 103,907 | 103,899 | unavailable | scheduled_start_corrected | 0.77ms | 1.21ms | 1.34ms | 4.60ms | 0 | valid |
| Raw Node.js | route-params | 27,085 | 27,083 | unavailable | scheduled_start_corrected | 0.40ms | 0.68ms | 0.81ms | 1.01ms | 0 | valid |
| Raw Node.js | route-params | 54,169 | 54,165 | unavailable | scheduled_start_corrected | 0.57ms | 1.04ms | 1.16ms | 1.45ms | 0 | valid |
| Raw Node.js | route-params | 81,254 | 81,249 | unavailable | scheduled_start_corrected | 0.72ms | 1.24ms | 1.55ms | 1.84ms | 0 | valid |
| Raw Node.js | route-params | 97,505 | 97,498 | unavailable | scheduled_start_corrected | 0.75ms | 1.18ms | 1.27ms | 5.69ms | 0 | valid |
| Raw Node.js | query-string | 20,141 | 20,139 | unavailable | scheduled_start_corrected | 0.36ms | 0.65ms | 0.80ms | 1.01ms | 0 | valid |
| Raw Node.js | query-string | 40,282 | 40,278 | unavailable | scheduled_start_corrected | 0.58ms | 1.03ms | 1.13ms | 1.43ms | 0 | valid |
| Raw Node.js | query-string | 60,423 | 60,417 | unavailable | scheduled_start_corrected | 0.74ms | 1.45ms | 1.68ms | 1.94ms | 0 | valid |
| Raw Node.js | query-string | 72,508 | 72,503 | unavailable | scheduled_start_corrected | 0.73ms | 1.18ms | 1.68ms | 1.95ms | 0 | valid |
| Raw Node.js | post-json | 19,741 | 19,739 | unavailable | scheduled_start_corrected | 0.38ms | 0.67ms | 0.83ms | 1.07ms | 0 | valid |
| Raw Node.js | post-json | 39,481 | 39,477 | unavailable | scheduled_start_corrected | 0.58ms | 1.03ms | 1.15ms | 1.47ms | 0 | valid |
| Raw Node.js | post-json | 59,222 | 59,216 | unavailable | scheduled_start_corrected | 0.76ms | 1.47ms | 1.73ms | 2.23ms | 0 | valid |
| Raw Node.js | post-json | 71,066 | 71,061 | unavailable | scheduled_start_corrected | 0.73ms | 1.21ms | 1.72ms | 2.75ms | 0 | valid |
| Raw Node.js | realistic-api | 21,507 | 21,505 | unavailable | scheduled_start_corrected | 0.38ms | 0.68ms | 0.82ms | 1.01ms | 0 | valid |
| Raw Node.js | realistic-api | 43,014 | 43,010 | unavailable | scheduled_start_corrected | 0.56ms | 1.04ms | 1.13ms | 1.43ms | 0 | valid |
| Raw Node.js | realistic-api | 64,522 | 64,518 | unavailable | scheduled_start_corrected | 0.73ms | 1.42ms | 1.66ms | 1.90ms | 0 | valid |
| Raw Node.js | realistic-api | 77,426 | 77,420 | unavailable | scheduled_start_corrected | 0.72ms | 1.11ms | 1.21ms | 1.72ms | 0 | valid |
| Raw Node.js | middleware-stack | 24,323 | 24,321 | unavailable | scheduled_start_corrected | 0.39ms | 0.68ms | 0.81ms | 1.03ms | 0 | valid |
| Raw Node.js | middleware-stack | 48,646 | 48,640 | unavailable | scheduled_start_corrected | 0.56ms | 1.02ms | 1.12ms | 1.40ms | 0 | valid |
| Raw Node.js | middleware-stack | 72,970 | 72,965 | unavailable | scheduled_start_corrected | 0.72ms | 1.38ms | 1.60ms | 1.86ms | 0 | valid |
| Raw Node.js | middleware-stack | 87,564 | 87,558 | unavailable | scheduled_start_corrected | 0.76ms | 1.17ms | 1.22ms | 1.52ms | 0 | valid |
| Raw Node.js | high-params | 27,549 | 27,547 | unavailable | scheduled_start_corrected | 0.38ms | 0.67ms | 0.81ms | 1.02ms | 0 | valid |
| Raw Node.js | high-params | 55,099 | 55,093 | unavailable | scheduled_start_corrected | 0.58ms | 1.01ms | 1.13ms | 1.40ms | 0 | valid |
| Raw Node.js | high-params | 82,648 | 82,641 | unavailable | scheduled_start_corrected | 0.73ms | 1.24ms | 1.53ms | 1.82ms | 0 | valid |
| Raw Node.js | high-params | 99,178 | 99,169 | unavailable | scheduled_start_corrected | 0.75ms | 1.18ms | 1.25ms | 1.61ms | 0 | valid |
| NextRush (Node) | hello-world | 27,219 | 27,216 | unavailable | scheduled_start_corrected | 0.40ms | 0.69ms | 0.84ms | 1.10ms | 0 | valid |
| NextRush (Node) | hello-world | 54,438 | 54,434 | unavailable | scheduled_start_corrected | 0.60ms | 1.05ms | 1.17ms | 1.47ms | 0 | valid |
| NextRush (Node) | hello-world | 81,657 | 81,651 | unavailable | scheduled_start_corrected | 0.72ms | 1.14ms | 1.49ms | 1.83ms | 0 | valid |
| NextRush (Node) | hello-world | 97,988 | 97,981 | unavailable | scheduled_start_corrected | 0.75ms | 1.18ms | 1.30ms | 2.89ms | 0 | valid |
| NextRush (Node) | json-serialize | 26,496 | 26,493 | unavailable | scheduled_start_corrected | 0.40ms | 0.70ms | 0.87ms | 1.05ms | 0 | valid |
| NextRush (Node) | json-serialize | 52,991 | 52,988 | unavailable | scheduled_start_corrected | 0.61ms | 1.07ms | 1.20ms | 1.47ms | 0 | valid |
| NextRush (Node) | json-serialize | 79,487 | 79,478 | unavailable | scheduled_start_corrected | 0.72ms | 1.34ms | 1.61ms | 1.96ms | 0 | valid |
| NextRush (Node) | json-serialize | 95,384 | 95,376 | unavailable | scheduled_start_corrected | 0.75ms | 1.19ms | 1.30ms | 2.81ms | 0 | valid |
| NextRush (Node) | route-params | 24,982 | 24,980 | unavailable | scheduled_start_corrected | 0.38ms | 0.68ms | 0.84ms | 1.05ms | 0 | valid |
| NextRush (Node) | route-params | 49,964 | 49,959 | unavailable | scheduled_start_corrected | 0.59ms | 1.07ms | 1.20ms | 1.48ms | 0 | valid |
| NextRush (Node) | route-params | 74,946 | 74,941 | unavailable | scheduled_start_corrected | 0.73ms | 1.45ms | 1.72ms | 2.73ms | 0 | valid |
| NextRush (Node) | route-params | 89,935 | 89,929 | unavailable | scheduled_start_corrected | 0.75ms | 1.18ms | 1.26ms | 2.74ms | 0 | valid |
| NextRush (Node) | query-string | 19,017 | 19,015 | unavailable | scheduled_start_corrected | 0.36ms | 0.65ms | 0.79ms | 1.01ms | 0 | valid |
| NextRush (Node) | query-string | 38,035 | 38,031 | unavailable | scheduled_start_corrected | 0.58ms | 1.05ms | 1.23ms | 1.46ms | 0 | valid |
| NextRush (Node) | query-string | 57,052 | 57,046 | unavailable | scheduled_start_corrected | 0.77ms | 1.47ms | 1.71ms | 2.30ms | 0 | valid |
| NextRush (Node) | query-string | 68,462 | 68,457 | unavailable | scheduled_start_corrected | 0.72ms | 1.41ms | 1.74ms | 2.52ms | 0 | valid |
| NextRush (Node) | post-json | 17,277 | 17,276 | unavailable | scheduled_start_corrected | 0.37ms | 0.67ms | 0.82ms | 1.17ms | 0 | valid |
| NextRush (Node) | post-json | 34,554 | 34,551 | unavailable | scheduled_start_corrected | 0.60ms | 1.06ms | 1.30ms | 1.64ms | 0 | valid |
| NextRush (Node) | post-json | 51,831 | 51,827 | unavailable | scheduled_start_corrected | 0.80ms | 1.50ms | 1.78ms | 2.35ms | 0 | valid |
| NextRush (Node) | post-json | 62,197 | 62,192 | unavailable | scheduled_start_corrected | 0.75ms | 1.60ms | 1.97ms | 3.73ms | 0 | valid |
| NextRush (Node) | realistic-api | 20,374 | 20,372 | unavailable | scheduled_start_corrected | 0.38ms | 0.67ms | 0.79ms | 0.99ms | 0 | valid |
| NextRush (Node) | realistic-api | 40,749 | 40,745 | unavailable | scheduled_start_corrected | 0.61ms | 1.06ms | 1.18ms | 1.45ms | 0 | valid |
| NextRush (Node) | realistic-api | 61,123 | 61,118 | unavailable | scheduled_start_corrected | 0.74ms | 1.45ms | 1.70ms | 1.99ms | 0 | valid |
| NextRush (Node) | realistic-api | 73,348 | 73,342 | unavailable | scheduled_start_corrected | 0.72ms | 1.13ms | 1.26ms | 2.82ms | 0 | valid |
| NextRush (Node) | middleware-stack | 23,623 | 23,621 | unavailable | scheduled_start_corrected | 0.39ms | 0.67ms | 0.79ms | 1.02ms | 0 | valid |
| NextRush (Node) | middleware-stack | 47,245 | 47,241 | unavailable | scheduled_start_corrected | 0.60ms | 1.05ms | 1.16ms | 1.45ms | 0 | valid |
| NextRush (Node) | middleware-stack | 70,868 | 70,862 | unavailable | scheduled_start_corrected | 0.73ms | 1.45ms | 1.70ms | 2.05ms | 0 | valid |
| NextRush (Node) | middleware-stack | 85,042 | 85,035 | unavailable | scheduled_start_corrected | 0.75ms | 1.17ms | 1.28ms | 3.47ms | 0 | valid |
| NextRush (Node) | high-params | 25,302 | 25,299 | unavailable | scheduled_start_corrected | 0.40ms | 0.69ms | 0.82ms | 1.02ms | 0 | valid |
| NextRush (Node) | high-params | 50,603 | 50,599 | unavailable | scheduled_start_corrected | 0.61ms | 1.06ms | 1.17ms | 1.48ms | 0 | valid |
| NextRush (Node) | high-params | 75,905 | 75,899 | unavailable | scheduled_start_corrected | 0.72ms | 1.41ms | 1.67ms | 1.98ms | 0 | valid |
| NextRush (Node) | high-params | 91,086 | 91,079 | unavailable | scheduled_start_corrected | 0.75ms | 1.19ms | 1.34ms | 3.18ms | 0 | valid |
| Hono | hello-world | 25,737 | 25,734 | unavailable | scheduled_start_corrected | 0.38ms | 0.67ms | 0.78ms | 1.04ms | 0 | valid |
| Hono | hello-world | 51,474 | 51,468 | unavailable | scheduled_start_corrected | 0.57ms | 1.04ms | 1.14ms | 1.38ms | 0 | valid |
| Hono | hello-world | 77,212 | 77,203 | unavailable | scheduled_start_corrected | 0.72ms | 1.34ms | 1.61ms | 2.03ms | 0 | valid |
| Hono | hello-world | 92,654 | 92,648 | unavailable | scheduled_start_corrected | 0.75ms | 1.17ms | 1.24ms | 1.55ms | 0 | valid |
| Hono | json-serialize | 24,602 | 24,600 | unavailable | scheduled_start_corrected | 0.40ms | 0.67ms | 0.79ms | 1.00ms | 0 | valid |
| Hono | json-serialize | 49,203 | 49,199 | unavailable | scheduled_start_corrected | 0.60ms | 1.04ms | 1.14ms | 1.44ms | 0 | valid |
| Hono | json-serialize | 73,805 | 73,799 | unavailable | scheduled_start_corrected | 0.73ms | 1.45ms | 1.69ms | 2.02ms | 0 | valid |
| Hono | json-serialize | 88,566 | 88,556 | unavailable | scheduled_start_corrected | 0.76ms | 1.18ms | 1.23ms | 1.50ms | 0 | valid |
| Hono | route-params | 23,253 | 23,251 | unavailable | scheduled_start_corrected | 0.38ms | 0.66ms | 0.78ms | 0.98ms | 0 | valid |
| Hono | route-params | 46,506 | 46,502 | unavailable | scheduled_start_corrected | 0.59ms | 1.02ms | 1.12ms | 1.39ms | 0 | valid |
| Hono | route-params | 69,758 | 69,753 | unavailable | scheduled_start_corrected | 0.73ms | 1.42ms | 1.68ms | 2.60ms | 0 | valid |
| Hono | route-params | 83,710 | 83,703 | unavailable | scheduled_start_corrected | 0.74ms | 1.15ms | 1.23ms | 3.30ms | 0 | valid |
| Hono | query-string | 18,188 | 18,187 | unavailable | scheduled_start_corrected | 0.36ms | 0.65ms | 0.79ms | 0.97ms | 0 | valid |
| Hono | query-string | 36,376 | 36,372 | unavailable | scheduled_start_corrected | 0.58ms | 1.04ms | 1.16ms | 1.43ms | 0 | valid |
| Hono | query-string | 54,564 | 54,560 | unavailable | scheduled_start_corrected | 0.76ms | 1.45ms | 1.69ms | 1.94ms | 0 | valid |
| Hono | query-string | 65,477 | 65,472 | unavailable | scheduled_start_corrected | 0.73ms | 1.41ms | 1.73ms | 2.05ms | 0 | valid |
| Hono | post-json | 6,252 | 6,251 | unavailable | scheduled_start_corrected | 0.28ms | 0.62ms | 2.59ms | 27.63ms | 0 | valid |
| Hono | post-json | 12,505 | 12,504 | unavailable | scheduled_start_corrected | 0.44ms | 1.24ms | 8.75ms | 14.33ms | 0 | valid |
| Hono | post-json | 18,757 | 18,755 | unavailable | scheduled_start_corrected | 0.71ms | 6.75ms | 18.03ms | 23.69ms | 0 | valid |
| Hono | post-json | 22,509 | 22,506 | unavailable | scheduled_start_corrected | 1.17ms | 18.10ms | 24.57ms | 31.40ms | 0 | valid |
| Hono | realistic-api | 14,782 | 14,781 | unavailable | scheduled_start_corrected | 0.30ms | 0.58ms | 0.72ms | 0.96ms | 0 | valid |
| Hono | realistic-api | 29,564 | 29,562 | unavailable | scheduled_start_corrected | 0.55ms | 1.02ms | 1.14ms | 1.41ms | 0 | valid |
| Hono | realistic-api | 44,346 | 44,343 | unavailable | scheduled_start_corrected | 0.77ms | 1.43ms | 1.66ms | 1.93ms | 0 | valid |
| Hono | realistic-api | 53,215 | 53,211 | unavailable | scheduled_start_corrected | 0.85ms | 1.72ms | 23.52ms | 26.69ms | 0 | valid |
| Hono | middleware-stack | 15,241 | 15,240 | unavailable | scheduled_start_corrected | 0.34ms | 0.65ms | 0.80ms | 0.98ms | 0 | valid |
| Hono | middleware-stack | 30,482 | 30,479 | unavailable | scheduled_start_corrected | 0.57ms | 1.02ms | 1.15ms | 1.41ms | 0 | valid |
| Hono | middleware-stack | 45,723 | 45,719 | unavailable | scheduled_start_corrected | 0.77ms | 1.45ms | 1.68ms | 1.92ms | 0 | valid |
| Hono | middleware-stack | 54,868 | 54,864 | unavailable | scheduled_start_corrected | 0.84ms | 1.69ms | 8.51ms | 11.89ms | 0 | valid |
| Hono | high-params | 20,546 | 20,544 | unavailable | scheduled_start_corrected | 0.36ms | 0.66ms | 0.78ms | 1.00ms | 0 | valid |
| Hono | high-params | 41,092 | 41,088 | unavailable | scheduled_start_corrected | 0.57ms | 1.03ms | 1.12ms | 1.40ms | 0 | valid |
| Hono | high-params | 61,638 | 61,631 | unavailable | scheduled_start_corrected | 0.75ms | 1.46ms | 1.69ms | 1.93ms | 0 | valid |
| Hono | high-params | 73,966 | 73,960 | unavailable | scheduled_start_corrected | 0.73ms | 1.12ms | 1.20ms | 1.81ms | 0 | valid |
| Fastify | hello-world | 28,731 | 28,728 | unavailable | scheduled_start_corrected | 0.40ms | 0.69ms | 0.79ms | 1.06ms | 0 | valid |
| Fastify | hello-world | 57,463 | 57,458 | unavailable | scheduled_start_corrected | 0.58ms | 1.01ms | 1.14ms | 1.42ms | 0 | valid |
| Fastify | hello-world | 86,194 | 86,188 | unavailable | scheduled_start_corrected | 0.71ms | 1.10ms | 1.28ms | 4.96ms | 0 | valid |
| Fastify | hello-world | 103,433 | 103,425 | unavailable | scheduled_start_corrected | 0.78ms | 1.23ms | 1.40ms | 2.43ms | 0 | valid |
| Fastify | json-serialize | 27,440 | 27,437 | unavailable | scheduled_start_corrected | 0.40ms | 0.68ms | 0.79ms | 1.01ms | 0 | valid |
| Fastify | json-serialize | 54,881 | 54,875 | unavailable | scheduled_start_corrected | 0.56ms | 1.01ms | 1.13ms | 1.39ms | 0 | valid |
| Fastify | json-serialize | 82,321 | 82,315 | unavailable | scheduled_start_corrected | 0.73ms | 1.23ms | 1.53ms | 1.78ms | 0 | valid |
| Fastify | json-serialize | 98,785 | 98,777 | unavailable | scheduled_start_corrected | 0.75ms | 1.19ms | 1.25ms | 1.54ms | 0 | valid |
| Fastify | route-params | 26,086 | 26,083 | unavailable | scheduled_start_corrected | 0.40ms | 0.69ms | 0.81ms | 1.02ms | 0 | valid |
| Fastify | route-params | 52,171 | 52,167 | unavailable | scheduled_start_corrected | 0.58ms | 1.04ms | 1.15ms | 1.42ms | 0 | valid |
| Fastify | route-params | 78,257 | 78,251 | unavailable | scheduled_start_corrected | 0.71ms | 1.21ms | 1.52ms | 1.82ms | 0 | valid |
| Fastify | route-params | 93,908 | 93,901 | unavailable | scheduled_start_corrected | 0.76ms | 1.18ms | 1.24ms | 1.54ms | 0 | valid |
| Fastify | query-string | 19,856 | 19,854 | unavailable | scheduled_start_corrected | 0.39ms | 0.68ms | 0.82ms | 1.01ms | 0 | valid |
| Fastify | query-string | 39,713 | 39,709 | unavailable | scheduled_start_corrected | 0.63ms | 1.06ms | 1.19ms | 1.59ms | 0 | valid |
| Fastify | query-string | 59,569 | 59,563 | unavailable | scheduled_start_corrected | 0.76ms | 1.46ms | 1.70ms | 2.03ms | 0 | valid |
| Fastify | query-string | 71,483 | 71,477 | unavailable | scheduled_start_corrected | 0.71ms | 1.13ms | 1.55ms | 1.94ms | 0 | valid |
| Fastify | post-json | 17,518 | 17,517 | unavailable | scheduled_start_corrected | 0.37ms | 0.67ms | 0.83ms | 1.09ms | 0 | valid |
| Fastify | post-json | 35,036 | 35,032 | unavailable | scheduled_start_corrected | 0.59ms | 1.04ms | 1.19ms | 1.49ms | 0 | valid |
| Fastify | post-json | 52,555 | 52,551 | unavailable | scheduled_start_corrected | 0.76ms | 1.46ms | 1.72ms | 2.07ms | 0 | valid |
| Fastify | post-json | 63,065 | 63,060 | unavailable | scheduled_start_corrected | 0.73ms | 1.46ms | 1.79ms | 2.22ms | 0 | valid |
| Fastify | realistic-api | 21,653 | 21,651 | unavailable | scheduled_start_corrected | 0.39ms | 0.69ms | 0.84ms | 1.04ms | 0 | valid |
| Fastify | realistic-api | 43,307 | 43,304 | unavailable | scheduled_start_corrected | 0.58ms | 1.05ms | 1.14ms | 1.42ms | 0 | valid |
| Fastify | realistic-api | 64,960 | 64,955 | unavailable | scheduled_start_corrected | 0.72ms | 1.43ms | 1.68ms | 1.93ms | 0 | valid |
| Fastify | realistic-api | 77,952 | 77,947 | unavailable | scheduled_start_corrected | 0.73ms | 1.15ms | 1.19ms | 1.45ms | 0 | valid |
| Fastify | middleware-stack | 23,348 | 23,346 | unavailable | scheduled_start_corrected | 0.39ms | 0.68ms | 0.82ms | 1.00ms | 0 | valid |
| Fastify | middleware-stack | 46,696 | 46,691 | unavailable | scheduled_start_corrected | 0.57ms | 1.03ms | 1.13ms | 1.41ms | 0 | valid |
| Fastify | middleware-stack | 70,045 | 70,040 | unavailable | scheduled_start_corrected | 0.73ms | 1.43ms | 1.67ms | 1.91ms | 0 | valid |
| Fastify | middleware-stack | 84,054 | 84,047 | unavailable | scheduled_start_corrected | 0.75ms | 1.16ms | 1.21ms | 1.64ms | 0 | valid |
| Fastify | high-params | 25,353 | 25,350 | unavailable | scheduled_start_corrected | 0.39ms | 0.68ms | 0.79ms | 1.02ms | 0 | valid |
| Fastify | high-params | 50,706 | 50,701 | unavailable | scheduled_start_corrected | 0.57ms | 1.03ms | 1.13ms | 1.41ms | 0 | valid |
| Fastify | high-params | 76,058 | 76,052 | unavailable | scheduled_start_corrected | 0.72ms | 1.35ms | 1.60ms | 1.87ms | 0 | valid |
| Fastify | high-params | 91,270 | 91,263 | unavailable | scheduled_start_corrected | 0.77ms | 1.18ms | 1.23ms | 1.54ms | 0 | valid |

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Node.js | 153.8 MB | 132.8 MB | 95.7% | 119.7% | 99.89999999999999% | — | — |
| NextRush (Node) | 163.0 MB | 153.1 MB | 106.1% | 127.8% | 99.89999999999999% | — | — |
| Hono | 581.8 MB | 180.6 MB | 100.1% | 185.7% | 99.89999999999999% | — | — |
| Fastify | 162.2 MB | 142.6 MB | 95.8% | 123.9% | 99.89999999999999% | — | — |

### Raw Node.js

| Metric | Value |
|---|---|
| RSS peak | 153.8 MB |
| RSS avg | 132.8 MB |
| RSS min / max | 85.7 MB / 153.8 MB |
| CPU avg / peak | 95.7% / 119.7% |
| Samples | 1102.25 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Node)

| Metric | Value |
|---|---|
| RSS peak | 163.0 MB |
| RSS avg | 153.1 MB |
| RSS min / max | 96.3 MB / 163.0 MB |
| CPU avg / peak | 106.1% / 127.8% |
| Samples | 1099.25 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Hono

| Metric | Value |
|---|---|
| RSS peak | 581.8 MB |
| RSS avg | 180.6 MB |
| RSS min / max | 95.1 MB / 581.8 MB |
| CPU avg / peak | 100.1% / 185.7% |
| Samples | 1092.625 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Fastify

| Metric | Value |
|---|---|
| RSS peak | 162.2 MB |
| RSS avg | 142.6 MB |
| RSS min / max | 96.6 MB / 162.2 MB |
| CPU avg / peak | 95.8% / 123.9% |
| Samples | 1101.125 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### GC & Memory Behaviour at Saturation (`--gc-pass`)

Collected in an isolated post-benchmark pass (Node `--trace-gc` pause breakdown; Bun JSC RSS peak) so tracing never distorts headline throughput.

| Framework | Runtime | Events | Scavenges | Mark-Compacts | Total Pause | Avg Pause | Max Pause | RSS Peak |
|---|---|---|---|---|---|---|---|---|
| Raw Node.js | node | 3,052 | 3,052 | 0 | 366.69ms | 0.12ms | 0.49ms | 114.6 MB |
| NextRush (Node) | node | 2,249 | 2,249 | 0 | 319.08ms | 0.14ms | 3.35ms | 154.9 MB |
| Hono | node | 3,851 | 3,851 | 0 | 490.09ms | 0.13ms | 0.62ms | 121.7 MB |
| Fastify | node | 2,053 | 2,053 | 0 | 292.22ms | 0.14ms | 3.29ms | 121.7 MB |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Node.js | 115,973 | 95.7% | 1212 | 153.8 MB | 754 |
| NextRush (Node) | 108,876 | 106.1% | 1026 | 163.0 MB | 668 |
| Hono | 102,949 | 100.1% | 1028 | 581.8 MB | 177 |
| Fastify | 114,926 | 95.8% | 1200 | 162.2 MB | 709 |

RPS is Hello World's figure at 256 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Node.js — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 123,924 ± 1,602 | 1.29% | 0.43ms | 0.87ms | 1.01ms | 1.19ms | 8 | 0 |
| Hello World | 256 | 115,973 ± 1,838 | 1.59% | 2.11ms | 2.46ms | 4.26ms | 4.60ms | 8 | 0 |
| JSON Serialization | 64 | 122,962 ± 1,050 | 0.85% | 0.44ms | 0.88ms | 0.97ms | 1.23ms | 8 | 0 |
| JSON Serialization | 256 | 115,453 ± 916 | 0.79% | 2.12ms | 2.48ms | 4.28ms | 4.62ms | 8 | 0 |
| Route Parameters | 64 | 115,828 ± 642 | 0.55% | 0.47ms | 0.93ms | 1.02ms | 1.25ms | 8 | 0 |
| Route Parameters | 256 | 108,339 ± 1,287 | 1.19% | 2.25ms | 2.67ms | 4.56ms | 4.96ms | 8 | 0 |
| Query Strings | 64 | 83,954 ± 1,342 | 1.6% | 0.66ms | 1.32ms | 1.45ms | 1.68ms | 8 | 0 |
| Query Strings | 256 | 80,565 ± 2,726 | 3.38% | 3.05ms | 3.50ms | 6.14ms | 6.63ms | 8 | 0 |
| POST JSON | 64 | 81,879 ± 1,296 | 1.58% | 0.67ms | 1.35ms | 1.48ms | 2.22ms | 8 | 0 |
| POST JSON | 256 | 78,963 ± 1,396 | 1.77% | 3.11ms | 3.98ms | 6.27ms | 7.15ms | 8 | 0 |
| Realistic API | 64 | 88,971 ± 888 | 1% | 0.62ms | 1.23ms | 1.40ms | 1.60ms | 8 | 0 |
| Realistic API | 256 | 86,029 ± 2,314 | 2.69% | 2.81ms | 3.19ms | 5.68ms | 6.08ms | 8 | 0 |
| Middleware Stack | 64 | 101,979 ± 2,978 | 2.92% | 0.53ms | 1.06ms | 1.15ms | 1.38ms | 8 | 0 |
| Middleware Stack | 256 | 97,293 ± 2,835 | 2.91% | 2.51ms | 2.85ms | 5.06ms | 5.42ms | 8 | 0 |
| High Params (8) | 64 | 116,357 ± 2,081 | 1.79% | 0.47ms | 0.94ms | 1.02ms | 1.23ms | 8 | 0 |
| High Params (8) | 256 | 110,198 ± 1,746 | 1.58% | 2.22ms | 2.57ms | 4.48ms | 4.81ms | 8 | 0 |

</details>

<details>
<summary>NextRush (Node) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 115,263 ± 1,807 | 1.57% | 0.46ms | 0.93ms | 1.07ms | 1.31ms | 8 | 0 |
| Hello World | 256 | 108,876 ± 1,332 | 1.22% | 2.24ms | 2.64ms | 4.53ms | 4.92ms | 8 | 0 |
| JSON Serialization | 64 | 112,747 ± 903 | 0.8% | 0.48ms | 0.96ms | 1.05ms | 1.32ms | 8 | 0 |
| JSON Serialization | 256 | 105,982 ± 852 | 0.8% | 2.31ms | 2.74ms | 4.68ms | 5.04ms | 8 | 0 |
| Route Parameters | 64 | 104,445 ± 1,176 | 1.13% | 0.52ms | 1.04ms | 1.15ms | 1.41ms | 8 | 0 |
| Route Parameters | 256 | 99,928 ± 1,326 | 1.33% | 2.45ms | 2.85ms | 4.93ms | 5.32ms | 8 | 0 |
| Query Strings | 64 | 78,567 ± 1,650 | 2.1% | 0.71ms | 1.41ms | 1.53ms | 1.81ms | 8 | 0 |
| Query Strings | 256 | 76,069 ± 1,410 | 1.85% | 3.26ms | 3.60ms | 6.56ms | 6.93ms | 8 | 0 |
| POST JSON | 64 | 70,430 ± 1,545 | 2.19% | 0.80ms | 1.59ms | 1.71ms | 2.41ms | 8 | 0 |
| POST JSON | 256 | 69,108 ± 1,563 | 2.26% | 3.52ms | 4.38ms | 7.07ms | 7.93ms | 8 | 0 |
| Realistic API | 64 | 84,149 ± 1,689 | 2.01% | 0.66ms | 1.31ms | 1.42ms | 1.69ms | 8 | 0 |
| Realistic API | 256 | 81,497 ± 2,135 | 2.62% | 2.98ms | 3.35ms | 6.01ms | 6.38ms | 8 | 0 |
| Middleware Stack | 64 | 98,101 ± 1,384 | 1.41% | 0.55ms | 1.11ms | 1.23ms | 1.51ms | 8 | 0 |
| Middleware Stack | 256 | 94,491 ± 1,040 | 1.1% | 2.58ms | 2.99ms | 5.22ms | 5.63ms | 8 | 0 |
| High Params (8) | 64 | 105,711 ± 863 | 0.82% | 0.52ms | 1.03ms | 1.13ms | 1.37ms | 8 | 0 |
| High Params (8) | 256 | 101,206 ± 733 | 0.72% | 2.42ms | 2.81ms | 4.88ms | 5.25ms | 8 | 0 |

</details>

<details>
<summary>Hono — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 106,417 ± 1,517 | 1.43% | 0.51ms | 1.02ms | 1.19ms | 1.38ms | 8 | 0 |
| Hello World | 256 | 102,949 ± 1,240 | 1.2% | 2.37ms | 2.71ms | 4.79ms | 5.13ms | 8 | 0 |
| JSON Serialization | 64 | 102,860 ± 1,526 | 1.48% | 0.54ms | 1.07ms | 1.17ms | 1.43ms | 8 | 0 |
| JSON Serialization | 256 | 98,406 ± 1,433 | 1.46% | 2.47ms | 2.84ms | 4.98ms | 5.38ms | 8 | 0 |
| Route Parameters | 64 | 96,753 ± 563 | 0.58% | 0.56ms | 1.13ms | 1.29ms | 1.48ms | 8 | 0 |
| Route Parameters | 256 | 93,011 ± 1,228 | 1.32% | 2.63ms | 2.99ms | 5.32ms | 5.68ms | 8 | 0 |
| Query Strings | 64 | 74,764 ± 725 | 0.97% | 0.75ms | 1.48ms | 1.61ms | 1.84ms | 8 | 0 |
| Query Strings | 256 | 72,752 ± 1,512 | 2.08% | 3.37ms | 3.73ms | 6.78ms | 7.20ms | 8 | 0 |
| POST JSON | 64 | 25,792 ± 1,343 | 5.21% | 2.11ms | 4.48ms | 6.80ms | 15.66ms | 8 | 0 |
| POST JSON | 256 | 25,010 ± 2,303 | 9.21% | 8.70ms | 13.79ms | 23.14ms | 27.31ms | 8 | 0 |
| Realistic API | 64 | 60,144 ± 1,309 | 2.18% | 0.94ms | 1.86ms | 2.01ms | 2.29ms | 8 | 0 |
| Realistic API | 256 | 59,128 ± 1,626 | 2.75% | 4.17ms | 4.61ms | 8.33ms | 8.86ms | 8 | 0 |
| Middleware Stack | 64 | 61,781 ± 2,227 | 3.6% | 0.92ms | 1.82ms | 1.97ms | 2.29ms | 8 | 0 |
| Middleware Stack | 256 | 60,964 ± 2,241 | 3.68% | 4.00ms | 4.47ms | 8.04ms | 8.89ms | 8 | 0 |
| High Params (8) | 64 | 84,015 ± 1,457 | 1.73% | 0.66ms | 1.31ms | 1.43ms | 1.67ms | 8 | 0 |
| High Params (8) | 256 | 82,185 ± 1,419 | 1.73% | 3.00ms | 3.32ms | 6.03ms | 6.39ms | 8 | 0 |

</details>

<details>
<summary>Fastify — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 119,993 ± 1,747 | 1.46% | 0.45ms | 0.90ms | 1.04ms | 1.23ms | 8 | 0 |
| Hello World | 256 | 114,926 ± 1,703 | 1.48% | 2.12ms | 2.46ms | 4.30ms | 4.61ms | 8 | 0 |
| JSON Serialization | 64 | 117,206 ± 1,828 | 1.56% | 0.46ms | 0.92ms | 1.06ms | 1.25ms | 8 | 0 |
| JSON Serialization | 256 | 109,762 ± 1,982 | 1.81% | 2.24ms | 2.59ms | 4.51ms | 4.89ms | 8 | 0 |
| Route Parameters | 64 | 110,759 ± 1,157 | 1.04% | 0.49ms | 0.97ms | 1.07ms | 1.30ms | 8 | 0 |
| Route Parameters | 256 | 104,343 ± 1,900 | 1.82% | 2.36ms | 2.71ms | 4.76ms | 5.12ms | 8 | 0 |
| Query Strings | 64 | 82,567 ± 1,261 | 1.53% | 0.68ms | 1.35ms | 1.46ms | 1.69ms | 8 | 0 |
| Query Strings | 256 | 79,426 ± 1,476 | 1.86% | 3.10ms | 3.51ms | 6.33ms | 6.70ms | 8 | 0 |
| POST JSON | 64 | 71,466 ± 1,032 | 1.44% | 0.78ms | 1.54ms | 1.69ms | 2.17ms | 8 | 0 |
| POST JSON | 256 | 70,073 ± 933 | 1.33% | 3.51ms | 4.31ms | 7.05ms | 7.87ms | 8 | 0 |
| Realistic API | 64 | 89,928 ± 2,317 | 2.58% | 0.61ms | 1.23ms | 1.34ms | 1.57ms | 8 | 0 |
| Realistic API | 256 | 86,613 ± 1,477 | 1.71% | 2.83ms | 3.18ms | 5.71ms | 6.05ms | 8 | 0 |
| Middleware Stack | 64 | 98,531 ± 1,830 | 1.86% | 0.55ms | 1.11ms | 1.21ms | 1.52ms | 8 | 0 |
| Middleware Stack | 256 | 93,393 ± 2,100 | 2.25% | 2.61ms | 3.10ms | 5.29ms | 5.74ms | 8 | 0 |
| High Params (8) | 64 | 107,836 ± 2,478 | 2.3% | 0.50ms | 1.00ms | 1.09ms | 1.40ms | 8 | 0 |
| High Params (8) | 256 | 101,411 ± 1,307 | 1.29% | 2.42ms | 2.85ms | 4.88ms | 5.28ms | 8 | 0 |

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
pnpm report:generate --id 2026-12-31T08-01-48   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
