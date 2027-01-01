<!-- Generated from results.json — do not hand-edit. -->
<!-- Run 2026-12-31T07-53-44 · profile stress · oha -->

### Overall benchmark score

10 like-for-like scenarios × 3 concurrency levels × 5 frameworks. Score is the geometric mean of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% bootstrap interval. Entries with overlapping intervals share a rank.

| Rank | Framework | Ratio | 95% CI | Wins |
|---|---|---|---|---|
| 1 | Raw Node.js | 1.000 | 1.000–1.000 | 30 |
| 2 | Fastify | 0.933 | 0.931–0.935 | 0 |
| 3 | NextRush (Node) | 0.896 | 0.894–0.898 | 0 |
| 4 | NextRush (Node class) | 0.880 | 0.878–0.881 | 0 |
| 5 | Hono | 0.735 | 0.733–0.737 | 0 |

### Scenario winners @ 1024 connections

| Scenario | Winner | RPS | p99 | Fairness |
|---|---|---|---|---|
| Hello World | Raw Node.js | 119,037 | 9.12ms | like-for-like |
| JSON Serialization | Raw Node.js | 116,928 | 9.28ms | like-for-like |
| Route Parameters | Raw Node.js | 110,483 | 9.81ms | like-for-like |
| Query Strings | Raw Node.js | 80,052 | 13.48ms | like-for-like |
| POST JSON | Raw Node.js | 78,012 | 14.59ms | like-for-like |
| Realistic API | Raw Node.js | 86,614 | 12.47ms | like-for-like |
| Header Heavy | Raw Node.js | 94,772 | 11.81ms | like-for-like |
| Middleware Stack | Raw Node.js | 94,570 | 11.58ms | ⚠️ idiomatic |
| Error Handling | Raw Node.js | 81,150 | 13.55ms | ⚠️ idiomatic |
| Large JSON | Raw Node.js | 50,395 | 21.66ms | like-for-like |
| Static File | Raw Node.js | 53,873 | 20.57ms | ⚠️ idiomatic |
| High Params (8) | Raw Node.js | 106,596 | 10.30ms | like-for-like |
| Unicode & Emoji Route | Raw Node.js | 94,724 | 11.63ms | like-for-like |

Measured on Intel(R) Xeon(R) 6975P-C · Node v26.15.1 · oha oha 1.17.0 · CPU pinning off.

