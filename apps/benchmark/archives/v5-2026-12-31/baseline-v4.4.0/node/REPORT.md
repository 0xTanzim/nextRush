# NextRush Benchmark Report

**Run ID:** `2026-12-12T03-07-20` · **Date:** 2026-12-12T04:51:30.690Z · **Profile:** modern · **Tool:** wrk

**Frameworks:** Raw Node.js · NextRush v4 · NextRush v4 (class) · Fastify · Hono · Elysia (Node) · NestJS 12 (Node) · Koa · Express

> Every table and chart below is derived from `results.json` in this directory. Regenerate any of it without re-measuring: `pnpm report:generate --id 2026-12-12T03-07-20`.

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
| Free memory at start | 6.88 GB |
| Kernel | 7.0.0-1021-aws |
| Host uptime at start | 0h |
| Measured at | 2026-12-12T03:07:23.829Z |
| Load tool version | wrk 4.2.0 |
| CPU pinning | cores 1,3 |

## Load Configuration

9 framework(s) × 8 scenario(s) × 2 concurrency level(s) × 3 run(s) = **432 timed runs** of 10s each.

**Commit:** `9e83312e52dbf84130e7386b6097b1c14b307eaa` (clean)

**Build:** 16 package(s) built after their last source change · fingerprint `6adc5e7dc6a6`

