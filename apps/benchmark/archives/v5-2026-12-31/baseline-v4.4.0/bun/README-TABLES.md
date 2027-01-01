<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-12T02-01-08 · profile modern · wrk -->

### Overall benchmark score

7 like-for-like scenarios × 2 concurrency levels × 5 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Elysia (Bun) | 1.042 | 1.039–1.044 | 8 |
| 2 | Raw Bun | 1.000 | 1.000–1.000 | 2 |
| 3 | NextRush (Bun) | 0.994 | 0.992–0.996 | 0 |
| 4 | NextRush (Bun class) | 0.981 | 0.979–0.982 | 0 |
| 5 | Hono (Bun) | 0.895 | 0.893–0.896 | 0 |

### Scenario winners @ 256 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | Elysia (Bun) | 208,209 | 2.33ms | like-for-like |
| JSON Serialization | Elysia (Bun) | 199,573 | 2.44ms | like-for-like |
| Route Parameters | Elysia (Bun) | 189,586 | 2.57ms | like-for-like |
| Query Strings | Elysia (Bun) | 142,251 | 3.48ms | like-for-like |
| POST JSON | Raw Bun | 134,611 | 3.67ms | like-for-like |
| Realistic API | Elysia (Bun) | 129,428 | 3.80ms | like-for-like |
| Middleware Stack | Elysia (Bun) | 156,062 | 3.15ms | ⚠️ idiomatic |
| High Params (8) | NextRush (Bun) | 174,495 | 2.81ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Bun ? · wrk wrk 4.2.0 · CPU pinning cores 1,3.

