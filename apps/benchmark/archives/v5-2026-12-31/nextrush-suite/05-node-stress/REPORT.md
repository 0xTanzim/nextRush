# NextRush Benchmark Report

**Run ID:** `2026-12-31T07-53-44` · **Date:** 2026-12-31T11:26:18.621Z · **Profile:** stress · **Tool:** oha

**Frameworks:** Raw Node.js · NextRush (Node) · NextRush (Node class) · Hono · Fastify

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-31T07-53-44`.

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
| Free memory at start | 14.51 GB |
| Kernel | 7.0.0-1021-aws |
| Host uptime at start | 0h |
| Measured at | 2026-12-31T07:53:46.490Z |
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
| Host load average at start | 0.86 |
| Pipelining | 1 (disabled — one in-flight request per connection) |
| Framework warmup | 5s |
| Per-scenario warmup | 2s |
| Cooldown between frameworks | 1.5s |
| Pause between tests | 0.5s |
| CPU pinning | off |
| Client pinning | off |
| Framework order | fixed |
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
| nextrush-node-class | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| nextrush-node-class | Static serving registration | `app.use()` middleware is the general form | registered as a router route on `/static/*` | ↑ favours this server | keeps the application middleware stack at one entry matching `nextrush-node.js`, fastify, hono, and koa |
| nextrush-node-class | Per-request deadline and socket timeouts | raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults | the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself | ↓ costs this server | a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline |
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
| nextrush-node-class | 5 header interceptors applied to the route through the class decorator pipeline | app.setErrorHandler | `@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks | read per request |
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
| Hello World | `baseline` | like-for-like | **Raw Node.js** | 119,037 | Fastify | 6.6% |
| JSON Serialization | `serialization` | like-for-like | **Raw Node.js** | 116,928 | Fastify | 6.8% |
| Route Parameters | `routing` | like-for-like | **Raw Node.js** | 110,483 | Fastify | 8.5% |
| Query Strings | `parsing` | like-for-like | **Raw Node.js** | 80,052 | Fastify | 7.8% |
| POST JSON | `parsing` | like-for-like | **Raw Node.js** | 78,012 | Fastify | 18.8% |
| Realistic API | `realistic` | like-for-like | **Raw Node.js** | 86,614 | Fastify | 4.8% |
| Header Heavy | `headers` | like-for-like | **Raw Node.js** | 94,772 | Fastify | 10.0% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Raw Node.js** | 94,570 | Fastify | 4.7% |
| Error Handling | `error` | ⚠️ idiomatic | **Raw Node.js** | 81,150 | Fastify | 19.5% |
| Large JSON | `serialization` | like-for-like | **Raw Node.js** | 50,395 | — | — |
| Static File | `static` | ⚠️ idiomatic | **Raw Node.js** | 53,873 | Fastify | 298.7% |
| High Params (8) | `routing` | like-for-like | **Raw Node.js** | 106,596 | Fastify | 7.1% |
| Unicode & Emoji Route | `routing` | like-for-like | **Raw Node.js** | 94,724 | Fastify | 10.9% |

`≈` marks a gap whose 95% bootstrap interval for the throughput ratio includes 1.0 — the ordering there is not statistically meaningful.

### Winners by concurrency level

Ranked independently at each level. `256c` is a latency probe; `1024c` is the throughput regime and backs the headline score.

| Scenario | 256c | 512c | 1024c |
|---|---|---|---|
| Hello World | Raw Node.js | Raw Node.js | Raw Node.js |
| JSON Serialization | Raw Node.js | Raw Node.js | Raw Node.js |
| Route Parameters | Raw Node.js | Raw Node.js | Raw Node.js |
| Query Strings | Raw Node.js | Raw Node.js | Raw Node.js |
| POST JSON | Raw Node.js | Raw Node.js | Raw Node.js |
| Realistic API | Raw Node.js | Raw Node.js | Raw Node.js |
| Header Heavy | Raw Node.js | Raw Node.js | Raw Node.js |
| Middleware Stack | Raw Node.js | Raw Node.js | Raw Node.js |
| Error Handling | Raw Node.js | Raw Node.js | Raw Node.js |
| Large JSON | Raw Node.js | Raw Node.js | Raw Node.js |
| Static File | Raw Node.js | Raw Node.js | Raw Node.js |
| High Params (8) | Raw Node.js | Raw Node.js | Raw Node.js |
| Unicode & Emoji Route | Raw Node.js | Raw Node.js | Raw Node.js |

| Level | Wins by framework |
|---|---|
| 256c | Raw Node.js (13) |
| 512c | Raw Node.js (13) |
| 1024c | Raw Node.js (13) |

## Per-scenario rankings

Ranked at **1024 connections** — the throughput regime. Every concurrency level is in the collapsed matrix under each scenario.

### 1. Hello World — `hello-world` · like-for-like

_Baseline framework overhead — minimal JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 119,037 ± 790 | 0.66% | 8.51ms | 8.98ms | 9.12ms | 11.31ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 111,707 ± 1,491 | 1.33% | 8.99ms | 9.53ms | 9.78ms | 12.87ms | -6.2% | 0.938 | 0.925–0.950 |
| =3 ≈ | NextRush (Node class) | 105,855 ± 1,172 | 1.11% | 9.60ms | 10.22ms | 10.56ms | 18.66ms | -11.1% | 0.889 | 0.880–0.901 |
| =3 | NextRush (Node) | 105,761 ± 706 | 0.67% | 9.52ms | 10.13ms | 10.52ms | 18.91ms | -11.2% | 0.888 | 0.881–0.896 |
| 5 | Hono | 95,282 ± 640 | 0.67% | 10.63ms | 11.32ms | 11.73ms | 13.91ms | -20.0% | 0.800 | 0.793–0.808 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node class)", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 130950
    bar [119037, 111707, 105855, 105761, 95282]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 119,535 ± 967 | 120,334 ± 695 | 119,037 ± 790 | 0 |
| NextRush (Node) | 110,911 ± 961 | 110,531 ± 1,226 | 105,761 ± 706 | 0 |
| NextRush (Node class) | 112,044 ± 313 | 110,605 ± 720 | 105,855 ± 1,172 | 0 |
| Hono | 102,693 ± 1,494 | 102,522 ± 582 | 95,282 ± 640 | 0 |
| Fastify | 116,452 ± 1,047 | 113,926 ± 696 | 111,707 ± 1,491 | 0 |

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
    y-axis "Requests/sec" 0 --> 132370
    line [119535, 120334, 119037]
    line [110911, 110531, 105761]
    line [112044, 110605, 105855]
    line [102693, 102522, 95282]
    line [116452, 113926, 111707]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 2. JSON Serialization — `json-serialize` · like-for-like

_JSON serialization performance with moderate payload (~200 bytes)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 116,928 ± 360 | 0.31% | 8.66ms | 9.13ms | 9.28ms | 12.12ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 109,485 ± 881 | 0.8% | 9.26ms | 9.84ms | 10.07ms | 12.42ms | -6.4% | 0.936 | 0.930–0.944 |
| 3 | NextRush (Node class) | 104,072 ± 490 | 0.47% | 9.69ms | 10.32ms | 10.68ms | 19.28ms | -11.0% | 0.890 | 0.885–0.894 |
| 4 | NextRush (Node) | 102,807 ± 319 | 0.31% | 9.79ms | 10.46ms | 10.86ms | 19.41ms | -12.1% | 0.879 | 0.876–0.882 |
| 5 | Hono | 94,931 ± 1,151 | 1.21% | 10.60ms | 11.23ms | 11.48ms | 15.23ms | -18.8% | 0.812 | 0.801–0.820 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node class)", "NextRush (Node)", "Hono"]
    y-axis "Requests/sec" 0 --> 128630
    bar [116928, 109485, 104072, 102807, 94931]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 119,901 ± 972 | 117,030 ± 841 | 116,928 ± 360 | 0 |
| NextRush (Node) | 107,569 ± 492 | 107,164 ± 87 | 102,807 ± 319 | 0 |
| NextRush (Node class) | 108,862 ± 658 | 107,233 ± 375 | 104,072 ± 490 | 0 |
| Hono | 99,139 ± 1,090 | 99,174 ± 512 | 94,931 ± 1,151 | 0 |
| Fastify | 113,832 ± 1,539 | 110,517 ± 656 | 109,485 ± 881 | 0 |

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
    y-axis "Requests/sec" 0 --> 131900
    line [119901, 117030, 116928]
    line [107569, 107164, 102807]
    line [108862, 107233, 104072]
    line [99139, 99174, 94931]
    line [113832, 110517, 109485]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 3. Route Parameters — `route-params` · like-for-like

_Router parameter extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 110,483 ± 234 | 0.21% | 9.16ms | 9.63ms | 9.81ms | 12.21ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 101,798 ± 1,325 | 1.3% | 9.99ms | 10.61ms | 10.87ms | 13.88ms | -7.9% | 0.921 | 0.912–0.935 |
| 3 | NextRush (Node) | 95,396 ± 266 | 0.28% | 10.62ms | 11.26ms | 11.59ms | 20.95ms | -13.7% | 0.863 | 0.861–0.866 |
| 4 | NextRush (Node class) | 93,864 ± 201 | 0.21% | 10.78ms | 11.48ms | 11.90ms | 17.90ms | -15.0% | 0.850 | 0.847–0.852 |
| 5 | Hono | 87,722 ± 1,705 | 1.94% | 11.59ms | 12.25ms | 12.58ms | 16.28ms | -20.6% | 0.794 | 0.779–0.810 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "Requests/sec" 0 --> 121540
    bar [110483, 101798, 95396, 93864, 87722]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 112,793 ± 994 | 110,743 ± 526 | 110,483 ± 234 | 0 |
| NextRush (Node) | 100,641 ± 506 | 99,445 ± 613 | 95,396 ± 266 | 0 |
| NextRush (Node class) | 100,572 ± 407 | 98,269 ± 587 | 93,864 ± 201 | 0 |
| Hono | 93,164 ± 146 | 91,826 ± 2,676 | 87,722 ± 1,705 | 0 |
| Fastify | 106,777 ± 130 | 104,535 ± 430 | 101,798 ± 1,325 | 0 |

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
    y-axis "Requests/sec" 0 --> 124080
    line [112793, 110743, 110483]
    line [100641, 99445, 95396]
    line [100572, 98269, 93864]
    line [93164, 91826, 87722]
    line [106777, 104535, 101798]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 4. Query Strings — `query-string` · like-for-like

_Query string parsing performance_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 80,052 ± 141 | 0.18% | 12.65ms | 13.22ms | 13.48ms | 19.13ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 74,275 ± 976 | 1.31% | 13.72ms | 14.48ms | 14.80ms | 19.48ms | -7.2% | 0.928 | 0.916–0.940 |
| =3 ≈ | NextRush (Node) | 70,278 ± 242 | 0.34% | 14.44ms | 15.30ms | 15.74ms | 22.30ms | -12.2% | 0.878 | 0.875–0.881 |
| =3 | NextRush (Node class) | 70,151 ± 401 | 0.57% | 14.47ms | 15.45ms | 15.85ms | 23.54ms | -12.4% | 0.876 | 0.872–0.881 |
| 5 | Hono | 68,169 ± 782 | 1.15% | 14.86ms | 15.84ms | 16.22ms | 21.11ms | -14.8% | 0.852 | 0.842–0.862 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "Requests/sec" 0 --> 88060
    bar [80052, 74275, 70278, 70151, 68169]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 83,241 ± 561 | 81,998 ± 292 | 80,052 ± 141 | 0 |
| NextRush (Node) | 75,588 ± 733 | 75,134 ± 261 | 70,278 ± 242 | 0 |
| NextRush (Node class) | 75,881 ± 405 | 75,712 ± 565 | 70,151 ± 401 | 0 |
| Hono | 72,150 ± 729 | 71,273 ± 709 | 68,169 ± 782 | 0 |
| Fastify | 78,917 ± 745 | 78,830 ± 1,071 | 74,275 ± 976 | 0 |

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
    y-axis "Requests/sec" 0 --> 91570
    line [83241, 81998, 80052]
    line [75588, 75134, 70278]
    line [75881, 75712, 70151]
    line [72150, 71273, 68169]
    line [78917, 78830, 74275]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 5. POST JSON — `post-json` · like-for-like

_Request body parsing + JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 78,012 ± 479 | 0.61% | 12.82ms | 14.22ms | 14.59ms | 17.73ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 65,642 ± 1,345 | 2.05% | 15.53ms | 17.03ms | 17.59ms | 18.98ms | -15.9% | 0.841 | 0.828–0.861 |
| 3 | NextRush (Node) | 63,442 ± 384 | 0.61% | 15.89ms | 17.50ms | 18.08ms | 23.85ms | -18.7% | 0.813 | 0.807–0.820 |
| 4 | NextRush (Node class) | 62,173 ± 191 | 0.31% | 16.24ms | 17.80ms | 18.42ms | 24.79ms | -20.3% | 0.797 | 0.792–0.802 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)"]
    y-axis "Requests/sec" 0 --> 85820
    bar [78012, 65642, 63442, 62173]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 80,300 ± 757 | 80,249 ± 877 | 78,012 ± 479 | 0 |
| NextRush (Node) | 69,460 ± 784 | 68,864 ± 502 | 63,442 ± 384 | 0 |
| NextRush (Node class) | 67,825 ± 766 | 66,940 ± 1,008 | 62,173 ± 191 | 0 |
| Hono | 24,799 ± 70 | 23,225 ± 122 | — | 0 |
| Fastify | 70,965 ± 369 | 69,520 ± 858 | 65,642 ± 1,345 | 0 |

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
    y-axis "Requests/sec" 0 --> 88340
    line [80300, 80249, 78012]
    line [69460, 68864, 63442]
    line [67825, 66940, 62173]
    line [24799, 23225]
    line [70965, 69520, 65642]
```
> **Note:** Hono @ 1024c had no valid measurement and would have rendered as zero.


| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 6. Realistic API — `realistic-api` · like-for-like

_Production-style API endpoint combining 2 middleware layers, 2 route params, 2 query params, auth/request header inspection, and structured JSON serialization_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 86,614 ± 380 | 0.44% | 11.70ms | 12.28ms | 12.47ms | 19.05ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 82,615 ± 886 | 1.07% | 12.32ms | 12.98ms | 13.29ms | 20.04ms | -4.6% | 0.954 | 0.944–0.964 |
| 3 | NextRush (Node) | 75,482 ± 586 | 0.78% | 13.38ms | 14.17ms | 14.78ms | 21.64ms | -12.9% | 0.871 | 0.864–0.879 |
| 4 | NextRush (Node class) | 68,553 ± 487 | 0.71% | 14.89ms | 15.88ms | 16.30ms | 22.62ms | -20.9% | 0.791 | 0.786–0.798 |
| 5 | Hono | 55,131 ± 373 | 0.68% | 18.31ms | 19.41ms | 19.80ms | 25.53ms | -36.3% | 0.637 | 0.632–0.641 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "Requests/sec" 0 --> 95280
    bar [86614, 82615, 75482, 68553, 55131]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 87,725 ± 240 | 88,215 ± 832 | 86,614 ± 380 | 0 |
| NextRush (Node) | 81,599 ± 1,258 | 80,890 ± 796 | 75,482 ± 586 | 0 |
| NextRush (Node class) | 75,597 ± 567 | 74,934 ± 916 | 68,553 ± 487 | 0 |
| Hono | 57,719 ± 676 | 57,133 ± 1,377 | 55,131 ± 373 | 0 |
| Fastify | 86,922 ± 355 | 86,363 ± 710 | 82,615 ± 886 | 0 |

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
    y-axis "Requests/sec" 0 --> 97040
    line [87725, 88215, 86614]
    line [81599, 80890, 75482]
    line [75597, 74934, 68553]
    line [57719, 57133, 55131]
    line [86922, 86363, 82615]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 7. Header Heavy — `header-heavy` · like-for-like

_Request header access with a realistic 12-header request; the handler reads two of them_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 94,772 ± 1,409 | 1.49% | 10.68ms | 11.33ms | 11.81ms | 16.34ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 86,192 ± 784 | 0.91% | 11.86ms | 12.56ms | 12.87ms | 17.04ms | -9.1% | 0.909 | 0.896–0.924 |
| 3 | NextRush (Node) | 84,973 ± 562 | 0.66% | 11.94ms | 12.70ms | 13.08ms | 23.68ms | -10.3% | 0.897 | 0.884–0.910 |
| 4 | NextRush (Node class) | 83,412 ± 970 | 1.16% | 12.20ms | 12.97ms | 13.55ms | 24.19ms | -12.0% | 0.880 | 0.865–0.896 |
| 5 | Hono | 78,416 ± 1,070 | 1.36% | 12.87ms | 13.58ms | 13.91ms | 19.47ms | -17.3% | 0.827 | 0.813–0.842 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Header Heavy — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "Requests/sec" 0 --> 104250
    bar [94772, 86192, 84973, 83412, 78416]
```

<details>
<summary>All concurrency levels — Header Heavy</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 98,219 ± 1,089 | 97,662 ± 446 | 94,772 ± 1,409 | 0 |
| NextRush (Node) | 91,818 ± 330 | 90,878 ± 602 | 84,973 ± 562 | 0 |
| NextRush (Node class) | 89,778 ± 408 | 88,994 ± 423 | 83,412 ± 970 | 0 |
| Hono | 83,457 ± 883 | 81,817 ± 853 | 78,416 ± 1,070 | 0 |
| Fastify | 91,765 ± 648 | 91,142 ± 646 | 86,192 ± 784 | 0 |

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
    y-axis "Requests/sec" 0 --> 108050
    line [98219, 97662, 94772]
    line [91818, 90878, 84973]
    line [89778, 88994, 83412]
    line [83457, 81817, 78416]
    line [91765, 91142, 86192]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 8. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 94,570 ± 458 | 0.48% | 10.74ms | 11.33ms | 11.58ms | 16.00ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | Fastify | 90,331 ± 1,570 | 1.74% | 11.22ms | 11.92ms | 12.25ms | 16.38ms | -4.5% | 0.955 | 0.938–0.971 |
| =2 | NextRush (Node) | 89,413 ± 268 | 0.3% | 11.33ms | 12.04ms | 12.43ms | 22.20ms | -5.5% | 0.945 | 0.941–0.950 |
| 4 | NextRush (Node class) | 80,034 ± 81 | 0.1% | 12.65ms | 13.52ms | 13.98ms | 22.58ms | -15.4% | 0.846 | 0.843–0.850 |
| 5 | Hono | 56,441 ± 340 | 0.6% | 17.95ms | 18.86ms | 19.23ms | 23.10ms | -40.3% | 0.597 | 0.593–0.601 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "Requests/sec" 0 --> 104030
    bar [94570, 90331, 89413, 80034, 56441]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 99,735 ± 342 | 98,381 ± 837 | 94,570 ± 458 | 0 |
| NextRush (Node) | 95,678 ± 255 | 94,579 ± 1,093 | 89,413 ± 268 | 0 |
| NextRush (Node class) | 85,430 ± 291 | 84,945 ± 467 | 80,034 ± 81 | 0 |
| Hono | 60,261 ± 147 | 58,785 ± 1,030 | 56,441 ± 340 | 0 |
| Fastify | 94,745 ± 553 | 93,971 ± 1,132 | 90,331 ± 1,570 | 0 |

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
    y-axis "Requests/sec" 0 --> 109710
    line [99735, 98381, 94570]
    line [95678, 94579, 89413]
    line [85430, 84945, 80034]
    line [60261, 58785, 56441]
    line [94745, 93971, 90331]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 9. Error Handling — `error-handling` · ⚠️ idiomatic

_Uncaught throw routed through each framework's idiomatic error handler (raw-node uses a local catch — it has no pipeline). Returns 500. Mechanisms differ._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 81,150 ± 1,224 | 1.51% | 12.60ms | 13.26ms | 13.55ms | 16.51ms | baseline | 1.000 | 1.000–1.000 |
| =2 ≈ | Fastify | 67,930 ± 705 | 1.04% | 15.02ms | 15.90ms | 16.35ms | 19.04ms | -16.3% | 0.837 | 0.823–0.850 |
| =2 | Hono | 66,752 ± 1,228 | 1.84% | 15.10ms | 15.81ms | 16.14ms | 19.80ms | -17.7% | 0.823 | 0.805–0.840 |
| 4 | NextRush (Node) | 63,811 ± 869 | 1.36% | 16.10ms | 17.02ms | 17.50ms | 23.82ms | -21.4% | 0.786 | 0.772–0.801 |
| 5 | NextRush (Node class) | 62,441 ± 396 | 0.63% | 16.28ms | 17.33ms | 17.87ms | 24.90ms | -23.1% | 0.769 | 0.759–0.780 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Error Handling — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "Hono", "NextRush (Node)", "NextRush (Node class)"]
    y-axis "Requests/sec" 0 --> 89270
    bar [81150, 67930, 66752, 63811, 62441]
```

<details>
<summary>All concurrency levels — Error Handling</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 86,128 ± 422 | 85,584 ± 380 | 81,150 ± 1,224 | 15,179,873 |
| NextRush (Node) | 69,610 ± 199 | 69,365 ± 772 | 63,811 ± 869 | 12,175,036 |
| NextRush (Node class) | 67,008 ± 432 | 66,860 ± 484 | 62,441 ± 396 | 11,786,326 |
| Hono | 70,796 ± 327 | 69,848 ± 111 | 66,752 ± 1,228 | 12,451,567 |
| Fastify | 72,652 ± 389 | 71,892 ± 257 | 67,930 ± 705 | 12,756,503 |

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
    y-axis "Requests/sec" 0 --> 94750
    line [86128, 85584, 81150]
    line [69610, 69365, 63811]
    line [67008, 66860, 62441]
    line [70796, 69848, 66752]
    line [72652, 71892, 67930]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 10. Large JSON — `large-json` · like-for-like

_Large payload serialization (~5KB JSON array)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 50,395 ± 348 | 0.69% | 20.03ms | 21.27ms | 21.66ms | 29.49ms | baseline | 1.000 | 1.000–1.000 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Large JSON — RPS @ 1024 connections"
    x-axis ["Raw Node.js"]
    y-axis "Requests/sec" 0 --> 55440
    bar [50395]
```

<details>
<summary>All concurrency levels — Large JSON</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 53,741 ± 632 | 52,708 ± 147 | 50,395 ± 348 | 0 |
| NextRush (Node) | 52,096 ± 334 | 51,199 ± 366 | — | 0 |
| NextRush (Node class) | 51,278 ± 325 | 50,722 ± 511 | — | 0 |
| Hono | 49,191 ± 439 | 48,978 ± 303 | — | 0 |
| Fastify | 51,095 ± 382 | 50,689 ± 470 | — | 0 |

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
    y-axis "Requests/sec" 0 --> 59120
    line [53741, 52708, 50395]
    line [52096, 51199]
    line [51278, 50722]
    line [49191, 48978]
    line [51095, 50689]
```
> **Note:** The following cells had no valid measurement and would have rendered as zero: NextRush (Node) @ 1024c, NextRush (Node class) @ 1024c, Hono @ 1024c, Fastify @ 1024c.


| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 11. Static File — `static-file` · ⚠️ idiomatic

_Serves a small static file through each framework's own static-file middleware. Header-set divergence across frameworks (accept-ranges, cache-control, etag, last-modified are present in some servers and not others) means this is each framework's own idiomatic mechanism, not verified byte-identical work — like `middleware-stack` and `error-handling`, it is scored separately rather than folded into the headline score._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 53,873 ± 163 | 0.3% | 18.99ms | 20.05ms | 20.57ms | 21.50ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 13,512 ± 67 | 0.5% | 75.56ms | 80.66ms | 83.04ms | 3124.86ms | -74.9% | 0.251 | 0.249–0.252 |
| =3 ≈ | NextRush (Node) | 11,984 ± 62 | 0.52% | 84.38ms | 91.09ms | 93.57ms | 2699.14ms | -77.8% | 0.222 | 0.221–0.224 |
| =3 | NextRush (Node class) | 11,889 ± 154 | 1.3% | 85.56ms | 91.72ms | 93.91ms | 2783.86ms | -77.9% | 0.221 | 0.218–0.224 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Static File — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)"]
    y-axis "Requests/sec" 0 --> 59270
    bar [53873, 13512, 11984, 11889]
```

<details>
<summary>All concurrency levels — Static File</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 59,377 ± 324 | 57,653 ± 283 | 53,873 ± 163 | 0 |
| NextRush (Node) | 13,322 ± 122 | 12,782 ± 256 | 11,984 ± 62 | 0 |
| NextRush (Node class) | 13,190 ± 208 | 12,786 ± 240 | 11,889 ± 154 | 0 |
| Hono | 18,406 ± 65 | 17,184 ± 58 | — | 0 |
| Fastify | 16,265 ± 172 | 15,199 ± 66 | 13,512 ± 67 | 0 |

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
    y-axis "Requests/sec" 0 --> 65320
    line [59377, 57653, 53873]
    line [13322, 12782, 11984]
    line [13190, 12786, 11889]
    line [18406, 17184]
    line [16265, 15199, 13512]
```
> **Note:** Hono @ 1024c had no valid measurement and would have rendered as zero.


| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 12. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 106,596 ± 375 | 0.35% | 9.49ms | 10.06ms | 10.30ms | 12.40ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 99,547 ± 1,840 | 1.85% | 10.06ms | 10.65ms | 10.92ms | 14.45ms | -6.6% | 0.934 | 0.916–0.946 |
| 3 | NextRush (Node) | 93,826 ± 876 | 0.93% | 10.75ms | 11.41ms | 11.78ms | 20.98ms | -12.0% | 0.880 | 0.873–0.887 |
| 4 | NextRush (Node class) | 92,209 ± 1,045 | 1.13% | 10.92ms | 11.56ms | 12.06ms | 21.44ms | -13.5% | 0.865 | 0.854–0.873 |
| 5 | Hono | 74,745 ± 2,225 | 2.98% | 13.35ms | 14.19ms | 14.57ms | 19.69ms | -29.9% | 0.701 | 0.677–0.715 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "Requests/sec" 0 --> 117260
    bar [106596, 99547, 93826, 92209, 74745]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 111,326 ± 389 | 109,268 ± 621 | 106,596 ± 375 | 0 |
| NextRush (Node) | 99,069 ± 816 | 99,069 ± 427 | 93,826 ± 876 | 0 |
| NextRush (Node class) | 97,078 ± 557 | 95,964 ± 425 | 92,209 ± 1,045 | 0 |
| Hono | 76,972 ± 24 | 77,496 ± 681 | 74,745 ± 2,225 | 0 |
| Fastify | 103,961 ± 513 | 101,565 ± 1,408 | 99,547 ± 1,840 | 0 |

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
    y-axis "Requests/sec" 0 --> 122460
    line [111326, 109268, 106596]
    line [99069, 99069, 93826]
    line [97078, 95964, 92209]
    line [76972, 77496, 74745]
    line [103961, 101565, 99547]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

### 13. Unicode & Emoji Route — `unicode-emoji` · like-for-like

_Percent-encoded UTF-8 emoji and Bengali route matching + param decoding_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 94,724 ± 425 | 0.45% | 10.69ms | 11.30ms | 11.63ms | 19.87ms | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 85,410 ± 859 | 1.01% | 11.94ms | 12.65ms | 12.95ms | 17.43ms | -9.8% | 0.902 | 0.894–0.912 |
| 3 | NextRush (Node) | 80,470 ± 545 | 0.68% | 12.55ms | 13.37ms | 13.84ms | 24.67ms | -15.0% | 0.850 | 0.843–0.856 |
| 4 | NextRush (Node class) | 77,325 ± 841 | 1.09% | 13.06ms | 13.87ms | 14.39ms | 25.92ms | -18.4% | 0.816 | 0.806–0.824 |
| 5 | Hono | 67,093 ± 838 | 1.25% | 15.08ms | 15.87ms | 16.19ms | 20.75ms | -29.2% | 0.708 | 0.699–0.716 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Unicode & Emoji Route — RPS @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "Requests/sec" 0 --> 104200
    bar [94724, 85410, 80470, 77325, 67093]
```

<details>
<summary>All concurrency levels — Unicode & Emoji Route</summary>

| Framework | 256c — RPS | 512c — RPS | 1024c — RPS | Non-2xx |
|---|---|---|---|---|
| Raw Node.js | 98,940 ± 577 | 97,568 ± 952 | 94,724 ± 425 | 0 |
| NextRush (Node) | 85,521 ± 380 | 85,340 ± 211 | 80,470 ± 545 | 0 |
| NextRush (Node class) | 84,551 ± 738 | 83,292 ± 326 | 77,325 ± 841 | 0 |
| Hono | 71,566 ± 277 | 70,764 ± 531 | 67,093 ± 838 | 0 |
| Fastify | 91,618 ± 706 | 88,993 ± 335 | 85,410 ± 859 | 0 |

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
    y-axis "Requests/sec" 0 --> 108840
    line [98940, 97568, 94724]
    line [85521, 85340, 80470]
    line [84551, 83292, 77325]
    line [71566, 70764, 67093]
    line [91618, 88993, 85410]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush (Node) |
| #009E73 | NextRush (Node class) |
| #D55E00 | Hono |
| #CC79A7 | Fastify |

</details>

## Latency @ 1024 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Header Heavy | Middleware Stack | Error Handling | Large JSON | Static File | High Params (8) | Unicode & Emoji Route |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Raw Node.js | 9.12ms | 9.28ms | 9.81ms | 13.48ms | 14.59ms | 12.47ms | 11.81ms | 11.58ms | 13.55ms | 21.66ms | 20.57ms | 10.30ms | 11.63ms |
| NextRush (Node) | 10.52ms | 10.86ms | 11.59ms | 15.74ms | 18.08ms | 14.78ms | 13.08ms | 12.43ms | 17.50ms | — | 93.57ms | 11.78ms | 13.84ms |
| NextRush (Node class) | 10.56ms | 10.68ms | 11.90ms | 15.85ms | 18.42ms | 16.30ms | 13.55ms | 13.98ms | 17.87ms | — | 93.91ms | 12.06ms | 14.39ms |
| Hono | 11.73ms | 11.48ms | 12.58ms | 16.22ms | — | 19.80ms | 13.91ms | 19.23ms | 16.14ms | — | — | 14.57ms | 16.19ms |
| Fastify | 9.78ms | 10.07ms | 10.87ms | 14.80ms | 17.59ms | 13.29ms | 12.87ms | 12.25ms | 16.35ms | — | 83.04ms | 10.92ms | 12.95ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 1024 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush (Node)", "NextRush (Node class)", "Hono"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 20
    bar [9.12, 9.78, 10.52, 10.56, 11.73]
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
    Raw Node.js: [0.9, 0.9]
    Fastify: [0.65, 0.7]
    NextRush (Node class): [0.46, 0.46]
    NextRush (Node): [0.45, 0.47]
    Hono: [0.1, 0.1]
```

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Node.js | 175.2 MB | 164.4 MB | 100.1% | 175.8% | 99.9% | — | — |
| NextRush (Node) | 191.4 MB | 172.7 MB | 111.4% | 221.8% | 99.9% | — | — |
| NextRush (Node class) | 191.7 MB | 173.4 MB | 110.6% | 220% | 99.9% | — | — |
| Hono | 393.4 MB | 202.8 MB | 103.8% | 190% | 99.9% | — | — |
| Fastify | 256.0 MB | 175.8 MB | 102.3% | 227.4% | 99.9% | — | — |

### Raw Node.js

| Metric | Value |
|---|---|
| RSS peak | 175.2 MB |
| RSS avg | 164.4 MB |
| RSS min / max | 85.8 MB / 175.2 MB |
| CPU avg / peak | 100.1% / 175.8% |
| Samples | 5114 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Node)

| Metric | Value |
|---|---|
| RSS peak | 191.4 MB |
| RSS avg | 172.7 MB |
| RSS min / max | 95.7 MB / 191.4 MB |
| CPU avg / peak | 111.4% / 221.8% |
| Samples | 5092 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush (Node class)

| Metric | Value |
|---|---|
| RSS peak | 191.7 MB |
| RSS avg | 173.4 MB |
| RSS min / max | 95.6 MB / 191.7 MB |
| CPU avg / peak | 110.6% / 220% |
| Samples | 5091 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Hono

| Metric | Value |
|---|---|
| RSS peak | 393.4 MB |
| RSS avg | 202.8 MB |
| RSS min / max | 93.1 MB / 393.4 MB |
| CPU avg / peak | 103.8% / 190% |
| Samples | 5070 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Fastify

| Metric | Value |
|---|---|
| RSS peak | 256.0 MB |
| RSS avg | 175.8 MB |
| RSS min / max | 103.0 MB / 256.0 MB |
| CPU avg / peak | 102.3% / 227.4% |
| Samples | 5099 |
| Sample coverage | 99.9% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Node.js | 119,037 | 100.1% | 1189 | 175.2 MB | 679 |
| NextRush (Node) | 105,761 | 111.4% | 949 | 191.4 MB | 553 |
| NextRush (Node class) | 105,855 | 110.6% | 957 | 191.7 MB | 552 |
| Hono | 95,282 | 103.8% | 918 | 393.4 MB | 242 |
| Fastify | 111,707 | 102.3% | 1092 | 256.0 MB | 436 |

RPS is Hello World's figure at 1024 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Node.js — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 119,535 ± 967 | 0.81% | 2.03ms | 2.43ms | 4.10ms | 4.49ms | 3 | 0 |
| Hello World | 512 | 120,334 ± 695 | 0.58% | 4.16ms | 4.49ms | 8.22ms | 8.68ms | 3 | 0 |
| Hello World | 1024 | 119,037 ± 790 | 0.66% | 8.51ms | 8.98ms | 9.12ms | 11.31ms | 3 | 0 |
| JSON Serialization | 256 | 119,901 ± 972 | 0.81% | 2.02ms | 2.48ms | 4.10ms | 4.49ms | 3 | 0 |
| JSON Serialization | 512 | 117,030 ± 841 | 0.72% | 4.28ms | 4.65ms | 8.45ms | 8.96ms | 3 | 0 |
| JSON Serialization | 1024 | 116,928 ± 360 | 0.31% | 8.66ms | 9.13ms | 9.28ms | 12.12ms | 3 | 0 |
| Route Parameters | 256 | 112,793 ± 994 | 0.88% | 2.16ms | 2.57ms | 4.37ms | 4.74ms | 3 | 0 |
| Route Parameters | 512 | 110,743 ± 526 | 0.47% | 4.53ms | 4.89ms | 8.95ms | 9.46ms | 3 | 0 |
| Route Parameters | 1024 | 110,483 ± 234 | 0.21% | 9.16ms | 9.63ms | 9.81ms | 12.21ms | 3 | 0 |
| Query Strings | 256 | 83,241 ± 561 | 0.67% | 2.95ms | 3.33ms | 5.95ms | 6.36ms | 3 | 0 |
| Query Strings | 512 | 81,998 ± 292 | 0.36% | 6.10ms | 6.50ms | 12.07ms | 12.67ms | 3 | 0 |
| Query Strings | 1024 | 80,052 ± 141 | 0.18% | 12.65ms | 13.22ms | 13.48ms | 19.13ms | 3 | 0 |
| POST JSON | 256 | 80,300 ± 757 | 0.94% | 3.04ms | 4.12ms | 6.12ms | 7.21ms | 3 | 0 |
| POST JSON | 512 | 80,249 ± 877 | 1.09% | 6.18ms | 7.23ms | 8.31ms | 13.30ms | 3 | 0 |
| POST JSON | 1024 | 78,012 ± 479 | 0.61% | 12.82ms | 14.22ms | 14.59ms | 17.73ms | 3 | 0 |
| Realistic API | 256 | 87,725 ± 240 | 0.27% | 2.78ms | 3.22ms | 5.61ms | 6.06ms | 3 | 0 |
| Realistic API | 512 | 88,215 ± 832 | 0.94% | 5.69ms | 6.09ms | 11.26ms | 11.85ms | 3 | 0 |
| Realistic API | 1024 | 86,614 ± 380 | 0.44% | 11.70ms | 12.28ms | 12.47ms | 19.05ms | 3 | 0 |
| Header Heavy | 256 | 98,219 ± 1,089 | 1.11% | 2.48ms | 2.93ms | 5.00ms | 5.46ms | 3 | 0 |
| Header Heavy | 512 | 97,662 ± 446 | 0.46% | 5.12ms | 5.55ms | 10.14ms | 10.73ms | 3 | 0 |
| Header Heavy | 1024 | 94,772 ± 1,409 | 1.49% | 10.68ms | 11.33ms | 11.81ms | 16.34ms | 3 | 0 |
| Middleware Stack | 256 | 99,735 ± 342 | 0.34% | 2.45ms | 2.93ms | 4.94ms | 5.44ms | 3 | 0 |
| Middleware Stack | 512 | 98,381 ± 837 | 0.85% | 5.09ms | 5.55ms | 10.01ms | 10.65ms | 3 | 0 |
| Middleware Stack | 1024 | 94,570 ± 458 | 0.48% | 10.74ms | 11.33ms | 11.58ms | 16.00ms | 3 | 0 |
| Error Handling | 256 | 86,128 ± 422 | 0.49% | 2.83ms | 3.31ms | 5.72ms | 6.20ms | 3 | 5,169,285 |
| Error Handling | 512 | 85,584 ± 380 | 0.44% | 5.85ms | 6.28ms | 11.56ms | 12.14ms | 3 | 5,137,531 |
| Error Handling | 1024 | 81,150 ± 1,224 | 1.51% | 12.60ms | 13.26ms | 13.55ms | 16.51ms | 3 | 4,873,057 |
| Large JSON | 256 | 53,741 ± 632 | 1.18% | 4.63ms | 5.01ms | 9.24ms | 9.72ms | 3 | 0 |
| Large JSON | 512 | 52,708 ± 147 | 0.28% | 9.63ms | 10.07ms | 10.28ms | 19.66ms | 3 | 0 |
| Large JSON | 1024 | 50,395 ± 348 | 0.69% | 20.03ms | 21.27ms | 21.66ms | 29.49ms | 3 | 0 |
| Static File | 256 | 59,377 ± 324 | 0.55% | 4.31ms | 4.67ms | 4.90ms | 5.11ms | 3 | 0 |
| Static File | 512 | 57,653 ± 283 | 0.49% | 8.85ms | 9.38ms | 9.61ms | 10.40ms | 3 | 0 |
| Static File | 1024 | 53,873 ± 163 | 0.3% | 18.99ms | 20.05ms | 20.57ms | 21.50ms | 3 | 0 |
| High Params (8) | 256 | 111,326 ± 389 | 0.35% | 2.18ms | 2.66ms | 4.42ms | 4.86ms | 3 | 0 |
| High Params (8) | 512 | 109,268 ± 621 | 0.57% | 4.56ms | 5.00ms | 9.03ms | 9.65ms | 3 | 0 |
| High Params (8) | 1024 | 106,596 ± 375 | 0.35% | 9.49ms | 10.06ms | 10.30ms | 12.40ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 98,940 ± 577 | 0.58% | 2.46ms | 2.93ms | 4.98ms | 5.43ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 97,568 ± 952 | 0.98% | 5.15ms | 5.58ms | 10.11ms | 10.77ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 94,724 ± 425 | 0.45% | 10.69ms | 11.30ms | 11.63ms | 19.87ms | 3 | 0 |

</details>

<details>
<summary>NextRush (Node) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 110,911 ± 961 | 0.87% | 2.19ms | 2.72ms | 4.44ms | 4.90ms | 3 | 0 |
| Hello World | 512 | 110,531 ± 1,226 | 1.11% | 4.52ms | 4.95ms | 8.94ms | 9.51ms | 3 | 0 |
| Hello World | 1024 | 105,761 ± 706 | 0.67% | 9.52ms | 10.13ms | 10.52ms | 18.91ms | 3 | 0 |
| JSON Serialization | 256 | 107,569 ± 492 | 0.46% | 2.26ms | 2.81ms | 4.58ms | 5.03ms | 3 | 0 |
| JSON Serialization | 512 | 107,164 ± 87 | 0.08% | 4.66ms | 5.11ms | 9.21ms | 9.81ms | 3 | 0 |
| JSON Serialization | 1024 | 102,807 ± 319 | 0.31% | 9.79ms | 10.46ms | 10.86ms | 19.41ms | 3 | 0 |
| Route Parameters | 256 | 100,641 ± 506 | 0.5% | 2.42ms | 2.94ms | 4.90ms | 5.37ms | 3 | 0 |
| Route Parameters | 512 | 99,445 ± 613 | 0.62% | 5.03ms | 5.48ms | 9.94ms | 10.56ms | 3 | 0 |
| Route Parameters | 1024 | 95,396 ± 266 | 0.28% | 10.62ms | 11.26ms | 11.59ms | 20.95ms | 3 | 0 |
| Query Strings | 256 | 75,588 ± 733 | 0.97% | 3.26ms | 3.69ms | 6.57ms | 7.06ms | 3 | 0 |
| Query Strings | 512 | 75,134 ± 261 | 0.35% | 6.67ms | 7.14ms | 10.51ms | 13.83ms | 3 | 0 |
| Query Strings | 1024 | 70,278 ± 242 | 0.34% | 14.44ms | 15.30ms | 15.74ms | 22.30ms | 3 | 0 |
| POST JSON | 256 | 69,460 ± 784 | 1.13% | 3.52ms | 4.53ms | 7.07ms | 8.10ms | 3 | 0 |
| POST JSON | 512 | 68,864 ± 502 | 0.73% | 7.26ms | 8.42ms | 9.33ms | 15.45ms | 3 | 0 |
| POST JSON | 1024 | 63,442 ± 384 | 0.61% | 15.89ms | 17.50ms | 18.08ms | 23.85ms | 3 | 0 |
| Realistic API | 256 | 81,599 ± 1,258 | 1.54% | 3.01ms | 3.45ms | 6.08ms | 6.54ms | 3 | 0 |
| Realistic API | 512 | 80,890 ± 796 | 0.98% | 6.16ms | 6.65ms | 12.20ms | 12.89ms | 3 | 0 |
| Realistic API | 1024 | 75,482 ± 586 | 0.78% | 13.38ms | 14.17ms | 14.78ms | 21.64ms | 3 | 0 |
| Header Heavy | 256 | 91,818 ± 330 | 0.36% | 2.65ms | 3.16ms | 5.36ms | 5.86ms | 3 | 0 |
| Header Heavy | 512 | 90,878 ± 602 | 0.66% | 5.48ms | 5.94ms | 10.87ms | 11.49ms | 3 | 0 |
| Header Heavy | 1024 | 84,973 ± 562 | 0.66% | 11.94ms | 12.70ms | 13.08ms | 23.68ms | 3 | 0 |
| Middleware Stack | 256 | 95,678 ± 255 | 0.27% | 2.54ms | 3.06ms | 5.14ms | 5.64ms | 3 | 0 |
| Middleware Stack | 512 | 94,579 ± 1,093 | 1.16% | 5.31ms | 5.79ms | 10.49ms | 11.17ms | 3 | 0 |
| Middleware Stack | 1024 | 89,413 ± 268 | 0.3% | 11.33ms | 12.04ms | 12.43ms | 22.20ms | 3 | 0 |
| Error Handling | 256 | 69,610 ± 199 | 0.29% | 3.55ms | 3.98ms | 7.12ms | 7.62ms | 3 | 4,178,227 |
| Error Handling | 512 | 69,365 ± 772 | 1.11% | 7.22ms | 7.72ms | 9.67ms | 14.99ms | 3 | 4,164,234 |
| Error Handling | 1024 | 63,811 ± 869 | 1.36% | 16.10ms | 17.02ms | 17.50ms | 23.82ms | 3 | 3,832,575 |
| Large JSON | 256 | 52,096 ± 334 | 0.64% | 4.77ms | 5.16ms | 9.50ms | 10.03ms | 3 | 0 |
| Large JSON | 512 | 51,199 ± 366 | 0.71% | 9.86ms | 10.37ms | 10.91ms | 20.30ms | 3 | 0 |
| Static File | 256 | 13,322 ± 122 | 0.92% | 19.05ms | 22.08ms | 23.21ms | 25.19ms | 3 | 0 |
| Static File | 512 | 12,782 ± 256 | 2% | 39.53ms | 43.88ms | 45.30ms | 297.90ms | 3 | 0 |
| Static File | 1024 | 11,984 ± 62 | 0.52% | 84.38ms | 91.09ms | 93.57ms | 2699.14ms | 3 | 0 |
| High Params (8) | 256 | 99,069 ± 816 | 0.82% | 2.46ms | 2.95ms | 4.99ms | 5.49ms | 3 | 0 |
| High Params (8) | 512 | 99,069 ± 427 | 0.43% | 5.04ms | 5.50ms | 9.93ms | 10.59ms | 3 | 0 |
| High Params (8) | 1024 | 93,826 ± 876 | 0.93% | 10.75ms | 11.41ms | 11.78ms | 20.98ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 85,521 ± 380 | 0.44% | 2.86ms | 3.33ms | 5.79ms | 6.24ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 85,340 ± 211 | 0.25% | 5.86ms | 6.32ms | 11.55ms | 12.23ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 80,470 ± 545 | 0.68% | 12.55ms | 13.37ms | 13.84ms | 24.67ms | 3 | 0 |

</details>

<details>
<summary>NextRush (Node class) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 112,044 ± 313 | 0.28% | 2.17ms | 2.67ms | 4.40ms | 4.84ms | 3 | 0 |
| Hello World | 512 | 110,605 ± 720 | 0.65% | 4.53ms | 4.98ms | 8.90ms | 9.50ms | 3 | 0 |
| Hello World | 1024 | 105,855 ± 1,172 | 1.11% | 9.60ms | 10.22ms | 10.56ms | 18.66ms | 3 | 0 |
| JSON Serialization | 256 | 108,862 ± 658 | 0.6% | 2.23ms | 2.75ms | 4.51ms | 4.96ms | 3 | 0 |
| JSON Serialization | 512 | 107,233 ± 375 | 0.35% | 4.66ms | 5.12ms | 9.16ms | 9.82ms | 3 | 0 |
| JSON Serialization | 1024 | 104,072 ± 490 | 0.47% | 9.69ms | 10.32ms | 10.68ms | 19.28ms | 3 | 0 |
| Route Parameters | 256 | 100,572 ± 407 | 0.4% | 2.42ms | 2.92ms | 4.91ms | 5.38ms | 3 | 0 |
| Route Parameters | 512 | 98,269 ± 587 | 0.6% | 5.09ms | 5.52ms | 10.03ms | 10.64ms | 3 | 0 |
| Route Parameters | 1024 | 93,864 ± 201 | 0.21% | 10.78ms | 11.48ms | 11.90ms | 17.90ms | 3 | 0 |
| Query Strings | 256 | 75,881 ± 405 | 0.53% | 3.24ms | 3.67ms | 6.52ms | 7.02ms | 3 | 0 |
| Query Strings | 512 | 75,712 ± 565 | 0.75% | 6.63ms | 7.12ms | 12.84ms | 13.78ms | 3 | 0 |
| Query Strings | 1024 | 70,151 ± 401 | 0.57% | 14.47ms | 15.45ms | 15.85ms | 23.54ms | 3 | 0 |
| POST JSON | 256 | 67,825 ± 766 | 1.13% | 3.63ms | 4.64ms | 7.29ms | 8.32ms | 3 | 0 |
| POST JSON | 512 | 66,940 ± 1,008 | 1.51% | 7.42ms | 8.57ms | 9.03ms | 15.57ms | 3 | 0 |
| POST JSON | 1024 | 62,173 ± 191 | 0.31% | 16.24ms | 17.80ms | 18.42ms | 24.79ms | 3 | 0 |
| Realistic API | 256 | 75,597 ± 567 | 0.75% | 3.24ms | 3.71ms | 6.54ms | 7.04ms | 3 | 0 |
| Realistic API | 512 | 74,934 ± 916 | 1.22% | 6.66ms | 7.16ms | 13.13ms | 13.90ms | 3 | 0 |
| Realistic API | 1024 | 68,553 ± 487 | 0.71% | 14.89ms | 15.88ms | 16.30ms | 22.62ms | 3 | 0 |
| Header Heavy | 256 | 89,778 ± 408 | 0.45% | 2.71ms | 3.22ms | 5.49ms | 5.99ms | 3 | 0 |
| Header Heavy | 512 | 88,994 ± 423 | 0.48% | 5.61ms | 6.10ms | 11.07ms | 11.76ms | 3 | 0 |
| Header Heavy | 1024 | 83,412 ± 970 | 1.16% | 12.20ms | 12.97ms | 13.55ms | 24.19ms | 3 | 0 |
| Middleware Stack | 256 | 85,430 ± 291 | 0.34% | 2.85ms | 3.35ms | 5.78ms | 6.29ms | 3 | 0 |
| Middleware Stack | 512 | 84,945 ± 467 | 0.55% | 5.86ms | 6.36ms | 11.45ms | 12.32ms | 3 | 0 |
| Middleware Stack | 1024 | 80,034 ± 81 | 0.1% | 12.65ms | 13.52ms | 13.98ms | 22.58ms | 3 | 0 |
| Error Handling | 256 | 67,008 ± 432 | 0.65% | 3.69ms | 4.13ms | 7.43ms | 7.91ms | 3 | 4,022,078 |
| Error Handling | 512 | 66,860 ± 484 | 0.72% | 7.50ms | 8.01ms | 10.06ms | 15.50ms | 3 | 4,013,941 |
| Error Handling | 1024 | 62,441 ± 396 | 0.63% | 16.28ms | 17.33ms | 17.87ms | 24.90ms | 3 | 3,750,307 |
| Large JSON | 256 | 51,278 ± 325 | 0.63% | 4.83ms | 5.24ms | 9.66ms | 10.18ms | 3 | 0 |
| Large JSON | 512 | 50,722 ± 511 | 1.01% | 9.95ms | 10.49ms | 10.94ms | 20.42ms | 3 | 0 |
| Static File | 256 | 13,190 ± 208 | 1.57% | 19.32ms | 22.36ms | 23.44ms | 24.88ms | 3 | 0 |
| Static File | 512 | 12,786 ± 240 | 1.88% | 39.42ms | 43.91ms | 44.98ms | 283.63ms | 3 | 0 |
| Static File | 1024 | 11,889 ± 154 | 1.3% | 85.56ms | 91.72ms | 93.91ms | 2783.86ms | 3 | 0 |
| High Params (8) | 256 | 97,078 ± 557 | 0.57% | 2.51ms | 2.99ms | 5.08ms | 5.55ms | 3 | 0 |
| High Params (8) | 512 | 95,964 ± 425 | 0.44% | 5.21ms | 5.69ms | 10.30ms | 10.93ms | 3 | 0 |
| High Params (8) | 1024 | 92,209 ± 1,045 | 1.13% | 10.92ms | 11.56ms | 12.06ms | 21.44ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 84,551 ± 738 | 0.87% | 2.89ms | 3.35ms | 5.84ms | 6.29ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 83,292 ± 326 | 0.39% | 6.01ms | 6.46ms | 11.83ms | 12.55ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 77,325 ± 841 | 1.09% | 13.06ms | 13.87ms | 14.39ms | 25.92ms | 3 | 0 |

</details>

<details>
<summary>Hono — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 102,693 ± 1,494 | 1.45% | 2.35ms | 2.80ms | 4.76ms | 5.21ms | 3 | 0 |
| Hello World | 512 | 102,522 ± 582 | 0.57% | 4.87ms | 5.29ms | 9.61ms | 10.24ms | 3 | 0 |
| Hello World | 1024 | 95,282 ± 640 | 0.67% | 10.63ms | 11.32ms | 11.73ms | 13.91ms | 3 | 0 |
| JSON Serialization | 256 | 99,139 ± 1,090 | 1.1% | 2.44ms | 2.92ms | 4.93ms | 5.42ms | 3 | 0 |
| JSON Serialization | 512 | 99,174 ± 512 | 0.52% | 5.04ms | 5.50ms | 9.95ms | 10.60ms | 3 | 0 |
| JSON Serialization | 1024 | 94,931 ± 1,151 | 1.21% | 10.60ms | 11.23ms | 11.48ms | 15.23ms | 3 | 0 |
| Route Parameters | 256 | 93,164 ± 146 | 0.16% | 2.62ms | 3.08ms | 5.29ms | 5.77ms | 3 | 0 |
| Route Parameters | 512 | 91,826 ± 2,676 | 2.91% | 5.39ms | 5.85ms | 10.64ms | 11.37ms | 3 | 0 |
| Route Parameters | 1024 | 87,722 ± 1,705 | 1.94% | 11.59ms | 12.25ms | 12.58ms | 16.28ms | 3 | 0 |
| Query Strings | 256 | 72,150 ± 729 | 1.01% | 3.39ms | 3.81ms | 6.81ms | 7.30ms | 3 | 0 |
| Query Strings | 512 | 71,273 ± 709 | 1% | 7.07ms | 7.53ms | 8.97ms | 14.62ms | 3 | 0 |
| Query Strings | 1024 | 68,169 ± 782 | 1.15% | 14.86ms | 15.84ms | 16.22ms | 21.11ms | 3 | 0 |
| POST JSON | 256 | 24,799 ± 70 | 0.28% | 8.84ms | 13.26ms | 25.21ms | 28.75ms | 3 | 0 |
| POST JSON | 512 | 23,225 ± 122 | 0.53% | 21.12ms | 26.97ms | 46.87ms | 55.29ms | 3 | 0 |
| Realistic API | 256 | 57,719 ± 676 | 1.17% | 4.30ms | 4.88ms | 8.54ms | 9.24ms | 3 | 0 |
| Realistic API | 512 | 57,133 ± 1,377 | 2.41% | 8.90ms | 9.61ms | 9.81ms | 18.46ms | 3 | 0 |
| Realistic API | 1024 | 55,131 ± 373 | 0.68% | 18.31ms | 19.41ms | 19.80ms | 25.53ms | 3 | 0 |
| Header Heavy | 256 | 83,457 ± 883 | 1.06% | 2.91ms | 3.39ms | 5.89ms | 6.38ms | 3 | 0 |
| Header Heavy | 512 | 81,817 ± 853 | 1.04% | 6.14ms | 6.60ms | 12.10ms | 12.78ms | 3 | 0 |
| Header Heavy | 1024 | 78,416 ± 1,070 | 1.36% | 12.87ms | 13.58ms | 13.91ms | 19.47ms | 3 | 0 |
| Middleware Stack | 256 | 60,261 ± 147 | 0.24% | 4.11ms | 4.52ms | 8.20ms | 8.75ms | 3 | 0 |
| Middleware Stack | 512 | 58,785 ± 1,030 | 1.75% | 8.68ms | 9.16ms | 9.36ms | 17.82ms | 3 | 0 |
| Middleware Stack | 1024 | 56,441 ± 340 | 0.6% | 17.95ms | 18.86ms | 19.23ms | 23.10ms | 3 | 0 |
| Error Handling | 256 | 70,796 ± 327 | 0.46% | 3.47ms | 3.91ms | 6.98ms | 7.47ms | 3 | 4,249,343 |
| Error Handling | 512 | 69,848 ± 111 | 0.16% | 7.20ms | 7.68ms | 8.02ms | 14.87ms | 3 | 4,193,245 |
| Error Handling | 1024 | 66,752 ± 1,228 | 1.84% | 15.10ms | 15.81ms | 16.14ms | 19.80ms | 3 | 4,008,979 |
| Large JSON | 256 | 49,191 ± 439 | 0.89% | 5.07ms | 5.48ms | 10.12ms | 10.65ms | 3 | 0 |
| Large JSON | 512 | 48,978 ± 303 | 0.62% | 10.34ms | 10.83ms | 11.02ms | 21.20ms | 3 | 0 |
| Static File | 256 | 18,406 ± 65 | 0.35% | 13.20ms | 17.74ms | 20.57ms | 22.17ms | 3 | 0 |
| Static File | 512 | 17,184 ± 58 | 0.34% | 29.13ms | 35.17ms | 38.53ms | 251.38ms | 3 | 0 |
| High Params (8) | 256 | 76,972 ± 24 | 0.03% | 3.17ms | 3.75ms | 6.38ms | 7.03ms | 3 | 0 |
| High Params (8) | 512 | 77,496 ± 681 | 0.88% | 6.45ms | 7.07ms | 12.64ms | 13.66ms | 3 | 0 |
| High Params (8) | 1024 | 74,745 ± 2,225 | 2.98% | 13.35ms | 14.19ms | 14.57ms | 19.69ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 71,566 ± 277 | 0.39% | 3.44ms | 3.87ms | 6.90ms | 7.40ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 70,764 ± 531 | 0.75% | 7.09ms | 7.59ms | 7.94ms | 14.69ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 67,093 ± 838 | 1.25% | 15.08ms | 15.87ms | 16.19ms | 20.75ms | 3 | 0 |

</details>

<details>
<summary>Fastify — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 256 | 116,452 ± 1,047 | 0.9% | 2.09ms | 2.52ms | 4.24ms | 4.67ms | 3 | 0 |
| Hello World | 512 | 113,926 ± 696 | 0.61% | 4.39ms | 4.80ms | 8.61ms | 9.27ms | 3 | 0 |
| Hello World | 1024 | 111,707 ± 1,491 | 1.33% | 8.99ms | 9.53ms | 9.78ms | 12.87ms | 3 | 0 |
| JSON Serialization | 256 | 113,832 ± 1,539 | 1.35% | 2.14ms | 2.63ms | 4.35ms | 4.81ms | 3 | 0 |
| JSON Serialization | 512 | 110,517 ± 656 | 0.59% | 4.52ms | 4.95ms | 8.92ms | 9.52ms | 3 | 0 |
| JSON Serialization | 1024 | 109,485 ± 881 | 0.8% | 9.26ms | 9.84ms | 10.07ms | 12.42ms | 3 | 0 |
| Route Parameters | 256 | 106,777 ± 130 | 0.12% | 2.28ms | 2.76ms | 4.61ms | 5.06ms | 3 | 0 |
| Route Parameters | 512 | 104,535 ± 430 | 0.41% | 4.78ms | 5.23ms | 9.45ms | 10.06ms | 3 | 0 |
| Route Parameters | 1024 | 101,798 ± 1,325 | 1.3% | 9.99ms | 10.61ms | 10.87ms | 13.88ms | 3 | 0 |
| Query Strings | 256 | 78,917 ± 745 | 0.94% | 3.12ms | 3.56ms | 6.30ms | 6.77ms | 3 | 0 |
| Query Strings | 512 | 78,830 ± 1,071 | 1.36% | 6.38ms | 6.81ms | 12.30ms | 13.23ms | 3 | 0 |
| Query Strings | 1024 | 74,275 ± 976 | 1.31% | 13.72ms | 14.48ms | 14.80ms | 19.48ms | 3 | 0 |
| POST JSON | 256 | 70,965 ± 369 | 0.52% | 3.44ms | 4.40ms | 6.90ms | 7.92ms | 3 | 0 |
| POST JSON | 512 | 69,520 ± 858 | 1.23% | 7.16ms | 8.11ms | 8.66ms | 15.11ms | 3 | 0 |
| POST JSON | 1024 | 65,642 ± 1,345 | 2.05% | 15.53ms | 17.03ms | 17.59ms | 18.98ms | 3 | 0 |
| Realistic API | 256 | 86,922 ± 355 | 0.41% | 2.80ms | 3.30ms | 5.66ms | 6.18ms | 3 | 0 |
| Realistic API | 512 | 86,363 ± 710 | 0.82% | 5.79ms | 6.23ms | 11.46ms | 12.08ms | 3 | 0 |
| Realistic API | 1024 | 82,615 ± 886 | 1.07% | 12.32ms | 12.98ms | 13.29ms | 20.04ms | 3 | 0 |
| Header Heavy | 256 | 91,765 ± 648 | 0.71% | 2.65ms | 3.13ms | 5.36ms | 5.84ms | 3 | 0 |
| Header Heavy | 512 | 91,142 ± 646 | 0.71% | 5.50ms | 5.95ms | 10.91ms | 11.52ms | 3 | 0 |
| Header Heavy | 1024 | 86,192 ± 784 | 0.91% | 11.86ms | 12.56ms | 12.87ms | 17.04ms | 3 | 0 |
| Middleware Stack | 256 | 94,745 ± 553 | 0.58% | 2.57ms | 3.06ms | 5.19ms | 5.67ms | 3 | 0 |
| Middleware Stack | 512 | 93,971 ± 1,132 | 1.2% | 5.31ms | 5.76ms | 10.49ms | 11.13ms | 3 | 0 |
| Middleware Stack | 1024 | 90,331 ± 1,570 | 1.74% | 11.22ms | 11.92ms | 12.25ms | 16.38ms | 3 | 0 |
| Error Handling | 256 | 72,652 ± 389 | 0.54% | 3.38ms | 3.84ms | 6.82ms | 7.30ms | 3 | 4,360,753 |
| Error Handling | 512 | 71,892 ± 257 | 0.36% | 7.00ms | 7.44ms | 7.89ms | 14.42ms | 3 | 4,315,834 |
| Error Handling | 1024 | 67,930 ± 705 | 1.04% | 15.02ms | 15.90ms | 16.35ms | 19.04ms | 3 | 4,079,916 |
| Large JSON | 256 | 51,095 ± 382 | 0.75% | 4.85ms | 5.27ms | 9.68ms | 10.22ms | 3 | 0 |
| Large JSON | 512 | 50,689 ± 470 | 0.93% | 10.02ms | 10.49ms | 10.72ms | 20.40ms | 3 | 0 |
| Static File | 256 | 16,265 ± 172 | 1.06% | 15.55ms | 17.21ms | 17.81ms | 18.89ms | 3 | 0 |
| Static File | 512 | 15,199 ± 66 | 0.44% | 33.65ms | 36.21ms | 37.49ms | 202.30ms | 3 | 0 |
| Static File | 1024 | 13,512 ± 67 | 0.5% | 75.56ms | 80.66ms | 83.04ms | 3124.86ms | 3 | 0 |
| High Params (8) | 256 | 103,961 ± 513 | 0.49% | 2.34ms | 2.87ms | 4.75ms | 5.24ms | 3 | 0 |
| High Params (8) | 512 | 101,565 ± 1,408 | 1.39% | 4.87ms | 5.42ms | 9.61ms | 10.47ms | 3 | 0 |
| High Params (8) | 1024 | 99,547 ± 1,840 | 1.85% | 10.06ms | 10.65ms | 10.92ms | 14.45ms | 3 | 0 |
| Unicode & Emoji Route | 256 | 91,618 ± 706 | 0.77% | 2.67ms | 3.12ms | 5.40ms | 5.86ms | 3 | 0 |
| Unicode & Emoji Route | 512 | 88,993 ± 335 | 0.38% | 5.61ms | 6.09ms | 11.05ms | 11.80ms | 3 | 0 |
| Unicode & Emoji Route | 1024 | 85,410 ± 859 | 1.01% | 11.94ms | 12.65ms | 12.95ms | 17.43ms | 3 | 0 |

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
pnpm report:generate --id 2026-12-31T07-53-44   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