| Parameter | Value |
|---|---|
| Profile | modern (publishable) |
| Topology | two-machine |
| Load tool | wrk 4.2.0 |
| Duration | 10s |
| Connections | 64, 256 |
| Runs per configuration | 3 |
| Threads (wrk) | 1 (reduced from 4 to match 1 pinned client CPU(s)) |
| Host load average at start | 0.86 |
| Pipelining | 1 (disabled — one in-flight request per connection) |
| Framework warmup | 3s |
| Per-scenario warmup | 1s |
| Cooldown between frameworks | 0.5s |
| Pause between tests | 0.2s |
| CPU pinning | server cores 1,3 |
| Client pinning | client cores 0 |
| Framework order | rotated |
| GC tracing | off |
| Accept-queue backlog | 1024 (overrides each framework's own native default — see LISTEN_BACKLOG) |
| NextRush effective timeout | 30000 ms |
| NextRush effective keepAliveTimeout | 5000 ms |

## Frameworks Under Test

| Server | Version | Role | Configuration | Status |
|---|---|---|---|---|
| raw-node | Node v26.12.1 | baseline | Bare http.createServer — zero framework overhead baseline | ✓ measured |
| nextrush-v4 | 4.4.0 (workspace) | target | NextRush v4 functional path — @nextrush/core + @nextrush/router + @nextrush/adapter-node | ✓ measured |
| nextrush-v4-class | 4.4.0 (workspace) | target | NextRush v4 class/DI path — @Controller + registerControllers() | ✓ measured |
| fastify | 5.12.8 | comparison | Fastify 5.x — logger disabled, default config | ✓ measured |
| hono | hono@5.0.0 + @hono/node-server@2.1.11 | comparison | Hono 5.x via @hono/node-server | ✓ measured |
| elysia-node | elysia@2.0.0-rc.7 + @elysia/node@2.0.0-rc.2 | comparison | Elysia 2.x RC via @elysia/node | ✓ measured |
| nestjs-node | @nestjs/core@12.6.3 + @nestjs/platform-node@12.6.3 | comparison | NestJS 12.x with native @nestjs/platform-node NodeAdapter | ✓ measured |
| koa | 3.3.0 | comparison | Koa 3.x with @koa/router and @koa/bodyparser | ✓ measured |
| express | 5.3.0 | comparison | Express 5.x — minimal middleware | ✓ measured |

Versions recorded at run time.

## Configuration deviations from framework defaults

No server here runs entirely stock. Every deviation below exists to make the comparison measure the same work, and each is listed with who it plausibly helps — including where it costs the framework it applies to. A deviation not declared in `catalog/deviations.js` fails the disclosure test, so this table cannot silently fall behind the servers.

| Server | Setting | Framework default | This suite | Direction | Why |
|---|---|---|---|---|---|
| raw-node | Static file resolution | n/a — no static serving exists | exact-match on the single fixture path only | ↑ favours this server | the baseline implements no traversal-safe resolver, so it does strictly less work than every framework in the static-file scenario, which is why that scenario is not like-for-like |
| nextrush-v4 | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| nextrush-v4 | Static serving registration | `app.use()` middleware is the general form | registered as a router route | ↑ favours this server | keeps the application middleware stack at one entry so `compose()` stays on its single-middleware fast path; fastify, hono and koa scope static per-route in this suite too, but Express uses `app.use(path, ...)` because that is its own idiomatic form |
| nextrush-v4 | Diagnostic `/__elu-sample` route | n/a | mounted only when ENABLE_ELU_SAMPLE=1 (profiler mode) | · no measured effect | polled only by scripts/profile.js; disabled during throughput runs so the router trie carries zero extra routes |
| nextrush-v4 | Per-request deadline and socket timeouts | raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults | the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself | ↓ costs this server | a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline |
| nextrush-v4-class | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| nextrush-v4-class | Static serving registration | `app.use()` middleware is the general form | registered as a router route on `/static/*` | ↑ favours this server | keeps the application middleware stack at one entry matching `nextrush-v4.js`, fastify, hono, and koa |
| nextrush-v4-class | Diagnostic `/__elu-sample` route | n/a | mounted only when ENABLE_ELU_SAMPLE=1 (profiler mode) | · no measured effect | polled only by scripts/profile.js; disabled during throughput runs so the router trie carries zero extra routes |
| nextrush-v4-class | Per-request deadline and socket timeouts | raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults | the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself | ↓ costs this server | a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline |
| fastify | Response schemas (`fast-json-stringify`) | recommended for production; schemas compile a specialised serializer | none declared — falls back to `JSON.stringify` | ↓ costs this server | schema-compiled serialization is a capability no other server in this suite has, so enabling it would stop the serialization scenarios being like-for-like; the cost to Fastify is disclosed rather than hidden |
| fastify | keepAliveTimeout | 72000 ms | 5000 ms (Node’s own default, used by all Node servers) | · no measured effect | a 14x deeper idle-socket window is an uncontrolled variable; measured inert under sustained load (native 72 s: 16,953 RPS vs 5 s: 17,347 — inside noise) because sockets are never idle for 5 s while wrk is running |
| fastify | logger | pino, enabled | false (noop logger) | ↑ favours this server | no server in this suite logs per request; with `logger: false` Fastify also skips per-request child-logger creation entirely |
| hono | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (this framework’s own default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs |
| elysia-node | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json;charset=utf-8` (elysia default, no space) | ↑ favours this server | measured on the wire: 1 fewer response-header byte per JSON response than raw-node; disclosed so the wire-size parity gate has no unexplained difference |
| nestjs-node | JSON `Content-Type` value | `application/json; charset=utf-8` (raw-node, fastify, koa, express) | `application/json` (NodeAdapter default, RFC 8259) | ↑ favours this server | measured on the wire: 15 fewer response-header bytes per JSON response than raw-node when charset is omitted by @nestjs/platform-node NodeAdapter |
| nestjs-node | HTTP adapter & logger | default ExpressAdapter + Nest logger enabled | `NodeAdapter` (`@nestjs/platform-node`) with `logger: false` | ↑ favours this server | bypasses Express overhead for fair node:http comparison against NextRush Class; no server in this suite logs per request |
| koa | `router.allowedMethods()` | commonly mounted | not mounted | ↑ favours this server | it made Koa the only server answering a wrong-method request with 405 + `Allow`, so Koa alone paid a per-request layer for a behaviour no scenario exercises and no competitor provides |
| koa | app.silent | false (errors logged to stderr) | true | · no measured effect | no server in this suite logs; Koa has no dedicated error-handler hook, so `/error` is answered by a route-scoped try/catch middleware and silencing the built-in handler removes the only logging left |
| express | etag | 'weak' — SHA-1 over the full response body on every res.json() | false | ↑ favours this server | no other server computes a response hash; measured cost before disabling was -14% RPS on /json and -13.7% on /large-json, larger than the gaps separating mid-field frameworks |
| express | x-powered-by | enabled | disabled | ↑ favours this server | extra response-header bytes no other server emits, which the header-set parity gate rejects |

## Work performed in idiomatic scenarios

The `middleware-stack`, `error-handling` and `static-file` scenarios use each framework's own mechanism, so they are not like-for-like and are excluded from the headline score. Every server runs the same number of middleware layers; the mechanism and the static-file access strategy are declared in `catalog/work-manifest.js` and checked against the server source.

| Server | Middleware stack | Error handling | Static file | Static file access |
|---|---|---|---|---|
| raw-node | hand-written next() chain of 5 functions, each setting one header | local try/catch around the throwing call; no error pipeline exists | exact-match on the single fixture path, read with fs.readFile; no traversal-safe resolver | read per request |
| nextrush-v4 | 5 route-level handlers chained on the route, each setting one header | app.setErrorHandler | `@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks | read per request |
| nextrush-v4-class | 5 header interceptors applied to the route through the class decorator pipeline | app.setErrorHandler | `@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks | read per request |
| fastify | 5 onRequest hooks scoped to the /middleware route | setErrorHandler | `@fastify/static` | read per request |
| hono | 5 app.use('/middleware') layers, each calling next() | app.onError handler | `serveStatic` from @hono/node-server | read per request |
| elysia-node | 5 beforeHandle hooks on the /middleware route, each setting one header | onError lifecycle hook | route reading the fixture via fs.readFile on @elysia/node | read per request |
| nestjs-node | 5 NestJS interceptors applied via @UseInterceptors on the /middleware route | custom NestJS exception filter returning 500 JSON | route reading the fixture via fs.readFile on @nestjs/platform-node | read per request |
| koa | 5 router middleware functions on the route, each calling next() | route-scoped try/catch middleware; Koa has no error-handler hook, and app.silent is set | `koa-static` mounted on the route | read per request |
| express | 5 route-level middleware functions, each calling next() | four-argument error middleware | `express.static` mounted on /static | read per request |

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
- **NextRush: rank 3** — ratio 0.881 (95% CI 0.878–0.883), average cell rank 3
- **Scored on:** 7 like-for-like scenarios × 2 concurrency levels × 9 frameworks (14 ranked cells)

### Overall ranking — like-for-like scenarios only

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank | @64c | @256c |
|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 14 | 0 | 1 | 1.000 | 1.000 |
| 2 | Fastify | **0.939** | 0.936–0.943 | 0 | 0 | 2 | 0.931 | 0.947 |
| 3 | NextRush v4 | **0.881** | 0.878–0.883 | 0 | 0 | 3 | 0.875 | 0.887 |
| 4 | NextRush v4 (class) | **0.867** | 0.864–0.870 | 0 | 0 | 3.6 | 0.857 | 0.877 |
| 5 | Hono | **0.802** | 0.800–0.805 | 0 | 0 | 4.6 | 0.789 | 0.816 |
| 6 | NestJS 12 (Node) | **0.754** | 0.750–0.757 | 0 | 0 | 5.7 | 0.741 | 0.767 |
| 7 | Elysia (Node) | **0.722** | 0.720–0.724 | 0 | 0 | 6.9 | 0.709 | 0.735 |
| 8 | Koa | **0.617** | 0.615–0.619 | 0 | 0 | 8.4 | 0.600 | 0.635 |
| 9 | Express | **0.606** | 0.604–0.608 | 0 | 0 | 8.3 | 0.593 | 0.620 |

### Sensitivity — equal-work scenarios only

Excluded because their parsers do unequal work: `query-string`, `post-json` (see "Known work asymmetries" in the scenarios section). The headline above still includes them; this table shows whether the ordering depends on them.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 10 | 0 | 1 |
| 2 | Fastify | **0.951** | 0.946–0.955 | 0 | 0 | 2 |
| 3 | NextRush v4 | **0.888** | 0.885–0.891 | 0 | 0 | 3 |
| 4 | NextRush v4 (class) | **0.872** | 0.869–0.874 | 0 | 0 | 3.7 |
| 5 | Hono | **0.794** | 0.791–0.797 | 0 | 0 | 4.7 |
| 6 | NestJS 12 (Node) | **0.746** | 0.742–0.751 | 0 | 0 | 5.6 |
| 7 | Elysia (Node) | **0.711** | 0.709–0.714 | 0 | 0 | 7 |
| 8 | Koa | **0.627** | 0.624–0.630 | 0 | 0 | 8.1 |
| 9 | Express | **0.601** | 0.599–0.603 | 0 | 0 | 8.4 |

- Ordering holds: the same frameworks lead in the same order without those scenarios.

### Orderings this run could not resolve

21 adjacent headline comparison(s) have a 95% bootstrap interval for the throughput ratio that includes 1.0, or too few runs to build one. Those orderings reflect measurement noise, not performance — they share a rank and must not be cited as a ranking.

| Frameworks within noise of each other | Cells |
|---|---|
| `nextrush-v4 ~ nextrush-v4-class` | 5 |
| `hono ~ nextrush-v4-class` | 4 |
| `hono ~ nextrush-v4` | 2 |
| `elysia-node ~ nestjs-node` | 2 |
| `hono ~ nestjs-node` | 2 |
| `elysia-node ~ express` | 1 |
| `elysia-node ~ hono` | 1 |
| `hono ~ koa` | 1 |
| `express ~ hono` | 1 |
| `express ~ koa` | 1 |
| `elysia-node ~ koa` | 1 |

### Measurement position balance

> ⚠️ **Position is not fully balanced.** 3 runs across 9 frameworks means each framework visits only 3 of 9 positions, and mean position spreads 6 slots: nextrush-v4-class 1 · fastify 2 · nextrush-v4 3 · hono 3 · elysia-node 4 · raw-node 5 · nestjs-node 5 · koa 6 · express 7. Rotation balances position exactly only when the run count is a multiple of the framework count.

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Throughput ratio to runtime baseline — 7 like-for-like scenarios x 2 concurrency levels"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4", "NextRush v4 (class)", "Hono", "NestJS 12 (Node)", "Elysia (Node)", "Koa", "Express"]
    y-axis "Ratio (baseline = 1)" 0 --> 1
    bar [1, 0.939, 0.881, 0.867, 0.802, 0.754, 0.722, 0.617, 0.606]
```

### Overall ranking — all 8 scenarios

Includes `middleware-stack`, `error-handling`, and `static-file`, which are **not like-for-like** — each framework uses its own mechanism (middleware chain vs. hook vs. manual call). Shown for completeness, not as the headline number.

| Rank | Framework | Ratio | 95% CI | Wins | Shared leads | Avg rank |
|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | **1.000** | 1.000–1.000 | 16 | 0 | 1 |
| 2 | Fastify | **0.939** | 0.935–0.942 | 0 | 0 | 2 |
| 3 | NextRush v4 | **0.883** | 0.881–0.885 | 0 | 0 | 3 |
| 4 | NextRush v4 (class) | **0.862** | 0.859–0.864 | 0 | 0 | 3.7 |
| 5 | Hono | **0.773** | 0.771–0.776 | 0 | 0 | 5.2 |
| 6 | NestJS 12 (Node) | **0.737** | 0.734–0.740 | 0 | 0 | 5.9 |
| 7 | Elysia (Node) | **0.712** | 0.710–0.715 | 0 | 0 | 6.7 |
| 8 | Koa | **0.620** | 0.618–0.622 | 0 | 0 | 7.9 |
| 9 | Express | **0.608** | 0.606–0.610 | 0 | 0 | 8.3 |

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
    curve nextrush_v4["NextRush v4"]{90, 89, 88, 92, 82, 92, 89}
    curve nextrush_v4_class["NextRush v4 (class)"]{91, 89, 87, 90, 83, 87, 88}
    curve fastify["Fastify"]{97, 97, 95, 96, 87, 97, 94}
    curve hono["Hono"]{90, 88, 88, 89, 77, 67, 76}
    curve elysia_node["Elysia (Node)"]{76, 75, 73, 78, 73, 65, 74}
    curve nestjs_node["NestJS 12 (Node)"]{80, 79, 78, 81, 75, 69, 76}
    curve koa["Koa"]{66, 66, 65, 64, 57, 65, 63}
    curve express["Express"]{62, 62, 59, 67, 59, 66, 59}
    graticule polygon
    max 100
    min 0
```

## Scenario winners @ 256 connections

| Scenario | Category | Fairness | Winner | RPS | Runner-up | Lead |
|---|---|---|---|---|---|---|
| Hello World | `baseline` | like-for-like | **Raw Node.js** | 121,389 | Fastify | 2.8% |
| JSON Serialization | `serialization` | like-for-like | **Raw Node.js** | 120,144 | Fastify | 3.3% |
| Route Parameters | `routing` | like-for-like | **Raw Node.js** | 113,754 | Fastify | 4.9% |
| Query Strings | `parsing` | like-for-like | **Raw Node.js** | 84,386 | Fastify | 4.1% |
| POST JSON | `parsing` | like-for-like | **Raw Node.js** | 81,772 | Fastify | 14.5% |
| Realistic API | `realistic` | like-for-like | **Raw Node.js** | 89,656 | Fastify | 3.6% |
| Middleware Stack | `middleware` | ⚠️ idiomatic | **Raw Node.js** | 102,320 | Fastify | 6.7% |
| High Params (8) | `routing` | like-for-like | **Raw Node.js** | 112,597 | Fastify | 6.4% |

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
| 1 | Raw Node.js *(baseline)* | 121,389 ± 361 | 0.3% | 2.01ms | N/A | 4.07ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 118,056 ± 1,255 | 1.06% | 2.08ms | N/A | 4.20ms | N/A | -2.7% | 0.973 | 0.961–0.982 |
| =3 ≈ | NextRush v4 (class) | 109,866 ± 305 | 0.28% | 2.24ms | N/A | 4.49ms | N/A | -9.5% | 0.905 | 0.902–0.908 |
| =3 ≈ | Hono | 109,445 ± 2,236 | 2.04% | 2.26ms | N/A | 4.51ms | N/A | -9.8% | 0.902 | 0.886–0.920 |
| =3 | NextRush v4 | 109,334 ± 537 | 0.49% | 2.25ms | N/A | 4.51ms | N/A | -9.9% | 0.901 | 0.896–0.906 |
| 6 | NestJS 12 (Node) | 96,706 ± 2,206 | 2.28% | 2.57ms | N/A | 5.14ms | N/A | -20.3% | 0.797 | 0.780–0.816 |
| 7 | Elysia (Node) | 92,468 ± 1,007 | 1.09% | 2.66ms | N/A | 5.34ms | N/A | -23.8% | 0.762 | 0.754–0.768 |
| 8 | Koa | 79,524 ± 1,195 | 1.5% | 3.10ms | N/A | 6.21ms | N/A | -34.5% | 0.655 | 0.644–0.663 |
| 9 | Express | 75,615 ± 682 | 0.9% | 3.27ms | N/A | 6.55ms | N/A | -37.7% | 0.623 | 0.618–0.628 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4 (class)", "Hono", "NextRush v4", "NestJS 12 (Node)", "Elysia (Node)", "Koa", "Express"]
    y-axis "Requests/sec" 0 --> 133530
    bar [121389, 118056, 109866, 109445, 109334, 96706, 92468, 79524, 75615]
```

<details>
<summary>All concurrency levels — Hello World</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 132,803 ± 110 | 121,389 ± 361 | 0 |
| NextRush v4 | 117,880 ± 1,086 | 109,334 ± 537 | 0 |
| NextRush v4 (class) | 118,431 ± 1,570 | 109,866 ± 305 | 0 |
| Fastify | 125,476 ± 919 | 118,056 ± 1,255 | 0 |
| Hono | 116,401 ± 411 | 109,445 ± 2,236 | 0 |
| Elysia (Node) | 94,970 ± 240 | 92,468 ± 1,007 | 0 |
| NestJS 12 (Node) | 101,228 ± 2,398 | 96,706 ± 2,206 | 0 |
| Koa | 80,206 ± 1,074 | 79,524 ± 1,195 | 0 |
| Express | 78,066 ± 372 | 75,615 ± 682 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "Hello World — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 146090
    line [132803, 121389]
    line [117880, 109334]
    line [118431, 109866]
    line [125476, 118056]
    line [116401, 109445]
    line [94970, 92468]
    line [101228, 96706]
    line [80206, 79524]
    line [78066, 75615]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

### 2. JSON Serialization — `json-serialize` · like-for-like

_JSON serialization performance with moderate payload (~200 bytes)_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 120,144 ± 868 | 0.72% | 2.04ms | N/A | 4.11ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 116,251 ± 1,602 | 1.38% | 2.10ms | N/A | 4.23ms | N/A | -3.2% | 0.968 | 0.953–0.980 |
| =3 ≈ | NextRush v4 (class) | 107,521 ± 439 | 0.41% | 2.29ms | N/A | 4.61ms | N/A | -10.5% | 0.895 | 0.888–0.902 |
| =3 | NextRush v4 | 107,198 ± 1,580 | 1.47% | 2.31ms | N/A | 4.63ms | N/A | -10.8% | 0.892 | 0.879–0.905 |
| 5 | Hono | 105,219 ± 97 | 0.09% | 2.34ms | N/A | 4.70ms | N/A | -12.4% | 0.876 | 0.870–0.882 |
| 6 | NestJS 12 (Node) | 94,652 ± 2,841 | 3% | 2.62ms | N/A | 5.24ms | N/A | -21.2% | 0.788 | 0.767–0.812 |
| 7 | Elysia (Node) | 89,861 ± 883 | 0.98% | 2.74ms | N/A | 5.49ms | N/A | -25.2% | 0.748 | 0.740–0.756 |
| 8 | Koa | 78,728 ± 900 | 1.14% | 3.13ms | N/A | 6.25ms | N/A | -34.5% | 0.655 | 0.646–0.663 |
| 9 | Express | 74,482 ± 1,013 | 1.36% | 3.30ms | N/A | 6.60ms | N/A | -38.0% | 0.620 | 0.611–0.628 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "JSON Serialization — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4 (class)", "NextRush v4", "Hono", "NestJS 12 (Node)", "Elysia (Node)", "Koa", "Express"]
    y-axis "Requests/sec" 0 --> 132160
    bar [120144, 116251, 107521, 107198, 105219, 94652, 89861, 78728, 74482]
```

<details>
<summary>All concurrency levels — JSON Serialization</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 130,801 ± 770 | 120,144 ± 868 | 0 |
| NextRush v4 | 114,461 ± 194 | 107,198 ± 1,580 | 0 |
| NextRush v4 (class) | 113,029 ± 819 | 107,521 ± 439 | 0 |
| Fastify | 124,205 ± 737 | 116,251 ± 1,602 | 0 |
| Hono | 111,569 ± 1,170 | 105,219 ± 97 | 0 |
| Elysia (Node) | 94,418 ± 913 | 89,861 ± 883 | 0 |
| NestJS 12 (Node) | 99,653 ± 1,828 | 94,652 ± 2,841 | 0 |
| Koa | 80,321 ± 1,199 | 78,728 ± 900 | 0 |
| Express | 77,164 ± 570 | 74,482 ± 1,013 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "JSON Serialization — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 143890
    line [130801, 120144]
    line [114461, 107198]
    line [113029, 107521]
    line [124205, 116251]
    line [111569, 105219]
    line [94418, 89861]
    line [99653, 94652]
    line [80321, 78728]
    line [77164, 74482]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

### 3. Route Parameters — `route-params` · like-for-like

_Router parameter extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 113,754 ± 1,188 | 1.04% | 2.16ms | N/A | 4.35ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 108,467 ± 948 | 0.87% | 2.28ms | N/A | 4.58ms | N/A | -4.6% | 0.954 | 0.942–0.966 |
| =3 ≈ | NextRush v4 | 100,171 ± 1,024 | 1.02% | 2.46ms | N/A | 4.91ms | N/A | -11.9% | 0.881 | 0.869–0.892 |
| =3 | Hono | 99,609 ± 568 | 0.57% | 2.47ms | N/A | 4.97ms | N/A | -12.4% | 0.876 | 0.866–0.885 |
| 5 | NextRush v4 (class) | 98,513 ± 765 | 0.78% | 2.51ms | N/A | 5.02ms | N/A | -13.4% | 0.866 | 0.857–0.876 |
| 6 | NestJS 12 (Node) | 88,363 ± 1,252 | 1.42% | 2.78ms | N/A | 5.55ms | N/A | -22.3% | 0.777 | 0.764–0.789 |
| 7 | Elysia (Node) | 83,552 ± 490 | 0.59% | 2.97ms | N/A | 5.94ms | N/A | -26.6% | 0.734 | 0.727–0.743 |
| 8 | Koa | 74,046 ± 637 | 0.86% | 3.36ms | N/A | 6.66ms | N/A | -34.9% | 0.651 | 0.643–0.659 |
| 9 | Express | 67,375 ± 369 | 0.55% | 3.69ms | N/A | 7.37ms | N/A | -40.8% | 0.592 | 0.586–0.599 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Route Parameters — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4", "Hono", "NextRush v4 (class)", "NestJS 12 (Node)", "Elysia (Node)", "Koa", "Express"]
    y-axis "Requests/sec" 0 --> 125130
    bar [113754, 108467, 100171, 99609, 98513, 88363, 83552, 74046, 67375]
```

<details>
<summary>All concurrency levels — Route Parameters</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 123,982 ± 853 | 113,754 ± 1,188 | 0 |
| NextRush v4 | 106,387 ± 458 | 100,171 ± 1,024 | 0 |
| NextRush v4 (class) | 104,501 ± 830 | 98,513 ± 765 | 0 |
| Fastify | 116,575 ± 1,028 | 108,467 ± 948 | 0 |
| Hono | 103,910 ± 532 | 99,609 ± 568 | 0 |
| Elysia (Node) | 88,324 ± 172 | 83,552 ± 490 | 0 |
| NestJS 12 (Node) | 92,413 ± 923 | 88,363 ± 1,252 | 0 |
| Koa | 75,677 ± 1,311 | 74,046 ± 637 | 0 |
| Express | 70,000 ± 377 | 67,375 ± 369 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "Route Parameters — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 136390
    line [123982, 113754]
    line [106387, 100171]
    line [104501, 98513]
    line [116575, 108467]
    line [103910, 99609]
    line [88324, 83552]
    line [92413, 88363]
    line [75677, 74046]
    line [70000, 67375]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

### 4. Query Strings — `query-string` · like-for-like

_Query string parsing performance_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 84,386 ± 421 | 0.5% | 2.93ms | N/A | 5.87ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 81,089 ± 850 | 1.05% | 3.05ms | N/A | 6.11ms | N/A | -3.9% | 0.961 | 0.951–0.971 |
| 3 | NextRush v4 | 77,245 ± 884 | 1.14% | 3.20ms | N/A | 6.40ms | N/A | -8.5% | 0.915 | 0.905–0.925 |
| =4 ≈ | NextRush v4 (class) | 75,883 ± 927 | 1.22% | 3.28ms | N/A | 6.55ms | N/A | -10.1% | 0.899 | 0.889–0.911 |
| =4 | Hono | 75,171 ± 540 | 0.72% | 3.29ms | N/A | 6.58ms | N/A | -10.9% | 0.891 | 0.884–0.898 |
| 6 | NestJS 12 (Node) | 68,730 ± 707 | 1.03% | 3.62ms | N/A | 7.19ms | N/A | -18.6% | 0.814 | 0.806–0.823 |
| 7 | Elysia (Node) | 65,545 ± 559 | 0.85% | 3.81ms | N/A | 7.58ms | N/A | -22.3% | 0.777 | 0.771–0.784 |
| 8 | Express | 56,505 ± 230 | 0.41% | 4.42ms | N/A | 8.79ms | N/A | -33.0% | 0.670 | 0.666–0.674 |
| 9 | Koa | 53,648 ± 1,015 | 1.89% | 4.59ms | N/A | 9.17ms | N/A | -36.4% | 0.636 | 0.622–0.645 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Query Strings — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4", "NextRush v4 (class)", "Hono", "NestJS 12 (Node)", "Elysia (Node)", "Express", "Koa"]
    y-axis "Requests/sec" 0 --> 92830
    bar [84386, 81089, 77245, 75883, 75171, 68730, 65545, 56505, 53648]
```

<details>
<summary>All concurrency levels — Query Strings</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 87,680 ± 870 | 84,386 ± 421 | 0 |
| NextRush v4 | 80,432 ± 589 | 77,245 ± 884 | 0 |
| NextRush v4 (class) | 79,036 ± 774 | 75,883 ± 927 | 0 |
| Fastify | 83,881 ± 458 | 81,089 ± 850 | 0 |
| Hono | 78,520 ± 714 | 75,171 ± 540 | 0 |
| Elysia (Node) | 67,811 ± 1,499 | 65,545 ± 559 | 0 |
| NestJS 12 (Node) | 71,226 ± 968 | 68,730 ± 707 | 0 |
| Koa | 54,565 ± 697 | 53,648 ± 1,015 | 0 |
| Express | 57,469 ± 550 | 56,505 ± 230 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "Query Strings — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 96450
    line [87680, 84386]
    line [80432, 77245]
    line [79036, 75883]
    line [83881, 81089]
    line [78520, 75171]
    line [67811, 65545]
    line [71226, 68730]
    line [54565, 53648]
    line [57469, 56505]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

### 5. POST JSON — `post-json` · like-for-like

_Request body parsing + JSON response_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 81,772 ± 977 | 1.19% | 3.04ms | N/A | 6.06ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 71,444 ± 1,165 | 1.63% | 3.43ms | N/A | 6.86ms | N/A | -12.6% | 0.874 | 0.857–0.889 |
| =3 ≈ | NextRush v4 (class) | 67,521 ± 1,033 | 1.53% | 3.64ms | N/A | 7.22ms | N/A | -17.4% | 0.826 | 0.811–0.840 |
| =3 | NextRush v4 | 66,748 ± 636 | 0.95% | 3.71ms | N/A | 7.36ms | N/A | -18.4% | 0.816 | 0.805–0.827 |
| 5 | Hono | 63,214 ± 1,072 | 1.7% | 3.95ms | N/A | 7.87ms | N/A | -22.7% | 0.773 | 0.760–0.788 |
| 6 | NestJS 12 (Node) | 61,078 ± 594 | 0.97% | 4.07ms | N/A | 8.11ms | N/A | -25.3% | 0.747 | 0.736–0.757 |
| 7 | Elysia (Node) | 59,905 ± 606 | 1.01% | 4.17ms | N/A | 8.28ms | N/A | -26.7% | 0.733 | 0.723–0.742 |
| 8 | Express | 48,308 ± 780 | 1.61% | 5.11ms | N/A | 10.16ms | N/A | -40.9% | 0.591 | 0.580–0.601 |
| 9 | Koa | 46,993 ± 631 | 1.34% | 5.24ms | N/A | 10.45ms | N/A | -42.5% | 0.575 | 0.566–0.584 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "POST JSON — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4 (class)", "NextRush v4", "Hono", "NestJS 12 (Node)", "Elysia (Node)", "Express", "Koa"]
    y-axis "Requests/sec" 0 --> 89950
    bar [81772, 71444, 67521, 66748, 63214, 61078, 59905, 48308, 46993]
```

<details>
<summary>All concurrency levels — POST JSON</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 85,941 ± 1,214 | 81,772 ± 977 | 0 |
| NextRush v4 | 69,706 ± 151 | 66,748 ± 636 | 0 |
| NextRush v4 (class) | 68,942 ± 847 | 67,521 ± 1,033 | 0 |
| Fastify | 73,706 ± 538 | 71,444 ± 1,165 | 0 |
| Hono | 64,239 ± 204 | 63,214 ± 1,072 | 0 |
| Elysia (Node) | 61,634 ± 688 | 59,905 ± 606 | 0 |
| NestJS 12 (Node) | 61,777 ± 221 | 61,078 ± 594 | 0 |
| Koa | 46,967 ± 420 | 46,993 ± 631 | 0 |
| Express | 48,323 ± 909 | 48,308 ± 780 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "POST JSON — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 94540
    line [85941, 81772]
    line [69706, 66748]
    line [68942, 67521]
    line [73706, 71444]
    line [64239, 63214]
    line [61634, 59905]
    line [61777, 61078]
    line [46967, 46993]
    line [48323, 48308]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

### 6. Realistic API — `realistic-api` · like-for-like

_Production-style API endpoint combining 2 middleware layers, 2 route params, 2 query params, auth/request header inspection, and structured JSON serialization_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 89,656 ± 566 | 0.63% | 2.75ms | N/A | 5.51ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 86,552 ± 637 | 0.74% | 2.86ms | N/A | 5.71ms | N/A | -3.5% | 0.965 | 0.957–0.974 |
| 3 | NextRush v4 | 82,369 ± 340 | 0.41% | 3.00ms | N/A | 5.98ms | N/A | -8.1% | 0.919 | 0.913–0.925 |
| 4 | NextRush v4 (class) | 78,109 ± 296 | 0.38% | 3.17ms | N/A | 6.32ms | N/A | -12.9% | 0.871 | 0.866–0.878 |
| 5 | NestJS 12 (Node) | 62,101 ± 1,268 | 2.04% | 4.04ms | N/A | 8.06ms | N/A | -30.7% | 0.693 | 0.682–0.708 |
| =6 ≈ | Hono | 59,890 ± 1,075 | 1.79% | 4.15ms | N/A | 8.25ms | N/A | -33.2% | 0.668 | 0.655–0.679 |
| =6 ≈ | Express | 58,776 ± 835 | 1.42% | 4.26ms | N/A | 8.47ms | N/A | -34.4% | 0.656 | 0.648–0.666 |
| =8 ≈ | Koa | 58,411 ± 842 | 1.44% | 4.30ms | N/A | 8.54ms | N/A | -34.8% | 0.652 | 0.643–0.662 |
| =8 | Elysia (Node) | 58,371 ± 627 | 1.07% | 4.27ms | N/A | 8.52ms | N/A | -34.9% | 0.651 | 0.644–0.658 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Realistic API — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4", "NextRush v4 (class)", "NestJS 12 (Node)", "Hono", "Express", "Koa", "Elysia (Node)"]
    y-axis "Requests/sec" 0 --> 98630
    bar [89656, 86552, 82369, 78109, 62101, 59890, 58776, 58411, 58371]
```

<details>
<summary>All concurrency levels — Realistic API</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 94,336 ± 58 | 89,656 ± 566 | 0 |
| NextRush v4 | 85,861 ± 488 | 82,369 ± 340 | 0 |
| NextRush v4 (class) | 79,805 ± 963 | 78,109 ± 296 | 0 |
| Fastify | 90,782 ± 575 | 86,552 ± 637 | 0 |
| Hono | 59,383 ± 1,135 | 59,890 ± 1,075 | 0 |
| Elysia (Node) | 59,412 ± 746 | 58,371 ± 627 | 0 |
| NestJS 12 (Node) | 63,281 ± 1,146 | 62,101 ± 1,268 | 0 |
| Koa | 58,432 ± 868 | 58,411 ± 842 | 0 |
| Express | 59,653 ± 576 | 58,776 ± 835 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "Realistic API — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 103770
    line [94336, 89656]
    line [85861, 82369]
    line [79805, 78109]
    line [90782, 86552]
    line [59383, 59890]
    line [59412, 58371]
    line [63281, 62101]
    line [58432, 58411]
    line [59653, 58776]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

### 7. Middleware Stack — `middleware-stack` · ⚠️ idiomatic

_5 idiomatic middleware/hook layers, each setting one identical response header. Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, Fastify onRequest hooks, raw-node a manual function chain) — this measures each framework's own 5-layer dispatch cost, NOT an identical mechanism._

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 102,320 ± 134 | 0.13% | 2.41ms | N/A | 4.84ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 95,881 ± 1,494 | 1.56% | 2.56ms | N/A | 5.14ms | N/A | -6.3% | 0.937 | 0.921–0.948 |
| 3 | NextRush v4 | 92,083 ± 866 | 0.94% | 2.66ms | N/A | 5.32ms | N/A | -10.0% | 0.900 | 0.890–0.906 |
| 4 | NextRush v4 (class) | 84,955 ± 993 | 1.17% | 2.90ms | N/A | 5.80ms | N/A | -17.0% | 0.830 | 0.821–0.839 |
| =5 ≈ | Elysia (Node) | 67,917 ± 476 | 0.7% | 3.68ms | N/A | 7.27ms | N/A | -33.6% | 0.664 | 0.661–0.669 |
| =5 | Koa | 67,367 ± 481 | 0.71% | 3.69ms | N/A | 7.35ms | N/A | -34.2% | 0.658 | 0.654–0.663 |
| 7 | NestJS 12 (Node) | 66,445 ± 868 | 1.31% | 3.77ms | N/A | 7.52ms | N/A | -35.1% | 0.649 | 0.644–0.659 |
| 8 | Express | 65,442 ± 439 | 0.67% | 3.82ms | N/A | 7.61ms | N/A | -36.0% | 0.640 | 0.636–0.644 |
| 9 | Hono | 62,836 ± 313 | 0.5% | 3.96ms | N/A | 7.86ms | N/A | -38.6% | 0.614 | 0.611–0.616 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Middleware Stack — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4", "NextRush v4 (class)", "Elysia (Node)", "Koa", "NestJS 12 (Node)", "Express", "Hono"]
    y-axis "Requests/sec" 0 --> 112560
    bar [102320, 95881, 92083, 84955, 67917, 67367, 66445, 65442, 62836]
```

<details>
<summary>All concurrency levels — Middleware Stack</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 109,115 ± 682 | 102,320 ± 134 | 0 |
| NextRush v4 | 98,092 ± 538 | 92,083 ± 866 | 0 |
| NextRush v4 (class) | 88,990 ± 364 | 84,955 ± 993 | 0 |
| Fastify | 101,973 ± 1,888 | 95,881 ± 1,494 | 0 |
| Hono | 63,187 ± 195 | 62,836 ± 313 | 0 |
| Elysia (Node) | 69,221 ± 720 | 67,917 ± 476 | 0 |
| NestJS 12 (Node) | 67,345 ± 840 | 66,445 ± 868 | 0 |
| Koa | 68,178 ± 1,088 | 67,367 ± 481 | 0 |
| Express | 66,300 ± 656 | 65,442 ± 439 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "Middleware Stack — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 120030
    line [109115, 102320]
    line [98092, 92083]
    line [88990, 84955]
    line [101973, 95881]
    line [63187, 62836]
    line [69221, 67917]
    line [67345, 66445]
    line [68178, 67367]
    line [66300, 65442]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

### 8. High Params (8) — `high-params` · like-for-like

_8-parameter dynamic route extraction_

| Rank | Framework | RPS | CV% | p50 | p95 | p99 | p99.9 | vs Raw Node.js | Ratio | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Raw Node.js *(baseline)* | 112,597 ± 1,060 | 0.94% | 2.18ms | N/A | 4.37ms | N/A | baseline | 1.000 | 1.000–1.000 |
| 2 | Fastify | 105,797 ± 3,073 | 2.9% | 2.31ms | N/A | 4.64ms | N/A | -6.0% | 0.940 | 0.910–0.962 |
| =3 ≈ | NextRush v4 | 99,845 ± 681 | 0.68% | 2.46ms | N/A | 4.91ms | N/A | -11.3% | 0.887 | 0.878–0.896 |
| =3 | NextRush v4 (class) | 99,369 ± 680 | 0.68% | 2.48ms | N/A | 4.94ms | N/A | -11.7% | 0.883 | 0.874–0.892 |
| =5 ≈ | Hono | 85,519 ± 557 | 0.65% | 2.90ms | N/A | 5.79ms | N/A | -24.0% | 0.760 | 0.752–0.768 |
| =5 ≈ | NestJS 12 (Node) | 85,358 ± 1,341 | 1.57% | 2.89ms | N/A | 5.78ms | N/A | -24.2% | 0.758 | 0.745–0.770 |
| 7 | Elysia (Node) | 83,878 ± 1,254 | 1.5% | 2.95ms | N/A | 5.89ms | N/A | -25.5% | 0.745 | 0.733–0.757 |
| 8 | Koa | 70,541 ± 453 | 0.64% | 3.51ms | N/A | 7.01ms | N/A | -37.4% | 0.626 | 0.620–0.633 |
| 9 | Express | 66,725 ± 765 | 1.15% | 3.72ms | N/A | 7.40ms | N/A | -40.7% | 0.593 | 0.585–0.600 |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "High Params (8) — RPS @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4", "NextRush v4 (class)", "Hono", "NestJS 12 (Node)", "Elysia (Node)", "Koa", "Express"]
    y-axis "Requests/sec" 0 --> 123860
    bar [112597, 105797, 99845, 99369, 85519, 85358, 83878, 70541, 66725]
