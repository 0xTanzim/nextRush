<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-31T08-01-48 · profile release · oha -->

### Overall benchmark score

7 like-for-like scenarios × 2 concurrency levels × 4 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Raw Node.js | 1.000 | 1.000–1.000 | 10 |
| 2 | Fastify | 0.955 | 0.951–0.959 | 0 |
| 3 | NextRush (Node) | 0.918 | 0.915–0.922 | 0 |
| 4 | Hono | 0.707 | 0.703–0.712 | 0 |

### Scenario winners @ 256 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | Raw Node.js | 115,973 | 4.26ms | like-for-like |
| JSON Serialization | Raw Node.js | 115,453 | 4.28ms | like-for-like |
| Route Parameters | Raw Node.js | 108,339 | 4.56ms | like-for-like |
| Query Strings | Raw Node.js | 80,565 | 6.14ms | like-for-like |
| POST JSON | Raw Node.js | 78,963 | 6.27ms | like-for-like |
| Realistic API | Fastify | 86,613 | 5.71ms | like-for-like |
| Middleware Stack | Raw Node.js | 97,293 | 5.06ms | ⚠️ idiomatic |
| High Params (8) | Raw Node.js | 110,198 | 4.48ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Node v26.15.1 · oha oha 1.17.0 · CPU pinning off.

