<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-31T07-57-34 · profile stress · oha -->

### Overall benchmark score

10 like-for-like scenarios × 3 concurrency levels × 5 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Raw Bun | 1.000 | 1.000–1.000 | 14 |
| 2 | NextRush (Bun) | 0.938 | 0.932–0.944 | 8 |
| 3 | NextRush (Bun class) | 0.860 | 0.852–0.868 | 0 |
| 4 | Elysia (Bun) | 0.819 | 0.810–0.827 | 0 |
| 5 | Hono (Bun) | 0.728 | 0.720–0.735 | 0 |

### Scenario winners @ 1024 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | NextRush (Bun) | 194,038 | 6.28ms | like-for-like |
| JSON Serialization | NextRush (Bun) | 193,371 | 6.21ms | like-for-like |
| Route Parameters | Raw Bun | 178,285 | 6.50ms | like-for-like |
| Query Strings | Raw Bun | 138,615 | 8.15ms | like-for-like |
| POST JSON | Raw Bun | 138,869 | 8.16ms | like-for-like |
| Realistic API | Raw Bun | 137,480 | 8.23ms | like-for-like |
| Header Heavy | NextRush (Bun) | 160,407 | 7.53ms | like-for-like |
| Middleware Stack | Raw Bun | 163,288 | 7.05ms | ⚠️ idiomatic |
| Error Handling | Raw Bun | 173,032 | 6.72ms | ⚠️ idiomatic |
| Large JSON | NextRush (Bun) | 49,156 | 22.19ms | like-for-like |
| Static File | Raw Bun | 183,706 | 6.45ms | ⚠️ idiomatic |
| High Params (8) | Raw Bun | 164,129 | 7.13ms | like-for-like |
| Unicode & Emoji Route | NextRush (Bun) | 157,365 | 7.91ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Bun ? · oha oha 1.17.0 · CPU pinning off.