```

<details>
<summary>All concurrency levels — High Params (8)</summary>

| Framework | 64c — RPS | 256c — RPS | Non-2xx |
|---|---|---|---|
| Raw Node.js | 123,470 ± 783 | 112,597 ± 1,060 | 0 |
| NextRush v4 | 107,453 ± 1,054 | 99,845 ± 681 | 0 |
| NextRush v4 (class) | 105,653 ± 1,171 | 99,369 ± 680 | 0 |
| Fastify | 112,588 ± 2,376 | 105,797 ± 3,073 | 0 |
| Hono | 88,672 ± 673 | 85,519 ± 557 | 0 |
| Elysia (Node) | 86,954 ± 642 | 83,878 ± 1,254 | 0 |
| NestJS 12 (Node) | 89,108 ± 1,510 | 85,358 ± 1,341 | 0 |
| Koa | 72,428 ± 712 | 70,541 ± 453 | 0 |
| Express | 69,395 ± 451 | 66,725 ± 765 | 0 |

```mermaid
---
config:
  xyChart:
    width: 900
  themeVariables:
    xyChart:
      plotColorPalette: '#E69F00, #56B4E9, #009E73, #D55E00, #CC79A7, #0072B2, #F0E442, #882255, #44AA99'
---
xychart-beta
    title "High Params (8) — concurrency scaling"
    x-axis "Concurrent connections" ["64", "256"]
    y-axis "Requests/sec" 0 --> 135820
    line [123470, 112597]
    line [107453, 99845]
    line [105653, 99369]
    line [112588, 105797]
    line [88672, 85519]
    line [86954, 83878]
    line [89108, 85358]
    line [72428, 70541]
    line [69395, 66725]
