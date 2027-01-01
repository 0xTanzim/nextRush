# NextRush Benchmark Report

**Run ID:** `2026-12-31T08-02-45` · **Date:** 2026-12-31T14:05:30.197Z · **Profile:** release · **Tool:** oha

**Frameworks:** Raw Node.js · NextRush (Node) · NextRush (Node class) · NestJS 12 (Node)

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-31T08-02-45`.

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
| Measured at | 2026-12-31T08:02:46.942Z |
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
| nextrush-node-class | 5.0.0-beta.3 (workspace) | target | NextRush class/DI path — @Controller + registerControllers() | ✓ measured |
| nestjs-node | @nestjs/core@12.7.3 + @nestjs/platform-node@12.7.3 | comparison | NestJS 12.x with native @nestjs/platform-node NodeAdapter | ✓ measured |

Versions recorded at run time.

## Configuration deviations from framework defaults

No server here runs entirely stock. Every deviation below exists to make the comparison measure the same work, and each is listed with who it plausibly helps — including where it costs the framework it applies to. A deviation not declared in `catalog/deviations.js` fails the disclosure test, so this table cannot silently fall behind the servers.

| Server | Setting | Framework default | This suite | Direction | Why |
|---|---|---|---|---|---|
| raw-node | Static file resolution | n/a — no static serving exists | exact-match on the single fixture path only | ↑ favours this server | the baseline implements no traversal-safe resolver, so it does strictly less work than every framework in the static-file scenario, which is why that scenario is not like-for-like |
| nextrush-node | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| nextrush-node | Static serving registration | `app.use()` middleware is the general form | registered as a router route | ↑ favours this server | keeps the application middleware stack at one entry so `compose()` stays on its single-middleware fast path; fastify, hono and koa scope static per-route in this suite too, but Express uses `app.use(path, ...)` because that is its own idiomatic form |
| nextrush-node | Per-request deadline and socket timeouts | raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults | the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself | ↓ costs this server | a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline |
| nextrush-node-class | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| nextrush-node-class | Static serving registration | `app.use()` middleware is the general form | registered as a router route on `/static/*` | ↑ favours this server | keeps the application middleware stack at one entry matching `nextrush-node.js`, fastify, hono, and koa |
| nextrush-node-class | Per-request deadline and socket timeouts | raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults | the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself | ↓ costs this server | a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline |
| nestjs-node | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (NodeAdapter default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than raw-node when charset is omitted by @nestjs/platform-node NodeAdapter |
| nestjs-node | HTTP adapter & logger | default ExpressAdapter + Nest logger enabled | `NodeAdapter` (`@nestjs/platform-node`) with `logger: false` | ↑ favours this server | bypasses Express overhead for fair node:http comparison against NextRush Class; no server in this suite logs per request |

## Work performed in idiomatic scenarios

The `middleware-stack`, `error-handling` and `static-file` scenarios use each framework's own mechanism, so they are not like-for-like and are excluded from the headline score. Every server runs the same number of middleware layers; the mechanism and the static-file access strategy are declared in `catalog/work-manifest.js` and checked against the server source.

| Server | Middleware stack | Error handling | Static file | Static file access |
|---|---|---|---|---|
| raw-node | hand-written next() chain of 5 functions, each setting one header | local try/catch around the throwing call; no error pipeline exists | exact-match on the single fixture path, read with fs.readFile; no traversal-safe resolver | read per request |
| nextrush-node | 5 route-level handlers chained on the route, each setting one header | app.setErrorHandler | `@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks | read per request |
| nextrush-node-class | 5 header interceptors applied to the route through the class decorator pipeline | app.setErrorHandler | `@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks | read per request |
| nestjs-node | 5 NestJS interceptors applied via @UseInterceptors on the /middleware route | custom NestJS exception filter returning 500 JSON | route reading the fixture via fs.readFile on @nestjs/platform-node | read per request |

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

- **Overall (like-for-like): Raw Node.js** — ratio 1.000 (95% CI 1.000–1.000), 14 outright cell win(s)
- **NextRush: rank 2** — ratio 0.917 (95% CI 0.914–0.920), average cell rank 2
- **Scored on:** 7 like-for-like scenarios × 2 concurrency levels × 4 frameworks (14 ranked cells)

### Overall ranking — like-for-like scenarios only

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank | @64c | @256c |
|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 14 | 0 | 1 | 1.000 | 1.000 |
| 2 | NextRush (Node) | **0.917** | 0.914–0.920 | 0 | 0 | 2 | 0.913 | 0.920 |
| 3 | NextRush (Node class) | **0.901** | 0.898–0.904 | 0 | 0 | 2.5 | 0.898 | 0.905 |
| 4 | NestJS 12 (Node) | **0.679** | 0.677–0.682 | 0 | 0 | 4 | 0.677 | 0.682 |

### Sensitivity — equal-work scenarios only

Excluded because their parsers do unequal work: `query-string`, `post-json` (see "Known work asymmetries" in the scenarios section). The headline above still includes them; this table shows whether the ordering depends on them.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 10 | 0 | 1 |
| 2 | NextRush (Node) | **0.923** | 0.919–0.926 | 0 | 0 | 2 |
| 3 | NextRush (Node class) | **0.904** | 0.901–0.908 | 0 | 0 | 2.4 |
| 4 | NestJS 12 (Node) | **0.670** | 0.668–0.673 | 0 | 0 | 4 |

- Ordering holds: the same frameworks lead in the same order without those scenarios.

### Orderings this run could not resolve

7 adjacent headline comparison(s) have a 95% bootstrap interval for the throughput ratio that includes 1.0, or too few runs to build one. Those orderings reflect measurement noise, not performance — they share a rank and must not be cited as a ranking.

| Frameworks within noise of each other | Cells |
|---|---|
| `nextrush-node ~ nextrush-node-class` | 7 |

### Measurement position balance

Every framework occupied every measurement position an equal number of times (8 runs across 4 frameworks). Mean position: raw-node 1.5 · nextrush-node 1.5 · nextrush-node-class 1.5 · nestjs-node 1.5.

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Throughput ratio to runtime baseline — 7 like-for-like scenarios x 2 concurrency levels"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Ratio (baseline = 1)" 0 --> 1
    bar [1, 0.917, 0.901, 0.679]
```

### Overall ranking — all 8 scenarios

Includes `middleware-stack`, `error-handling`, and `static-file`, which are **not like-for-like** — each framework uses its own mechanism (middleware chain vs. hook vs. manual call). Shown for completeness, not as the headline number.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 16 | 0 | 1 |
| 2 | NextRush (Node) | **0.922** | 0.919–0.925 | 0 | 0 | 2 |
| 3 | NextRush (Node class) | **0.898** | 0.895–0.900 | 0 | 0 | 2.6 |
| 4 | NestJS 12 (Node) | **0.665** | 0.663–0.667 | 0 | 0 | 4 |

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
    curve raw_node["Raw Node.js"]{100, 100, 100, 100, 100, 100, 100}
    curve nextrush_node["NextRush (Node)"]{94, 93, 91, 94, 87, 94, 91}
    curve nextrush_node_class["NextRush (Node class)"]{94, 92, 91, 94, 86, 88, 90}
    curve nestjs_node["NestJS 12 (Node)"]{70, 69, 69, 73, 68, 63, 66}
    graticule polygon
    max 100
    min 0
```

## Scenario winners @ 256 connections

| Scenario | Category | Fairness | Winner | RPS | Runner-up | Lead |
|---|---|---|---|---|---|---|
| Hello World | `baseline` | like-for-like | **Raw Node.js** | 117,987 | NextRush (Node class) | 6.4% |
| JSON Serialization | `serialization` | like-for-like | **Raw Node.js** | 117,191 | NextRush (Node) | 7.3% |
| Route Parameters | `routing` | like-for-like | **Raw Node.js** | 110,973 | NextRush (Node) | 9.9% |
| Query Strings | `parsing` | like-for-like | **Raw Node.js** | 82,883 | NextRush (Node) | 6.2% |
| POST JSON | `parsing` | like-for-like | **Raw Node.js** | 80,948 | NextRush (Node) | 14.8% |
| Realistic API | `realistic` | like-for-like | **Raw Node.js** | 88,681 | NextRush (Node) | 6.0% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Raw Node.js** | 100,835 | NextRush (Node) | 4.1% |
| High Params (8) | `routing` | like-for-like | **Raw Node.js** | 112,641 | NextRush (Node) | 10.3% |

`≈` marks a gap whose 95% bootstrap interval for the throughput ratio includes 1.0 — the ordering there is not statistically meaningful.

### Winners by concurrency level

Ranked independently at each level. `64c` is a latency probe; `256c` is the throughput regime and backs the headline score.

| Scenario | 64c | 256c |
|---|---|---|
| Hello World | Raw Node.js | Raw Node.js |
| JSON Serialization | Raw Node.js | Raw Node.js |
| Route Parameters | Raw Node.js | Raw Node.js |
| Query Strings | Raw Node.js | Raw Node.js |
| POST JSON | Raw Node.js | Raw Node.js |
| Realistic API | Raw Node.js | Raw Node.js |
| Middleware Stack | Raw Node.js | Raw Node.js |
| High Params (8) | Raw Node.js | Raw Node.js |

| Level | Wins by framework |
|---|---|
| 64c | Raw Node.js (8) |
| 256c | Raw Node.js (8) |

## Per-scenario rankings

Ranked at **256 connections** — the throughput regime. Every concurrency level is in the collapsed matrix under each scenario.

### 1. Hello World — `hello-world` · like-for-like

_Baseline framework overhead — minimal JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 117,987 ± 2,049 | 1.74% | 2.05ms | 2.42ms | 4.16ms | 4.51ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Node class) | 110,916 ± 1,258 | 1.13% | 2.20ms | 2.65ms | 4.46ms | 4.84ms | -6.0% | 0.940 | 0.928–0.953 |
| =2 | NextRush (Node) | 110,856 ± 862 | 0.78% | 2.19ms | 2.65ms | 4.44ms | 4.83ms | -6.0% | 0.940 | 0.929–0.953 |
| 4 | NestJS 12 (Node) | 82,367 ± 989 | 1.2% | 2.79ms | 4.86ms | 5.82ms | 17.56ms | -30.2% | 0.698 | 0.689–0.708 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node class)", "NextRush (Node)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 129790
    bar [117987, 110916, 110856, 82367]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 126,199 ± 3,127 | 117,987 ± 2,049 | 0 |
| NextRush (Node) | 117,041 ± 1,560 | 110,856 ± 862 | 0 |
| NextRush (Node class) | 117,199 ± 579 | 110,916 ± 1,258 | 0 |
| NestJS 12 (Node) | 86,605 ± 1,078 | 82,367 ± 989 | 0 |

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
    y-axis "Requests/sec" 0 --> 138820
    line [126199, 117987]
    line [117041, 110856]
    line [117199, 110916]
    line [86605, 82367]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

### 2. JSON Serialization — `json-serialize` · like-for-like

_JSON serialization performance with moderate payload (~200 bytes)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 117,191 ± 1,508 | 1.29% | 2.08ms | 2.46ms | 4.21ms | 4.54ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Node) | 109,214 ± 1,434 | 1.31% | 2.24ms | 2.67ms | 4.52ms | 4.89ms | -6.8% | 0.932 | 0.921–0.944 |
| =2 | NextRush (Node class) | 108,151 ± 1,015 | 0.94% | 2.26ms | 2.67ms | 4.57ms | 4.91ms | -7.7% | 0.923 | 0.914–0.932 |
| 4 | NestJS 12 (Node) | 81,103 ± 384 | 0.47% | 2.84ms | 4.97ms | 5.96ms | 17.67ms | -30.8% | 0.692 | 0.686–0.699 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 128920
    bar [117191, 109214, 108151, 81103]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 123,561 ± 2,124 | 117,191 ± 1,508 | 0 |
| NextRush (Node) | 113,961 ± 1,582 | 109,214 ± 1,434 | 0 |
| NextRush (Node class) | 113,484 ± 1,704 | 108,151 ± 1,015 | 0 |
| NestJS 12 (Node) | 84,491 ± 781 | 81,103 ± 384 | 0 |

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
    y-axis "Requests/sec" 0 --> 135920
    line [123561, 117191]
    line [113961, 109214]
    line [113484, 108151]
    line [84491, 81103]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

### 3. Route Parameters — `route-params` · like-for-like

_Router parameter extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 110,973 ± 974 | 0.88% | 2.20ms | 2.55ms | 4.44ms | 4.80ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Node) | 101,008 ± 832 | 0.82% | 2.42ms | 2.84ms | 4.89ms | 5.28ms | -9.0% | 0.910 | 0.903–0.917 |
| =2 | NextRush (Node class) | 100,587 ± 1,093 | 1.09% | 2.42ms | 2.84ms | 4.89ms | 5.28ms | -9.4% | 0.906 | 0.898–0.915 |
| 4 | NestJS 12 (Node) | 76,569 ± 1,127 | 1.47% | 3.00ms | 5.11ms | 6.29ms | 17.31ms | -31.0% | 0.690 | 0.682–0.697 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 122080
    bar [110973, 101008, 100587, 76569]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 116,963 ± 2,221 | 110,973 ± 974 | 0 |
| NextRush (Node) | 105,557 ± 1,216 | 101,008 ± 832 | 0 |
| NextRush (Node class) | 104,944 ± 979 | 100,587 ± 1,093 | 0 |
| NestJS 12 (Node) | 80,214 ± 884 | 76,569 ± 1,127 | 0 |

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
    y-axis "Requests/sec" 0 --> 128660
    line [116963, 110973]
    line [105557, 101008]
    line [104944, 100587]
    line [80214, 76569]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

### 4. Query Strings — `query-string` · like-for-like

_Query string parsing performance_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 82,883 ± 1,014 | 1.22% | 2.97ms | 3.33ms | 5.98ms | 6.37ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | NextRush (Node) | 78,070 ± 992 | 1.27% | 3.14ms | 3.51ms | 6.32ms | 6.73ms | -5.8% | 0.942 | 0.930–0.952 |
| =2 | NextRush (Node class) | 77,560 ± 634 | 0.82% | 3.18ms | 3.54ms | 6.40ms | 6.80ms | -6.4% | 0.936 | 0.926–0.944 |
| 4 | NestJS 12 (Node) | 60,214 ± 1,056 | 1.75% | 3.89ms | 5.94ms | 12.45ms | 15.39ms | -27.4% | 0.726 | 0.716–0.736 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 91180
    bar [82883, 78070, 77560, 60214]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 85,754 ± 1,094 | 82,883 ± 1,014 | 0 |
| NextRush (Node) | 79,860 ± 816 | 78,070 ± 992 | 0 |
| NextRush (Node class) | 79,034 ± 926 | 77,560 ± 634 | 0 |
| NestJS 12 (Node) | 62,635 ± 1,255 | 60,214 ± 1,056 | 0 |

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
    y-axis "Requests/sec" 0 --> 94330
    line [85754, 82883]
    line [79860, 78070]
    line [79034, 77560]
    line [62635, 60214]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

### 5. POST JSON — `post-json` · like-for-like

_Request body parsing + JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 80,948 ± 919 | 1.13% | 3.03ms | 3.82ms | 6.09ms | 6.90ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Node) | 70,505 ± 519 | 0.74% | 3.49ms | 4.35ms | 7.00ms | 7.88ms | -12.9% | 0.871 | 0.863–0.878 |
| 3 | NextRush (Node class) | 69,574 ± 511 | 0.73% | 3.54ms | 4.39ms | 7.09ms | 7.98ms | -14.1% | 0.859 | 0.851–0.867 |
| 4 | NestJS 12 (Node) | 55,150 ± 781 | 1.42% | 4.23ms | 6.80ms | 8.84ms | 19.75ms | -31.9% | 0.681 | 0.673–0.689 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 89050
    bar [80948, 70505, 69574, 55150]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 83,011 ± 1,092 | 80,948 ± 919 | 0 |
| NextRush (Node) | 72,191 ± 698 | 70,505 ± 519 | 0 |
| NextRush (Node class) | 71,364 ± 779 | 69,574 ± 511 | 0 |
| NestJS 12 (Node) | 56,220 ± 789 | 55,150 ± 781 | 0 |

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
    y-axis "Requests/sec" 0 --> 91320
    line [83011, 80948]
    line [72191, 70505]
    line [71364, 69574]
    line [56220, 55150]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

### 6. Realistic API — `realistic-api` · like-for-like

_Production-style API endpoint combining 2 middleware layers, 2 route params, 2 query params, auth/request header inspection, and structured JSON serialization_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 88,681 ± 1,083 | 1.22% | 2.75ms | 3.10ms | 5.56ms | 5.93ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Node) | 83,638 ± 648 | 0.78% | 2.93ms | 3.32ms | 5.92ms | 6.30ms | -5.7% | 0.943 | 0.935–0.952 |
| 3 | NextRush (Node class) | 77,642 ± 578 | 0.74% | 3.16ms | 3.54ms | 6.37ms | 6.76ms | -12.4% | 0.876 | 0.868–0.884 |
| 4 | NestJS 12 (Node) | 56,005 ± 358 | 0.64% | 4.13ms | 6.09ms | 13.47ms | 16.91ms | -36.8% | 0.632 | 0.627–0.638 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 97550
    bar [88681, 83638, 77642, 56005]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 90,860 ± 1,515 | 88,681 ± 1,083 | 0 |
| NextRush (Node) | 86,186 ± 1,172 | 83,638 ± 648 | 0 |
| NextRush (Node class) | 79,577 ± 1,296 | 77,642 ± 578 | 0 |
| NestJS 12 (Node) | 57,137 ± 470 | 56,005 ± 358 | 0 |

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
    y-axis "Requests/sec" 0 --> 99950
    line [90860, 88681]
    line [86186, 83638]
    line [79577, 77642]
    line [57137, 56005]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

### 7. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 100,835 ± 1,209 | 1.2% | 2.42ms | 2.77ms | 4.89ms | 5.25ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Node) | 96,846 ± 894 | 0.92% | 2.52ms | 2.95ms | 5.10ms | 5.51ms | -4.0% | 0.960 | 0.951–0.970 |
| 3 | NextRush (Node class) | 88,581 ± 839 | 0.95% | 2.75ms | 3.18ms | 5.55ms | 6.00ms | -12.2% | 0.878 | 0.870–0.887 |
| 4 | NestJS 12 (Node) | 58,741 ± 579 | 0.99% | 3.92ms | 5.72ms | 13.12ms | 17.13ms | -41.7% | 0.583 | 0.577–0.589 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 110920
    bar [100835, 96846, 88581, 58741]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 105,116 ± 940 | 100,835 ± 1,209 | 0 |
| NextRush (Node) | 100,590 ± 1,212 | 96,846 ± 894 | 0 |
| NextRush (Node class) | 91,196 ± 827 | 88,581 ± 839 | 0 |
| NestJS 12 (Node) | 59,207 ± 473 | 58,741 ± 579 | 0 |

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
    y-axis "Requests/sec" 0 --> 115630
    line [105116, 100835]
    line [100590, 96846]
    line [91196, 88581]
    line [59207, 58741]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

### 8. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 112,641 ± 1,069 | 0.95% | 2.16ms | 2.52ms | 4.37ms | 4.69ms | baseline | 1.000 | 1.000–1.000 |
| 2 | NextRush (Node) | 102,113 ± 791 | 0.77% | 2.38ms | 2.83ms | 4.82ms | 5.21ms | -9.3% | 0.907 | 0.900–0.914 |
| 3 | NextRush (Node class) | 100,841 ± 1,090 | 1.08% | 2.42ms | 2.83ms | 4.90ms | 5.27ms | -10.5% | 0.895 | 0.887–0.905 |
| 4 | NestJS 12 (Node) | 74,446 ± 545 | 0.73% | 3.09ms | 5.20ms | 6.48ms | 17.50ms | -33.9% | 0.661 | 0.656–0.666 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "Requests/sec" 0 --> 123910
    bar [112641, 102113, 100841, 74446]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 119,627 ± 1,367 | 112,641 ± 1,069 | 0 |
| NextRush (Node) | 107,037 ± 911 | 102,113 ± 791 | 0 |
| NextRush (Node class) | 105,725 ± 1,435 | 100,841 ± 1,090 | 0 |
| NestJS 12 (Node) | 77,493 ± 793 | 74,446 ± 545 | 0 |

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
    y-axis "Requests/sec" 0 --> 131590
    line [119627, 112641]
    line [107037, 102113]
    line [105725, 100841]
    line [77493, 74446]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | NestJS 12 (Node) |

</details>

## Latency @ 256 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Middleware Stack | High Params (8) |
|---|---|---|---|---|---|---|---|---|
| Raw Node.js | 4.16ms | 4.21ms | 4.44ms | 5.98ms | 6.09ms | 5.56ms | 4.89ms | 4.37ms |
| NextRush (Node) | 4.44ms | 4.52ms | 4.89ms | 6.32ms | 7.00ms | 5.92ms | 5.10ms | 4.82ms |
| NextRush (Node class) | 4.46ms | 4.57ms | 4.89ms | 6.40ms | 7.09ms | 6.37ms | 5.55ms | 4.90ms |
| NestJS 12 (Node) | 5.82ms | 5.96ms | 6.29ms | 12.45ms | 8.84ms | 13.47ms | 13.12ms | 6.48ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 256 connections"
    x-axis ["Raw Node.js", "NextRush (Node)", "NextRush (Node class)", "NestJS 12 (Node)"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 10
    bar [4.16, 4.44, 4.46, 5.82]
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
    NextRush (Node class): [0.74, 0.76]
    NextRush (Node): [0.74, 0.77]
    NestJS 12 (Node): [0.1, 0.1]
```

### Latency vs RPS Curve (Open-Loop `--rate-sweep`)

Measured separately via `oha` open-loop pacing (coordinated-omission corrected) across offered rates. Invalid points are retained for diagnosis and excluded from capacity conclusions.

| Framework | Scenario | Offered RPS | Achieved RPS | Goodput | Latency basis | p50 | p95 | p99 | p99.9 | Non-2xx | Valid |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Raw Node.js | hello-world | 29,497 | 29,494 | unavailable | scheduled_start_corrected | 0.41ms | 0.71ms | 0.83ms | 1.09ms | 0 | valid |
| Raw Node.js | hello-world | 58,994 | 58,988 | unavailable | scheduled_start_corrected | 0.56ms | 1.01ms | 1.13ms | 1.39ms | 0 | valid |
| Raw Node.js | hello-world | 88,491 | 88,485 | unavailable | scheduled_start_corrected | 0.70ms | 1.10ms | 1.36ms | 1.77ms | 0 | valid |
| Raw Node.js | hello-world | 106,189 | 106,181 | unavailable | scheduled_start_corrected | 0.78ms | 1.21ms | 1.28ms | 1.59ms | 0 | valid |
| Raw Node.js | json-serialize | 29,298 | 29,295 | unavailable | scheduled_start_corrected | 0.41ms | 0.69ms | 0.80ms | 1.00ms | 0 | valid |
| Raw Node.js | json-serialize | 58,596 | 58,592 | unavailable | scheduled_start_corrected | 0.57ms | 1.01ms | 1.13ms | 1.37ms | 0 | valid |
| Raw Node.js | json-serialize | 87,894 | 87,887 | unavailable | scheduled_start_corrected | 0.71ms | 1.13ms | 1.45ms | 2.16ms | 0 | valid |
| Raw Node.js | json-serialize | 105,472 | 105,464 | unavailable | scheduled_start_corrected | 0.77ms | 1.20ms | 1.28ms | 2.25ms | 0 | valid |
| Raw Node.js | route-params | 27,743 | 27,740 | unavailable | scheduled_start_corrected | 0.40ms | 0.69ms | 0.80ms | 1.02ms | 0 | valid |
| Raw Node.js | route-params | 55,486 | 55,480 | unavailable | scheduled_start_corrected | 0.58ms | 1.03ms | 1.14ms | 1.39ms | 0 | valid |
| Raw Node.js | route-params | 83,229 | 83,219 | unavailable | scheduled_start_corrected | 0.72ms | 1.16ms | 1.49ms | 1.76ms | 0 | valid |
| Raw Node.js | route-params | 99,875 | 99,867 | unavailable | scheduled_start_corrected | 0.77ms | 1.19ms | 1.29ms | 6.85ms | 0 | valid |
| Raw Node.js | query-string | 20,721 | 20,719 | unavailable | scheduled_start_corrected | 0.39ms | 0.68ms | 0.83ms | 1.02ms | 0 | valid |
| Raw Node.js | query-string | 41,442 | 41,437 | unavailable | scheduled_start_corrected | 0.58ms | 1.04ms | 1.13ms | 1.41ms | 0 | valid |
| Raw Node.js | query-string | 62,162 | 62,156 | unavailable | scheduled_start_corrected | 0.75ms | 1.45ms | 1.69ms | 1.92ms | 0 | valid |
| Raw Node.js | query-string | 74,595 | 74,589 | unavailable | scheduled_start_corrected | 0.73ms | 1.12ms | 1.20ms | 1.75ms | 0 | valid |
| Raw Node.js | post-json | 20,237 | 20,235 | unavailable | scheduled_start_corrected | 0.37ms | 0.66ms | 0.81ms | 1.14ms | 0 | valid |
| Raw Node.js | post-json | 40,474 | 40,470 | unavailable | scheduled_start_corrected | 0.57ms | 1.04ms | 1.16ms | 1.44ms | 0 | valid |
| Raw Node.js | post-json | 60,711 | 60,706 | unavailable | scheduled_start_corrected | 0.74ms | 1.45ms | 1.70ms | 2.09ms | 0 | valid |
| Raw Node.js | post-json | 72,853 | 72,846 | unavailable | scheduled_start_corrected | 0.74ms | 1.17ms | 1.69ms | 2.11ms | 0 | valid |
| Raw Node.js | realistic-api | 22,170 | 22,168 | unavailable | scheduled_start_corrected | 0.39ms | 0.68ms | 0.81ms | 1.02ms | 0 | valid |
| Raw Node.js | realistic-api | 44,341 | 44,337 | unavailable | scheduled_start_corrected | 0.57ms | 1.01ms | 1.12ms | 1.40ms | 0 | valid |
| Raw Node.js | realistic-api | 66,511 | 66,506 | unavailable | scheduled_start_corrected | 0.73ms | 1.42ms | 1.67ms | 2.04ms | 0 | valid |
| Raw Node.js | realistic-api | 79,813 | 79,807 | unavailable | scheduled_start_corrected | 0.74ms | 1.16ms | 1.20ms | 1.50ms | 0 | valid |
| Raw Node.js | middleware-stack | 25,209 | 25,207 | unavailable | scheduled_start_corrected | 0.40ms | 0.69ms | 0.80ms | 1.01ms | 0 | valid |
| Raw Node.js | middleware-stack | 50,418 | 50,412 | unavailable | scheduled_start_corrected | 0.61ms | 1.06ms | 1.16ms | 1.44ms | 0 | valid |
| Raw Node.js | middleware-stack | 75,626 | 75,620 | unavailable | scheduled_start_corrected | 0.72ms | 1.34ms | 1.60ms | 1.87ms | 0 | valid |
| Raw Node.js | middleware-stack | 90,752 | 90,745 | unavailable | scheduled_start_corrected | 0.77ms | 1.19ms | 1.25ms | 3.42ms | 0 | valid |
| Raw Node.js | high-params | 28,160 | 28,157 | unavailable | scheduled_start_corrected | 0.42ms | 0.71ms | 0.81ms | 1.02ms | 0 | valid |
| Raw Node.js | high-params | 56,321 | 56,314 | unavailable | scheduled_start_corrected | 0.59ms | 1.03ms | 1.15ms | 1.41ms | 0 | valid |
| Raw Node.js | high-params | 84,481 | 84,475 | unavailable | scheduled_start_corrected | 0.71ms | 1.09ms | 1.42ms | 1.72ms | 0 | valid |
| Raw Node.js | high-params | 101,377 | 101,370 | unavailable | scheduled_start_corrected | 0.77ms | 1.20ms | 1.27ms | 1.62ms | 0 | valid |
| NextRush (Node) | hello-world | 27,714 | 27,711 | unavailable | scheduled_start_corrected | 0.40ms | 0.69ms | 0.81ms | 1.06ms | 0 | valid |
| NextRush (Node) | hello-world | 55,428 | 55,422 | unavailable | scheduled_start_corrected | 0.61ms | 1.05ms | 1.16ms | 1.46ms | 0 | valid |
| NextRush (Node) | hello-world | 83,142 | 83,136 | unavailable | scheduled_start_corrected | 0.72ms | 1.13ms | 1.48ms | 1.80ms | 0 | valid |
| NextRush (Node) | hello-world | 99,770 | 99,761 | unavailable | scheduled_start_corrected | 0.77ms | 1.21ms | 1.35ms | 2.86ms | 0 | valid |
| NextRush (Node) | json-serialize | 27,303 | 27,301 | unavailable | scheduled_start_corrected | 0.41ms | 0.69ms | 0.82ms | 1.03ms | 0 | valid |
| NextRush (Node) | json-serialize | 54,607 | 54,603 | unavailable | scheduled_start_corrected | 0.62ms | 1.05ms | 1.17ms | 1.44ms | 0 | valid |
| NextRush (Node) | json-serialize | 81,910 | 81,904 | unavailable | scheduled_start_corrected | 0.71ms | 1.11ms | 1.46ms | 1.97ms | 0 | valid |
| NextRush (Node) | json-serialize | 98,293 | 98,285 | unavailable | scheduled_start_corrected | 0.77ms | 1.20ms | 1.36ms | 3.04ms | 0 | valid |
| NextRush (Node) | route-params | 25,252 | 25,249 | unavailable | scheduled_start_corrected | 0.38ms | 0.66ms | 0.78ms | 0.99ms | 0 | valid |
| NextRush (Node) | route-params | 50,504 | 50,499 | unavailable | scheduled_start_corrected | 0.60ms | 1.05ms | 1.15ms | 1.44ms | 0 | valid |
| NextRush (Node) | route-params | 75,756 | 75,750 | unavailable | scheduled_start_corrected | 0.72ms | 1.27ms | 1.59ms | 2.03ms | 0 | valid |
| NextRush (Node) | route-params | 90,907 | 90,900 | unavailable | scheduled_start_corrected | 0.76ms | 1.19ms | 1.29ms | 3.25ms | 0 | valid |
| NextRush (Node) | query-string | 19,518 | 19,516 | unavailable | scheduled_start_corrected | 0.37ms | 0.66ms | 0.79ms | 1.01ms | 0 | valid |
| NextRush (Node) | query-string | 39,035 | 39,032 | unavailable | scheduled_start_corrected | 0.61ms | 1.05ms | 1.17ms | 1.45ms | 0 | valid |
| NextRush (Node) | query-string | 58,553 | 58,548 | unavailable | scheduled_start_corrected | 0.79ms | 1.48ms | 1.72ms | 2.11ms | 0 | valid |
| NextRush (Node) | query-string | 70,263 | 70,258 | unavailable | scheduled_start_corrected | 0.72ms | 1.13ms | 1.40ms | 4.15ms | 0 | valid |
| NextRush (Node) | post-json | 17,626 | 17,624 | unavailable | scheduled_start_corrected | 0.38ms | 0.68ms | 0.84ms | 1.13ms | 0 | valid |
| NextRush (Node) | post-json | 35,253 | 35,249 | unavailable | scheduled_start_corrected | 0.62ms | 1.06ms | 1.28ms | 1.66ms | 0 | valid |
| NextRush (Node) | post-json | 52,879 | 52,873 | unavailable | scheduled_start_corrected | 0.80ms | 1.57ms | 1.88ms | 3.70ms | 0 | valid |
| NextRush (Node) | post-json | 63,455 | 63,451 | unavailable | scheduled_start_corrected | 0.73ms | 1.44ms | 1.86ms | 3.58ms | 0 | valid |
| NextRush (Node) | realistic-api | 20,909 | 20,906 | unavailable | scheduled_start_corrected | 0.38ms | 0.67ms | 0.82ms | 1.03ms | 0 | valid |
| NextRush (Node) | realistic-api | 41,819 | 41,815 | unavailable | scheduled_start_corrected | 0.64ms | 1.06ms | 1.21ms | 1.47ms | 0 | valid |
| NextRush (Node) | realistic-api | 62,728 | 62,723 | unavailable | scheduled_start_corrected | 0.74ms | 1.47ms | 1.71ms | 2.03ms | 0 | valid |
| NextRush (Node) | realistic-api | 75,274 | 75,268 | unavailable | scheduled_start_corrected | 0.74ms | 1.15ms | 1.30ms | 3.53ms | 0 | valid |
| NextRush (Node) | middleware-stack | 24,211 | 24,209 | unavailable | scheduled_start_corrected | 0.40ms | 0.70ms | 0.84ms | 1.03ms | 0 | valid |
| NextRush (Node) | middleware-stack | 48,423 | 48,419 | unavailable | scheduled_start_corrected | 0.62ms | 1.06ms | 1.16ms | 1.46ms | 0 | valid |
| NextRush (Node) | middleware-stack | 72,634 | 72,629 | unavailable | scheduled_start_corrected | 0.72ms | 1.26ms | 1.64ms | 2.00ms | 0 | valid |
| NextRush (Node) | middleware-stack | 87,161 | 87,152 | unavailable | scheduled_start_corrected | 0.76ms | 1.19ms | 1.34ms | 3.16ms | 0 | valid |
| NextRush (Node) | high-params | 25,528 | 25,526 | unavailable | scheduled_start_corrected | 0.40ms | 0.68ms | 0.80ms | 1.01ms | 0 | valid |
| NextRush (Node) | high-params | 51,057 | 51,053 | unavailable | scheduled_start_corrected | 0.61ms | 1.06ms | 1.16ms | 1.44ms | 0 | valid |
| NextRush (Node) | high-params | 76,585 | 76,578 | unavailable | scheduled_start_corrected | 0.72ms | 1.29ms | 1.58ms | 1.93ms | 0 | valid |
| NextRush (Node) | high-params | 91,902 | 91,892 | unavailable | scheduled_start_corrected | 0.76ms | 1.20ms | 1.30ms | 3.16ms | 0 | valid |
| NextRush (Node class) | hello-world | 27,729 | 27,726 | unavailable | scheduled_start_corrected | 0.42ms | 0.71ms | 0.85ms | 1.07ms | 0 | valid |
| NextRush (Node class) | hello-world | 55,458 | 55,452 | unavailable | scheduled_start_corrected | 0.58ms | 1.04ms | 1.16ms | 1.44ms | 0 | valid |
| NextRush (Node class) | hello-world | 83,187 | 83,178 | unavailable | scheduled_start_corrected | 0.72ms | 1.13ms | 1.48ms | 1.89ms | 0 | valid |
| NextRush (Node class) | hello-world | 99,824 | 99,816 | unavailable | scheduled_start_corrected | 0.76ms | 1.20ms | 1.32ms | 3.33ms | 0 | valid |
| NextRush (Node class) | json-serialize | 27,038 | 27,035 | unavailable | scheduled_start_corrected | 0.40ms | 0.70ms | 0.81ms | 1.01ms | 0 | valid |
| NextRush (Node class) | json-serialize | 54,076 | 54,071 | unavailable | scheduled_start_corrected | 0.60ms | 1.02ms | 1.15ms | 1.45ms | 0 | valid |
| NextRush (Node class) | json-serialize | 81,113 | 81,104 | unavailable | scheduled_start_corrected | 0.72ms | 1.12ms | 1.47ms | 1.95ms | 0 | valid |
| NextRush (Node class) | json-serialize | 97,336 | 97,329 | unavailable | scheduled_start_corrected | 0.77ms | 1.21ms | 1.37ms | 3.78ms | 0 | valid |
| NextRush (Node class) | route-params | 25,147 | 25,145 | unavailable | scheduled_start_corrected | 0.41ms | 0.68ms | 0.80ms | 1.02ms | 0 | valid |
| NextRush (Node class) | route-params | 50,294 | 50,289 | unavailable | scheduled_start_corrected | 0.63ms | 1.07ms | 1.19ms | 1.48ms | 0 | valid |
| NextRush (Node class) | route-params | 75,440 | 75,433 | unavailable | scheduled_start_corrected | 0.72ms | 1.21ms | 1.58ms | 2.43ms | 0 | valid |
| NextRush (Node class) | route-params | 90,529 | 90,522 | unavailable | scheduled_start_corrected | 0.75ms | 1.19ms | 1.31ms | 3.39ms | 0 | valid |
| NextRush (Node class) | query-string | 19,390 | 19,388 | unavailable | scheduled_start_corrected | 0.39ms | 0.67ms | 0.81ms | 1.02ms | 0 | valid |
| NextRush (Node class) | query-string | 38,780 | 38,776 | unavailable | scheduled_start_corrected | 0.59ms | 1.05ms | 1.18ms | 1.51ms | 0 | valid |
| NextRush (Node class) | query-string | 58,170 | 58,166 | unavailable | scheduled_start_corrected | 0.79ms | 1.50ms | 1.72ms | 2.20ms | 0 | valid |
| NextRush (Node class) | query-string | 69,804 | 69,796 | unavailable | scheduled_start_corrected | 0.72ms | 1.13ms | 1.43ms | 5.10ms | 0 | valid |
| NextRush (Node class) | post-json | 17,394 | 17,392 | unavailable | scheduled_start_corrected | 0.37ms | 0.67ms | 0.84ms | 1.13ms | 0 | valid |
| NextRush (Node class) | post-json | 34,787 | 34,784 | unavailable | scheduled_start_corrected | 0.62ms | 1.07ms | 1.31ms | 1.65ms | 0 | valid |
| NextRush (Node class) | post-json | 52,181 | 52,177 | unavailable | scheduled_start_corrected | 0.81ms | 1.51ms | 1.78ms | 2.37ms | 0 | valid |
| NextRush (Node class) | post-json | 62,617 | 62,612 | unavailable | scheduled_start_corrected | 0.72ms | 1.25ms | 1.74ms | 3.63ms | 0 | valid |
| NextRush (Node class) | realistic-api | 19,410 | 19,408 | unavailable | scheduled_start_corrected | 0.38ms | 0.66ms | 0.80ms | 1.01ms | 0 | valid |
| NextRush (Node class) | realistic-api | 38,821 | 38,816 | unavailable | scheduled_start_corrected | 0.63ms | 1.06ms | 1.21ms | 1.51ms | 0 | valid |
| NextRush (Node class) | realistic-api | 58,231 | 58,226 | unavailable | scheduled_start_corrected | 0.75ms | 1.47ms | 1.72ms | 2.08ms | 0 | valid |
| NextRush (Node class) | realistic-api | 69,878 | 69,873 | unavailable | scheduled_start_corrected | 0.73ms | 1.14ms | 1.39ms | 4.70ms | 0 | valid |
| NextRush (Node class) | middleware-stack | 22,145 | 22,143 | unavailable | scheduled_start_corrected | 0.38ms | 0.67ms | 0.80ms | 1.03ms | 0 | valid |
| NextRush (Node class) | middleware-stack | 44,291 | 44,286 | unavailable | scheduled_start_corrected | 0.63ms | 1.06ms | 1.19ms | 1.47ms | 0 | valid |
| NextRush (Node class) | middleware-stack | 66,436 | 66,431 | unavailable | scheduled_start_corrected | 0.71ms | 1.39ms | 1.70ms | 2.17ms | 0 | valid |
| NextRush (Node class) | middleware-stack | 79,723 | 79,717 | unavailable | scheduled_start_corrected | 0.75ms | 1.16ms | 1.45ms | 4.61ms | 0 | valid |
| NextRush (Node class) | high-params | 25,210 | 25,208 | unavailable | scheduled_start_corrected | 0.40ms | 0.68ms | 0.79ms | 1.00ms | 0 | valid |
| NextRush (Node class) | high-params | 50,421 | 50,417 | unavailable | scheduled_start_corrected | 0.59ms | 1.03ms | 1.15ms | 1.45ms | 0 | valid |
| NextRush (Node class) | high-params | 75,631 | 75,624 | unavailable | scheduled_start_corrected | 0.72ms | 1.26ms | 1.59ms | 2.16ms | 0 | valid |
| NextRush (Node class) | high-params | 90,757 | 90,750 | unavailable | scheduled_start_corrected | 0.75ms | 1.19ms | 1.33ms | 3.45ms | 0 | valid |
| NestJS 12 (Node) | hello-world | 20,592 | 20,590 | unavailable | scheduled_start_corrected | 0.38ms | 0.70ms | 2.28ms | 11.37ms | 0 | valid |
| NestJS 12 (Node) | hello-world | 41,184 | 41,180 | unavailable | scheduled_start_corrected | 0.56ms | 1.37ms | 8.48ms | 13.31ms | 0 | valid |
| NestJS 12 (Node) | hello-world | 61,775 | 61,770 | unavailable | scheduled_start_corrected | 0.81ms | 6.67ms | 13.83ms | 17.35ms | 0 | valid |
| NestJS 12 (Node) | hello-world | 74,131 | 74,100 | unavailable | scheduled_start_corrected | 1.04ms | 13.08ms | 16.73ms | 19.16ms | 0 | valid |
| NestJS 12 (Node) | json-serialize | 20,276 | 20,274 | unavailable | scheduled_start_corrected | 0.37ms | 0.69ms | 2.31ms | 11.71ms | 0 | valid |
| NestJS 12 (Node) | json-serialize | 40,551 | 40,547 | unavailable | scheduled_start_corrected | 0.57ms | 1.39ms | 8.60ms | 13.57ms | 0 | valid |
| NestJS 12 (Node) | json-serialize | 60,827 | 60,817 | unavailable | scheduled_start_corrected | 0.80ms | 6.65ms | 14.00ms | 17.40ms | 0 | valid |
| NestJS 12 (Node) | json-serialize | 72,993 | 72,987 | unavailable | scheduled_start_corrected | 1.09ms | 12.92ms | 16.43ms | 18.85ms | 0 | valid |
| NestJS 12 (Node) | route-params | 19,142 | 19,140 | unavailable | scheduled_start_corrected | 0.35ms | 0.67ms | 2.13ms | 10.54ms | 0 | valid |
| NestJS 12 (Node) | route-params | 38,285 | 38,281 | unavailable | scheduled_start_corrected | 0.58ms | 1.34ms | 7.53ms | 12.48ms | 0 | valid |
| NestJS 12 (Node) | route-params | 57,427 | 57,421 | unavailable | scheduled_start_corrected | 0.80ms | 5.56ms | 12.57ms | 16.29ms | 0 | valid |
| NestJS 12 (Node) | route-params | 68,912 | 68,906 | unavailable | scheduled_start_corrected | 0.99ms | 11.84ms | 15.64ms | 18.43ms | 0 | valid |
| NestJS 12 (Node) | query-string | 15,053 | 15,052 | unavailable | scheduled_start_corrected | 0.33ms | 0.66ms | 1.48ms | 7.28ms | 0 | valid |
| NestJS 12 (Node) | query-string | 30,107 | 30,104 | unavailable | scheduled_start_corrected | 0.57ms | 1.12ms | 4.81ms | 8.51ms | 0 | valid |
| NestJS 12 (Node) | query-string | 45,160 | 45,154 | unavailable | scheduled_start_corrected | 0.77ms | 3.30ms | 9.09ms | 12.87ms | 0 | valid |
| NestJS 12 (Node) | query-string | 54,192 | 54,187 | unavailable | scheduled_start_corrected | 1.08ms | 8.85ms | 12.13ms | 15.66ms | 0 | valid |
| NestJS 12 (Node) | post-json | 13,788 | 13,787 | unavailable | scheduled_start_corrected | 0.34ms | 0.67ms | 1.63ms | 7.69ms | 0 | valid |
| NestJS 12 (Node) | post-json | 27,575 | 27,573 | unavailable | scheduled_start_corrected | 0.57ms | 1.35ms | 5.36ms | 10.90ms | 0 | valid |
| NestJS 12 (Node) | post-json | 41,363 | 41,358 | unavailable | scheduled_start_corrected | 0.83ms | 4.26ms | 12.45ms | 16.69ms | 0 | valid |
| NestJS 12 (Node) | post-json | 49,635 | 49,631 | unavailable | scheduled_start_corrected | 1.13ms | 11.69ms | 15.74ms | 19.57ms | 0 | valid |
| NestJS 12 (Node) | realistic-api | 14,001 | 14,000 | unavailable | scheduled_start_corrected | 0.33ms | 0.66ms | 1.78ms | 7.24ms | 0 | valid |
| NestJS 12 (Node) | realistic-api | 28,002 | 27,999 | unavailable | scheduled_start_corrected | 0.54ms | 1.16ms | 5.24ms | 9.30ms | 0 | valid |
| NestJS 12 (Node) | realistic-api | 42,004 | 41,990 | unavailable | scheduled_start_corrected | 0.81ms | 3.89ms | 10.66ms | 14.64ms | 0 | valid |
| NestJS 12 (Node) | realistic-api | 50,404 | 50,397 | unavailable | scheduled_start_corrected | 1.11ms | 10.07ms | 13.43ms | 17.59ms | 0 | valid |
| NestJS 12 (Node) | middleware-stack | 14,685 | 14,684 | unavailable | scheduled_start_corrected | 0.31ms | 0.62ms | 1.47ms | 7.11ms | 0 | valid |
| NestJS 12 (Node) | middleware-stack | 29,370 | 29,368 | unavailable | scheduled_start_corrected | 0.58ms | 1.10ms | 5.30ms | 9.79ms | 0 | valid |
| NestJS 12 (Node) | middleware-stack | 44,055 | 44,047 | unavailable | scheduled_start_corrected | 0.82ms | 4.48ms | 11.08ms | 14.93ms | 0 | valid |
| NestJS 12 (Node) | middleware-stack | 52,866 | 52,837 | unavailable | scheduled_start_corrected | 1.21ms | 11.32ms | 14.48ms | 18.05ms | 0 | valid |
| NestJS 12 (Node) | high-params | 18,611 | 18,609 | unavailable | scheduled_start_corrected | 0.37ms | 0.70ms | 2.09ms | 10.43ms | 0 | valid |
| NestJS 12 (Node) | high-params | 37,223 | 37,219 | unavailable | scheduled_start_corrected | 0.57ms | 1.31ms | 7.74ms | 12.79ms | 0 | valid |
| NestJS 12 (Node) | high-params | 55,834 | 55,830 | unavailable | scheduled_start_corrected | 0.81ms | 5.79ms | 13.08ms | 16.40ms | 0 | valid |
| NestJS 12 (Node) | high-params | 67,001 | 66,996 | unavailable | scheduled_start_corrected | 1.04ms | 11.73ms | 15.50ms | 18.31ms | 0 | valid |

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Node.js | 152.3 MB | 132.6 MB | 95.5% | 131.8% | 99.89999999999999% | — | — |
| NextRush (Node) | 164.4 MB | 152.9 MB | 105.8% | 129.8% | 99.89999999999999% | — | — |
| NextRush (Node class) | 168.3 MB | 154.7 MB | 104.8% | 127.9% | 99.89999999999999% | — | — |
| NestJS 12 (Node) | 283.8 MB | 254.1 MB | 119.3% | 167.6% | 99.89999999999999% | — | — |

### Raw Node.js

| Metric | Value |
|---|---|
| RSS peak | 152.3 MB |
| RSS avg | 132.6 MB |
| RSS min / max | 86.8 MB / 152.3 MB |
| CPU avg / peak | 95.5% / 131.8% |
| Samples | 1103.75 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Node)

| Metric | Value |
|---|---|
| RSS peak | 164.4 MB |
| RSS avg | 152.9 MB |
| RSS min / max | 96.6 MB / 164.4 MB |
| CPU avg / peak | 105.8% / 129.8% |
| Samples | 1100.625 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Node class)

| Metric | Value |
|---|---|
| RSS peak | 168.3 MB |
| RSS avg | 154.7 MB |
| RSS min / max | 97.1 MB / 168.3 MB |
| CPU avg / peak | 104.8% / 127.9% |
| Samples | 1099.875 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NestJS 12 (Node)

| Metric | Value |
|---|---|
| RSS peak | 283.8 MB |
| RSS avg | 254.1 MB |
| RSS min / max | 208.4 MB / 283.8 MB |
| CPU avg / peak | 119.3% / 167.6% |
| Samples | 1090.5 |
| Sample coverage | 99.89999999999999% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### GC & Memory Behaviour at Saturation (`--gc-pass`)

Collected in an isolated post-benchmark pass (Node `--trace-gc` pause breakdown; Bun JSC RSS peak) so tracing never distorts headline throughput.

| Framework | Runtime | Events | Scavenges | Mark-Compacts | Total Pause | Avg Pause | Max Pause | RSS Peak |
|---|---|---|---|---|---|---|---|---|
| Raw Node.js | node | 2,987 | 2,987 | 0 | 336.33ms | 0.11ms | 3.24ms | 117.0 MB |
| NextRush (Node) | node | 2,248 | 2,248 | 0 | 355.81ms | 0.16ms | 3.61ms | 152.8 MB |
| NextRush (Node class) | node | 1,979 | 1,979 | 0 | 299.48ms | 0.15ms | 3.43ms | 154.3 MB |
| NestJS 12 (Node) | node | 1,203 | 1,203 | 0 | 2366.1ms | 1.97ms | 5.86ms | 272.1 MB |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Node.js | 117,987 | 95.5% | 1235 | 152.3 MB | 775 |
| NextRush (Node) | 110,856 | 105.8% | 1048 | 164.4 MB | 674 |
| NextRush (Node class) | 110,916 | 104.8% | 1058 | 168.3 MB | 659 |
| NestJS 12 (Node) | 82,367 | 119.3% | 690 | 283.8 MB | 290 |

RPS is Hello World's figure at 256 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Node.js — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 126,199 ± 3,127 | 2.48% | 0.42ms | 0.84ms | 0.98ms | 1.15ms | 8 | 0 |
| Hello World | 256 | 117,987 ± 2,049 | 1.74% | 2.05ms | 2.42ms | 4.16ms | 4.51ms | 8 | 0 |
| JSON Serialization | 64 | 123,561 ± 2,124 | 1.72% | 0.43ms | 0.87ms | 0.95ms | 1.15ms | 8 | 0 |
| JSON Serialization | 256 | 117,191 ± 1,508 | 1.29% | 2.08ms | 2.46ms | 4.21ms | 4.54ms | 8 | 0 |
| Route Parameters | 64 | 116,963 ± 2,221 | 1.9% | 0.46ms | 0.92ms | 1.00ms | 1.21ms | 8 | 0 |
| Route Parameters | 256 | 110,973 ± 974 | 0.88% | 2.20ms | 2.55ms | 4.44ms | 4.80ms | 8 | 0 |
| Query Strings | 64 | 85,754 ± 1,094 | 1.28% | 0.64ms | 1.29ms | 1.42ms | 1.63ms | 8 | 0 |
| Query Strings | 256 | 82,883 ± 1,014 | 1.22% | 2.97ms | 3.33ms | 5.98ms | 6.37ms | 8 | 0 |
| POST JSON | 64 | 83,011 ± 1,092 | 1.32% | 0.66ms | 1.33ms | 1.44ms | 2.15ms | 8 | 0 |
| POST JSON | 256 | 80,948 ± 919 | 1.13% | 3.03ms | 3.82ms | 6.09ms | 6.90ms | 8 | 0 |
| Realistic API | 64 | 90,860 ± 1,515 | 1.67% | 0.60ms | 1.19ms | 1.37ms | 1.55ms | 8 | 0 |
| Realistic API | 256 | 88,681 ± 1,083 | 1.22% | 2.75ms | 3.10ms | 5.56ms | 5.93ms | 8 | 0 |
| Middleware Stack | 64 | 105,116 ± 940 | 0.89% | 0.51ms | 1.03ms | 1.13ms | 1.35ms | 8 | 0 |
| Middleware Stack | 256 | 100,835 ± 1,209 | 1.2% | 2.42ms | 2.77ms | 4.89ms | 5.25ms | 8 | 0 |
| High Params (8) | 64 | 119,627 ± 1,367 | 1.14% | 0.45ms | 0.90ms | 0.99ms | 1.19ms | 8 | 0 |
| High Params (8) | 256 | 112,641 ± 1,069 | 0.95% | 2.16ms | 2.52ms | 4.37ms | 4.69ms | 8 | 0 |

</details>

<details>
<summary>NextRush (Node) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 117,041 ± 1,560 | 1.33% | 0.46ms | 0.92ms | 1.06ms | 1.30ms | 8 | 0 |
| Hello World | 256 | 110,856 ± 862 | 0.78% | 2.19ms | 2.65ms | 4.44ms | 4.83ms | 8 | 0 |
| JSON Serialization | 64 | 113,961 ± 1,582 | 1.39% | 0.47ms | 0.94ms | 1.05ms | 1.30ms | 8 | 0 |
| JSON Serialization | 256 | 109,214 ± 1,434 | 1.31% | 2.24ms | 2.67ms | 4.52ms | 4.89ms | 8 | 0 |
| Route Parameters | 64 | 105,557 ± 1,216 | 1.15% | 0.51ms | 1.03ms | 1.13ms | 1.40ms | 8 | 0 |
| Route Parameters | 256 | 101,008 ± 832 | 0.82% | 2.42ms | 2.84ms | 4.89ms | 5.28ms | 8 | 0 |
| Query Strings | 64 | 79,860 ± 816 | 1.02% | 0.70ms | 1.39ms | 1.51ms | 1.78ms | 8 | 0 |
| Query Strings | 256 | 78,070 ± 992 | 1.27% | 3.14ms | 3.51ms | 6.32ms | 6.73ms | 8 | 0 |
| POST JSON | 64 | 72,191 ± 698 | 0.97% | 0.77ms | 1.54ms | 1.66ms | 2.34ms | 8 | 0 |
| POST JSON | 256 | 70,505 ± 519 | 0.74% | 3.49ms | 4.35ms | 7.00ms | 7.88ms | 8 | 0 |
| Realistic API | 64 | 86,186 ± 1,172 | 1.36% | 0.64ms | 1.28ms | 1.40ms | 1.67ms | 8 | 0 |
| Realistic API | 256 | 83,638 ± 648 | 0.78% | 2.93ms | 3.32ms | 5.92ms | 6.30ms | 8 | 0 |
| Middleware Stack | 64 | 100,590 ± 1,212 | 1.2% | 0.54ms | 1.08ms | 1.18ms | 1.46ms | 8 | 0 |
| Middleware Stack | 256 | 96,846 ± 894 | 0.92% | 2.52ms | 2.95ms | 5.10ms | 5.51ms | 8 | 0 |
| High Params (8) | 64 | 107,037 ± 911 | 0.85% | 0.51ms | 1.02ms | 1.12ms | 1.36ms | 8 | 0 |
| High Params (8) | 256 | 102,113 ± 791 | 0.77% | 2.38ms | 2.83ms | 4.82ms | 5.21ms | 8 | 0 |

</details>

<details>
<summary>NextRush (Node class) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 117,199 ± 579 | 0.49% | 0.46ms | 0.92ms | 1.04ms | 1.27ms | 8 | 0 |
| Hello World | 256 | 110,916 ± 1,258 | 1.13% | 2.20ms | 2.65ms | 4.46ms | 4.84ms | 8 | 0 |
| JSON Serialization | 64 | 113,484 ± 1,704 | 1.5% | 0.48ms | 0.96ms | 1.05ms | 1.29ms | 8 | 0 |
| JSON Serialization | 256 | 108,151 ± 1,015 | 0.94% | 2.26ms | 2.67ms | 4.57ms | 4.91ms | 8 | 0 |
| Route Parameters | 64 | 104,944 ± 979 | 0.93% | 0.52ms | 1.04ms | 1.13ms | 1.38ms | 8 | 0 |
| Route Parameters | 256 | 100,587 ± 1,093 | 1.09% | 2.42ms | 2.84ms | 4.89ms | 5.28ms | 8 | 0 |
| Query Strings | 64 | 79,034 ± 926 | 1.17% | 0.70ms | 1.40ms | 1.52ms | 1.78ms | 8 | 0 |
| Query Strings | 256 | 77,560 ± 634 | 0.82% | 3.18ms | 3.54ms | 6.40ms | 6.80ms | 8 | 0 |
| POST JSON | 64 | 71,364 ± 779 | 1.09% | 0.78ms | 1.56ms | 1.68ms | 2.34ms | 8 | 0 |
| POST JSON | 256 | 69,574 ± 511 | 0.73% | 3.54ms | 4.39ms | 7.09ms | 7.98ms | 8 | 0 |
| Realistic API | 64 | 79,577 ± 1,296 | 1.63% | 0.69ms | 1.38ms | 1.52ms | 1.80ms | 8 | 0 |
| Realistic API | 256 | 77,642 ± 578 | 0.74% | 3.16ms | 3.54ms | 6.37ms | 6.76ms | 8 | 0 |
| Middleware Stack | 64 | 91,196 ± 827 | 0.91% | 0.60ms | 1.19ms | 1.32ms | 1.60ms | 8 | 0 |
| Middleware Stack | 256 | 88,581 ± 839 | 0.95% | 2.75ms | 3.18ms | 5.55ms | 6.00ms | 8 | 0 |
| High Params (8) | 64 | 105,725 ± 1,435 | 1.36% | 0.51ms | 1.02ms | 1.12ms | 1.37ms | 8 | 0 |
| High Params (8) | 256 | 100,841 ± 1,090 | 1.08% | 2.42ms | 2.83ms | 4.90ms | 5.27ms | 8 | 0 |

</details>

<details>
<summary>NestJS 12 (Node) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 86,605 ± 1,078 | 1.24% | 0.59ms | 1.21ms | 2.65ms | 13.22ms | 8 | 0 |
| Hello World | 256 | 82,367 ± 989 | 1.2% | 2.79ms | 4.86ms | 5.82ms | 17.56ms | 8 | 0 |
| JSON Serialization | 64 | 84,491 ± 781 | 0.92% | 0.60ms | 1.24ms | 2.72ms | 13.24ms | 8 | 0 |
| JSON Serialization | 256 | 81,103 ± 384 | 0.47% | 2.84ms | 4.97ms | 5.96ms | 17.67ms | 8 | 0 |
| Route Parameters | 64 | 80,214 ± 884 | 1.1% | 0.64ms | 1.32ms | 2.66ms | 12.94ms | 8 | 0 |
| Route Parameters | 256 | 76,569 ± 1,127 | 1.47% | 3.00ms | 5.11ms | 6.29ms | 17.31ms | 8 | 0 |
| Query Strings | 64 | 62,635 ± 1,255 | 2% | 0.85ms | 1.74ms | 2.84ms | 9.80ms | 8 | 0 |
| Query Strings | 256 | 60,214 ± 1,056 | 1.75% | 3.89ms | 5.94ms | 12.45ms | 15.39ms | 8 | 0 |
| POST JSON | 64 | 56,220 ± 789 | 1.4% | 0.95ms | 1.94ms | 3.46ms | 13.19ms | 8 | 0 |
| POST JSON | 256 | 55,150 ± 781 | 1.42% | 4.23ms | 6.80ms | 8.84ms | 19.75ms | 8 | 0 |
| Realistic API | 64 | 57,137 ± 470 | 0.82% | 0.93ms | 2.09ms | 2.85ms | 10.02ms | 8 | 0 |
| Realistic API | 256 | 56,005 ± 358 | 0.64% | 4.13ms | 6.09ms | 13.47ms | 16.91ms | 8 | 0 |
| Middleware Stack | 64 | 59,207 ± 473 | 0.8% | 0.89ms | 2.12ms | 2.79ms | 10.21ms | 8 | 0 |
| Middleware Stack | 256 | 58,741 ± 579 | 0.99% | 3.92ms | 5.72ms | 13.12ms | 17.13ms | 8 | 0 |
| High Params (8) | 64 | 77,493 ± 793 | 1.02% | 0.67ms | 1.37ms | 2.72ms | 12.75ms | 8 | 0 |
| High Params (8) | 256 | 74,446 ± 545 | 0.73% | 3.09ms | 5.20ms | 6.48ms | 17.50ms | 8 | 0 |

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
pnpm report:generate --id 2026-12-31T08-02-45   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
