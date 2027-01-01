<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-31T08-02-35 · profile release · oha -->

### Overall benchmark score

7 like-for-like scenarios × 2 concurrency levels × 4 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Raw Bun | 1.000 | 1.000–1.000 | 7 |
| 2 | NextRush (Bun) | 0.995 | 0.993–0.996 | 2 |
| 3 | NextRush (Bun class) | 0.975 | 0.974–0.977 | 0 |
| 4 | Hono (Bun) | 0.880 | 0.878–0.881 | 0 |

### Scenario winners @ 256 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | NextRush (Bun) | 198,796 | 2.50ms | like-for-like |
| JSON Serialization | NextRush (Bun) | 194,265 | 2.56ms | like-for-like |
| Route Parameters | NextRush (Bun) | 176,369 | 2.81ms | like-for-like |
| Query Strings | Raw Bun | 136,165 | 3.73ms | like-for-like |
| POST JSON | Raw Bun | 136,231 | 3.64ms | like-for-like |
| Realistic API | Raw Bun | 133,483 | 3.73ms | like-for-like |
| Middleware Stack | Raw Bun | 162,238 | 3.06ms | ⚠️ idiomatic |
| High Params (8) | Raw Bun | 172,299 | 2.88ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Bun ? · oha oha 1.17.0 · CPU pinning off.