```

| Line color | Framework |
|---|---|
| #E69F00 | Raw Node.js |
| #56B4E9 | NextRush v4 |
| #009E73 | NextRush v4 (class) |
| #D55E00 | Fastify |
| #CC79A7 | Hono |
| #0072B2 | Elysia (Node) |
| #F0E442 | NestJS 12 (Node) |
| #882255 | Koa |
| #44AA99 | Express |

</details>

## Latency @ 256 connections

| Framework (p99) | Hello World | JSON Serialization | Route Parameters | Query Strings | POST JSON | Realistic API | Middleware Stack | High Params (8) |
|---|---|---|---|---|---|---|---|---|
| Raw Node.js | 4.07ms | 4.11ms | 4.35ms | 5.87ms | 6.06ms | 5.51ms | 4.84ms | 4.37ms |
| NextRush v4 | 4.51ms | 4.63ms | 4.91ms | 6.40ms | 7.36ms | 5.98ms | 5.32ms | 4.91ms |
| NextRush v4 (class) | 4.49ms | 4.61ms | 5.02ms | 6.55ms | 7.22ms | 6.32ms | 5.80ms | 4.94ms |
| Fastify | 4.20ms | 4.23ms | 4.58ms | 6.11ms | 6.86ms | 5.71ms | 5.14ms | 4.64ms |
| Hono | 4.51ms | 4.70ms | 4.97ms | 6.58ms | 7.87ms | 8.25ms | 7.86ms | 5.79ms |
| Elysia (Node) | 5.34ms | 5.49ms | 5.94ms | 7.58ms | 8.28ms | 8.52ms | 7.27ms | 5.89ms |
| NestJS 12 (Node) | 5.14ms | 5.24ms | 5.55ms | 7.19ms | 8.11ms | 8.06ms | 7.52ms | 5.78ms |
| Koa | 6.21ms | 6.25ms | 6.66ms | 9.17ms | 10.45ms | 8.54ms | 7.35ms | 7.01ms |
| Express | 6.55ms | 6.60ms | 7.37ms | 8.79ms | 10.16ms | 8.47ms | 7.61ms | 7.40ms |

```mermaid
---
config:
  xyChart:
    showDataLabel: true
    width: 900
