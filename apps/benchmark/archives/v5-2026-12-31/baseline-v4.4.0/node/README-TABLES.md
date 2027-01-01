<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-12T03-07-20 · profile modern · wrk -->

### Overall benchmark score

7 like-for-like scenarios × 2 concurrency levels × 9 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Raw Node.js | 1.000 | 1.000–1.000 | 14 |
| 2 | Fastify | 0.939 | 0.936–0.943 | 0 |
| 3 | NextRush v4 | 0.881 | 0.878–0.883 | 0 |
| 4 | NextRush v4 (class) | 0.867 | 0.864–0.870 | 0 |
| 5 | Hono | 0.802 | 0.800–0.805 | 0 |
| 6 | NestJS 12 (Node) | 0.754 | 0.750–0.757 | 0 |
| 7 | Elysia (Node) | 0.722 | 0.720–0.724 | 0 |
| 8 | Koa | 0.617 | 0.615–0.619 | 0 |
| 9 | Express | 0.606 | 0.604–0.608 | 0 |

### Scenario winners @ 256 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | Raw Node.js | 121,389 | 4.07ms | like-for-like |
| JSON Serialization | Raw Node.js | 120,144 | 4.11ms | like-for-like |
| Route Parameters | Raw Node.js | 113,754 | 4.35ms | like-for-like |
| Query Strings | Raw Node.js | 84,386 | 5.87ms | like-for-like |
| POST JSON | Raw Node.js | 81,772 | 6.06ms | like-for-like |
| Realistic API | Raw Node.js | 89,656 | 5.51ms | like-for-like |
| Middleware Stack | Raw Node.js | 102,320 | 4.84ms | ⚠️ idiomatic |
| High Params (8) | Raw Node.js | 112,597 | 4.37ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Node v26.12.1 · wrk wrk 4.2.0 · CPU pinning cores 1,3.

