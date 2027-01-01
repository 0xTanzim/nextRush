<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-31T08-02-45 · profile release · oha -->

### Overall benchmark score

7 like-for-like scenarios × 2 concurrency levels × 4 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Raw Node.js | 1.000 | 1.000–1.000 | 14 |
| 2 | NextRush (Node) | 0.917 | 0.914–0.920 | 0 |
| 3 | NextRush (Node class) | 0.901 | 0.898–0.904 | 0 |
| 4 | NestJS 12 (Node) | 0.679 | 0.677–0.682 | 0 |

### Scenario winners @ 256 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | Raw Node.js | 117,987 | 4.16ms | like-for-like |
| JSON Serialization | Raw Node.js | 117,191 | 4.21ms | like-for-like |
| Route Parameters | Raw Node.js | 110,973 | 4.44ms | like-for-like |
| Query Strings | Raw Node.js | 82,883 | 5.98ms | like-for-like |
| POST JSON | Raw Node.js | 80,948 | 6.09ms | like-for-like |
| Realistic API | Raw Node.js | 88,681 | 5.56ms | like-for-like |
| Middleware Stack | Raw Node.js | 100,835 | 4.89ms | ⚠️ idiomatic |
| High Params (8) | Raw Node.js | 112,641 | 4.37ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Node v26.15.1 · oha oha 1.17.0 · CPU pinning off.