---
xychart-beta horizontal
    title "Hello World — p99 latency @ 256 connections"
    x-axis ["Raw Node.js", "Fastify", "NextRush v4 (class)", "Hono", "NextRush v4", "NestJS 12 (Node)", "Elysia (Node)", "Koa", "Express"]
    y-axis "p99 latency (ms) — lower is better" 0 --> 10
    bar [4.07, 4.2, 4.49, 4.51, 4.51, 5.14, 5.34, 6.21, 6.55]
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
    Fastify: [0.84, 0.86]
    NextRush v4 (class): [0.7, 0.76]
    Hono: [0.69, 0.76]
    NextRush v4: [0.69, 0.76]
    NestJS 12 (Node): [0.47, 0.55]
    Elysia (Node): [0.39, 0.49]
    Koa: [0.17, 0.21]
    Express: [0.1, 0.1]
```

### Latency vs RPS Curve (Open-Loop `--rate-sweep`)

Measured separately via `oha` open-loop pacing (coordinated-omission corrected) across offered rates.

| Framework | Scenario | Offered RPS | Achieved RPS | p50 | p95 | p99 | p99.9 | Non-2xx |
|---|---|---|---|---|---|---|---|---|
| Raw Node.js | hello-world | 30,347 | 30,336 | 0.38ms | 0.61ms | 0.82ms | 4.09ms | 0 |
| Raw Node.js | hello-world | 60,695 | 60,674 | 0.62ms | 1.29ms | 1.94ms | 11.83ms | 0 |
| Raw Node.js | hello-world | 91,042 | 91,014 | 0.90ms | 1.60ms | 7.52ms | 19.34ms | 0 |
| Raw Node.js | hello-world | 109,250 | 108,943 | 0.83ms | 13.95ms | 43.65ms | 48.00ms | 0 |
| Raw Node.js | json-serialize | 30,036 | 30,025 | 0.39ms | 0.63ms | 0.82ms | 2.36ms | 0 |
| Raw Node.js | json-serialize | 60,072 | 60,055 | 0.63ms | 1.29ms | 1.60ms | 10.73ms | 0 |
| Raw Node.js | json-serialize | 90,108 | 90,084 | 0.85ms | 1.58ms | 7.03ms | 18.42ms | 0 |
| Raw Node.js | json-serialize | 108,130 | 107,846 | 0.82ms | 9.22ms | 37.68ms | 45.02ms | 0 |
| Raw Node.js | route-params | 28,438 | 28,429 | 0.38ms | 0.66ms | 0.84ms | 2.44ms | 0 |
| Raw Node.js | route-params | 56,877 | 56,857 | 0.60ms | 1.23ms | 1.57ms | 10.50ms | 0 |
| Raw Node.js | route-params | 85,315 | 85,292 | 0.88ms | 1.60ms | 6.43ms | 18.01ms | 0 |
| Raw Node.js | route-params | 102,379 | 102,350 | 0.79ms | 3.21ms | 16.39ms | 23.50ms | 0 |
| NextRush v4 | hello-world | 27,334 | 27,324 | 0.40ms | 0.65ms | 0.83ms | 4.27ms | 0 |
| NextRush v4 | hello-world | 54,667 | 54,648 | 0.61ms | 1.23ms | 1.67ms | 11.22ms | 0 |
| NextRush v4 | hello-world | 82,001 | 81,976 | 0.91ms | 1.64ms | 8.62ms | 19.58ms | 0 |
| NextRush v4 | hello-world | 98,401 | 98,372 | 0.83ms | 9.62ms | 20.23ms | 24.77ms | 0 |
| NextRush v4 | json-serialize | 26,799 | 26,789 | 0.41ms | 0.70ms | 0.86ms | 2.34ms | 0 |
| NextRush v4 | json-serialize | 53,599 | 53,583 | 0.61ms | 1.24ms | 1.59ms | 10.03ms | 0 |
| NextRush v4 | json-serialize | 80,398 | 80,376 | 0.90ms | 1.62ms | 6.88ms | 18.11ms | 0 |
| NextRush v4 | json-serialize | 96,478 | 96,451 | 0.79ms | 4.42ms | 15.83ms | 24.31ms | 0 |
| NextRush v4 | route-params | 25,043 | 25,034 | 0.39ms | 0.66ms | 0.81ms | 1.44ms | 0 |
| NextRush v4 | route-params | 50,085 | 50,067 | 0.61ms | 1.23ms | 1.36ms | 5.29ms | 0 |
| NextRush v4 | route-params | 75,128 | 75,100 | 0.89ms | 1.63ms | 9.70ms | 21.92ms | 0 |
| NextRush v4 | route-params | 90,154 | 90,130 | 0.81ms | 7.40ms | 22.34ms | 26.11ms | 0 |
| NextRush v4 (class) | hello-world | 27,466 | 27,457 | 0.40ms | 0.66ms | 0.85ms | 5.60ms | 0 |
| NextRush v4 (class) | hello-world | 54,933 | 54,914 | 0.61ms | 1.24ms | 1.66ms | 11.61ms | 0 |
| NextRush v4 (class) | hello-world | 82,399 | 82,376 | 0.90ms | 1.64ms | 7.03ms | 18.64ms | 0 |
| NextRush v4 (class) | hello-world | 98,879 | 98,849 | 0.85ms | 9.12ms | 18.98ms | 24.87ms | 0 |
| NextRush v4 (class) | json-serialize | 26,880 | 26,870 | 0.39ms | 0.64ms | 0.81ms | 2.23ms | 0 |
| NextRush v4 (class) | json-serialize | 53,761 | 53,742 | 0.61ms | 1.24ms | 2.04ms | 12.37ms | 0 |
| NextRush v4 (class) | json-serialize | 80,641 | 80,618 | 0.89ms | 1.62ms | 8.26ms | 19.24ms | 0 |
| NextRush v4 (class) | json-serialize | 96,769 | 96,742 | 0.80ms | 5.27ms | 18.40ms | 25.15ms | 0 |
| NextRush v4 (class) | route-params | 24,628 | 24,619 | 0.42ms | 0.70ms | 0.83ms | 1.69ms | 0 |
| NextRush v4 (class) | route-params | 49,256 | 49,238 | 0.59ms | 1.21ms | 1.35ms | 5.90ms | 0 |
| NextRush v4 (class) | route-params | 73,885 | 73,865 | 0.88ms | 1.60ms | 7.11ms | 18.67ms | 0 |
| NextRush v4 (class) | route-params | 88,662 | 88,637 | 0.77ms | 4.36ms | 17.42ms | 23.41ms | 0 |
| Fastify | hello-world | 29,514 | 29,504 | 0.43ms | 0.65ms | 0.90ms | 7.53ms | 0 |
| Fastify | hello-world | 59,028 | 59,007 | 0.62ms | 1.26ms | 1.92ms | 12.59ms | 0 |
| Fastify | hello-world | 88,542 | 88,517 | 0.85ms | 1.62ms | 9.47ms | 20.66ms | 0 |
| Fastify | hello-world | 106,250 | 105,713 | 0.98ms | 13.16ms | 24.75ms | 50.44ms | 0 |
| Fastify | json-serialize | 29,063 | 29,053 | 0.42ms | 0.68ms | 0.85ms | 2.77ms | 0 |
| Fastify | json-serialize | 58,125 | 58,104 | 0.64ms | 1.31ms | 1.84ms | 12.27ms | 0 |
| Fastify | json-serialize | 87,188 | 87,165 | 0.86ms | 1.64ms | 9.53ms | 19.85ms | 0 |
| Fastify | json-serialize | 104,626 | 104,596 | 0.89ms | 11.01ms | 22.63ms | 25.92ms | 0 |
| Fastify | route-params | 27,117 | 27,108 | 0.41ms | 0.69ms | 0.86ms | 2.06ms | 0 |
| Fastify | route-params | 54,233 | 54,214 | 0.63ms | 1.28ms | 3.78ms | 12.49ms | 0 |
| Fastify | route-params | 81,350 | 81,327 | 0.91ms | 1.67ms | 9.30ms | 20.36ms | 0 |
| Fastify | route-params | 97,620 | 97,593 | 0.86ms | 17.67ms | 25.65ms | 27.48ms | 0 |
| Hono | hello-world | 27,361 | 27,353 | 0.41ms | 0.72ms | 0.92ms | 4.15ms | 0 |
| Hono | hello-world | 54,723 | 54,704 | 0.61ms | 1.27ms | 2.22ms | 13.14ms | 0 |
| Hono | hello-world | 82,084 | 82,060 | 0.92ms | 1.65ms | 8.39ms | 19.73ms | 0 |
| Hono | hello-world | 98,501 | 98,472 | 1.04ms | 14.38ms | 22.01ms | 26.13ms | 0 |
| Hono | json-serialize | 26,305 | 26,296 | 0.40ms | 0.70ms | 0.87ms | 1.93ms | 0 |
| Hono | json-serialize | 52,609 | 52,498 | 0.62ms | 1.25ms | 1.43ms | 6.17ms | 0 |
| Hono | json-serialize | 78,914 | 78,892 | 0.86ms | 1.61ms | 8.35ms | 20.27ms | 0 |
| Hono | json-serialize | 94,697 | 94,670 | 0.92ms | 7.84ms | 21.08ms | 25.54ms | 0 |
| Hono | route-params | 24,902 | 24,894 | 0.38ms | 0.69ms | 0.84ms | 1.59ms | 0 |
| Hono | route-params | 49,805 | 49,788 | 0.66ms | 1.25ms | 1.38ms | 5.38ms | 0 |
| Hono | route-params | 74,707 | 74,681 | 0.81ms | 1.63ms | 9.09ms | 20.46ms | 0 |
| Hono | route-params | 89,648 | 89,623 | 0.80ms | 7.87ms | 20.94ms | 25.52ms | 0 |
| Elysia (Node) | hello-world | 23,117 | 23,109 | 0.41ms | 0.72ms | 0.90ms | 5.24ms | 0 |
| Elysia (Node) | hello-world | 46,234 | 46,219 | 0.64ms | 1.19ms | 1.35ms | 5.98ms | 0 |
| Elysia (Node) | hello-world | 69,351 | 69,332 | 0.77ms | 1.54ms | 8.67ms | 20.04ms | 0 |
| Elysia (Node) | hello-world | 83,221 | 83,197 | 0.84ms | 5.95ms | 20.83ms | 25.37ms | 0 |
| Elysia (Node) | json-serialize | 22,465 | 22,457 | 0.41ms | 0.73ms | 0.89ms | 1.44ms | 0 |
| Elysia (Node) | json-serialize | 44,931 | 44,915 | 0.65ms | 1.20ms | 1.38ms | 5.88ms | 0 |
| Elysia (Node) | json-serialize | 67,396 | 67,378 | 0.74ms | 1.52ms | 8.32ms | 19.63ms | 0 |
| Elysia (Node) | json-serialize | 80,875 | 80,853 | 0.90ms | 10.14ms | 25.98ms | 28.55ms | 0 |
| Elysia (Node) | route-params | 20,888 | 20,881 | 0.40ms | 0.72ms | 0.89ms | 1.86ms | 0 |
| Elysia (Node) | route-params | 41,776 | 41,761 | 0.60ms | 1.17ms | 1.32ms | 5.82ms | 0 |
| Elysia (Node) | route-params | 62,664 | 62,642 | 0.78ms | 1.49ms | 7.48ms | 18.91ms | 0 |
| Elysia (Node) | route-params | 75,196 | 75,175 | 0.79ms | 3.37ms | 18.19ms | 24.45ms | 0 |
| NestJS 12 (Node) | hello-world | 24,177 | 24,168 | 0.41ms | 0.73ms | 0.89ms | 3.11ms | 0 |
| NestJS 12 (Node) | hello-world | 48,353 | 48,340 | 0.61ms | 1.23ms | 1.36ms | 5.50ms | 0 |
| NestJS 12 (Node) | hello-world | 72,530 | 72,510 | 0.81ms | 1.57ms | 9.33ms | 22.09ms | 0 |
| NestJS 12 (Node) | hello-world | 87,036 | 87,013 | 0.81ms | 4.62ms | 18.73ms | 24.68ms | 0 |
| NestJS 12 (Node) | json-serialize | 23,663 | 23,655 | 0.39ms | 0.69ms | 0.84ms | 1.72ms | 0 |
| NestJS 12 (Node) | json-serialize | 47,326 | 47,308 | 0.59ms | 1.21ms | 1.34ms | 4.95ms | 0 |
| NestJS 12 (Node) | json-serialize | 70,989 | 70,969 | 0.83ms | 1.53ms | 6.79ms | 18.33ms | 0 |
| NestJS 12 (Node) | json-serialize | 85,187 | 85,164 | 0.74ms | 2.77ms | 16.58ms | 24.00ms | 0 |
| NestJS 12 (Node) | route-params | 22,091 | 22,084 | 0.42ms | 0.77ms | 0.93ms | 7.04ms | 0 |
| NestJS 12 (Node) | route-params | 44,182 | 44,169 | 0.65ms | 1.19ms | 1.34ms | 5.16ms | 0 |
| NestJS 12 (Node) | route-params | 66,272 | 66,252 | 0.80ms | 1.52ms | 8.13ms | 20.30ms | 0 |
| NestJS 12 (Node) | route-params | 79,527 | 79,505 | 0.88ms | 5.35ms | 21.08ms | 25.65ms | 0 |
| Koa | hello-world | 19,881 | 19,874 | 0.41ms | 0.72ms | 0.89ms | 8.79ms | 0 |
| Koa | hello-world | 39,762 | 39,752 | 0.66ms | 1.17ms | 1.34ms | 5.78ms | 0 |
| Koa | hello-world | 59,643 | 59,627 | 0.78ms | 1.51ms | 8.73ms | 20.26ms | 0 |
| Koa | hello-world | 71,572 | 71,552 | 0.89ms | 19.52ms | 29.72ms | 32.07ms | 0 |
| Koa | json-serialize | 19,682 | 19,675 | 0.40ms | 0.72ms | 0.90ms | 1.39ms | 0 |
| Koa | json-serialize | 39,364 | 39,353 | 0.61ms | 1.11ms | 1.24ms | 5.35ms | 0 |
| Koa | json-serialize | 59,046 | 59,029 | 0.68ms | 1.34ms | 8.23ms | 19.50ms | 0 |
| Koa | json-serialize | 70,856 | 70,836 | 0.87ms | 5.94ms | 21.19ms | 25.27ms | 0 |
| Koa | route-params | 18,511 | 18,505 | 0.39ms | 0.71ms | 0.88ms | 1.30ms | 0 |
| Koa | route-params | 37,023 | 37,010 | 0.64ms | 1.15ms | 1.27ms | 5.83ms | 0 |
| Koa | route-params | 55,534 | 55,519 | 0.68ms | 1.28ms | 8.02ms | 19.63ms | 0 |
| Koa | route-params | 66,641 | 66,623 | 0.86ms | 6.72ms | 19.89ms | 25.48ms | 0 |
| Express | hello-world | 18,904 | 18,898 | 0.39ms | 0.71ms | 0.87ms | 4.96ms | 0 |
| Express | hello-world | 37,808 | 37,795 | 0.63ms | 1.12ms | 1.27ms | 5.82ms | 0 |
| Express | hello-world | 56,711 | 56,695 | 0.65ms | 1.29ms | 8.53ms | 19.95ms | 0 |
| Express | hello-world | 68,054 | 68,034 | 0.86ms | 9.02ms | 22.71ms | 26.27ms | 0 |
| Express | json-serialize | 18,621 | 18,615 | 0.39ms | 0.72ms | 0.90ms | 1.48ms | 0 |
| Express | json-serialize | 37,241 | 37,228 | 0.61ms | 1.11ms | 1.25ms | 5.18ms | 0 |
| Express | json-serialize | 55,862 | 55,846 | 0.75ms | 1.42ms | 8.09ms | 18.74ms | 0 |
| Express | json-serialize | 67,034 | 67,016 | 0.85ms | 5.96ms | 19.38ms | 24.59ms | 0 |
| Express | route-params | 16,844 | 16,838 | 0.39ms | 0.69ms | 0.84ms | 1.19ms | 0 |
| Express | route-params | 33,688 | 33,677 | 0.59ms | 1.03ms | 1.23ms | 5.41ms | 0 |
| Express | route-params | 50,531 | 50,517 | 0.64ms | 1.25ms | 4.24ms | 10.04ms | 0 |
| Express | route-params | 60,638 | 60,620 | 0.84ms | 7.26ms | 19.65ms | 25.36ms | 0 |

## Resource Usage

Sampled from `/proc` every 0.5s for the server process only — the load generator runs in a separate process and is not counted.

| Framework | RSS peak | RSS avg | CPU avg | CPU peak | Sample coverage | GC events | GC pause total |
|---|---|---|---|---|---|---|---|
| Raw Node.js | 161.6 MB | 139.3 MB | 97.40000000000002% | 115.93333333333334% | 100% | — | — |
| NextRush v4 | 168.1 MB | 152.6 MB | 105.09999999999998% | 121.86666666666667% | 100% | — | — |
| NextRush v4 (class) | 171.1 MB | 156.2 MB | 104.90000000000002% | 125.46666666666665% | 100% | — | — |
| Fastify | 169.3 MB | 149.1 MB | 97.59999999999998% | 113.86666666666667% | 100% | — | — |
| Hono | 172.7 MB | 155.4 MB | 97.7% | 127.33333333333333% | 100% | — | — |
| Elysia (Node) | 176.4 MB | 155.0 MB | 97.7% | 124.60000000000001% | 100% | — | — |
| NestJS 12 (Node) | 200.9 MB | 177.5 MB | 97.86666666666667% | 141.79999999999998% | 100% | — | — |
| Koa | 183.6 MB | 165.4 MB | 97.83333333333333% | 122% | 100% | — | — |
| Express | 161.4 MB | 147.8 MB | 97.7% | 118.66666666666667% | 100% | — | — |

### Raw Node.js

| Metric | Value |
|---|---|
| RSS peak | 161.6 MB |
| RSS avg | 139.3 MB |
| RSS min / max | 85.7 MB / 155.0 MB |
| CPU avg / peak | 97.40000000000002% / 115.93333333333334% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush v4

| Metric | Value |
|---|---|
| RSS peak | 168.1 MB |
| RSS avg | 152.6 MB |
| RSS min / max | 93.9 MB / 167.6 MB |
| CPU avg / peak | 105.09999999999998% / 121.86666666666667% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NextRush v4 (class)

| Metric | Value |
|---|---|
| RSS peak | 171.1 MB |
| RSS avg | 156.2 MB |
| RSS min / max | 95.3 MB / 171.1 MB |
| CPU avg / peak | 104.90000000000002% / 125.46666666666665% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Fastify

| Metric | Value |
|---|---|
| RSS peak | 169.3 MB |
| RSS avg | 149.1 MB |
| RSS min / max | 109.8 MB / 169.3 MB |
| CPU avg / peak | 97.59999999999998% / 113.86666666666667% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Hono

| Metric | Value |
|---|---|
| RSS peak | 172.7 MB |
| RSS avg | 155.4 MB |
| RSS min / max | 95.0 MB / 169.9 MB |
| CPU avg / peak | 97.7% / 127.33333333333333% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Elysia (Node)

| Metric | Value |
|---|---|
| RSS peak | 176.4 MB |
| RSS avg | 155.0 MB |
| RSS min / max | 97.4 MB / 173.7 MB |
| CPU avg / peak | 97.7% / 124.60000000000001% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### NestJS 12 (Node)

| Metric | Value |
|---|---|
| RSS peak | 200.9 MB |
| RSS avg | 177.5 MB |
| RSS min / max | 133.7 MB / 192.7 MB |
| CPU avg / peak | 97.86666666666667% / 141.79999999999998% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Koa

| Metric | Value |
|---|---|
| RSS peak | 183.6 MB |
| RSS avg | 165.4 MB |
| RSS min / max | 109.2 MB / 183.6 MB |
| CPU avg / peak | 97.83333333333333% / 122% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### Express

| Metric | Value |
|---|---|
| RSS peak | 161.4 MB |
| RSS avg | 147.8 MB |
| RSS min / max | 90.2 MB / 160.8 MB |
| CPU avg / peak | 97.7% / 118.66666666666667% |
| Samples | 368 |
| Sample coverage | 100% |
| GC events | not traced (enable with --trace-gc) |
| GC pause | — |

### GC & Memory Behaviour at Saturation (`--gc-pass`)

Collected in an isolated post-benchmark pass (Node `--trace-gc` pause breakdown; Bun JSC RSS peak) so tracing never distorts headline throughput.

| Framework | Runtime | Events | Scavenges | Mark-Compacts | Total Pause | Avg Pause | Max Pause | RSS Peak |
|---|---|---|---|---|---|---|---|---|
| Raw Node.js | node | 1,152 | 1,152 | 0 | 125.84ms | 0.11ms | 3.49ms | 115.5 MB |
| NextRush v4 | node | 914 | 914 | 0 | 120.05ms | 0.13ms | 3.29ms | 114.1 MB |
| NextRush v4 (class) | node | 905 | 905 | 0 | 124.56ms | 0.14ms | 3.27ms | 116.5 MB |
| Fastify | node | 760 | 760 | 0 | 97.98ms | 0.13ms | 1.14ms | 127.4 MB |
| Hono | node | 1,083 | 1,083 | 0 | 133.37ms | 0.12ms | 3.25ms | 123.1 MB |
| Elysia (Node) | node | 1,202 | 1,202 | 0 | 157.84ms | 0.13ms | 1.44ms | 124.3 MB |
| NestJS 12 (Node) | node | 655 | 655 | 0 | 100.55ms | 0.15ms | 3.24ms | 140.7 MB |
| Koa | node | 1,063 | 1,063 | 0 | 140.07ms | 0.13ms | 3.35ms | 129.2 MB |
| Express | node | 1,097 | 1,097 | 0 | 150.55ms | 0.14ms | 2.94ms | 119.7 MB |

## Efficiency — Hello World throughput vs. whole-run CPU/RSS

| Framework | RPS | CPU avg | RPS per CPU% | RSS peak | RPS per MB |
|---|---|---|---|---|---|
| Raw Node.js | 121,389 | 97.40000000000002% | 1246 | 161.6 MB | 751 |
| NextRush v4 | 109,334 | 105.09999999999998% | 1040 | 168.1 MB | 650 |
| NextRush v4 (class) | 109,866 | 104.90000000000002% | 1047 | 171.1 MB | 642 |
| Fastify | 118,056 | 97.59999999999998% | 1210 | 169.3 MB | 697 |
| Hono | 109,445 | 97.7% | 1120 | 172.7 MB | 634 |
| Elysia (Node) | 92,468 | 97.7% | 946 | 176.4 MB | 524 |
| NestJS 12 (Node) | 96,706 | 97.86666666666667% | 988 | 200.9 MB | 481 |
| Koa | 79,524 | 97.83333333333333% | 813 | 183.6 MB | 433 |
| Express | 75,615 | 97.7% | 774 | 161.4 MB | 468 |

RPS is Hello World's figure at 256 connections; CPU and RSS are a **whole-run aggregate** from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in **Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement windows, not a precise per-scenario cost model.

## Raw results per framework

<details>
<summary>Raw Node.js — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 132,803 ± 110 | 0.08% | 0.40ms | N/A | 0.91ms | N/A | 3 | 0 |
| Hello World | 256 | 121,389 ± 361 | 0.3% | 2.01ms | N/A | 4.07ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 130,801 ± 770 | 0.59% | 0.41ms | N/A | 0.89ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 120,144 ± 868 | 0.72% | 2.04ms | N/A | 4.11ms | N/A | 3 | 0 |
| Route Parameters | 64 | 123,982 ± 853 | 0.69% | 0.42ms | N/A | 0.93ms | N/A | 3 | 0 |
| Route Parameters | 256 | 113,754 ± 1,188 | 1.04% | 2.16ms | N/A | 4.35ms | N/A | 3 | 0 |
| Query Strings | 64 | 87,680 ± 870 | 0.99% | 0.63ms | N/A | 1.36ms | N/A | 3 | 0 |
| Query Strings | 256 | 84,386 ± 421 | 0.5% | 2.93ms | N/A | 5.87ms | N/A | 3 | 0 |
| POST JSON | 64 | 85,941 ± 1,214 | 1.41% | 0.63ms | N/A | 1.37ms | N/A | 3 | 0 |
| POST JSON | 256 | 81,772 ± 977 | 1.19% | 3.04ms | N/A | 6.06ms | N/A | 3 | 0 |
| Realistic API | 64 | 94,336 ± 58 | 0.06% | 0.58ms | N/A | 1.25ms | N/A | 3 | 0 |
| Realistic API | 256 | 89,656 ± 566 | 0.63% | 2.75ms | N/A | 5.51ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 109,115 ± 682 | 0.63% | 0.49ms | N/A | 1.05ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 102,320 ± 134 | 0.13% | 2.41ms | N/A | 4.84ms | N/A | 3 | 0 |
| High Params (8) | 64 | 123,470 ± 783 | 0.63% | 0.42ms | N/A | 0.93ms | N/A | 3 | 0 |
| High Params (8) | 256 | 112,597 ± 1,060 | 0.94% | 2.18ms | N/A | 4.37ms | N/A | 3 | 0 |

</details>

<details>
<summary>NextRush v4 — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 117,880 ± 1,086 | 0.92% | 0.46ms | N/A | 1.07ms | N/A | 3 | 0 |
| Hello World | 256 | 109,334 ± 537 | 0.49% | 2.25ms | N/A | 4.51ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 114,461 ± 194 | 0.17% | 0.47ms | N/A | 1.08ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 107,198 ± 1,580 | 1.47% | 2.31ms | N/A | 4.63ms | N/A | 3 | 0 |
| Route Parameters | 64 | 106,387 ± 458 | 0.43% | 0.50ms | N/A | 1.15ms | N/A | 3 | 0 |
| Route Parameters | 256 | 100,171 ± 1,024 | 1.02% | 2.46ms | N/A | 4.91ms | N/A | 3 | 0 |
| Query Strings | 64 | 80,432 ± 589 | 0.73% | 0.69ms | N/A | 1.53ms | N/A | 3 | 0 |
| Query Strings | 256 | 77,245 ± 884 | 1.14% | 3.20ms | N/A | 6.40ms | N/A | 3 | 0 |
| POST JSON | 64 | 69,706 ± 151 | 0.22% | 0.80ms | N/A | 1.78ms | N/A | 3 | 0 |
| POST JSON | 256 | 66,748 ± 636 | 0.95% | 3.71ms | N/A | 7.36ms | N/A | 3 | 0 |
| Realistic API | 64 | 85,861 ± 488 | 0.57% | 0.64ms | N/A | 1.44ms | N/A | 3 | 0 |
| Realistic API | 256 | 82,369 ± 340 | 0.41% | 3.00ms | N/A | 5.98ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 98,092 ± 538 | 0.55% | 0.55ms | N/A | 1.25ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 92,083 ± 866 | 0.94% | 2.66ms | N/A | 5.32ms | N/A | 3 | 0 |
| High Params (8) | 64 | 107,453 ± 1,054 | 0.98% | 0.49ms | N/A | 1.14ms | N/A | 3 | 0 |
| High Params (8) | 256 | 99,845 ± 681 | 0.68% | 2.46ms | N/A | 4.91ms | N/A | 3 | 0 |

</details>

<details>
<summary>NextRush v4 (class) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 118,431 ± 1,570 | 1.33% | 0.45ms | N/A | 1.05ms | N/A | 3 | 0 |
| Hello World | 256 | 109,866 ± 305 | 0.28% | 2.24ms | N/A | 4.49ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 113,029 ± 819 | 0.72% | 0.48ms | N/A | 1.09ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 107,521 ± 439 | 0.41% | 2.29ms | N/A | 4.61ms | N/A | 3 | 0 |
| Route Parameters | 64 | 104,501 ± 830 | 0.79% | 0.51ms | N/A | 1.17ms | N/A | 3 | 0 |
| Route Parameters | 256 | 98,513 ± 765 | 0.78% | 2.51ms | N/A | 5.02ms | N/A | 3 | 0 |
| Query Strings | 64 | 79,036 ± 774 | 0.98% | 0.70ms | N/A | 1.56ms | N/A | 3 | 0 |
| Query Strings | 256 | 75,883 ± 927 | 1.22% | 3.28ms | N/A | 6.55ms | N/A | 3 | 0 |
| POST JSON | 64 | 68,942 ± 847 | 1.23% | 0.82ms | N/A | 1.78ms | N/A | 3 | 0 |
| POST JSON | 256 | 67,521 ± 1,033 | 1.53% | 3.64ms | N/A | 7.22ms | N/A | 3 | 0 |
| Realistic API | 64 | 79,805 ± 963 | 1.21% | 0.69ms | N/A | 1.53ms | N/A | 3 | 0 |
| Realistic API | 256 | 78,109 ± 296 | 0.38% | 3.17ms | N/A | 6.32ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 88,990 ± 364 | 0.41% | 0.62ms | N/A | 1.38ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 84,955 ± 993 | 1.17% | 2.90ms | N/A | 5.80ms | N/A | 3 | 0 |
| High Params (8) | 64 | 105,653 ± 1,171 | 1.11% | 0.51ms | N/A | 1.16ms | N/A | 3 | 0 |
| High Params (8) | 256 | 99,369 ± 680 | 0.68% | 2.48ms | N/A | 4.94ms | N/A | 3 | 0 |

</details>

<details>
<summary>Fastify — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 125,476 ± 919 | 0.73% | 0.42ms | N/A | 0.96ms | N/A | 3 | 0 |
| Hello World | 256 | 118,056 ± 1,255 | 1.06% | 2.08ms | N/A | 4.20ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 124,205 ± 737 | 0.59% | 0.42ms | N/A | 0.95ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 116,251 ± 1,602 | 1.38% | 2.10ms | N/A | 4.23ms | N/A | 3 | 0 |
| Route Parameters | 64 | 116,575 ± 1,028 | 0.88% | 0.47ms | N/A | 1.00ms | N/A | 3 | 0 |
| Route Parameters | 256 | 108,467 ± 948 | 0.87% | 2.28ms | N/A | 4.58ms | N/A | 3 | 0 |
| Query Strings | 64 | 83,881 ± 458 | 0.55% | 0.66ms | N/A | 1.41ms | N/A | 3 | 0 |
| Query Strings | 256 | 81,089 ± 850 | 1.05% | 3.05ms | N/A | 6.11ms | N/A | 3 | 0 |
| POST JSON | 64 | 73,706 ± 538 | 0.73% | 0.75ms | N/A | 1.71ms | N/A | 3 | 0 |
| POST JSON | 256 | 71,444 ± 1,165 | 1.63% | 3.43ms | N/A | 6.86ms | N/A | 3 | 0 |
| Realistic API | 64 | 90,782 ± 575 | 0.63% | 0.60ms | N/A | 1.31ms | N/A | 3 | 0 |
| Realistic API | 256 | 86,552 ± 637 | 0.74% | 2.86ms | N/A | 5.71ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 101,973 ± 1,888 | 1.85% | 0.53ms | N/A | 1.12ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 95,881 ± 1,494 | 1.56% | 2.56ms | N/A | 5.14ms | N/A | 3 | 0 |
| High Params (8) | 64 | 112,588 ± 2,376 | 2.11% | 0.48ms | N/A | 1.03ms | N/A | 3 | 0 |
| High Params (8) | 256 | 105,797 ± 3,073 | 2.9% | 2.31ms | N/A | 4.64ms | N/A | 3 | 0 |

</details>

<details>
<summary>Hono — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 116,401 ± 411 | 0.35% | 0.46ms | N/A | 1.05ms | N/A | 3 | 0 |
| Hello World | 256 | 109,445 ± 2,236 | 2.04% | 2.26ms | N/A | 4.51ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 111,569 ± 1,170 | 1.05% | 0.48ms | N/A | 1.07ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 105,219 ± 97 | 0.09% | 2.34ms | N/A | 4.70ms | N/A | 3 | 0 |
| Route Parameters | 64 | 103,910 ± 532 | 0.51% | 0.52ms | N/A | 1.12ms | N/A | 3 | 0 |
| Route Parameters | 256 | 99,609 ± 568 | 0.57% | 2.47ms | N/A | 4.97ms | N/A | 3 | 0 |
| Query Strings | 64 | 78,520 ± 714 | 0.91% | 0.70ms | N/A | 1.52ms | N/A | 3 | 0 |
| Query Strings | 256 | 75,171 ± 540 | 0.72% | 3.29ms | N/A | 6.58ms | N/A | 3 | 0 |
| POST JSON | 64 | 64,239 ± 204 | 0.32% | 0.89ms | N/A | 1.88ms | N/A | 3 | 0 |
| POST JSON | 256 | 63,214 ± 1,072 | 1.7% | 3.95ms | N/A | 7.87ms | N/A | 3 | 0 |
| Realistic API | 64 | 59,383 ± 1,135 | 1.91% | 0.96ms | N/A | 2.04ms | N/A | 3 | 0 |
| Realistic API | 256 | 59,890 ± 1,075 | 1.79% | 4.15ms | N/A | 8.25ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 63,187 ± 195 | 0.31% | 0.90ms | N/A | 1.93ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 62,836 ± 313 | 0.5% | 3.96ms | N/A | 7.86ms | N/A | 3 | 0 |
| High Params (8) | 64 | 88,672 ± 673 | 0.76% | 0.62ms | N/A | 1.33ms | N/A | 3 | 0 |
| High Params (8) | 256 | 85,519 ± 557 | 0.65% | 2.90ms | N/A | 5.79ms | N/A | 3 | 0 |

</details>

<details>
<summary>Elysia (Node) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 94,970 ± 240 | 0.25% | 0.57ms | N/A | 1.30ms | N/A | 3 | 0 |
| Hello World | 256 | 92,468 ± 1,007 | 1.09% | 2.66ms | N/A | 5.34ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 94,418 ± 913 | 0.97% | 0.58ms | N/A | 1.28ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 89,861 ± 883 | 0.98% | 2.74ms | N/A | 5.49ms | N/A | 3 | 0 |
| Route Parameters | 64 | 88,324 ± 172 | 0.19% | 0.62ms | N/A | 1.34ms | N/A | 3 | 0 |
| Route Parameters | 256 | 83,552 ± 490 | 0.59% | 2.97ms | N/A | 5.94ms | N/A | 3 | 0 |
| Query Strings | 64 | 67,811 ± 1,499 | 2.21% | 0.82ms | N/A | 1.74ms | N/A | 3 | 0 |
| Query Strings | 256 | 65,545 ± 559 | 0.85% | 3.81ms | N/A | 7.58ms | N/A | 3 | 0 |
| POST JSON | 64 | 61,634 ± 688 | 1.12% | 0.92ms | N/A | 1.96ms | N/A | 3 | 0 |
| POST JSON | 256 | 59,905 ± 606 | 1.01% | 4.17ms | N/A | 8.28ms | N/A | 3 | 0 |
| Realistic API | 64 | 59,412 ± 746 | 1.26% | 0.96ms | N/A | 2.04ms | N/A | 3 | 0 |
| Realistic API | 256 | 58,371 ± 627 | 1.07% | 4.27ms | N/A | 8.52ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 69,221 ± 720 | 1.04% | 0.81ms | N/A | 1.73ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 67,917 ± 476 | 0.7% | 3.68ms | N/A | 7.27ms | N/A | 3 | 0 |
| High Params (8) | 64 | 86,954 ± 642 | 0.74% | 0.64ms | N/A | 1.37ms | N/A | 3 | 0 |
| High Params (8) | 256 | 83,878 ± 1,254 | 1.5% | 2.95ms | N/A | 5.89ms | N/A | 3 | 0 |

</details>

<details>
<summary>NestJS 12 (Node) — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 101,228 ± 2,398 | 2.37% | 0.54ms | N/A | 1.19ms | N/A | 3 | 0 |
| Hello World | 256 | 96,706 ± 2,206 | 2.28% | 2.57ms | N/A | 5.14ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 99,653 ± 1,828 | 1.83% | 0.55ms | N/A | 1.20ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 94,652 ± 2,841 | 3% | 2.62ms | N/A | 5.24ms | N/A | 3 | 0 |
| Route Parameters | 64 | 92,413 ± 923 | 1% | 0.60ms | N/A | 1.27ms | N/A | 3 | 0 |
| Route Parameters | 256 | 88,363 ± 1,252 | 1.42% | 2.78ms | N/A | 5.55ms | N/A | 3 | 0 |
| Query Strings | 64 | 71,226 ± 968 | 1.36% | 0.78ms | N/A | 1.66ms | N/A | 3 | 0 |
| Query Strings | 256 | 68,730 ± 707 | 1.03% | 3.62ms | N/A | 7.19ms | N/A | 3 | 0 |
| POST JSON | 64 | 61,777 ± 221 | 0.36% | 0.92ms | N/A | 1.96ms | N/A | 3 | 0 |
| POST JSON | 256 | 61,078 ± 594 | 0.97% | 4.07ms | N/A | 8.11ms | N/A | 3 | 0 |
| Realistic API | 64 | 63,281 ± 1,146 | 1.81% | 0.90ms | N/A | 1.93ms | N/A | 3 | 0 |
| Realistic API | 256 | 62,101 ± 1,268 | 2.04% | 4.04ms | N/A | 8.06ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 67,345 ± 840 | 1.25% | 0.85ms | N/A | 1.82ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 66,445 ± 868 | 1.31% | 3.77ms | N/A | 7.52ms | N/A | 3 | 0 |
| High Params (8) | 64 | 89,108 ± 1,510 | 1.69% | 0.62ms | N/A | 1.32ms | N/A | 3 | 0 |
| High Params (8) | 256 | 85,358 ± 1,341 | 1.57% | 2.89ms | N/A | 5.78ms | N/A | 3 | 0 |

</details>

<details>
<summary>Koa — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 80,206 ± 1,074 | 1.34% | 0.70ms | N/A | 1.55ms | N/A | 3 | 0 |
| Hello World | 256 | 79,524 ± 1,195 | 1.5% | 3.10ms | N/A | 6.21ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 80,321 ± 1,199 | 1.49% | 0.69ms | N/A | 1.50ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 78,728 ± 900 | 1.14% | 3.13ms | N/A | 6.25ms | N/A | 3 | 0 |
| Route Parameters | 64 | 75,677 ± 1,311 | 1.73% | 0.75ms | N/A | 1.61ms | N/A | 3 | 0 |
| Route Parameters | 256 | 74,046 ± 637 | 0.86% | 3.36ms | N/A | 6.66ms | N/A | 3 | 0 |
| Query Strings | 64 | 54,565 ± 697 | 1.28% | 1.05ms | N/A | 2.22ms | N/A | 3 | 0 |
| Query Strings | 256 | 53,648 ± 1,015 | 1.89% | 4.59ms | N/A | 9.17ms | N/A | 3 | 0 |
| POST JSON | 64 | 46,967 ± 420 | 0.89% | 1.22ms | N/A | 2.58ms | N/A | 3 | 0 |
| POST JSON | 256 | 46,993 ± 631 | 1.34% | 5.24ms | N/A | 10.45ms | N/A | 3 | 0 |
| Realistic API | 64 | 58,432 ± 868 | 1.49% | 0.97ms | N/A | 2.06ms | N/A | 3 | 0 |
| Realistic API | 256 | 58,411 ± 842 | 1.44% | 4.30ms | N/A | 8.54ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 68,178 ± 1,088 | 1.6% | 0.83ms | N/A | 1.77ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 67,367 ± 481 | 0.71% | 3.69ms | N/A | 7.35ms | N/A | 3 | 0 |
| High Params (8) | 64 | 72,428 ± 712 | 0.98% | 0.77ms | N/A | 1.64ms | N/A | 3 | 0 |
| High Params (8) | 256 | 70,541 ± 453 | 0.64% | 3.51ms | N/A | 7.01ms | N/A | 3 | 0 |

</details>

<details>
<summary>Express — all scenarios and concurrency levels</summary>

| Scenario | Conn | RPS | CV% | p50 | p95 | p99 | p99.9 | Valid runs | Non-2xx |
|---|---|---|---|---|---|---|---|---|---|
| Hello World | 64 | 78,066 ± 372 | 0.48% | 0.71ms | N/A | 1.57ms | N/A | 3 | 0 |
| Hello World | 256 | 75,615 ± 682 | 0.9% | 3.27ms | N/A | 6.55ms | N/A | 3 | 0 |
| JSON Serialization | 64 | 77,164 ± 570 | 0.74% | 0.73ms | N/A | 1.57ms | N/A | 3 | 0 |
| JSON Serialization | 256 | 74,482 ± 1,013 | 1.36% | 3.30ms | N/A | 6.60ms | N/A | 3 | 0 |
| Route Parameters | 64 | 70,000 ± 377 | 0.54% | 0.80ms | N/A | 1.72ms | N/A | 3 | 0 |
| Route Parameters | 256 | 67,375 ± 369 | 0.55% | 3.69ms | N/A | 7.37ms | N/A | 3 | 0 |
| Query Strings | 64 | 57,469 ± 550 | 0.96% | 0.99ms | N/A | 2.10ms | N/A | 3 | 0 |
| Query Strings | 256 | 56,505 ± 230 | 0.41% | 4.42ms | N/A | 8.79ms | N/A | 3 | 0 |
| POST JSON | 64 | 48,323 ± 909 | 1.88% | 1.19ms | N/A | 2.52ms | N/A | 3 | 0 |
| POST JSON | 256 | 48,308 ± 780 | 1.61% | 5.11ms | N/A | 10.16ms | N/A | 3 | 0 |
| Realistic API | 64 | 59,653 ± 576 | 0.97% | 0.96ms | N/A | 2.04ms | N/A | 3 | 0 |
| Realistic API | 256 | 58,776 ± 835 | 1.42% | 4.26ms | N/A | 8.47ms | N/A | 3 | 0 |
| Middleware Stack | 64 | 66,300 ± 656 | 0.99% | 0.85ms | N/A | 1.80ms | N/A | 3 | 0 |
| Middleware Stack | 256 | 65,442 ± 439 | 0.67% | 3.82ms | N/A | 7.61ms | N/A | 3 | 0 |
| High Params (8) | 64 | 69,395 ± 451 | 0.65% | 0.81ms | N/A | 1.72ms | N/A | 3 | 0 |
| High Params (8) | 256 | 66,725 ± 765 | 1.15% | 3.72ms | N/A | 7.40ms | N/A | 3 | 0 |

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
pnpm report:generate --id 2026-12-12T03-07-20   # re-derive every artifact (seconds)
```

Performance varies by hardware. The only numbers that matter for your capacity planning are the ones you measure on your own machine.
