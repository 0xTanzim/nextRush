<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-31T08-01-38 · profile release · oha -->

### Overall benchmark score

7 like-for-like scenarios × 2 concurrency levels × 4 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Elysia (Bun) | 1.006 | 1.005–1.008 | 4 |
| 2 | Raw Bun | 1.000 | 1.000–1.000 | 6 |
| 3 | NextRush (Bun) | 0.994 | 0.992–0.995 | 4 |
| 4 | Hono (Bun) | 0.879 | 0.878–0.881 | 0 |

### Scenario winners @ 256 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | NextRush (Bun) | 198,253 | 2.49ms | like-for-like |
| JSON Serialization | NextRush (Bun) | 193,379 | 2.55ms | like-for-like |
| Route Parameters | Elysia (Bun) | 179,133 | 2.76ms | like-for-like |
| Query Strings | Elysia (Bun) | 141,584 | 3.62ms | like-for-like |
| POST JSON | Raw Bun | 136,228 | 3.63ms | like-for-like |
| Realistic API | Raw Bun | 133,329 | 3.72ms | like-for-like |
| Middleware Stack | Elysia (Bun) | 164,712 | 3.00ms | ⚠️ idiomatic |
| High Params (8) | Raw Bun | 171,343 | 2.87ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Bun ? · oha oha 1.17.0 · CPU pinning off.

